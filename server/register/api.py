from django.contrib.gis.geos import Point, Polygon
from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_field
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from darsh.languages import check_language
from people.models import log
from people.permissions import AdminsWrite, EditorsWrite

from .models import City, CityName, LocationType, Place, PlaceName, Record, Sign, Source, new_ids
from .nearby import metric, surroundings

WIDEST = 3  # degrees, about 300 km
METRES = {"type": "array", "items": {"type": "number"}}


class TextsField(serializers.DictField):
    """The names of something, by language."""

    child = serializers.CharField()

    def __init__(self, **kwargs):
        super().__init__(source="texts", read_only=True, **kwargs)


class CitySerializer(serializers.ModelSerializer):
    name = serializers.CharField(source="label", read_only=True)
    names = TextsField()
    languages = serializers.ListField(child=serializers.CharField())
    centre = serializers.SerializerMethodField()

    class Meta:
        model = City
        fields = ["code", "name", "names", "languages", "centre"]

    @extend_schema_field(METRES)
    def get_centre(self, city):
        """East and north, in the metres that map frames use."""
        middle = metric(city.bounds, city).centroid
        return [round(middle.x), round(middle.y)]


class NewCitySerializer(serializers.Serializer):
    code = serializers.RegexField(
        r"^[A-Z]{3}$", error_messages={"invalid": "Use three capital letters."},
        help_text="Part of every permanent ID in this city, so it can never change.",
    )  # fmt: skip
    languages = serializers.ListField(
        child=serializers.CharField(max_length=12, validators=[check_language]), min_length=1, max_length=10,
        help_text="Its usual languages, the main one first.",
    )  # fmt: skip
    names = serializers.DictField(child=serializers.CharField(max_length=200), allow_empty=False)
    west = serializers.FloatField(min_value=-180, max_value=180)
    south = serializers.FloatField(min_value=-80, max_value=80)
    east = serializers.FloatField(min_value=-180, max_value=180)
    north = serializers.FloatField(min_value=-80, max_value=80)

    def validate_code(self, code):
        if City.objects.filter(code=code).exists():
            raise serializers.ValidationError("Another city has this code.")
        return code

    def validate_names(self, names):
        if "en" not in names:
            raise serializers.ValidationError("Give its English name too, because lists and messages use it.")
        for code in names:
            check_language(code)
        return names

    def validate(self, data):
        if data["east"] <= data["west"]:
            raise serializers.ValidationError({"east": "The east edge has to be a larger number than the west edge."})
        if data["north"] <= data["south"]:
            raise serializers.ValidationError(
                {"north": "The north edge has to be a larger number than the south edge."}
            )
        if data["east"] - data["west"] > WIDEST or data["north"] - data["south"] > WIDEST:
            raise serializers.ValidationError(
                {"west": f"The area is more than {WIDEST} degrees across, which is too large for a city."}
            )
        return data

    def create(self, data):
        bounds = Polygon.from_bbox((data["west"], data["south"], data["east"], data["north"]))
        bounds.srid = 4326
        city = City.objects.create(
            code=data["code"], languages=data["languages"], bounds=bounds, srid=metric_system(bounds.centroid)
        )
        CityName.objects.bulk_create([CityName(city=city, language=k, text=v) for k, v in data["names"].items()])
        return city


def metric_system(spot: Point) -> int:
    """The UTM zone of a position, in which distances are in metres."""
    return (32600 if spot.y >= 0 else 32700) + min(int((spot.x + 180) // 6) + 1, 60)


class LocationTypeSerializer(serializers.ModelSerializer):
    name = serializers.CharField(source="label", read_only=True)
    names = TextsField()

    class Meta:
        model = LocationType
        fields = ["code", "name", "names"]


class SourceSerializer(serializers.ModelSerializer):
    class Meta:
        model = Source
        fields = ["id", "name", "publisher", "licence", "licence_url", "credit", "open_map_data", "from_cdsa"]
        read_only_fields = ["from_cdsa"]

    def validate_open_map_data(self, value):
        if self.instance and self.instance.open_map_data != value:
            raise serializers.ValidationError(
                "This cannot change after a source is added, because it decides where its data is kept."
            )
        return value


class NearbySerializer(serializers.Serializer):
    uid = serializers.CharField()
    layer = serializers.CharField()
    type = serializers.CharField(allow_null=True)
    level = serializers.IntegerField(allow_null=True)
    name = serializers.CharField()
    lines = serializers.ListField(
        child=serializers.ListField(child=serializers.ListField(child=serializers.FloatField()))
    )


class PlaceNameSerializer(serializers.ModelSerializer):
    approved = serializers.SerializerMethodField()

    class Meta:
        model = PlaceName
        fields = ["language", "text", "approved"]

    def get_approved(self, name) -> bool:
        return name.approved_at is not None


class PlaceSerializer(serializers.ModelSerializer):
    names = PlaceNameSerializer(many=True)
    type = LocationTypeSerializer()
    city = serializers.CharField(source="city_id")
    source = SourceSerializer()
    longitude = serializers.FloatField(source="position.x")
    latitude = serializers.FloatField(source="position.y")
    metres = serializers.SerializerMethodField()
    retired = serializers.SerializerMethodField()

    class Meta:
        model = Place
        fields = [
            "uid", "city", "type", "names", "priority", "owner", "sector", "source", "source_ref", "data_date",
            "last_verified", "version", "longitude", "latitude", "metres", "retired",
        ]  # fmt: skip

    @extend_schema_field(METRES)
    def get_metres(self, place: Place):
        """East and north, in the metres that map frames use."""
        at = metric(place.position, place.city)
        return [round(at.x, 2), round(at.y, 2)]

    def get_retired(self, place: Record) -> bool:
        return place.retired_at is not None


class SignSerializer(serializers.ModelSerializer):
    metres = serializers.ListField(
        child=serializers.FloatField(), min_length=2, max_length=2, write_only=True, required=False,
        help_text="East and north, in the metres that map frames use.",
    )  # fmt: skip

    class Meta:
        model = Sign
        fields = ["uid", "city", "name", "metres", "added_at"]
        read_only_fields = ["uid", "added_at"]

    def validate(self, data):
        if metres := data.pop("metres", None):
            city = data["city"]
            spot = Point(*metres, srid=city.srid).transform(4326, clone=True)
            if not city.bounds.contains(spot):
                raise serializers.ValidationError({"metres": f"This position lies outside {city.label}."})
            data["position"] = spot
        return data


class CityViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    queryset = City.objects.prefetch_related("names")
    serializer_class = CitySerializer
    permission_classes = [AdminsWrite]
    pagination_class = None

    @extend_schema(request=NewCitySerializer, responses={201: CitySerializer})
    @transaction.atomic
    def create(self, request):
        new = NewCitySerializer(data=request.data)
        new.is_valid(raise_exception=True)
        city = new.save()
        log(request.user, "added city", city)
        return Response(CitySerializer(city).data, status=201)


class LocationTypeViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    queryset = LocationType.objects.prefetch_related("names")
    serializer_class = LocationTypeSerializer
    pagination_class = None


class SourceViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    queryset = Source.objects.all()
    serializer_class = SourceSerializer
    permission_classes = [EditorsWrite]
    pagination_class = None
    http_method_names = ["get", "post", "patch", "head", "options"]

    def perform_create(self, serializer):
        log(self.request.user, "added source", serializer.save())

    def perform_update(self, serializer):
        before = SourceSerializer(self.get_object()).data
        log(self.request.user, "changed source", serializer.save(), before)


class PlaceViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    queryset = Place.objects.select_related("type", "source", "city").prefetch_related("names", "type__names")
    serializer_class = PlaceSerializer
    lookup_field = "uid"

    def get_queryset(self):
        places = super().get_queryset()
        if self.action != "list":
            return places
        query = self.request.query_params
        places = places.filter(retired_at=None)
        if kind := query.get("type"):
            places = places.filter(type=kind)
        if city := query.get("city"):
            places = places.filter(city=city)
        for word in query.get("search", "").split():
            named = PlaceName.objects.filter(place=OuterRef("pk"), text__icontains=word)
            places = places.filter(Q(Exists(named)) | Q(uid__iexact=word))
        return places

    @extend_schema(
        parameters=[
            OpenApiParameter(
                "search", OpenApiTypes.STR, description="Words of a name in any language, or a permanent ID"
            ),
            OpenApiParameter("type", OpenApiTypes.STR),
            OpenApiParameter("city", OpenApiTypes.STR),
        ]
    )
    def list(self, request, *args, **kwargs):
        return super().list(request, *args, **kwargs)

    @extend_schema(responses=NearbySerializer(many=True))
    @action(detail=True, pagination_class=None)
    def nearby(self, request, uid=None):
        place = self.get_object()
        return Response(surroundings(place.city, place.position, skip=place.uid)[1])


class SignViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    queryset = Sign.objects.all()
    serializer_class = SignSerializer
    permission_classes = [EditorsWrite]
    lookup_field = "uid"

    def get_queryset(self):
        signs = super().get_queryset()
        if self.action != "list":
            return signs
        query = self.request.query_params
        if city := query.get("city"):
            signs = signs.filter(city=city)
        for word in query.get("search", "").split():
            signs = signs.filter(Q(name__icontains=word) | Q(uid__icontains=word))
        return signs

    @extend_schema(
        parameters=[OpenApiParameter("search", OpenApiTypes.STR), OpenApiParameter("city", OpenApiTypes.STR)]
    )
    def list(self, request, *args, **kwargs):
        return super().list(request, *args, **kwargs)

    def perform_create(self, serializer):
        with transaction.atomic():
            uid = new_ids(serializer.validated_data["city"].code, "S", 1)[0]
            log(self.request.user, "added sign", serializer.save(uid=uid, added_by=self.request.user))
