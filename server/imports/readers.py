"""Reads an uploaded GIS file into plain rows. Uploads are treated as unsafe: type and size are checked first,
ZIP files are opened within limits, and only known kinds of file ever reach the GDAL library."""

import csv
import io
import json
import math
import re
import resource
import subprocess
import tempfile
import zipfile
from dataclasses import dataclass, field
from pathlib import Path

from django.conf import settings
from django.contrib.gis.gdal import DataSource, GDALException
from django.contrib.gis.geos import GEOSException, GEOSGeometry, MultiLineString, MultiPolygon, Point

from darsh.languages import column_language, guess
from register.models import BUS_STOP, PLACE_LAYERS, City, Layer

from .models import MIXED
from .sorting import LEVELS, SHAPES, Sorter, Target, type_words

NO_POSITION = "It has no usable position."
MOST_LAYERS = 50
OSM_SECONDS = 300
OSM_TOO_LARGE = "The OpenStreetMap file is too large once opened. Download a smaller area."


class UnreadableFile(Exception):
    """The whole file has to be refused. The text is shown to the person, so it says what to do next."""


@dataclass
class Row:
    number: int
    geometry: GEOSGeometry
    ref: str = ""
    uid: str = ""
    values: dict = field(default_factory=dict)
    layer: str = ""
    part: str = ""
    outline: bool = False
    """It was drawn as an area in the file. A place keeps only a point inside it."""


@dataclass
class ReadResult:
    rows: list[Row]
    problems: list[dict]
    id_column: str = ""
    name_columns: dict[str, list[str]] = field(default_factory=dict)
    """For each column with names: the languages it was read as."""
    total: int = 0
    groups: list[dict] = field(default_factory=list)
    """What a mixed file holds, and what each group of records was sorted as."""
    looks_open: bool = False
    """The IDs are those of OpenStreetMap."""


# The first column found wins. Row numbers that GIS programs make up (fid, objectid) are left out on purpose,
# because they change each time a file is saved.
COLUMNS = {
    "uid": ["darsh_id", "permanent_id"],
    "ref": ["@id", "osm_id", "full_id", "stop_id", "source_id", "ref_id", "id"],
    "type": [
        "location_type",
        "type",
        "category",
        "amenity",
        "healthcare",
        "leisure",
        "railway",
        "public_transport",
    ],
    "level": ["level", "road_level", "highway"],
    "has_footpath": ["has_footpath", "footpath", "sidewalk"],
    "priority": ["priority"],
    "owner": ["owner", "operator"],
    "sector": ["sector"],
    "lat": ["lat", "latitude", "stop_lat", "y"],
    "lon": ["lon", "lng", "long", "longitude", "stop_lon", "x"],
}
PLAIN_NAMES = ["name", "stop_name"]
"""Columns that do not say their language. The letters decide, for each row."""
Raw = tuple[int, dict, GEOSGeometry | None]
Parts = dict[str, list[Raw]]
"""The layers of a file, by name. Most files have just one."""
SUFFIXES = (".geojson", ".json", ".csv", ".zip", ".gpkg", ".osm", ".pbf")
OPEN_COLUMNS = {"osm_id", "osm_way_id", "full_id"}


def read_file(path: Path, name: str, layer: str, city: City, choices: dict | None = None) -> ReadResult:
    suffix = Path(name).suffix.lower()
    stem = Path(name).stem
    if suffix in (".geojson", ".json"):
        parts = {stem: _geojson(path)}
    elif suffix == ".csv":
        parts = {stem: _csv(_text(path.read_bytes()))}
    elif suffix == ".zip":
        parts = _zip(path)
    elif suffix in (".osm", ".pbf"):
        parts = _osm(path)
    elif suffix == ".gpkg":
        with path.open("rb") as f:
            if f.read(15) != b"SQLite format 3":
                raise UnreadableFile("This is not a GeoPackage file. Export it again and upload the new file.")
        parts = _gdal(path)
    else:
        raise UnreadableFile(
            "Use a GeoJSON, GeoPackage, CSV or OpenStreetMap file, or a ZIP with shapefiles or a GTFS bus feed."
        )
    parts = {name: raw for name, raw in parts.items() if raw}
    if not parts:
        raise UnreadableFile("The file has no records in it.")
    if layer == MIXED:
        result = _sorted(parts, city, choices or {})
    elif len(parts) > 1:
        raise UnreadableFile(
            f"The file holds {len(parts)} layers. Upload it again, and choose “Several kinds” for what it holds."
        )
    else:
        result = _clean(next(iter(parts.values())), layer, city)
    result.total = sum(len(raw) for raw in parts.values())
    result.looks_open = any(_open_ids(fields) for raw in parts.values() for _, fields, _ in raw[:1])
    return result


def _open_ids(fields: dict) -> bool:
    return not OPEN_COLUMNS.isdisjoint(str(c).lower() for c in fields) or bool(
        re.match(r"(node|way|relation)/\d", str(fields.get("@id", "")))
    )


def _sorted(parts: Parts, city: City, choices: dict) -> ReadResult:
    """Sorts a mixed file by kind, then cleans the records of each kind like a file of its own."""
    sorter = Sorter(choices, type_words())
    result = ReadResult([], [])
    seen: dict[str, Seen] = {}
    for name, raw in parts.items():
        # A file with one layer may be called something else next time, so its name is not part of the choices.
        part = name if len(parts) > 1 else ""
        piles: dict[str, list[Raw]] = {}
        targets: dict[tuple[str, int], Target] = {}
        columns = _columns(raw)
        names_of = _names_reader(columns, city, {})
        for number, fields, geometry in raw:
            if geometry is None or geometry.empty:
                result.problems.append(
                    {"row": number, "part": part, "name": first_text(names_of(fields)), "text": NO_POSITION}
                )
                continue
            plain = {str(k).strip().lower(): v for k, v in fields.items()}
            for target in sorter.sort(part, name, plain, geometry, first_text(names_of(fields))):
                piles.setdefault(target.layer, []).append((number, fields, geometry.clone()))
                targets[target.layer, number] = target
        for layer, pile in piles.items():
            clean = _clean(
                pile, layer, city, part, {n: t for (to, n), t in targets.items() if to == layer},
                seen.setdefault(layer, Seen()), columns,
            )  # fmt: skip
            result.rows += clean.rows
            result.problems += clean.problems
            result.id_column = result.id_column or clean.id_column
            for column, codes in clean.name_columns.items():
                result.name_columns[column] = sorted({*result.name_columns.get(column, []), *codes})
    result.groups = [g.as_json() for g in sorted(sorter.groups.values(), key=lambda g: -g.count)]
    return result


def _text(data: bytes) -> str:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise UnreadableFile(
            "The text is not saved as UTF-8, so names in Marathi and other languages would break. Save it as UTF-8."
        ) from None


def _limit(count: int) -> None:
    if count > settings.IMPORT_MAX_ROWS:
        raise UnreadableFile(f"The file has more than {settings.IMPORT_MAX_ROWS:,} records. Split it by area.")


def _geojson(path: Path) -> list[Raw]:
    try:
        data = json.loads(_text(path.read_bytes()))
        features = data["features"] if data["type"] == "FeatureCollection" else [data]
        crs = ((data.get("crs") or {}).get("properties") or {}).get("name") or "EPSG:4326"
        if not isinstance(features, list):
            raise TypeError
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
        raise UnreadableFile("This is not a complete GeoJSON file. Export it again and upload the new file.") from None
    _limit(len(features))
    srid = _srid(str(crs))
    rows: list[Raw] = []
    for i, feature in enumerate(features, 1):
        try:
            fields = dict(feature.get("properties") or {})
            if feature.get("id") is not None:
                fields.setdefault("@id", feature["id"])
            shape = feature.get("geometry")
            geometry = None
            if shape:
                flat = {"type": shape["type"], "coordinates": _flat(shape["coordinates"])}
                geometry = GEOSGeometry(json.dumps(flat))
                geometry.srid = srid
        except (AttributeError, KeyError, TypeError, ValueError, GEOSException, GDALException):
            fields, geometry = {}, None
        rows.append((i, fields, geometry))
    return rows


def _flat(c):
    """Drops heights, which some exports add to every point."""
    if c and isinstance(c[0], int | float):
        return c[:2]
    return [_flat(x) for x in c]


def _srid(name: str) -> int:
    if "CRS84" in name:
        return 4326
    found = re.search(r"EPSG:+(?:[\d.]*:)?(\d+)$", name)
    if not found:
        raise UnreadableFile(f"The position system “{name[:60]}” is not known. Export the file as WGS 84 (EPSG:4326).")
    return int(found[1])


def _csv(text: str) -> list[Raw]:
    try:
        rows = list(csv.DictReader(io.StringIO(text)))
    except csv.Error:
        raise UnreadableFile("The CSV file could not be read. Save it again with commas between columns.") from None
    _limit(len(rows))
    if not rows:
        return []
    columns = {k.strip().lower(): k for k in rows[0] if k}
    lat = next((columns[c] for c in COLUMNS["lat"] if c in columns), None)
    lon = next((columns[c] for c in COLUMNS["lon"] if c in columns), None)
    if not lat or not lon:
        raise UnreadableFile("The CSV file needs a latitude and a longitude column.")
    out: list[Raw] = []
    for i, row in enumerate(rows, 2):  # row 1 holds the headings
        row.pop(None, None)
        try:
            x, y = float(row[lon]), float(row[lat])
            point = Point(x, y, srid=4326) if math.isfinite(x) and math.isfinite(y) else None
        except (TypeError, ValueError):
            point = None
        out.append((i, {k: v for k, v in row.items() if k not in (lat, lon)}, point))
    return out


def _take(archive: zipfile.ZipFile, entry: str) -> bytes:
    """Opens one file of a ZIP, and stops once it grows past the limit whatever the ZIP says about its size."""
    with archive.open(entry) as f:
        data = f.read(settings.IMPORT_MAX_UNZIPPED + 1)
    if len(data) > settings.IMPORT_MAX_UNZIPPED:
        raise UnreadableFile("The ZIP file is too large once opened. Split it by area.")
    return data


def _zip(path: Path) -> Parts:
    try:
        with zipfile.ZipFile(path) as archive:
            names = [n for n in archive.namelist() if not n.startswith("__MACOSX/") and not n.endswith("/")]
            stops = [n for n in names if Path(n).name.lower() == "stops.txt"]
            if stops:
                return {"stops": _gtfs(_text(_take(archive, stops[0])))}
            shapes = [n for n in names if n.lower().endswith(".shp")]
            if not shapes or len(shapes) > MOST_LAYERS:
                raise UnreadableFile(
                    f"The ZIP file must hold 1 to {MOST_LAYERS} shapefiles, or a GTFS feed with stops.txt."
                )
            left = settings.IMPORT_MAX_UNZIPPED
            found: Parts = {}
            for shape in shapes:
                with tempfile.TemporaryDirectory() as folder:
                    left = _unpack(archive, names, shape, Path(folder), left)
                    found[_free(Path(shape).stem, found)] = next(iter(_gdal(Path(folder, "data.shp")).values()), [])
                _limit(sum(len(raw) for raw in found.values()))
            return found
    except (zipfile.BadZipFile, NotImplementedError, RuntimeError, EOFError, OSError):
        raise UnreadableFile("The ZIP file is damaged or has a password. Make it again without one.") from None


def _unpack(archive: zipfile.ZipFile, names: list[str], shape: str, folder: Path, left: int) -> int:
    """Puts the parts of one shapefile into a folder. Returns how many bytes the others may still take."""
    stem = shape[:-4].lower()
    what = f"The shapefile “{Path(shape).stem[:60]}”"
    parts = {Path(n).suffix.lower(): n for n in names if n[: n.rfind(".")].lower() == stem}
    for need, means in ((".shx", "index"), (".dbf", "table"), (".prj", "position system")):
        if need not in parts:
            raise UnreadableFile(f"{what} has no {need} part ({means}). Zip all of its parts together.")
    for part in (".shp", ".shx", ".dbf", ".prj", ".cpg"):
        if part in parts:
            data = _take(archive, parts[part])
            left -= len(data)
            if left < 0:
                raise UnreadableFile("The ZIP file is too large once opened. Split it by area.")
            Path(folder, f"data{part}").write_bytes(data)
    if Path(folder, "data.shp").read_bytes()[:4] != b"\x00\x00\x27\x0a":
        raise UnreadableFile(f"{what} is not a real shapefile. Export it again.")
    return left


def _free(name: str, taken: Parts) -> str:
    """Two folders of a ZIP may each hold a file with the same name."""
    return next(n for i in range(1, len(taken) + 2) if (n := name if i == 1 else f"{name} {i}") not in taken)


def _osm(path: Path) -> Parts:
    """A file straight from OpenStreetMap. GDAL puts its points, lines and areas together, in a program of its own
    with a limit on time and size, because such a file can be far larger inside than it looks."""
    with tempfile.TemporaryDirectory() as folder:
        out = Path(folder, "data.gpkg")
        command = ["ogr2ogr", "-if", "OSM", "-f", "GPKG", str(out), str(path), "points", "lines", "multipolygons"]
        try:
            # The paths are our own, and no shell is involved.
            done = subprocess.run(  # noqa: S603
                command, capture_output=True, timeout=OSM_SECONDS, preexec_fn=_small_files
            )
        except subprocess.TimeoutExpired:
            raise UnreadableFile(OSM_TOO_LARGE) from None
        # It only complains about a file that stops halfway, and would leave the rest out.
        if done.returncode or b"ERROR" in done.stderr or not out.exists():
            if out.exists() and out.stat().st_size > settings.IMPORT_MAX_UNZIPPED * 0.9:
                raise UnreadableFile(OSM_TOO_LARGE)
            raise UnreadableFile("This is not a complete OpenStreetMap file. Download it again.")
        parts = _gdal(out)
    for name, kind in (("points", "node"), ("lines", "way"), ("multipolygons", "relation")):
        for _, fields, _ in parts.get(name, []):
            # Points, lines and areas are numbered apart, so the number alone is not enough.
            way = fields.pop("osm_way_id", None)
            number = fields.pop("osm_id", None)
            fields["@id"] = f"way/{way}" if way else f"{kind}/{number}"
    return parts


def _small_files() -> None:
    resource.setrlimit(resource.RLIMIT_FSIZE, (settings.IMPORT_MAX_UNZIPPED, settings.IMPORT_MAX_UNZIPPED))


def _gtfs(text: str) -> list[Raw]:
    rows = _csv(text)
    # Stations, entrances and other parts of a stop are not places where a bus stops.
    return [(i, {**f, "location_type": BUS_STOP}, g) for i, f, g in rows if (f.get("location_type") or "0") == "0"]


def _gdal(path: Path) -> Parts:
    try:
        # Programs such as QGIS keep tables without positions in the same file, for example for their styles.
        layers = [layer for layer in DataSource(str(path)) if layer.geom_type.name != "None"]
        if len(layers) > MOST_LAYERS:
            raise UnreadableFile(f"The file holds more than {MOST_LAYERS} layers. Export only those that you need.")
        _limit(sum(len(layer) for layer in layers))
        return {layer.name: _gdal_rows(layer) for layer in layers}
    except (GDALException, UnicodeDecodeError):
        raise UnreadableFile(
            "The file could not be read. Open it in QGIS, export it as GeoJSON and upload that."
        ) from None


def _gdal_rows(layer) -> list[Raw]:
    if layer.srs is None:
        raise UnreadableFile("The file does not say which position system it uses. Export it as WGS 84 (EPSG:4326).")
    rows: list[Raw] = []
    for i, feature in enumerate(layer, 1):
        try:
            shape = feature.geom
            shape.transform(4326)
            geometry = GEOSGeometry(shape.wkt)
            if geometry.hasz:
                geometry = GEOSGeometry(
                    json.dumps({"type": geometry.geom_type, "coordinates": _plain(geometry.coords)})
                )
            geometry.srid = 4326
        except (GDALException, GEOSException, TypeError, ValueError):
            geometry = None
        fields = {f: feature.get(f) for f in layer.fields}
        rows.append((i, {**_tags(fields.pop("other_tags", None)), **fields}, geometry))
    return rows


def _tags(text: str | None) -> dict[str, str]:
    """GDAL keeps most tags of OpenStreetMap in one column, such as "amenity"=>"toilets","name:mr"=>"शौचालय"."""
    pair = r'"((?:[^"\\]|\\.)*)"=>"((?:[^"\\]|\\.)*)"'
    return {k: re.sub(r"\\(.)", r"\1", v) for k, v in re.findall(pair, str(text or ""))}


def _plain(c):
    return list(c[:2]) if isinstance(c[0], float) else [_plain(x) for x in c]


@dataclass
class Seen:
    """The IDs that one kind of data already used in this file, and where."""

    refs: dict[str, str] = field(default_factory=dict)
    uids: dict[str, str] = field(default_factory=dict)


def _columns(raw: list[Raw]) -> dict[str, str]:
    columns: dict[str, str] = {}
    for _, fields, _ in raw:
        for name in fields:
            columns.setdefault(str(name).strip().lower(), name)
    return columns


def _names_reader(columns: dict[str, str], city: City, read_as: dict[str, set[str]]):
    """Reads the names of a row by language, and notes in `read_as` how each column was understood."""
    languages = {c: code for c in columns if (code := column_language(c))}
    plain = [c for c in PLAIN_NAMES if c in columns]

    def names_of(fields: dict) -> dict[str, str]:
        found: dict[str, str] = {}
        for c, code in [*languages.items(), *((c, "") for c in plain)]:
            given = fields.get(columns[c])
            text = " ".join(str(given if given is not None else "").split())[:200]
            # QGIS writes the word NULL for an empty cell in a CSV file.
            if not text or text == "NULL":
                continue
            code = code or guess(text, city.languages)
            read_as.setdefault(str(columns[c]), set()).add(code)
            found.setdefault(code, text)
        return found

    return names_of


def _clean(
    raw: list[Raw],
    layer: str,
    city: City,
    part: str = "",
    targets: dict[int, Target] | None = None,
    seen: Seen | None = None,
    columns: dict[str, str] | None = None,
) -> ReadResult:
    """The usable records of one kind. `targets` holds what the records of a mixed file were sorted as."""
    columns = columns or _columns(raw)
    seen = seen or Seen()

    def value(fields: dict, key: str) -> str:
        # The first filled-in column wins, because OpenStreetMap spreads types over several columns.
        for c in COLUMNS[key]:
            if c in columns:
                text = str(fields.get(columns[c]) if fields.get(columns[c]) is not None else "").strip()
                if text:
                    return text[:200]
        return ""

    ref_column = next((c for c in COLUMNS["ref"] if c in columns), "")
    types = {} if targets else type_words()
    read_as: dict[str, set[str]] = {}
    names_of = _names_reader(columns, city, read_as)

    rows: list[Row] = []
    problems: list[dict] = []

    for number, fields, geometry in raw:

        def problem(text: str, number=number, fields=fields):
            problems.append({"row": number, "part": part, "name": first_text(names_of(fields)), "text": text})

        if geometry is None or geometry.empty:
            problem(NO_POSITION)
            continue
        outline = geometry.geom_type != "Point"
        geometry, trouble = _fix(geometry, layer, city)
        if trouble:
            problem(trouble)
            continue
        row = Row(number, geometry, uid=value(fields, "uid").upper(), layer=layer, part=part, outline=outline)
        if ref_column and fields.get(columns[ref_column]) is not None:
            row.ref = str(fields[columns[ref_column]]).strip()[:200]
        if row.ref and row.ref in seen.refs:
            problem(f"Its ID, {row.ref}, is already used in {seen.refs[row.ref]}.")
            continue
        if row.uid and row.uid in seen.uids:
            problem(f"Its permanent ID, {row.uid}, is already used in {seen.uids[row.uid]}.")
            continue
        row.values = {f"name_{code}": text for code, text in names_of(fields).items()}

        if layer in PLACE_LAYERS:
            if layer == Layer.STOPS:
                row.values["type"] = BUS_STOP
            elif targets:
                row.values["type"] = targets[number].type
            else:
                words = [str(fields.get(columns[c]) or "").strip().lower() for c in COLUMNS["type"] if c in columns]
                kind = next((types[w] for w in words if w in types), None)
                if not kind:
                    word = next(filter(None, words), "")
                    problem(
                        f"“{word[:40]}” is not a location type Darsh knows." if word else "It has no location type."
                    )
                    continue
                row.values["type"] = kind
            row.values |= {k: v for k in ("owner", "sector") if (v := value(fields, k))}
            row.values = {k: v[:120] if k == "owner" else v[:20] if k == "sector" else v for k, v in row.values.items()}
            if (priority := value(fields, "priority")) in {"1", "2", "3", "4", "5"}:
                row.values["priority"] = int(priority)
        if layer == Layer.STREETS:
            word = value(fields, "level").lower().removesuffix(".0").removesuffix("_link")
            level = int(word) if word in {"1", "2", "3", "4"} else LEVELS.get(word)
            if targets:
                level = targets[number].level
            if not level:
                problem("It has no street level. Use 1 to 4, or the OpenStreetMap highway words.")
                continue
            row.values["level"] = level
            footpath = value(fields, "has_footpath").lower()
            if footpath:
                row.values["has_footpath"] = footpath not in {"no", "none", "false", "0", "n"}
        here = f"row {number}" + (f" of {part}" if part else "")
        if row.ref:
            seen.refs[row.ref] = here
        if row.uid:
            seen.uids[row.uid] = here
        rows.append(row)
    return ReadResult(
        rows, problems, str(columns.get(ref_column, "")), {c: sorted(codes) for c, codes in read_as.items()}
    )


def first_text(names: dict[str, str]) -> str:
    return names.get("en") or next(iter(names.values()), "")


def _fix(geometry: GEOSGeometry, layer: str, city: City) -> tuple[GEOSGeometry, str]:
    """Puts a shape into longitude and latitude, repairs it, and says what is wrong if it cannot be used."""
    try:
        if geometry.srid != 4326:
            geometry.transform(4326)
        if geometry.geom_type not in SHAPES[layer]:
            return geometry, f"It is a {geometry.geom_type}, which does not fit this kind of data."
        if not geometry.valid:
            geometry = _repaired(geometry)
            if geometry is None:
                return Point(0, 0), "Its outline crosses itself and could not be repaired."
        if layer in PLACE_LAYERS and geometry.geom_type != "Point":
            geometry = geometry.point_on_surface
        geometry.srid = 4326
        if not city.bounds.intersects(geometry):
            x, y = geometry.centroid.coords
            swapped = city.bounds.contains(Point(y, x, srid=4326))
            hint = " Its longitude and latitude look swapped." if swapped else ""
            return geometry, f"It is outside {city.label}.{hint}"
    except (GEOSException, GDALException):
        return geometry, NO_POSITION
    return geometry, ""


def _repaired(geometry: GEOSGeometry) -> GEOSGeometry | None:
    fixed = geometry.make_valid()
    want = "Polygon" if "Polygon" in geometry.geom_type else "LineString"
    if want in fixed.geom_type:
        return fixed
    parts = [
        p for g in (fixed if fixed.num_geom > 1 else [fixed]) for p in (g if g.geom_type.startswith("Multi") else [g])
    ]
    parts = [p for p in parts if p.geom_type == want]
    if not parts:
        return None
    return MultiPolygon(parts) if want == "Polygon" else MultiLineString(parts)
