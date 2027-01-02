from django.contrib.gis.db import models
from django.contrib.postgres.fields import ArrayField
from django.contrib.postgres.indexes import GinIndex
from django.core.validators import RegexValidator
from django.db.models import Q

from darsh.languages import check_language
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


def usual_languages() -> list[str]:
    return ["mr", "en"]


class Named:
    """Something with a name in any number of languages, one row for each."""

    def texts(self) -> dict[str, str]:
        return {n.language: n.text for n in self.names.all()}

    def name(self, language: str) -> str:
        return self.texts().get(language, "")

    @property
    def label(self) -> str:
        """One name for lists and messages, which are in English."""
        texts = self.texts()
        return texts.get("en") or next(iter(texts.values()), "")


class City(Named, models.Model):
    code = models.CharField(
        primary_key=True,
        max_length=3,
        validators=[RegexValidator(r"^[A-Z]{3}$", "Use three capital letters.")],
    )
    languages = ArrayField(
        models.CharField(max_length=12, validators=[check_language]),
        default=usual_languages,
        help_text="Codes of its usual languages, the main one first, such as mr,hi,en. New projects start with them.",
    )
    srid = models.PositiveIntegerField("metric position system (EPSG)", default=32643)
    bounds = models.PolygonField(help_text="Records outside this area are refused at import.")

    class Meta:
        verbose_name_plural = "cities"
        ordering = ["code"]

    def __str__(self):
        return self.label or self.code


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


class LocationType(Named, models.Model):
    code = models.SlugField(primary_key=True, max_length=20)
    file_words = ArrayField(
        models.CharField(max_length=40),
        default=list,
        blank=True,
        help_text="Words that mean this type in GIS files.",
    )

    class Meta:
        ordering = ["code"]

    def __str__(self):
        return self.label or self.code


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


class Place(Named, Record):
    """A place or a bus stop."""

    type = models.ForeignKey(LocationType, on_delete=models.PROTECT, related_name="+")
    position = models.PointField()
    priority = models.PositiveSmallIntegerField(default=3, help_text="1 shows on every map, 5 only on the closest.")
    owner = models.CharField(max_length=120, blank=True)
    sector = models.CharField(max_length=20, blank=True)

    geometry_field = "position"


class Name(models.Model):
    """Each language has its own approval: a correct English name says nothing about the Marathi one."""

    language = models.CharField(max_length=12, validators=[check_language])
    text = models.CharField(max_length=200)
    approved_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        abstract = True
        ordering = ["pk"]

    def __str__(self):
        return self.text


def _one_each(field: str) -> models.UniqueConstraint:
    return models.UniqueConstraint(fields=[field, "language"], name="%(class)s_one_per_language")


class PlaceName(Name):
    place = models.ForeignKey(Place, on_delete=models.CASCADE, related_name="names")

    class Meta(Name.Meta):
        constraints = [models.UniqueConstraint(fields=["place", "language"], name="one_name_per_language")]


class CityName(Name):
    city = models.ForeignKey(City, on_delete=models.CASCADE, related_name="names")

    class Meta(Name.Meta):
        constraints = [_one_each("city")]


class TypeName(Name):
    """What a location type is called in the key of a map."""

    type = models.ForeignKey(LocationType, on_delete=models.CASCADE, related_name="names")

    class Meta(Name.Meta):
        constraints = [_one_each("type")]


class Word(Named, models.Model):
    """A fixed word on a sign, such as “You are here”. Which there are is up to packages/engine/src/words.ts."""

    code = models.SlugField(primary_key=True, max_length=20)
    note = models.CharField(max_length=200, help_text="Where it stands on a sign, for people who translate it.")

    class Meta:
        ordering = ["code"]

    def __str__(self):
        return self.label or self.code


class WordText(Name):
    word = models.ForeignKey(Word, on_delete=models.CASCADE, related_name="names")

    class Meta(Name.Meta):
        constraints = [_one_each("word")]


class Feature(Named, Record):
    """A street, building, park, stretch of water or metro line."""

    shape = models.GeometryField()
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


class PartnerName(Name):
    feature = models.ForeignKey(PartnerFeature, on_delete=models.CASCADE, related_name="names")

    class Meta(Name.Meta):
        constraints = [_one_each("feature")]


class OpenName(Name):
    """Names from OpenStreetMap stay apart from partner data too."""

    feature = models.ForeignKey(OpenFeature, on_delete=models.CASCADE, related_name="names")

    class Meta(Name.Meta):
        constraints = [_one_each("feature")]


class NameChange(models.Model):
    """A name that someone wants to change for everyone. The register waits until another person accepts it."""

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting for approval"
        ACCEPTED = "accepted", "Accepted"
        REJECTED = "rejected", "Rejected"
        WITHDRAWN = "withdrawn", "Withdrawn"

    keys = ArrayField(
        models.CharField(max_length=30),
        help_text="Permanent IDs, or type- or word- and its code. A street has one for each of its pieces.",
    )
    label = models.CharField(max_length=200, help_text="What it was called, for the list.")
    language = models.CharField(max_length=12, validators=[check_language])
    before = models.CharField(max_length=200, blank=True)
    text = models.CharField(max_length=200)
    status = models.CharField(max_length=10, choices=Status, default=Status.WAITING)
    comment = models.CharField(max_length=500, blank=True, help_text="Why it was rejected.")
    made_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    made_at = models.DateTimeField(auto_now_add=True)
    decided_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-id"]
        indexes = [GinIndex(fields=["keys"], name="namechange_keys")]

    def __str__(self):
        return f"{self.label} ({self.language}): {self.text}"


def model_for(layer: str, source: Source) -> type[Record]:
    if layer in PLACE_LAYERS:
        return Place
    return OpenFeature if source.open_map_data else PartnerFeature
