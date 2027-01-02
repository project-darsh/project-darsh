from __future__ import annotations

from collections import Counter

from django.core.files.base import ContentFile
from django.db import IntegrityError, transaction
from django.http import HttpResponse
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_field
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from darsh.errors import Conflict
from maps.models import Canvas
from people.models import log
from people.permissions import EditorsWrite
from register.models import new_ids

from . import google
from .fontfiles import MOST_BYTES, BadFont, check
from .models import CODE, Font, Pack, PackItem, PackVersion, Style, StyleVersion
from .rules import failures, read_rules, reasons
from .uploads import MOST_ITEMS, NewItem, Opened, open_files
from .use import BUILT_IN_FONTS, Missing, check_fonts, check_items, item_ids, rules_parts, styles_wanted

ONE_YEAR = 365 * 24 * 3600


def uses() -> Counter:
    """How many canvases use each style and item."""
    lists = Canvas.objects.filter(removed_at=None).values_list("parts", flat=True)
    return Counter(part for parts in lists for part in parts)


def keep(response):
    """Nothing behind these addresses ever changes, so the browser asks once."""
    response["Cache-Control"] = f"private, max-age={ONE_YEAR}, immutable"
    response["Content-Security-Policy"] = "default-src 'none'"
    response["X-Content-Type-Options"] = "nosniff"
    return response


def retired_filter(request, queryset):
    """Admins can ask for what was retired too."""
    if request.user.is_staff and request.query_params.get("retired") == "1":
        return queryset
    return queryset.filter(retired_at=None)


class RetireSerializer(serializers.Serializer):
    retired = serializers.BooleanField()


class Retiring:
    """An admin takes something out of the lists, or puts it back."""

    @extend_schema(request=RetireSerializer, responses={204: None})
    @action(detail=True, methods=["post"])
    def retire(self, request, uid=None):
        data = RetireSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        if not request.user.is_staff:
            raise PermissionDenied("Only an admin can do this.")
        found = get_object_or_404(self.queryset.model, uid=uid)
        gone = data.validated_data["retired"]
        found.retired_at = timezone.now() if gone else None
        found.save()
        log(request.user, "retired" if gone else "brought back", found)
        return Response(status=status.HTTP_204_NO_CONTENT)


RETIRED = OpenApiParameter("retired", OpenApiTypes.INT, description="1 lists what was retired too. Admins only.")


# Styles


@extend_schema_field({"type": "object", "additionalProperties": True})
class RulesField(serializers.JSONField):
    def to_internal_value(self, data):
        try:
            return read_rules(data)
        except ValueError as e:
            raise ValidationError(str(e)) from None


class StyleVersionSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="style.uid")
    rules = RulesField()
    saved_by = serializers.CharField(source="saved_by.name")
    shared = serializers.SerializerMethodField()

    class Meta:
        model = StyleVersion
        fields = ["id", "number", "name", "note", "rules", "shared", "saved_by", "saved_at"]

    def get_shared(self, version) -> bool:
        return version.shared_at is not None


class StyleSerializer(serializers.Serializer):
    uid = serializers.CharField()
    made_by = serializers.CharField(source="added_by.name")
    may_change = serializers.BooleanField()
    retired = serializers.BooleanField()
    uses = serializers.IntegerField(help_text="How many canvases use it.")
    shared = StyleVersionSerializer(allow_null=True, help_text="What everyone can use.")
    draft = StyleVersionSerializer(allow_null=True, help_text="Your own changes that are not shared yet.")


class SaveStyleSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=60)
    note = serializers.CharField(max_length=200, allow_blank=True, default="")
    rules = RulesField()
    share = serializers.BooleanField(default=False)


class StyleViewSet(Retiring, viewsets.GenericViewSet):
    queryset = Style.objects.select_related("added_by").prefetch_related("versions__saved_by")
    permission_classes = [EditorsWrite]
    serializer_class = StyleSerializer
    lookup_field = "uid"
    pagination_class = None

    def _answer(self, style: Style, used: Counter) -> dict | None:
        """None when this person may not know about it: the drafts of other people are private."""
        user = self.request.user
        versions = list(style.versions.all())
        shared = next((v for v in versions if v.shared_at), None)
        draft = next((v for v in versions if not v.shared_at and v.saved_by_id == user.pk), None)
        if not shared and not draft:
            return None
        for version in versions:
            version.style = style
        return StyleSerializer(
            {
                "uid": style.uid, "added_by": style.added_by, "may_change": style.may_change(user),
                "retired": bool(style.retired_at), "uses": used[style.uid], "shared": shared, "draft": draft,
            }
        ).data  # fmt: skip

    @extend_schema(responses=StyleSerializer(many=True), parameters=[RETIRED])
    def list(self, request):
        used = uses()
        answers = [self._answer(s, used) for s in retired_filter(request, self.get_queryset())]
        return Response([a for a in answers if a])

    @extend_schema(responses=StyleSerializer)
    def retrieve(self, request, uid=None):
        return self._one(get_object_or_404(self.get_queryset(), uid=uid))

    def _one(self, style, code=status.HTTP_200_OK):
        answer = self._answer(self.get_queryset().get(pk=style.pk), uses())
        if not answer:
            raise PermissionDenied("This style is someone else's draft.")
        return Response(answer, status=code)

    @extend_schema(request=SaveStyleSerializer, responses={201: StyleSerializer})
    def create(self, request):
        wanted = self._wanted(request)
        with transaction.atomic():
            style = Style.objects.create(uid=new_ids(CODE, "T", 1)[0], added_by=request.user)
            self._save(style, wanted)
        return self._one(style, status.HTTP_201_CREATED)

    @extend_schema(request=SaveStyleSerializer, responses=StyleSerializer)
    def update(self, request, uid=None):
        """Saves a draft, or shares a new version. Versions that were shared stay as they are."""
        wanted = self._wanted(request)
        with transaction.atomic():
            style = get_object_or_404(Style.objects.select_for_update(), uid=uid)
            if not style.may_change(request.user):
                raise PermissionDenied("Only its maker or an admin can change this style. Save a copy instead.")
            self._save(style, wanted)
        return self._one(style)

    def _wanted(self, request) -> dict:
        data = SaveStyleSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        wanted = data.validated_data
        rules = wanted["rules"].model_dump(exclude_none=True)
        items, fonts = rules_parts(rules)
        try:
            check_items(items)
            check_fonts(fonts)
        except Missing as e:
            raise ValidationError({"rules": str(e)}) from None
        if wanted["share"] and (failed := failures(rules["colors"])):
            raise ValidationError({"rules": reasons(failed)})
        return {**wanted, "rules": rules}

    def _save(self, style: Style, wanted: dict) -> None:
        user = self.request.user
        last = style.versions.select_related("saved_by").first()
        if last is None or last.shared_at:
            last = StyleVersion(style=style, number=last.number + 1 if last else 1)
        elif last.saved_by_id != user.pk:
            raise Conflict(f"{last.saved_by.name} has an unfinished draft of this style. Ask them, or save a copy.")
        last.name, last.note, last.rules = wanted["name"], wanted["note"], wanted["rules"]
        last.saved_by = user
        last.shared_at = timezone.now() if wanted["share"] else None
        last.save()
        if wanted["share"]:
            log(user, "shared style", f"{last} ({style.uid})")


# Packs


class ItemSerializer(serializers.Serializer):
    id = serializers.CharField(source="code")
    name = serializers.CharField()
    vb = serializers.ListField(source="view_box", child=serializers.FloatField(), min_length=4, max_length=4)
    svg = serializers.SerializerMethodField()
    one_colour = serializers.BooleanField()
    png = serializers.SerializerMethodField(help_text="It is a picture made of dots, sharp up to a certain size.")

    def get_png(self, item) -> bool:
        return not item.svg

    def get_svg(self, item) -> str:
        if item.svg:
            return item.svg
        w, h = item.view_box[2:]
        return f'<image href="/api/pictures/{item.pk}" width="{w:g}" height="{h:g}"/>'


class PackSerializer(serializers.Serializer):
    uid = serializers.CharField()
    name = serializers.CharField()
    owner = serializers.CharField()
    source = serializers.CharField()
    licence = serializers.CharField()
    added_by = serializers.CharField(source="added_by.name")
    may_change = serializers.BooleanField()
    retired = serializers.BooleanField()
    version = serializers.IntegerField()
    uses = serializers.IntegerField(help_text="How many canvases use one of its items.")
    items = ItemSerializer(many=True)


class RefusedSerializer(serializers.Serializer):
    file = serializers.CharField()
    reason = serializers.CharField()


class CheckedItemSerializer(serializers.Serializer):
    name = serializers.CharField()
    notes = serializers.ListField(child=serializers.CharField())


class CheckedPackSerializer(serializers.Serializer):
    items = CheckedItemSerializer(many=True)
    refused = RefusedSerializer(many=True)


class PackDetailsSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    owner = serializers.CharField(max_length=120)
    source = serializers.CharField(max_length=200, allow_blank=True, default="")
    licence = serializers.CharField(max_length=120, allow_blank=True, default="")


class FilesSerializer(serializers.Serializer):
    files = serializers.ListField(child=serializers.FileField(), max_length=MOST_ITEMS, allow_empty=False)


class NewPackSerializer(PackDetailsSerializer, FilesSerializer):
    pass


class ItemsSerializer(serializers.Serializer):
    remove = serializers.ListField(child=serializers.CharField(), max_length=MOST_ITEMS)


class PackViewSet(Retiring, viewsets.GenericViewSet):
    queryset = Pack.objects.select_related("added_by").prefetch_related("versions").order_by("name", "id")
    permission_classes = [EditorsWrite]
    parser_classes = [MultiPartParser, JSONParser]
    serializer_class = PackSerializer
    lookup_field = "uid"
    pagination_class = None

    def _answers(self, packs) -> list[dict]:
        packs, used = list(packs), uses()
        newest = {p.pk: p.versions.all()[0] for p in packs}
        items = PackItem.objects.in_bulk([i for v in newest.values() for i in v.items])
        # A canvas with an older item of the pack uses the pack too, and one canvas counts once.
        owner = dict(PackItem.objects.filter(pk__in=item_ids(used)).values_list("pk", "pack_id"))
        canvases = Counter()
        for parts in Canvas.objects.filter(removed_at=None).values_list("parts", flat=True):
            canvases.update({owner[i] for i in item_ids(parts) if i in owner})
        for pack in packs:
            version = newest[pack.pk]
            pack.version = version.number
            pack.shown = [items[i] for i in version.items if i in items]
        return [
            PackSerializer(
                {
                    **{k: getattr(p, k) for k in ("uid", "name", "owner", "source", "licence", "added_by", "version")},
                    "may_change": p.may_change(self.request.user), "retired": bool(p.retired_at),
                    "uses": canvases[p.pk], "items": p.shown,
                }
            ).data
            for p in packs
        ]  # fmt: skip

    def _one(self, pack, code=status.HTTP_200_OK):
        return Response(self._answers(self.get_queryset().filter(pk=pack.pk))[0], status=code)

    def _open(self, request) -> Opened:
        data = FilesSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        return open_files((f.name or "", f.read()) for f in data.validated_data["files"])

    def _items(self, request) -> list[NewItem]:
        opened = self._open(request)
        if not opened.items:
            reason = opened.refused[0]["reason"] if opened.refused else "There is no SVG or PNG file in it."
            raise ValidationError({"files": reason})
        return opened.items

    def _for_change(self, request, uid) -> Pack:
        pack = get_object_or_404(Pack.objects.select_for_update(), uid=uid)
        if not pack.may_change(request.user):
            raise PermissionDenied("Only the person who added this pack or an admin can change it.")
        return pack

    @extend_schema(responses=PackSerializer(many=True), parameters=[RETIRED])
    def list(self, request):
        return Response(self._answers(retired_filter(request, self.get_queryset())))

    @extend_schema(request=FilesSerializer, responses=CheckedPackSerializer)
    @action(detail=False, methods=["post"])
    def check(self, request):
        """Opens the files and says what would be kept. Nothing is stored."""
        opened = self._open(request)
        return Response(CheckedPackSerializer(opened).data)

    @extend_schema(request=NewPackSerializer, responses={201: PackSerializer})
    def create(self, request):
        details = PackDetailsSerializer(data=request.data)
        details.is_valid(raise_exception=True)
        items = self._items(request)
        with transaction.atomic():
            pack = Pack.objects.create(uid=new_ids(CODE, "E", 1)[0], added_by=request.user, **details.validated_data)
            self._version(pack, self._store(pack, items))
            log(request.user, "added pack", f"{pack.name} ({pack.uid})")
        return self._one(pack, status.HTTP_201_CREATED)

    @extend_schema(request=PackDetailsSerializer(partial=True), responses=PackSerializer)
    def partial_update(self, request, uid=None):
        data = PackDetailsSerializer(data=request.data, partial=True)
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            pack = self._for_change(request, uid)
            before = {k: getattr(pack, k) for k in ("name", "owner", "source", "licence")}
            for key, value in data.validated_data.items():
                setattr(pack, key, value)
            pack.save()
            log(request.user, "changed pack", f"{pack.name} ({pack.uid})", before)
        return self._one(pack)

    @extend_schema(request=FilesSerializer, responses=PackSerializer)
    @action(detail=True, methods=["post"])
    def versions(self, request, uid=None):
        """Adds files to a pack. A file with the name of an item takes its place."""
        items = self._items(request)
        with transaction.atomic():
            pack = self._for_change(request, uid)
            old = self._newest(pack)
            new = {i.name.casefold(): i for i in self._store(pack, items, old)}
            kept = [new.pop(i.name.casefold(), i) for i in old]
            self._version(pack, [*kept, *new.values()])
            log(request.user, "added pack version", f"{pack.name} ({pack.uid})")
        return self._one(pack)

    @extend_schema(request=ItemsSerializer, responses=PackSerializer)
    @action(detail=True, methods=["post"], url_path="remove-items")
    def remove_items(self, request, uid=None):
        """Takes items out of the newest version. They stay on the canvases that use them."""
        data = ItemsSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            pack = self._for_change(request, uid)
            left = [i for i in self._newest(pack) if i.code not in data.validated_data["remove"]]
            if not left:
                raise ValidationError(["A pack needs at least one item. Ask an admin to retire the whole pack."])
            self._version(pack, left)
            log(request.user, "removed pack items", f"{pack.name} ({pack.uid})")
        return self._one(pack)

    def _newest(self, pack: Pack) -> list[PackItem]:
        ids = pack.versions.first().items
        found = PackItem.objects.in_bulk(ids)
        return [found[i] for i in ids]

    def _store(self, pack: Pack, items: list[NewItem], old: list[PackItem] = ()) -> list[PackItem]:
        before = {i.name.casefold(): i for i in old}
        stored = []
        for new in items:
            same = before.get(new.name.casefold())
            if same and new.svg and same.svg == new.svg and same.view_box == new.view_box:
                stored.append(same)
                continue
            item = PackItem(
                pack=pack, name=same.name if same else new.name, view_box=new.view_box, svg=new.svg,
                one_colour=new.one_colour,
            )  # fmt: skip
            if new.png:
                item.picture.save("picture.png", ContentFile(new.png), save=False)
            item.save()
            stored.append(item)
        return stored

    def _version(self, pack: Pack, items: list[PackItem]) -> None:
        if len(items) > MOST_ITEMS:
            raise ValidationError({"files": f"A pack can hold up to {MOST_ITEMS} items."})
        last = pack.versions.first()
        ids = [i.pk for i in items]
        if last is None or last.items != ids:
            number = last.number + 1 if last else 1
            PackVersion.objects.create(pack=pack, number=number, items=ids, made_by=self.request.user)


class PictureView(APIView):
    @extend_schema(responses={(200, "image/png"): OpenApiTypes.BINARY})
    def get(self, request, pk):
        item = get_object_or_404(PackItem.objects.exclude(picture=""), pk=pk)
        with item.picture.open() as file:
            return keep(HttpResponse(file.read(), content_type="image/png"))


# Fonts


class FontSerializer(serializers.ModelSerializer):
    added_by = serializers.CharField(source="added_by.name")
    retired = serializers.SerializerMethodField()
    has_bold = serializers.SerializerMethodField()
    scripts = serializers.ListField(child=serializers.CharField())

    class Meta:
        model = Font
        fields = ["uid", "family", "scripts", "from_google", "licence", "has_bold", "added_by", "retired"]

    def get_retired(self, font) -> bool:
        return bool(font.retired_at)

    def get_has_bold(self, font) -> bool:
        return bool(font.bold)


class GoogleFontSerializer(serializers.Serializer):
    family = serializers.CharField()
    scripts = serializers.ListField(child=serializers.CharField(), read_only=True)
    licence = serializers.CharField(read_only=True)


class NewFontSerializer(serializers.Serializer):
    regular = serializers.FileField()
    bold = serializers.FileField(required=False)
    licence = serializers.CharField(max_length=120)
    proof = serializers.FileField(help_text="The licence itself, or the letter that gives permission.")

    def validate(self, data):
        for key in ("regular", "bold"):
            if key in data and data[key].size > MOST_BYTES:
                raise ValidationError({key: "This font file is larger than 15 MB."})
        if data["proof"].size > 10 * 1024 * 1024:
            raise ValidationError({"proof": "This file is larger than 10 MB."})
        if not data["proof"].name.lower().endswith((".pdf", ".txt", ".png", ".jpg", ".jpeg")):
            raise ValidationError({"proof": "Use a PDF, a text file or a picture."})
        return data


class FontViewSet(Retiring, viewsets.GenericViewSet):
    queryset = Font.objects.select_related("added_by").order_by("family")
    permission_classes = [EditorsWrite]
    parser_classes = [MultiPartParser, JSONParser]
    serializer_class = FontSerializer
    lookup_field = "uid"
    pagination_class = None

    @extend_schema(responses=FontSerializer(many=True))
    def list(self, request):
        """Retired fonts are in the list too, because canvases may still use them."""
        return Response(FontSerializer(self.get_queryset(), many=True).data)

    def _add(self, regular: bytes, bold: bytes, licence: str, family: str = "", proof=None, text="") -> Response:
        try:
            checked = check(regular, bold)
        except BadFont as e:
            raise ValidationError({"regular": str(e)}) from None
        family = family or checked.family
        if not family or len(family) > 80 or not all(c.isascii() and (c.isalnum() or c in " -_") for c in family):
            raise ValidationError({"regular": "The name inside this font file cannot be used."})
        if family in BUILT_IN_FONTS or Font.objects.filter(family__iexact=family).exists():
            raise Conflict(f"{family} is in the library already.")
        font = Font(
            uid="", family=family, scripts=checked.scripts, from_google=not proof, licence=licence,
            licence_text=text or checked.licence, added_by=self.request.user,
        )  # fmt: skip
        try:
            with transaction.atomic():
                font.uid = new_ids(CODE, "F", 1)[0]
                font.regular.save(f"{font.uid}-regular.ttf", ContentFile(checked.regular), save=False)
                if checked.bold:
                    font.bold.save(f"{font.uid}-bold.ttf", ContentFile(checked.bold), save=False)
                if proof:
                    suffix = proof.name.rpartition(".")[2].lower()
                    font.proof.save(f"{font.uid}-licence.{suffix}", proof, save=False)
                font.save()
                log(self.request.user, "added font", f"{family} ({font.uid})")
        except IntegrityError:
            raise Conflict(f"{family} is in the library already.") from None
        return Response(FontSerializer(font).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=NewFontSerializer, responses={201: FontSerializer})
    def create(self, request):
        """Adds a font that is not on Google Fonts."""
        data = NewFontSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        files = data.validated_data
        bold = files["bold"].read() if "bold" in files else b""
        return self._add(files["regular"].read(), bold, files["licence"], proof=files["proof"])

    @extend_schema(
        methods=["GET"],
        responses=GoogleFontSerializer(many=True),
        parameters=[
            OpenApiParameter("search", OpenApiTypes.STR),
            OpenApiParameter("script", OpenApiTypes.STR, description="Such as latin, deva or taml"),
        ],
    )
    @extend_schema(methods=["POST"], request=GoogleFontSerializer, responses={201: FontSerializer})
    @action(detail=False, methods=["get", "post"])
    def google(self, request):
        """Searches the Google Fonts list, or copies one family to this server."""
        if request.method == "GET":
            words = request.query_params.get("search", "").lower().split()
            script = request.query_params.get("script", "")
            there = {f.lower() for f in Font.objects.values_list("family", flat=True)} | {
                f.lower() for f in BUILT_IN_FONTS
            }
            found = [
                f
                for f in google.families().values()
                if all(w in f["family"].lower() for w in words)
                and (not script or script in f["scripts"])
                and f["family"].lower() not in there
            ]
            return Response(GoogleFontSerializer(found[:30], many=True).data)
        found = self._family(request.data.get("family"))
        if Font.objects.filter(family=found["family"]).exists():
            raise Conflict(f"{found['family']} is in the library already.")
        try:
            regular, bold = google.download(found["family"])
        except google.Unreachable:
            raise ValidationError({"family": "Google Fonts cannot be reached now. Try again later."}) from None
        text = google.licence_text(found["family"], found["licence"])
        return self._add(regular, bold, found["licence"], found["family"], text=text)

    def _family(self, name) -> dict:
        found = google.families().get(str(name))
        if not found:
            raise ValidationError({"family": "This family is not in the Google Fonts list."})
        return found

    @extend_schema(
        responses={(200, "font/ttf"): OpenApiTypes.BINARY},
        parameters=[
            OpenApiParameter("family", OpenApiTypes.STR, required=True),
            OpenApiParameter("text", OpenApiTypes.STR, description="The words to show, up to 40 letters"),
        ],
    )
    @action(detail=False)
    def sample(self, request):
        """A few letters of a Google font, to see it before adding it. The browser never talks to Google itself."""
        found = self._family(request.query_params.get("family"))
        try:
            data = google.sample(found["family"], request.query_params.get("text", ""))
        except google.Unreachable:
            return Response(status=status.HTTP_204_NO_CONTENT)
        return keep(HttpResponse(data, content_type="font/ttf"))

    @extend_schema(
        responses={(200, "font/ttf"): OpenApiTypes.BINARY},
        parameters=[OpenApiParameter("weight", OpenApiTypes.STR, OpenApiParameter.PATH, enum=["regular", "bold"])],
    )
    @action(detail=True, url_path="(?P<weight>regular|bold)")
    def file(self, request, uid=None, weight=None):
        font = get_object_or_404(Font, uid=uid)
        with (getattr(font, weight) or font.regular).open() as file:
            return keep(HttpResponse(file.read(), content_type="font/ttf"))


# What a canvas needs to be drawn


class PartStyleSerializer(StyleVersionSerializer):
    newest = serializers.SerializerMethodField(help_text="The number of the newest shared version.")

    class Meta(StyleVersionSerializer.Meta):
        fields = [*StyleVersionSerializer.Meta.fields, "newest"]

    def get_newest(self, version) -> int:
        return version.style.versions.exclude(shared_at=None).values_list("number", flat=True).first()


class PartItemSerializer(ItemSerializer):
    pack = serializers.CharField(source="pack.name")
    licence = serializers.CharField(source="pack.licence")
    newer = serializers.CharField(allow_null=True, help_text="The item that took its place in the pack.")


class PartsSerializer(serializers.Serializer):
    styles = PartStyleSerializer(many=True)
    items = PartItemSerializer(many=True)


class PartsView(APIView):
    @extend_schema(
        responses=PartsSerializer,
        parameters=[
            OpenApiParameter("styles", OpenApiTypes.STR, description="Such as LIB-T-00001.2,LIB-T-00004.1"),
            OpenApiParameter("items", OpenApiTypes.STR, description="Such as i12,i40"),
        ],
    )
    def get(self, request):
        """The styles and pack items that canvases name, with the items that the styles use. Also retired ones."""
        pairs = []
        for choice in request.query_params.get("styles", "").split(",")[:200]:
            uid, _, number = choice.partition(".")
            if number.isdigit() and len(number) < 9:
                pairs.append((uid, int(number)))
        styles = list(styles_wanted(pairs))
        codes = set(request.query_params.get("items", "").split(",")[:2000])
        for style in styles:
            codes |= rules_parts(style.rules)[0]
        items = list(PackItem.objects.filter(pk__in=item_ids(codes)).select_related("pack"))
        newest = {}
        for version in PackVersion.objects.filter(pack__in={i.pack_id for i in items}).order_by("number"):
            newest[version.pack_id] = version.items
        current = {
            (i.pack_id, i.name.casefold()): i
            for i in PackItem.objects.filter(pk__in=[pk for ids in newest.values() for pk in ids]).defer("svg")
        }
        for item in items:
            there = current.get((item.pack_id, item.name.casefold()))
            item.newer = there.code if there and there.pk != item.pk else None
        return Response(PartsSerializer({"styles": styles, "items": items}).data)
