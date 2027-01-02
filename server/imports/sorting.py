"""Works out what each record of a mixed file is: a place, a stop, a street and so on.

Records that the file describes alike form a group. A group that nothing here recognises gets no kind, so that an
editor decides and nothing is guessed."""

import re
from collections.abc import Iterable
from dataclasses import asdict, dataclass, field

from django.contrib.gis.geos import GEOSGeometry

from register.models import BUS_STOP, PLACE_LAYERS, Layer, LocationType

LEVELS = {
    word: level
    for level, words in {
        1: ["motorway", "trunk", "primary"],
        2: ["secondary", "tertiary"],
        3: ["residential", "unclassified", "living_street", "service", "road"],
        4: ["footway", "path", "pedestrian", "steps", "cycleway", "track"],
    }.items()
    for word in words
}
SHAPES = {
    Layer.PLACES: {"Point", "Polygon", "MultiPolygon"},
    Layer.STOPS: {"Point"},
    Layer.STREETS: {"LineString", "MultiLineString"},
    Layer.METRO: {"LineString", "MultiLineString"},
    Layer.BUILDINGS: {"Polygon", "MultiPolygon"},
    Layer.PARKS: {"Polygon", "MultiPolygon"},
    Layer.WATER: {"LineString", "MultiLineString", "Polygon", "MultiPolygon"},
}
FORMS = {
    "Point": "points", "LineString": "lines", "MultiLineString": "lines", "Polygon": "areas", "MultiPolygon": "areas",
}  # fmt: skip
FITS = {layer: {FORMS[s] for s in shapes} for layer, shapes in SHAPES.items()}

OPEN_TAGS = [
    "highway", "railway", "public_transport", "waterway", "natural", "water", "leisure", "landuse", "amenity",
    "healthcare", "tourism", "shop", "office", "historic", "man_made", "place", "boundary", "barrier", "power",
    "aeroway", "fclass",
]  # fmt: skip
"""Columns of OpenStreetMap, and fclass of the files that Geofabrik makes from it."""
OWN_COLUMNS = ["location_type", "type", "category", "class", "kind", "layer"]
NOT_WORDS = {"", "null", "multipolygon", "no"}

LINES = {
    **{w: Layer.METRO for w in ("subway", "light_rail", "monorail", "metro", "metro line")},
    **{w: Layer.WATER for w in ("river", "stream", "canal", "drain", "ditch", "nala")},
}
AREAS = {
    "building": Layer.BUILDINGS,
    **{w: Layer.PARKS for w in ("park", "garden", "nature_reserve", "recreation_ground", "village_green")},
    **{w: Layer.WATER for w in ("water", "river", "riverbank", "reservoir", "basin", "lake", "pond", "canal")},
}
# Only for records that say nothing better themselves.
PART_NAMES = [
    ("lines", r"metro|subway", Layer.METRO),
    ("lines", r"road|street", Layer.STREETS),
    ("lines", r"water|river|stream|canal|nala|drain", Layer.WATER),
    ("areas", r"building|footprint", Layer.BUILDINGS),
    ("areas", r"park|garden", Layer.PARKS),
    ("areas", r"water|lake|river|pond", Layer.WATER),
    ("points", r"bus[ _-]?stop", Layer.STOPS),
]
MOST_GROUPS = 400
SAMPLES = 3


@dataclass(frozen=True)
class Target:
    """What a group of records becomes. Places need a location type, and streets a level."""

    layer: str = ""
    type: str = ""
    level: int | None = None

    @property
    def complete(self) -> bool:
        if self.layer in PLACE_LAYERS:
            return bool(self.type)
        return bool(self.layer) and (self.layer != Layer.STREETS or self.level is not None)


@dataclass
class Group:
    key: str
    part: str
    word: str
    form: str
    guess: Target
    target: Target
    chosen: bool
    count: int = 0
    samples: list[str] = field(default_factory=list)

    def as_json(self) -> dict:
        d = asdict(self)
        guess, target = d.pop("guess"), d.pop("target")
        return {**d, **target, "guessed": guess, "complete": self.target.complete}


def type_words() -> dict[str, str]:
    """Every word that means a location type, in any language."""
    return {
        w.lower(): t.code
        for t in LocationType.objects.prefetch_related("names")
        for w in (*t.texts().values(), *t.file_words, t.code)
    }


class Sorter:
    """Sorts the records of one file. `choices` are the editor's own, by the key of a group."""

    def __init__(self, choices: dict[str, dict], types: dict[str, str]):
        self.choices = choices
        self.types = types
        self.groups: dict[str, Group] = {}

    def sort(self, part: str, title: str, fields: dict, geometry: GEOSGeometry, name: str) -> list[Target]:
        """The kinds of one record. A building that is also a hospital is two things, so it has two.
        `title` is what its layer or its file is called."""
        form = FORMS.get(geometry.geom_type, "other")
        found = []
        for word, guess in self._guesses(title, fields, form):
            group = self._group(part, word, form, guess)
            group.count += 1
            if name and len(group.samples) < SAMPLES and name not in group.samples:
                group.samples.append(name)
            if group.target.complete:
                found.append(group.target)
        # The same kind twice would be the same record twice.
        return list({t.layer: t for t in found}.values())

    def _group(self, part: str, word: str, form: str, guess: Target) -> Group:
        key = f"{part}|{form}|{word}"
        if key not in self.groups and len(self.groups) >= MOST_GROUPS and not guess.layer:
            word = "anything else"
            key = f"{part}|{form}|{word}"
        if key not in self.groups:
            choice = self.choices.get(key)
            target = Target(**choice) if choice is not None else guess
            self.groups[key] = Group(key, part, word, form, guess, target, choice is not None)
        return self.groups[key]

    def _guesses(self, title: str, fields: dict, form: str) -> Iterable[tuple[str, Target]]:
        words = [(c, w) for c in (*OPEN_TAGS, *OWN_COLUMNS) if (w := _word(fields, c)) and not w.isdigit()]
        building = form == "areas" and (_word(fields, "building") or _word(fields, "fclass") == "building")
        if building:
            yield "building", Target(Layer.BUILDINGS)
        first = None
        for column, word in words:
            said, target = self._one(column, word, fields, form)
            first = first or (said, target)
            if target.layer and not (building and target.layer == Layer.BUILDINGS):
                yield said, target
                return
        if building:
            return
        if not any(c in OPEN_TAGS for c, _ in words):
            layer = next((to for f, name, to in PART_NAMES if f == form and re.search(name, title.lower())), None)
            if layer:
                level = _word(fields, "level", "road_level").removesuffix(".0")
                known = layer == Layer.STREETS and level in {"1", "2", "3", "4"}
                said = f"level: {level}" if known else first[0] if first else ""
                kind = BUS_STOP if layer == Layer.STOPS else ""
                yield said, Target(layer, kind, int(level) if known else None)
                return
        yield first or ("", Target())

    def _one(self, column: str, word: str, fields: dict, form: str) -> tuple[str, Target]:
        """What one cell says: the words shown to the editor, and the kind it stands for."""
        said = f"{column}: {word}"[:80]
        if column in ("railway", "public_transport", "fclass") and word in ("station", "platform", "halt"):
            # Trains, buses and the metro share these words, so another column has to say which one it is.
            metro = _word(fields, "station") in ("subway", "light_rail") or _word(fields, "subway") == "yes"
            if word == "station" and metro and form in FITS[Layer.PLACES]:
                return f"{said} (metro)", self._place("metro")
            if word == "platform" and _word(fields, "bus") == "yes" and form == "points":
                return f"{said} (bus)", self._place(BUS_STOP)
            return said, Target()
        if form == "lines":
            if level := LEVELS.get(word.removesuffix("_link")):
                return said, Target(Layer.STREETS, level=level)
            if word in LINES:
                return said, Target(LINES[word])
        if form == "areas" and word in AREAS:
            return said, Target(AREAS[word])
        if form in FITS[Layer.PLACES] and word in self.types:
            kind = self.types[word]
            if kind != BUS_STOP or form == "points":
                return said, self._place(kind)
        if column in OWN_COLUMNS:
            layer = next((c for c in Layer if word in (c.value, c.label.lower())), None)
            if layer and form in FITS[layer]:
                return said, Target(layer, BUS_STOP if layer == Layer.STOPS else "")
        return said, Target()

    def _place(self, kind: str) -> Target:
        if kind not in self.types.values():
            return Target()
        return Target(Layer.STOPS if kind == BUS_STOP else Layer.PLACES, kind)


def _word(fields: dict, *columns: str) -> str:
    for column in columns:
        value = fields.get(column)
        text = "" if value is None else str(value).strip().lower()
        if text not in NOT_WORDS:
            return text
    return ""
