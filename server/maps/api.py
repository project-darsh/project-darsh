import hashlib
import json
import math
import zlib
from datetime import timedelta
from secrets import token_urlsafe

from django.db import transaction
from django.db.models import Count, Prefetch, Q
from django.http import FileResponse, HttpResponse
from django.utils import timezone
from django.utils.cache import patch_cache_control
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_field
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.response import Response
from rest_framework.views import APIView

from darsh.errors import Conflict
from library.use import Missing, check_fonts, check_style
from people.models import log
from people.permissions import EditorsWrite
from register.models import City, Sign, new_ids

from .mapdata import BASE_LAYERS, WIDEST, records_used, stamp, what_it_shows
from .models import LOCK_TIME, ONE_VERSION, Canvas, CanvasVersion, MapFill, Project, Proof
from .scene import (
    FORMAT,
    MOST_WORDS,
    SceneError,
    parts_used,
    read_colour_changes,
    read_languages,
    read_scene,
    read_style_choice,
    read_word_changes,
)
from .tasks import fill_map, make_proof
from .words import project_words

MOST_SCENE_BYTES = 2_000_000
FILL_LOST = timedelta(minutes=2)
"""A map frame takes seconds to fill. After this time its worker must have stopped, and it is asked again."""
PROOF_LOST = timedelta(minutes=15)
"""After this time a proof that is not ready will never be, because its worker stopped."""


@extend_schema_field({"type": "object", "additionalProperties": True})
class SceneField(serializers.JSONField):
    """A canvas in the engine's format. Checked here, so that only known parts are stored."""

    def to_internal_value(self, data):
        if len(json.dumps(data)) > MOST_SCENE_BYTES:
            raise ValidationError("This canvas is too large to save.")
        try:
            return read_scene(data)
        except SceneError as e:
            raise ValidationError(str(e)) from None

    def to_representation(self, value):
        return value


@extend_schema_field({"type": "object", "additionalProperties": {"type": "string", "nullable": True}})
class ColoursField(serializers.JSONField):
    def to_internal_value(self, data):
        try:
            return read_colour_changes(data)
        except SceneError as e:
            raise ValidationError(str(e)) from None


@extend_schema_field(
    {
        "type": "object",
        "nullable": True,
        "properties": {
            "list": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "code": {"type": "string"}, "size": {"type": "number"}, "font": {"type": "string"},
                    },
                    "required": ["code"],
                },
            },
            "streets": {"type": "integer"},
            "digits": {"type": "string", "enum": ["own"]},
        },
        "required": ["list"],
    }
)  # fmt: skip
class LanguagesField(serializers.JSONField):
    def to_internal_value(self, data):
        try:
            settings = read_languages(data)
            check_fonts({c["font"] for c in settings["list"] if c.get("font")})
        except (SceneError, Missing) as e:
            raise ValidationError(str(e)) from None
        return settings


BY_LANGUAGE = {"type": "object", "additionalProperties": {"type": "string", "nullable": True}}


@extend_schema_field({"type": "object", "additionalProperties": {**BY_LANGUAGE, "nullable": True}})
class WordsField(serializers.JSONField):
    def to_internal_value(self, data):
        try:
            return read_word_changes(data)
        except SceneError as e:
            raise ValidationError(str(e)) from None


class WordsSerializer(serializers.DictField):
    child = serializers.DictField(child=serializers.CharField(allow_blank=True))


@extend_schema_field(
    {
        "type": "object",
        "nullable": True,
        "properties": {"id": {"type": "string"}, "ver": {"type": "integer"}},
        "required": ["id", "ver"],
    }
)
class StyleChoiceField(serializers.JSONField):
    def to_internal_value(self, data):
        try:
            choice = read_style_choice(data)
            check_style(choice["id"], choice["ver"])
        except (SceneError, Missing) as e:
            raise ValidationError(str(e)) from None
        return choice


def _check_sign(scene, project: Project) -> None:
    if scene.sign and not Sign.objects.filter(uid=scene.sign, city=project.city_id).exists():
        raise ValidationError({"scene": f"There is no sign {scene.sign} in this city. Choose the sign again."})


def _parts(scene) -> list[str]:
    try:
        return parts_used(scene)
    except SceneError as e:
        raise ValidationError({"scene": str(e)}) from None


class CanvasCardSerializer(serializers.ModelSerializer):
    saved_by = serializers.CharField(source="saved_by.name")
    scene = SceneField()

    class Meta:
        model = Canvas
        fields = ["uid", "name", "version", "scene", "saved_by", "saved_at"]


class ProjectSerializer(serializers.ModelSerializer):
    canvas_count = serializers.IntegerField(read_only=True)
    created_by = serializers.CharField(source="created_by.name", read_only=True)

    class Meta:
        model = Project
        fields = ["uid", "name", "city", "canvas_count", "created_by", "created_at"]
        read_only_fields = ["uid", "created_at"]


class ProjectDetailSerializer(ProjectSerializer):
    colors = serializers.DictField(child=serializers.CharField())
    languages = LanguagesField()
    words = WordsSerializer()
    style = StyleChoiceField()
    canvases = CanvasCardSerializer(many=True, source="kept")

    class Meta(ProjectSerializer.Meta):
        fields = [*ProjectSerializer.Meta.fields, "colors", "languages", "words", "style", "canvases"]


class ProjectChangeSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120, required=False)
    colors = ColoursField(required=False, help_text="Only the colours that change. null goes back to the style.")
    languages = LanguagesField(required=False, help_text="All languages of the project, in their order.")
    words = WordsField(required=False, help_text="Only the words that change. null goes back to the register.")
    style = StyleChoiceField(required=False, allow_null=True, help_text="For new canvases. null means Light.")


class CanvasWordsSerializer(serializers.Serializer):
    uid = serializers.CharField()
    name = serializers.CharField()
    words = serializers.DictField(child=serializers.CharField(), help_text="What this canvas says instead.")


class WordRowSerializer(serializers.Serializer):
    """One name or word, with everything that is known about it in each language."""

    kind = serializers.ChoiceField(["word", "type", "place", "street", "text"])
    keys = serializers.ListField(child=serializers.CharField())
    label = serializers.CharField()
    note = serializers.CharField(allow_blank=True)
    names = serializers.DictField(child=serializers.CharField(), help_text="What the register says.")
    unapproved = serializers.ListField(child=serializers.CharField())
    changed = serializers.DictField(child=serializers.CharField(), help_text="What this project says instead.")
    waiting = serializers.DictField(child=serializers.CharField(), help_text="Proposed for everyone.")
    canvases = CanvasWordsSerializer(many=True)


class NewCanvasSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    scene = SceneField()


class CanvasProjectSerializer(serializers.ModelSerializer):
    colors = serializers.DictField(child=serializers.CharField())
    languages = LanguagesField()
    words = WordsSerializer()
    style = StyleChoiceField()
    canvases = serializers.SerializerMethodField()

    class Meta:
        model = Project
        fields = ["uid", "name", "city", "colors", "languages", "words", "style", "canvases"]

    @extend_schema_field({"type": "array", "items": {"$ref": "#/components/schemas/CanvasLink"}})
    def get_canvases(self, project):
        return CanvasLinkSerializer(project.canvases.filter(removed_at=None), many=True).data


class CanvasLinkSerializer(serializers.ModelSerializer):
    project = serializers.CharField(source="project.name")

    class Meta:
        model = Canvas
        fields = ["uid", "name", "project"]


class CanvasSerializer(serializers.ModelSerializer):
    project = CanvasProjectSerializer()
    saved_by = serializers.CharField(source="saved_by.name")
    scene = SceneField()

    class Meta:
        model = Canvas
        fields = ["uid", "name", "project", "format", "scene", "version", "saved_by", "saved_at"]


class LockRequestSerializer(serializers.Serializer):
    token = serializers.CharField(required=False, allow_blank=True, max_length=40)
    take_over = serializers.BooleanField(default=False, help_text="Take it from your own other window.")


class LockSerializer(serializers.Serializer):
    token = serializers.CharField(allow_blank=True, help_text="Empty when someone else is editing.")
    version = serializers.IntegerField()
    held_by = serializers.CharField(allow_null=True, help_text="Who else is editing.")
    mine = serializers.BooleanField(help_text="The other editor is you, in another window.")


class SaveSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=40)
    version = serializers.IntegerField(help_text="The version these changes started from.")
    name = serializers.CharField(max_length=120)
    scene = SceneField()
    separate = serializers.BooleanField(default=False, help_text="Keep the last version as its own entry.")


class SavedSerializer(serializers.Serializer):
    version = serializers.IntegerField()
    saved_at = serializers.DateTimeField()


class VersionSerializer(serializers.ModelSerializer):
    saved_by = serializers.CharField(source="saved_by.name")

    class Meta:
        model = CanvasVersion
        fields = ["number", "name", "saved_by", "saved_at"]


class VersionSceneSerializer(VersionSerializer):
    scene = SceneField()

    class Meta(VersionSerializer.Meta):
        fields = [*VersionSerializer.Meta.fields, "format", "scene"]


class CheckSerializer(serializers.Serializer):
    level = serializers.ChoiceField(["stop", "advice"])
    text = serializers.CharField()


class ProofSerializer(serializers.ModelSerializer):
    made_by = serializers.CharField(source="made_by.name")
    checks = CheckSerializer(many=True)
    warnings = serializers.ListField(child=serializers.CharField())

    class Meta:
        model = Proof
        fields = ["id", "number", "name", "status", "step", "message", "checks", "warnings", "made_by", "made_at"]

    def to_representation(self, proof):
        if proof.status in Proof.UNFINISHED and proof.made_at < timezone.now() - PROOF_LOST:
            proof.status, proof.message = Proof.Status.FAILED, "Making these files was interrupted. Try again."
        return super().to_representation(proof)


class ProjectViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    queryset = Project.objects.select_related("created_by")
    permission_classes = [EditorsWrite]
    lookup_field = "uid"
    serializer_class = ProjectDetailSerializer

    def get_queryset(self):
        projects = (
            super()
            .get_queryset()
            .annotate(canvas_count=Count("canvases", filter=Q(canvases__removed_at=None)))
            .order_by("-id")
        )
        if self.action == "list":
            return projects
        kept = Canvas.objects.filter(removed_at=None).select_related("saved_by")
        return projects.prefetch_related(Prefetch("canvases", kept, to_attr="kept"))

    def get_serializer_class(self):
        return ProjectSerializer if self.action == "list" else super().get_serializer_class()

    @extend_schema(request=ProjectSerializer, responses={201: ProjectSerializer})
    def create(self, request):
        data = ProjectSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            city = data.validated_data["city"]
            project = data.save(
                uid=new_ids(city.code, "J", 1)[0], created_by=request.user, languages=start_languages(city.languages)
            )
            log(request.user, "added project", project)
        return Response(ProjectSerializer(project).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=ProjectChangeSerializer, responses=ProjectSerializer)
    def partial_update(self, request, uid=None):
        data = ProjectChangeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            project = get_object_or_404(Project.objects.select_for_update(), uid=uid)
            wanted = data.validated_data

            def now():
                return {"name": project.name, "colors": {**project.colors}, "languages": project.languages,
                        "words": {k: {**v} for k, v in project.words.items()}, "style": project.style}  # fmt: skip

            before = now()
            project.name = wanted.get("name", project.name)
            project.style = wanted.get("style", project.style)
            project.languages = wanted.get("languages", project.languages)
            # Only the named colours and words change, so that two people can each change one.
            for key, value in wanted.get("colors", {}).items():
                project.colors.pop(key, None)
                if value:
                    project.colors[key] = value
            change_words(project.words, wanted.get("words", {}))
            if len(project.words) > MOST_WORDS:
                raise ValidationError({"words": f"A project can change up to {MOST_WORDS:,} names."})
            project.save()
            if before != now():
                log(request.user, "changed project", project, before)
        return Response(ProjectSerializer(project).data)

    @extend_schema(request=NewCanvasSerializer, responses={201: CanvasLinkSerializer})
    @action(detail=True, methods=["post"])
    def canvases(self, request, uid=None):
        data = NewCanvasSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        project = get_object_or_404(Project, uid=uid)
        scene = data.validated_data["scene"]
        _check_sign(scene, project)
        with transaction.atomic():
            canvas = Canvas.objects.create(
                uid=new_ids(project.city_id, "M", 1)[0], project=project, name=data.validated_data["name"],
                format=FORMAT, scene=scene.model_dump(exclude_none=True), uses=records_used(project.city, scene),
                parts=_parts(scene), saved_by=request.user,
            )  # fmt: skip
            _keep_version(canvas, separate=True)
            log(request.user, "added canvas", canvas)
        return Response(CanvasLinkSerializer(canvas).data, status=status.HTTP_201_CREATED)

    @extend_schema(responses=WordRowSerializer(many=True))
    @action(detail=True, pagination_class=None)
    def words(self, request, uid=None):
        """Every word on the signs of the project, in all languages."""
        return Response(WordRowSerializer(project_words(get_object_or_404(Project, uid=uid)), many=True).data)


def _keep_version(canvas: Canvas, separate: bool) -> None:
    last = canvas.versions.first()
    fresh = last and last.saved_by_id == canvas.saved_by_id and last.started_at > canvas.saved_at - ONE_VERSION
    if last is None or separate or not fresh:
        last = CanvasVersion(canvas=canvas, started_at=canvas.saved_at)
    last.number, last.name, last.format, last.scene = canvas.version, canvas.name, canvas.format, canvas.scene
    last.saved_by, last.saved_at = canvas.saved_by, canvas.saved_at
    last.save()


def start_languages(codes: list[str]) -> dict:
    """The same as startLanguages in packages/engine/src/languages.ts."""
    return {"list": [{"code": c, **({"size": 0.85} if i else {})} for i, c in enumerate(codes)], "streets": 2}


def change_words(words: dict, changes: dict) -> None:
    for key, names in changes.items():
        now = {} if names is None else {**words.get(key, {}), **names}
        words.pop(key, None)
        if kept := {code: text for code, text in now.items() if text is not None}:
            words[key] = kept


class CanvasViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    queryset = Canvas.objects.filter(removed_at=None).select_related("project__city", "saved_by")
    permission_classes = [EditorsWrite]
    lookup_field = "uid"
    serializer_class = CanvasSerializer

    def get_queryset(self):
        canvases = super().get_queryset()
        if self.action == "list" and (uid := self.request.query_params.get("uses")):
            canvases = canvases.filter(uses__contains=[uid])
        return canvases

    def get_serializer_class(self):
        return CanvasLinkSerializer if self.action == "list" else super().get_serializer_class()

    def _for_change(self, uid) -> Canvas:
        return get_object_or_404(Canvas.objects.select_for_update().filter(removed_at=None), uid=uid)

    @extend_schema(parameters=[OpenApiParameter("uses", OpenApiTypes.STR, description="A permanent ID on the map")])
    def list(self, request, *args, **kwargs):
        return super().list(request, *args, **kwargs)

    @extend_schema(request=LockRequestSerializer, responses=LockSerializer)
    @action(detail=True, methods=["post"])
    def lock(self, request, uid=None):
        """Starts editing, or keeps the lock while the editor stays open."""
        data = LockRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            canvas = self._for_change(uid)
            token = data.validated_data.get("token")
            ours = bool(token) and token == canvas.lock_token
            mine = canvas.lock_by_id == request.user.pk
            if canvas.locked and not ours and not (mine and data.validated_data["take_over"]):
                answer = {"token": "", "version": canvas.version, "held_by": canvas.lock_by.name, "mine": mine}
                return Response(answer)
            if not ours:
                canvas.lock_token = token_urlsafe(24)
                canvas.lock_by = request.user
            canvas.lock_until = timezone.now() + LOCK_TIME
            canvas.save(update_fields=["lock_token", "lock_by", "lock_until"])
        return Response({"token": canvas.lock_token, "version": canvas.version, "held_by": None, "mine": True})

    @extend_schema(request=LockRequestSerializer, responses={204: None})
    @action(detail=True, methods=["post"])
    def unlock(self, request, uid=None):
        token = str(request.data.get("token") or "")
        if token:
            Canvas.objects.filter(uid=uid, lock_token=token).update(lock_token="", lock_by=None, lock_until=None)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(request=SaveSerializer, responses=SavedSerializer)
    def update(self, request, uid=None):
        data = SaveSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        wanted = data.validated_data
        scene = wanted["scene"]
        content = scene.model_dump(exclude_none=True)
        with transaction.atomic():
            canvas = self._for_change(uid)
            ours = canvas.lock_token == wanted["token"] and canvas.lock_by_id == request.user.pk
            same = canvas.scene == content and canvas.name == wanted["name"]
            # The first answer may have been lost on the way, so the same save may come twice.
            if not (ours and same and canvas.version == wanted["version"] + 1):
                if canvas.version != wanted["version"]:
                    raise Conflict("A newer version of this canvas was saved elsewhere. Nothing was overwritten.")
                if not ours:
                    raise Conflict("Someone else has started editing this canvas. Nothing was overwritten.")
                if what_it_shows(scene) != what_it_shows(read_scene(canvas.scene)):
                    canvas.uses = records_used(canvas.project.city, scene)
                _check_sign(scene, canvas.project)
                canvas.name, canvas.scene, canvas.format = wanted["name"], content, FORMAT
                canvas.parts = _parts(scene)
                canvas.version += 1
                canvas.saved_by, canvas.saved_at = request.user, timezone.now()
                _keep_version(canvas, wanted["separate"])
            canvas.lock_until = timezone.now() + LOCK_TIME
            canvas.save()
        return Response({"version": canvas.version, "saved_at": canvas.saved_at})

    @extend_schema(responses={204: None})
    def destroy(self, request, uid=None):
        """Takes a canvas out of its project. An admin can bring it back."""
        with transaction.atomic():
            canvas = self._for_change(uid)
            if canvas.locked and canvas.lock_by_id != request.user.pk:
                raise Conflict(f"{canvas.lock_by.name} is editing this canvas. Try again when they have closed it.")
            canvas.removed_at = timezone.now()
            canvas.lock_token = ""
            canvas.save()
            log(request.user, "removed canvas", canvas)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(responses=VersionSerializer(many=True), filters=False)
    @action(detail=True, pagination_class=None)
    def versions(self, request, uid=None):
        entries = self.get_object().versions.select_related("saved_by").defer("scene")[:200]
        return Response(VersionSerializer(entries, many=True).data)

    @extend_schema(
        responses=VersionSceneSerializer,
        parameters=[OpenApiParameter("number", OpenApiTypes.INT, OpenApiParameter.PATH)],
    )
    @action(detail=True, url_path=r"versions/(?P<number>\d+)", url_name="version", pagination_class=None)
    def version(self, request, uid=None, number=None):
        entry = get_object_or_404(self.get_object().versions.select_related("saved_by"), number=int(number))
        return Response(VersionSceneSerializer(entry).data)

    @extend_schema(methods=["GET"], responses=ProofSerializer(many=True), filters=False)
    @extend_schema(methods=["POST"], request=None, responses={201: ProofSerializer})
    @action(detail=True, methods=["get", "post"], pagination_class=None)
    def proofs(self, request, uid=None):
        """The print files that were made, newest first. POST makes new ones of the canvas as it was last saved."""
        canvas = self.get_object()
        if request.method == "GET":
            return Response(ProofSerializer(canvas.proofs.select_related("made_by").defer("scene"), many=True).data)
        with transaction.atomic():
            canvas = self._for_change(uid)
            busy = canvas.proofs.filter(
                status__in=Proof.UNFINISHED,
                made_at__gt=timezone.now() - PROOF_LOST,
            ).first()
            if busy and busy.number == canvas.version:
                return Response(ProofSerializer(busy).data, status=status.HTTP_201_CREATED)
            proof = canvas.proofs.create(
                number=canvas.version, name=canvas.name, scene=canvas.scene, made_by=request.user
            )
            log(request.user, "made proof", canvas)
            transaction.on_commit(lambda: make_proof.defer(proof_id=proof.pk))
        return Response(ProofSerializer(proof).data, status=status.HTTP_201_CREATED)

    @extend_schema(
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, (200, "image/svg+xml"): OpenApiTypes.BINARY},
        parameters=[
            OpenApiParameter("proof", OpenApiTypes.INT, OpenApiParameter.PATH),
            OpenApiParameter("kind", OpenApiTypes.STR, OpenApiParameter.PATH, enum=["pdf", "svg"]),
        ],
    )
    @action(detail=True, url_path=r"proofs/(?P<proof>\d+)/(?P<kind>pdf|svg)", pagination_class=None)
    def proof_file(self, request, uid=None, proof=None, kind=None):
        canvas = self.get_object()
        made = get_object_or_404(canvas.proofs, pk=int(proof), status=Proof.Status.READY)
        response = FileResponse(
            getattr(made, kind).open(), as_attachment=True, filename=f"{canvas.uid}-version-{made.number}.{kind}",
            content_type="application/pdf" if kind == "pdf" else "image/svg+xml",
        )  # fmt: skip
        # A drawing could carry a script if it were opened in the browser.
        response["Content-Security-Policy"] = "default-src 'none'; sandbox"
        response["X-Content-Type-Options"] = "nosniff"
        return response


def _line() -> serializers.ListField:
    point = serializers.ListField(child=serializers.FloatField(), min_length=2, max_length=2)
    return serializers.ListField(child=point)


def _names() -> serializers.DictField:
    return serializers.DictField(child=serializers.CharField(), help_text="By language.")


class MapStreetSerializer(serializers.Serializer):
    id = serializers.CharField()
    lvl = serializers.IntegerField()
    names = _names()
    pts = _line()


class MapParkSerializer(serializers.Serializer):
    id = serializers.CharField()
    rings = serializers.ListField(child=_line())


class MapPlaceSerializer(serializers.Serializer):
    id = serializers.CharField()
    type = serializers.CharField()
    names = _names()
    x = serializers.FloatField()
    y = serializers.FloatField()


class MapTypeSerializer(serializers.Serializer):
    code = serializers.CharField()
    names = _names()


class MapDataSerializer(serializers.Serializer):
    streets = MapStreetSerializer(many=True)
    buildings = serializers.ListField(child=_line())
    parks = MapParkSerializer(many=True)
    waterLines = serializers.ListField(child=_line())  # noqa: N815
    waterAreas = serializers.ListField(child=_line())  # noqa: N815
    metroLines = serializers.ListField(child=_line())  # noqa: N815
    places = MapPlaceSerializer(many=True)
    types = MapTypeSerializer(many=True, help_text="What each location type is called in the key.")
    named = serializers.DictField(child=_names(), help_text="The names that were asked for with `ids`.")
    words = MapTypeSerializer(many=True, help_text="The fixed words, such as You are here.")
    unapproved = serializers.DictField(
        child=serializers.ListField(child=serializers.CharField()),
        help_text="The keys of names that nobody has approved yet, by language.",
    )
    unlicensed = serializers.ListField(child=serializers.CharField(), help_text="Sources without a licence.")
    credits = serializers.ListField(child=serializers.CharField())
    data_date = serializers.DateField(allow_null=True)


class MapWaitingSerializer(serializers.Serializer):
    status = serializers.ChoiceField(["waiting"])


class FillFailed(APIException):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE


def _fill(city: City, box: tuple, layers: set[str], ids: list[str], stamped: str) -> MapFill:
    """The answer to this question, or the background job that is working on it."""
    key = hashlib.sha256(repr((city.pk, box, sorted(layers), ids, stamped)).encode()).hexdigest()
    now = timezone.now()
    with transaction.atomic():
        fill, new = MapFill.objects.get_or_create(
            key=key, defaults={"city": city, "box": list(box), "layers": sorted(layers), "ids": ids, "asked_at": now}
        )
        if not new and fill.status == MapFill.Status.WAITING:
            lost = MapFill.objects.filter(pk=fill.pk, asked_at__lt=now - FILL_LOST)
            new = bool(lost.update(asked_at=now))
        if new:
            transaction.on_commit(lambda: fill_map.defer(fill_id=fill.pk))
    return fill


MOST_NAMED = 500


class MapDataView(APIView):
    """What lies in an area. A background job collects it, so the first answers may only say that it is waiting."""

    @extend_schema(
        responses={200: MapDataSerializer, 202: MapWaitingSerializer},
        parameters=[
            OpenApiParameter("city", OpenApiTypes.STR, required=True),
            OpenApiParameter("box", OpenApiTypes.STR, description="west,south,east,north in metres"),
            OpenApiParameter("layers", OpenApiTypes.STR, description="Such as streets,parks,places"),
            OpenApiParameter("ids", OpenApiTypes.STR, description="In place of a box: places whose names are needed"),
        ],
    )
    def get(self, request):
        query = request.query_params
        city = get_object_or_404(City, code=query.get("city", ""))
        ids = query.get("ids")
        box = () if ids is not None else self._box(query.get("box", ""))
        layers = set() if ids is not None else set(query.get("layers", "").split(",")) & {*BASE_LAYERS, "places"}
        ids = sorted({i for i in (ids or "").split(",") if i})
        if len(ids) > MOST_NAMED or any(len(i) > 16 for i in ids):
            raise ValidationError({"ids": f"Ask for up to {MOST_NAMED} places by their ID."})

        # The browser keeps the answer, and asks each time whether the register has changed since.
        tag = f'W/"{stamp(city)}"'
        if request.headers.get("If-None-Match") == tag:
            response = Response(status=status.HTTP_304_NOT_MODIFIED)
        else:
            fill = _fill(city, box, layers, ids, tag)
            if fill.status == MapFill.Status.TOO_MUCH:
                raise ValidationError([fill.message])
            if fill.status == MapFill.Status.FAILED:
                fill.delete()  # The next question starts again.
                raise FillFailed(fill.message)
            if fill.status == MapFill.Status.WAITING:
                response = Response({"status": "waiting"}, status=status.HTTP_202_ACCEPTED)
                patch_cache_control(response, no_store=True)
                return response
            response = HttpResponse(zlib.decompress(fill.data), content_type="application/json")
        response["ETag"] = tag
        patch_cache_control(response, private=True, no_cache=True)
        return response

    def _box(self, text: str) -> tuple[float, float, float, float]:
        try:
            west, south, east, north = (float(v) for v in text.split(","))
        except ValueError:
            raise ValidationError({"box": "Give west, south, east and north in metres."}) from None
        if not all(map(math.isfinite, (west, south, east, north))) or not (west < east and south < north):
            raise ValidationError({"box": "Give west, south, east and north in metres."})
        if max(east - west, north - south) > WIDEST:
            raise ValidationError(["This map frame covers too much ground. Choose a larger map scale."])
        return west, south, east, north
