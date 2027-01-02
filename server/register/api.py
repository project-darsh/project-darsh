from django.contrib.gis.geos import Point
from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_field
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from people.models import log
from people.permissions import EditorsWrite

from .models import City, LocationType, Place, PlaceName, Record, Sign, Source, new_ids
from .nearby import metric, surroundings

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
    pagination_class = None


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
