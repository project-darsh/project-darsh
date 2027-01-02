from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_field
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from darsh.errors import Conflict
from people.models import log
from people.permissions import ApproversOnly, EditorsWrite
from register.api import NearbySerializer, SourceSerializer
from register.models import BUS_STOP, PLACE_LAYERS, Layer, LocationType
from register.nearby import lines, metric, surroundings

from .models import MIXED, DataImport, Difference, Kind, Status
from .readers import SUFFIXES
from .sorting import FITS
from .tasks import apply_import, read_import


class CountsSerializer(serializers.Serializer):
    new = serializers.IntegerField()
    changed = serializers.IntegerField()
    missing = serializers.IntegerField()
    returned = serializers.IntegerField()
    included = serializers.IntegerField()
    doubtful = serializers.IntegerField()


class TargetSerializer(serializers.Serializer):
    """What a group of records becomes. An empty layer leaves it out."""

    layer = serializers.ChoiceField(choices=Layer.choices, allow_blank=True)
    type = serializers.CharField(allow_blank=True, max_length=20, default="")
    level = serializers.IntegerField(allow_null=True, min_value=1, max_value=4, default=None)


class GroupSerializer(TargetSerializer):
    """Records of a mixed file that the file describes alike."""

    key = serializers.CharField()
    part = serializers.CharField(help_text="The layer of the file, when it has several.")
    word = serializers.CharField(help_text="How the file describes them, such as highway: residential.")
    form = serializers.ChoiceField(choices=["points", "lines", "areas", "other"])
    count = serializers.IntegerField()
    samples = serializers.ListField(child=serializers.CharField())
    guessed = TargetSerializer(help_text="What Darsh made of it.")
    chosen = serializers.BooleanField(help_text="An editor decided this, now or for an earlier file.")
    complete = serializers.BooleanField(help_text="Its records take part in the import.")


class ChoiceSerializer(TargetSerializer):
    key = serializers.CharField(max_length=400)


class SortSerializer(serializers.Serializer):
    choices = ChoiceSerializer(many=True, allow_empty=False, max_length=500)


class ImportSerializer(serializers.ModelSerializer):
    source = SourceSerializer()
    city = serializers.CharField(source="city_id")
    uploaded_by = serializers.CharField(source="uploaded_by.name")
    decided_by = serializers.CharField(source="decided_by.name", allow_null=True, default=None)
    name_columns = serializers.DictField(child=serializers.ListField(child=serializers.CharField()))
    groups = GroupSerializer(many=True)
    layers = serializers.ListField(child=serializers.ChoiceField(choices=Layer.choices))
    counts = serializers.SerializerMethodField()
    may_edit = serializers.SerializerMethodField()
    may_decide = serializers.SerializerMethodField()

    class Meta:
        model = DataImport
        fields = [
            "id", "city", "source", "layer", "data_date", "file_name", "status", "message", "records", "unchanged",
            "matched_by", "name_columns", "groups", "layers", "problems", "problem_count", "uploaded_by",
            "created_at", "decided_by", "decided_at", "counts", "may_edit", "may_decide",
        ]  # fmt: skip

    @extend_schema_field(CountsSerializer)
    def get_counts(self, data_import):
        return data_import.differences.aggregate(
            **{k.value: Count("pk", filter=Q(kind=k)) for k in Kind},
            included=Count("pk", filter=Q(include=True)),
            doubtful=Count("pk", filter=Q(doubtful=True)),
        )

    def get_may_edit(self, data_import) -> bool:
        return self.context["request"].user.can_edit

    def get_may_decide(self, data_import) -> bool:
        return _may_decide(self.context["request"].user, data_import)


class UploadSerializer(serializers.ModelSerializer):
    class Meta:
        model = DataImport
        fields = ["file", "city", "source", "layer", "data_date"]

    def validate_file(self, file):
        if file.size > settings.IMPORT_MAX_BYTES:
            raise serializers.ValidationError("The file is larger than 50 MB. Split it by area.")
        if Path(file.name).suffix.lower() not in SUFFIXES:
            raise serializers.ValidationError(
                "Use a GeoJSON, GeoPackage, CSV or OpenStreetMap file, or a ZIP with shapefiles or a GTFS feed."
            )
        return file

    def validate_data_date(self, day):
        if day > timezone.localdate():
            raise serializers.ValidationError("The date of the data cannot be in the future.")
        return day


class ChangeSerializer(serializers.Serializer):
    field = serializers.CharField()
    before = serializers.JSONField(required=False)
    after = serializers.JSONField(required=False)
    metres = serializers.FloatField(required=False)
    direction = serializers.CharField(required=False)


class DifferenceSerializer(serializers.ModelSerializer):
    names = serializers.DictField(child=serializers.CharField(), read_only=True)
    changes = ChangeSerializer(many=True, read_only=True)

    class Meta:
        model = Difference
        fields = [
            "id", "kind", "layer", "uid", "source_ref", "names", "type", "changes", "doubtful", "include",
            "applied",
        ]  # fmt: skip
        read_only_fields = [f for f in fields if f != "include"]


class ChooseSerializer(serializers.Serializer):
    include = serializers.BooleanField()
    kind = serializers.ChoiceField(choices=Kind, required=False)
    layer = serializers.ChoiceField(choices=Layer.choices, required=False)


class RejectSerializer(serializers.Serializer):
    comment = serializers.CharField(max_length=1000)


class DifferenceMapSerializer(serializers.Serializer):
    before = serializers.ListField(
        child=serializers.ListField(child=serializers.ListField(child=serializers.FloatField()))
    )
    after = serializers.ListField(
        child=serializers.ListField(child=serializers.ListField(child=serializers.FloatField()))
    )
    nearby = NearbySerializer(many=True)


def _may_decide(user, data_import: DataImport) -> bool:
    """Nobody approves their own change, and that includes admins. CDSA's own data is the one exception: an editor
    may accept it too, and so may the person who uploaded it."""
    if data_import.source.from_cdsa:
        return user.can_edit or user.can_approve
    return user.can_approve and not data_import.contributors.filter(pk=user.pk).exists()


def _target(choice: dict, group: dict, types: set[str]) -> dict:
    layer, name = choice["layer"], group["word"] or "records without a description"
    if layer and group["form"] not in FITS[layer]:
        raise serializers.ValidationError({"choices": f"“{name}” holds {group['form']}, which cannot be {layer}."})
    kind = BUS_STOP if layer == Layer.STOPS else choice["type"] if layer in PLACE_LAYERS else ""
    if layer == Layer.PLACES and (kind not in types or kind == BUS_STOP):
        raise serializers.ValidationError({"choices": f"Choose what kind of place “{name}” is."})
    level = choice["level"] if layer == Layer.STREETS else None
    if layer == Layer.STREETS and level is None:
        raise serializers.ValidationError({"choices": f"Choose how large the streets of “{name}” are."})
    return {"layer": layer, "type": kind, "level": level}


def _locked(pk, *allowed: str) -> DataImport:
    data_import = get_object_or_404(DataImport.objects.select_for_update(), pk=pk)
    if data_import.status not in allowed:
        raise Conflict(f"This import is now “{data_import.get_status_display()}”. Load the page again.")
    return data_import


class ImportViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    queryset = DataImport.objects.select_related("source", "uploaded_by", "decided_by")
    serializer_class = ImportSerializer
    permission_classes = [EditorsWrite]
    parser_classes = [MultiPartParser, JSONParser]

    def _answer(self, data_import, code=status.HTTP_200_OK):
        fresh = self.queryset.get(pk=data_import.pk)
        return Response(ImportSerializer(fresh, context=self.get_serializer_context()).data, status=code)

    @extend_schema(request={"multipart/form-data": UploadSerializer}, responses={201: ImportSerializer})
    @transaction.atomic
    def create(self, request):
        upload = UploadSerializer(data=request.data)
        upload.is_valid(raise_exception=True)
        name = Path(upload.validated_data["file"].name).name[:200]
        data_import = upload.save(uploaded_by=request.user, file_name=name)
        if data_import.layer == MIXED:
            # The next file from the same source is sorted the way the last one was.
            before = DataImport.objects.filter(source=data_import.source, city=data_import.city, layer=MIXED)
            last = before.exclude(pk=data_import.pk).exclude(choices={}).first()
            if last:
                data_import.choices = last.choices
                data_import.save()
        data_import.contributors.add(request.user)
        log(request.user, "uploaded import", data_import)
        read_import.defer(import_id=data_import.pk)
        return self._answer(data_import, status.HTTP_201_CREATED)

    @extend_schema(request=SortSerializer, responses=ImportSerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def sort(self, request, pk=None):
        """Changes what groups of a mixed file become, and reads the file again with that."""
        wanted = SortSerializer(data=request.data)
        wanted.is_valid(raise_exception=True)
        data_import = _locked(pk, Status.READY)
        groups = {g["key"]: g for g in data_import.groups}
        types = set(LocationType.objects.values_list("code", flat=True))
        before = data_import.choices
        choices = dict(before)
        for choice in wanted.validated_data["choices"]:
            group = groups.get(choice["key"])
            if not group:
                raise serializers.ValidationError({"choices": "The file has no such group. Load the page again."})
            choices[group["key"]] = _target(choice, group, types)
        data_import.choices, data_import.status, data_import.message = choices, Status.READING, ""
        data_import.save()
        data_import.contributors.add(request.user)
        log(request.user, "sorted import", data_import, before)
        read_import.defer(import_id=data_import.pk)
        return self._answer(data_import)

    @extend_schema(request=None, responses=ImportSerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def send(self, request, pk=None):
        data_import = _locked(pk, Status.READY)
        if not data_import.differences.filter(include=True).exists():
            raise Conflict("No changes are included, so there is nothing to approve.")
        data_import.status, data_import.message = Status.SENT, ""
        data_import.save()
        data_import.contributors.add(request.user)
        log(request.user, "sent import for approval", data_import)
        return self._answer(data_import)

    @extend_schema(request=None, responses=ImportSerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def cancel(self, request, pk=None):
        data_import = _locked(pk, Status.READING, Status.FAILED, Status.READY, Status.SENT)
        data_import.status = Status.CANCELLED
        data_import.save()
        log(request.user, "cancelled import", data_import)
        return self._answer(data_import)

    @extend_schema(request=None, responses=ImportSerializer)
    @action(detail=True, methods=["post"], permission_classes=[IsAuthenticated])
    @transaction.atomic
    def accept(self, request, pk=None):
        data_import = _locked(pk, Status.SENT)
        self._check_decider(data_import)
        if not data_import.differences.filter(include=True).exists():
            raise Conflict("Every change is left out. Reject the import instead.")
        data_import.status, data_import.message = Status.APPLYING, ""
        data_import.decided_by = request.user
        data_import.save()
        apply_import.defer(import_id=data_import.pk)
        return self._answer(data_import)

    @extend_schema(request=RejectSerializer, responses=ImportSerializer)
    @action(detail=True, methods=["post"], permission_classes=[IsAuthenticated])
    @transaction.atomic
    def reject(self, request, pk=None):
        comment = RejectSerializer(data=request.data)
        comment.is_valid(raise_exception=True)
        data_import = _locked(pk, Status.SENT)
        self._check_decider(data_import)
        data_import.status, data_import.message = Status.REJECTED, comment.validated_data["comment"]
        data_import.decided_by, data_import.decided_at = request.user, timezone.now()
        data_import.save()
        log(request.user, "rejected import", data_import)
        return self._answer(data_import)

    def _check_decider(self, data_import):
        if not _may_decide(self.request.user, data_import):
            if not self.request.user.can_approve:
                raise PermissionDenied(ApproversOnly.message)
            raise PermissionDenied("You worked on this import, so someone else has to approve it.")


class DifferenceViewSet(mixins.ListModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    queryset = Difference.objects.all()
    serializer_class = DifferenceSerializer
    http_method_names = ["get", "patch", "post", "head", "options"]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return self.queryset.none()
        found = self.queryset.filter(data_import=self.kwargs["import_id"])
        if self.action != "list":
            return found
        query = self.request.query_params
        return found.filter(**{k: query[k] for k in ("kind", "layer") if query.get(k)})

    @extend_schema(parameters=[OpenApiParameter("kind", OpenApiTypes.STR), OpenApiParameter("layer", OpenApiTypes.STR)])
    def list(self, request, *args, **kwargs):
        return super().list(request, *args, **kwargs)

    def _open_import(self) -> DataImport:
        """An editor chooses before sending. An approver can still leave changes out after that."""
        data_import = _locked(self.kwargs["import_id"], Status.READY, Status.SENT)
        user = self.request.user
        if data_import.status == Status.READY:
            if not user.can_edit:
                raise PermissionDenied("This import has not been sent for approval yet.")
            data_import.contributors.add(user)
        elif not _may_decide(user, data_import):
            raise PermissionDenied("This import is waiting for an approver. Only they can change what it includes.")
        return data_import

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        self._open_import()
        return super().partial_update(request, *args, **kwargs)

    @extend_schema(request=ChooseSerializer, responses={204: None})
    @action(detail=False, methods=["post"])
    @transaction.atomic
    def choose(self, request, import_id=None):
        """Include or leave out every change, or every change of one kind, of one kind of data."""
        choice = ChooseSerializer(data=request.data)
        choice.is_valid(raise_exception=True)
        rows = self._open_import().differences.all()
        wanted = dict(choice.validated_data)
        include = wanted.pop("include")
        rows = rows.filter(**wanted)
        if include:
            # Doubtful ones are for a person to look at, one by one.
            rows = rows.filter(doubtful=False)
        rows.update(include=include)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(responses=DifferenceMapSerializer)
    @action(detail=True)
    def map(self, request, import_id=None, pk=None):
        """The old and new position with the streets around them, in metres from the middle of the small map."""
        difference = self.get_object()
        city = DataImport.objects.select_related("city").get(pk=import_id).city
        shape = difference.new_geometry or difference.old_geometry
        centre, nearby = surroundings(city, shape, skip=difference.uid)
        old, new = (
            lines(metric(g, city), centre) if g else [] for g in (difference.old_geometry, difference.new_geometry)
        )
        return Response({"before": old, "after": new, "nearby": nearby})
