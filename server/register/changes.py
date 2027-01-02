"""Changes to a name for everyone. Someone proposes one, and another person accepts it before the register changes."""

from django.db import transaction
from django.db.models import Model
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from darsh.errors import Conflict
from darsh.languages import languages, name_of
from people.models import log
from people.permissions import ApproversOnly, EditorsWrite

from .models import Layer, LocationType, NameChange, OpenFeature, PartnerFeature, Place, Record, Word

Status = NameChange.Status
MOST_KEYS = 5000


def named(keys: list[str]) -> list[tuple[str, Model]]:
    """What the keys stand for. A key is a permanent ID, or type- or word- and a code."""
    found: dict[str, Model] = {}
    for model, start, field in ((Word, "word-", "code"), (LocationType, "type-", "code")):
        codes = [k.removeprefix(start) for k in keys if k.startswith(start)]
        if codes:
            rows = model.objects.filter(**{f"{field}__in": codes}).prefetch_related("names")
            found |= {f"{start}{r.pk}": r for r in rows}
    for model in (Place, PartnerFeature, OpenFeature):
        found |= {r.uid: r for r in model.objects.filter(uid__in=keys).prefetch_related("names")}
    return [(k, found[k]) for k in dict.fromkeys(keys) if k in found]


def whole_street(record: Record) -> list[str]:
    """GIS files cut a street into many pieces. A piece with the same names in the same city is the same street."""
    texts = record.texts()
    if record.layer != Layer.STREETS or not texts:
        return [record.uid]
    model = type(record)
    language, text = next(iter(texts.items()))
    pieces = (
        model.objects.filter(
            city=record.city_id, layer=Layer.STREETS, retired_at=None, names__language=language, names__text=text
        )
        .order_by("uid")
        .prefetch_related("names")
    )
    others = [p.uid for p in pieces if p.uid != record.uid and p.texts() == texts]
    return [record.uid, *others][:MOST_KEYS]


class NameChangeSerializer(serializers.ModelSerializer):
    made_by = serializers.CharField(source="made_by.name", read_only=True)
    decided_by = serializers.CharField(source="decided_by.name", read_only=True, allow_null=True, default=None)
    key = serializers.CharField(max_length=30, write_only=True)
    keys = serializers.ListField(child=serializers.CharField(), read_only=True)
    may_decide = serializers.SerializerMethodField()
    may_withdraw = serializers.SerializerMethodField()

    class Meta:
        model = NameChange
        fields = [
            "id", "key", "keys", "label", "language", "before", "text", "status", "comment", "made_by", "made_at",
            "decided_by", "decided_at", "may_decide", "may_withdraw",
        ]  # fmt: skip
        read_only_fields = ["label", "before", "status", "comment", "decided_at"]

    def get_may_decide(self, change) -> bool:
        user = self.context["request"].user
        return change.status == Status.WAITING and user.can_approve and change.made_by_id != user.pk

    def get_may_withdraw(self, change) -> bool:
        return change.status == Status.WAITING and change.made_by_id == self.context["request"].user.pk

    def validate_language(self, code):
        if code not in languages():
            raise serializers.ValidationError("This is not a language that Darsh knows.")
        return code

    def validate_text(self, text):
        text = " ".join(text.split())
        if not text or not text.isprintable() and any(ord(c) < 32 for c in text):
            raise serializers.ValidationError("Write a name.")
        return text


class RefuseSerializer(serializers.Serializer):
    comment = serializers.CharField(max_length=500)


class NameChangeViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    queryset = NameChange.objects.select_related("made_by", "decided_by")
    serializer_class = NameChangeSerializer
    permission_classes = [EditorsWrite]

    def get_queryset(self):
        changes = super().get_queryset()
        if self.action == "list" and (wanted := self.request.query_params.get("status")):
            changes = changes.filter(status=wanted)
        if self.action == "list" and (key := self.request.query_params.get("key")):
            changes = changes.filter(keys__contains=[key])
        return changes

    @extend_schema(
        parameters=[
            OpenApiParameter("status", OpenApiTypes.STR, enum=Status.values),
            OpenApiParameter("key", OpenApiTypes.STR, description="A permanent ID, or type- or word- and a code"),
        ]
    )
    def list(self, request, *args, **kwargs):
        return super().list(request, *args, **kwargs)

    def perform_create(self, serializer):
        """Also used to have a name approved as it is: the text is then the same as before."""
        data = serializer.validated_data
        key, language, text = data.pop("key"), data["language"], data["text"]
        found = named([key])
        if not found:
            raise ValidationError({"key": "This name is not in the register."})
        record = found[0][1]
        now = next((n for n in record.names.all() if n.language == language), None)
        if now and now.text == text and now.approved_at:
            raise ValidationError({"text": "This is already the approved name."})
        keys = whole_street(record) if isinstance(record, PartnerFeature | OpenFeature) else [key]
        if NameChange.objects.filter(status=Status.WAITING, language=language, keys__overlap=keys).exists():
            raise Conflict(f"Another change of this name in {name_of(language)} is waiting for approval already.")
        change = serializer.save(
            keys=keys, label=record.label or key, before=now.text if now else "", made_by=self.request.user
        )
        log(self.request.user, "proposed name", change)

    def _decide(self, request, pk, decision: str, comment: str = "") -> Response:
        with transaction.atomic():
            change = get_object_or_404(NameChange.objects.select_for_update(), pk=pk)
            if change.status != Status.WAITING:
                raise Conflict("This change has already been decided.")
            own = change.made_by_id == request.user.pk
            if decision == Status.WITHDRAWN and not own:
                raise PermissionDenied("Only the person who proposed this change can withdraw it.")
            if decision != Status.WITHDRAWN and own:
                raise PermissionDenied("Another person has to decide about your own change.")
            change.status, change.comment = decision, comment
            change.decided_by, change.decided_at = request.user, timezone.now()
            if decision == Status.ACCEPTED:
                _apply(change)
            change.save()
            log(request.user, f"{decision} name", change, {"text": change.before})
        return Response(self.get_serializer(change).data)

    @extend_schema(request=None, responses=NameChangeSerializer)
    @action(detail=True, methods=["post"], permission_classes=[ApproversOnly])
    def accept(self, request, pk=None):
        return self._decide(request, pk, Status.ACCEPTED)

    @extend_schema(request=RefuseSerializer, responses=NameChangeSerializer)
    @action(detail=True, methods=["post"], permission_classes=[ApproversOnly])
    def reject(self, request, pk=None):
        data = RefuseSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        return self._decide(request, pk, Status.REJECTED, data.validated_data["comment"])

    @extend_schema(request=None, responses=NameChangeSerializer, operation_id="name_changes_withdraw")
    @action(detail=True, methods=["post"], permission_classes=[IsAuthenticated])
    def withdraw(self, request, pk=None):
        return self._decide(request, pk, Status.WITHDRAWN)


def _apply(change: NameChange) -> None:
    for _, record in named(change.keys):
        name = next((n for n in record.names.all() if n.language == change.language), None)
        if (name.text if name else "") != change.before:
            raise Conflict("The register has changed since this was proposed. Reject it, and propose the name again.")
        if name is None:
            table = record._meta.get_field("names")
            name = table.related_model(**{table.field.name: record}, language=change.language)
        name.text, name.approved_by, name.approved_at = change.text, change.decided_by, change.decided_at
        name.save()
        if isinstance(record, Record):
            # An import that waits for acceptance notices this, and compares its file again.
            record.version += 1
            record.updated_at = change.decided_at
            record.save(update_fields=["version", "updated_at"])


def corrected(uids: list[str]) -> dict[tuple[str, str], set[str]]:
    """For each name that was corrected here: what it was before. A file that still says so is simply older."""
    found: dict[tuple[str, str], set[str]] = {}
    wanted = set(uids)
    for change in NameChange.objects.filter(status=Status.ACCEPTED, keys__overlap=uids).exclude(before=""):
        for uid in wanted.intersection(change.keys):
            found.setdefault((uid, change.language), set()).add(change.before)
    return found


def waiting(keys: list[str]) -> dict[str, dict[str, str]]:
    """Proposed names by key and language."""
    found: dict[str, dict[str, str]] = {}
    for change in NameChange.objects.filter(status=Status.WAITING, keys__overlap=keys):
        for key in change.keys:
            found.setdefault(key, {})[change.language] = change.text
    return found
