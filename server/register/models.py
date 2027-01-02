from django.contrib.gis.db import models
from django.contrib.postgres.fields import ArrayField
from django.core.validators import RegexValidator
from django.db.models import Q

from people.models import User


class Layer(models.TextChoices):
    PLACES = "places", "Places"
    STOPS = "stops", "Bus stops"
    STREETS = "streets", "Streets"
    BUILDINGS = "buildings", "Buildings"
    PARKS = "parks", "Parks"
    WATER = "water", "Water"
    METRO = "metro", "Metro line"


PLACE_LAYERS = (Layer.PLACES, Layer.STOPS)
BUS_STOP = "stop"


class City(models.Model):
    code = models.CharField(
        primary_key=True,
        max_length=3,
        validators=[RegexValidator(r"^[A-Z]{3}$", "Use three capital letters.")],
    )
    name_en = models.CharField(max_length=80)
    name_mr = models.CharField(max_length=80)
    srid = models.PositiveIntegerField("metric position system (EPSG)", default=32643)
    bounds = models.PolygonField(help_text="Records outside this area are refused at import.")

    class Meta:
        verbose_name_plural = "cities"
        ordering = ["name_en"]

    def __str__(self):
        return self.name_en


class IdCounter(models.Model):
    """The last number used for each kind of permanent ID. Numbers are never used twice."""

    prefix = models.CharField(primary_key=True, max_length=8)
    last = models.PositiveIntegerField(default=0)


def new_ids(code: str, letter: str, count: int) -> list[str]:
    """Reserve permanent IDs such as PUN-P-00208, where PUN is the city. Call it inside a transaction."""
    if not count:
        return []
    prefix = f"{code}-{letter}"
    IdCounter.objects.get_or_create(prefix=prefix)
    counter = IdCounter.objects.select_for_update().get(prefix=prefix)
    first = counter.last + 1
    counter.last += count
    counter.save()
    return [f"{prefix}-{n:05d}" for n in range(first, first + count)]


class Source(models.Model):
    """Where data comes from and what its licence allows."""

    name = models.CharField(max_length=120, unique=True)
    publisher = models.CharField(max_length=120, blank=True)
    licence = models.CharField(max_length=120, blank=True, help_text="Without one, the data works in drafts only.")
    licence_url = models.URLField(blank=True)
    credit = models.CharField(max_length=200, blank=True, help_text="Printed on every map that uses this source.")
    open_map_data = models.BooleanField(
        "from OpenStreetMap",
        default=False,
        help_text="Kept in separate tables, because its licence has share-alike duties.",
    )
    from_cdsa = models.BooleanField(
        "CDSA's own data",
        default=False,
        help_text="Editors may then accept imports of it too, and people their own. Only an admin sets this.",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class LocationType(models.Model):
    code = models.SlugField(primary_key=True, max_length=20)
    name_en = models.CharField(max_length=60)
    name_mr = models.CharField(max_length=60)
    file_words = ArrayField(
        models.CharField(max_length=40),
        default=list,
        blank=True,
        help_text="Words that mean this type in GIS files.",
    )

    class Meta:
        ordering = ["name_en"]

    def __str__(self):
        return self.name_en


class Sign(models.Model):
    """A sign in the street. Its QR code holds the permanent ID, so a sign is never deleted or given another ID."""

    uid = models.CharField("permanent ID", max_length=16, unique=True, editable=False)
    city = models.ForeignKey(City, on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=120, help_text="Where it stands, such as Exit 1, street level.")
    position = models.PointField(null=True, blank=True)
    added_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    added_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return f"{self.name} ({self.uid})"


class Record(models.Model):
    """What every map record carries. Positions are stored as longitude and latitude (WGS 84)."""

    uid = models.CharField("permanent ID", max_length=16, unique=True, editable=False)
    city = models.ForeignKey(City, on_delete=models.PROTECT, related_name="+")
    source = models.ForeignKey(Source, on_delete=models.PROTECT, related_name="+")
    layer = models.CharField(max_length=10, choices=Layer)
    source_ref = models.CharField("ID in the source", max_length=200, blank=True)
    data_date = models.DateField("date of the data")
    last_verified = models.DateField(null=True, blank=True)
    version = models.PositiveIntegerField(default=1)
    retired_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True
        ordering = ["uid"]
        constraints = [
            models.UniqueConstraint(
                fields=["source", "city", "layer", "source_ref"],
                condition=~Q(source_ref=""),
                name="%(class)s_one_per_source_ref",
            )
        ]

    def __str__(self):
        return self.uid


class Place(Record):
    """A place or a bus stop."""

    type = models.ForeignKey(LocationType, on_delete=models.PROTECT, related_name="+")
    position = models.PointField()
    priority = models.PositiveSmallIntegerField(default=3, help_text="1 shows on every map, 5 only on the closest.")
    owner = models.CharField(max_length=120, blank=True)
    sector = models.CharField(max_length=20, blank=True)

    geometry_field = "position"

    def name(self, language: str) -> str:
        return next((n.text for n in self.names.all() if n.language == language), "")


class Language(models.TextChoices):
    ENGLISH = "en", "English"
    MARATHI = "mr", "Marathi"


class PlaceName(models.Model):
    """Each language has its own approval: a correct English name says nothing about the Marathi one."""

    place = models.ForeignKey(Place, on_delete=models.CASCADE, related_name="names")
    language = models.CharField(max_length=2, choices=Language)
    text = models.CharField(max_length=200)
    approved_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["place", "language"], name="one_name_per_language")]

    def __str__(self):
        return self.text


class Feature(Record):
    """A street, building, park, stretch of water or metro line."""

    shape = models.GeometryField()
    name_en = models.CharField(max_length=200, blank=True)
    name_mr = models.CharField(max_length=200, blank=True)
    level = models.PositiveSmallIntegerField(
        null=True, blank=True, help_text="Streets only: 1 main road to 4 footpath."
    )
    has_footpath = models.BooleanField(null=True, blank=True)

    geometry_field = "shape"

    class Meta(Record.Meta):
        abstract = True


class PartnerFeature(Feature):
    """From CDSA, other partners and licensed sources."""


class OpenFeature(Feature):
    """From OpenStreetMap. Never mixed with partner data."""


def model_for(layer: str, source: Source) -> type[Record]:
    if layer in PLACE_LAYERS:
        return Place
    return OpenFeature if source.open_map_data else PartnerFeature
