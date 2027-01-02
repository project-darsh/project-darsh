"""Reads an uploaded GIS file into plain rows. Uploads are treated as unsafe: type and size are checked first,
ZIP files are opened within limits, and only known kinds of file ever reach the GDAL library."""

import csv
import io
import json
import math
import re
import tempfile
import zipfile
from dataclasses import dataclass, field
from pathlib import Path

from django.conf import settings
from django.contrib.gis.gdal import DataSource, GDALException, SpatialReference
from django.contrib.gis.geos import GEOSException, GEOSGeometry, MultiLineString, MultiPolygon, Point

from darsh.languages import column_language, guess
from register.models import BUS_STOP, PLACE_LAYERS, City, Layer, LocationType


class UnreadableFile(Exception):
    """The whole file has to be refused. The text is shown to the person, so it says what to do next."""


@dataclass
class Row:
    number: int
    geometry: GEOSGeometry
    ref: str = ""
    uid: str = ""
    values: dict = field(default_factory=dict)


@dataclass
class ReadResult:
    rows: list[Row]
    problems: list[dict]
    id_column: str = ""
    name_columns: dict[str, list[str]] = field(default_factory=dict)
    """For each column with names: the languages it was read as."""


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
HIGHWAYS = {
    1: ["motorway", "trunk", "primary"],
    2: ["secondary", "tertiary"],
    3: ["residential", "unclassified", "living_street", "service", "road"],
    4: ["footway", "path", "pedestrian", "steps", "cycleway", "track"],
}
LEVELS = {word: level for level, words in HIGHWAYS.items() for word in words}
SHAPES = {
    Layer.PLACES: {"Point", "Polygon", "MultiPolygon"},
    Layer.STOPS: {"Point"},
    Layer.STREETS: {"LineString", "MultiLineString"},
    Layer.METRO: {"LineString", "MultiLineString"},
    Layer.BUILDINGS: {"Polygon", "MultiPolygon"},
    Layer.PARKS: {"Polygon", "MultiPolygon"},
    Layer.WATER: {"LineString", "MultiLineString", "Polygon", "MultiPolygon"},
}
Raw = tuple[int, dict, GEOSGeometry | None]


def read_file(path: Path, name: str, layer: str, city: City) -> ReadResult:
    suffix = Path(name).suffix.lower()
    if suffix in (".geojson", ".json"):
        raw = _geojson(path)
    elif suffix == ".csv":
        raw = _csv(_text(path.read_bytes()))
    elif suffix == ".zip":
        raw = _zip(path)
    elif suffix == ".gpkg":
        with path.open("rb") as f:
            if f.read(15) != b"SQLite format 3":
                raise UnreadableFile("This is not a GeoPackage file. Export it again and upload the new file.")
        raw = _gdal(path)
    else:
        raise UnreadableFile("Use a GeoJSON, GeoPackage or CSV file, or a ZIP with a shapefile or a GTFS bus feed.")
    if not raw:
        raise UnreadableFile("The file has no records in it.")
    return _clean(raw, layer, city)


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


def _zip(path: Path) -> list[Raw]:
    try:
        with zipfile.ZipFile(path) as archive:
            names = [n for n in archive.namelist() if not n.startswith("__MACOSX/") and not n.endswith("/")]
            stops = [n for n in names if Path(n).name.lower() == "stops.txt"]
            if stops:
                return _gtfs(_text(_take(archive, stops[0])))
            shapes = [n for n in names if n.lower().endswith(".shp")]
            if len(shapes) != 1:
                raise UnreadableFile("The ZIP file must hold exactly one shapefile, or a GTFS feed with stops.txt.")
            stem = shapes[0][:-4].lower()
            parts = {Path(n).suffix.lower(): n for n in names if n[: n.rfind(".")].lower() == stem}
            for need, what in ((".shx", "index"), (".dbf", "table"), (".prj", "position system")):
                if need not in parts:
                    raise UnreadableFile(f"The shapefile has no {need} part ({what}). Zip all of its parts together.")
            with tempfile.TemporaryDirectory() as folder:
                left = settings.IMPORT_MAX_UNZIPPED
                for part in (".shp", ".shx", ".dbf", ".prj", ".cpg"):
                    if part in parts:
                        data = _take(archive, parts[part])
                        left -= len(data)
                        if left < 0:
                            raise UnreadableFile("The ZIP file is too large once opened. Split it by area.")
                        Path(folder, f"data{part}").write_bytes(data)
                shp = Path(folder, "data.shp")
                if shp.read_bytes()[:4] != b"\x00\x00\x27\x0a":
                    raise UnreadableFile("The .shp part is not a shapefile. Export it again.")
                return _gdal(shp)
    except (zipfile.BadZipFile, NotImplementedError, RuntimeError, EOFError, OSError):
        raise UnreadableFile("The ZIP file is damaged or has a password. Make it again without one.") from None


def _gtfs(text: str) -> list[Raw]:
    rows = _csv(text)
    # Stations, entrances and other parts of a stop are not places where a bus stops.
    return [(i, {**f, "location_type": BUS_STOP}, g) for i, f, g in rows if (f.get("location_type") or "0") == "0"]


def _gdal(path: Path) -> list[Raw]:
    try:
        source = DataSource(str(path))
        if len(source) != 1:
            raise UnreadableFile("The file holds more than one layer. Export just the layer you want to import.")
        layer = source[0]
        _limit(len(layer))
        srs = layer.srs
        if srs is None:
            raise UnreadableFile(
                "The file does not say which position system it uses. Export it as WGS 84 (EPSG:4326)."
            )
        # Without this, GDAL can swap longitude and latitude for some position systems.
        srs = SpatialReference(srs.wkt)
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
            rows.append((i, {f: feature.get(f) for f in layer.fields}, geometry))
        return rows
    except (GDALException, UnicodeDecodeError):
        raise UnreadableFile(
            "The file could not be read. Open it in QGIS, export it as GeoJSON and upload that."
        ) from None


def _plain(c):
    return list(c[:2]) if isinstance(c[0], float) else [_plain(x) for x in c]


def _clean(raw: list[Raw], layer: str, city: City) -> ReadResult:
    columns: dict[str, str] = {}
    for _, fields, _ in raw:
        for name in fields:
            columns.setdefault(str(name).strip().lower(), name)

    def value(fields: dict, key: str) -> str:
        # The first filled-in column wins, because OpenStreetMap spreads types over several columns.
        for c in COLUMNS[key]:
            if c in columns:
                text = str(fields.get(columns[c]) if fields.get(columns[c]) is not None else "").strip()
                if text:
                    return text[:200]
        return ""

    ref_column = next((c for c in COLUMNS["ref"] if c in columns), "")
    types = {
        w.lower(): t.code
        for t in LocationType.objects.prefetch_related("names")
        for w in (*t.texts().values(), *t.file_words, t.code)
    }
    languages = {c: code for c in columns if (code := column_language(c))}
    plain = [c for c in PLAIN_NAMES if c in columns]
    read_as: dict[str, set[str]] = {}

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

    rows: list[Row] = []
    problems: list[dict] = []
    seen: dict[str, int] = {}
    seen_uids: dict[str, int] = {}

    for number, fields, geometry in raw:

        def problem(text: str, number=number, fields=fields):
            problems.append({"row": number, "name": first_text(names_of(fields)), "text": text})

        if geometry is None or geometry.empty:
            problem("It has no usable position.")
            continue
        geometry, trouble = _fix(geometry, layer, city)
        if trouble:
            problem(trouble)
            continue
        row = Row(number, geometry, uid=value(fields, "uid").upper())
        if ref_column and fields.get(columns[ref_column]) is not None:
            row.ref = str(fields[columns[ref_column]]).strip()[:200]
        if row.ref and row.ref in seen:
            problem(f"Its ID, {row.ref}, is already used in row {seen[row.ref]}.")
            continue
        if row.uid and row.uid in seen_uids:
            problem(f"Its permanent ID, {row.uid}, is already used in row {seen_uids[row.uid]}.")
            continue
        row.values = {f"name_{code}": text for code, text in names_of(fields).items()}

        if layer in PLACE_LAYERS:
            if layer == Layer.STOPS:
                row.values["type"] = BUS_STOP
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
            if not level:
                problem("It has no street level. Use 1 to 4, or the OpenStreetMap highway words.")
                continue
            row.values["level"] = level
            footpath = value(fields, "has_footpath").lower()
            if footpath:
                row.values["has_footpath"] = footpath not in {"no", "none", "false", "0", "n"}
        if row.ref:
            seen[row.ref] = number
        if row.uid:
            seen_uids[row.uid] = number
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
        return geometry, "It has no usable position."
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
