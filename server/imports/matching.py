"""Finds the permanent ID that each row of a file belongs to, and lists what differs."""

import math
from collections import defaultdict
from dataclasses import dataclass, field

from django.contrib.gis.geos import GEOSException, GEOSGeometry

from register.changes import corrected
from register.models import PLACE_LAYERS, City, Place, Record, model_for
from register.nearby import metric

from .models import DataImport, Difference, Kind
from .readers import ReadResult, Row, first_text

MOVED = 0.5  # metres. Smaller moves are rounding.
SAME_NAME_WITHIN = 50  # metres, for a row whose ID is not known
NO_NAME_WITHIN = 2
OTHER_PLACE = 200  # metres. Same ID, another name and this far away: probably not the same place.
DIRECTIONS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]
FIELDS = ["type", "level", "has_footpath", "priority", "owner", "sector", "source_ref"]


@dataclass
class Known:
    """A record as the register has it."""

    record: Record
    metric: GEOSGeometry
    values: dict


@dataclass
class Result:
    differences: list[Difference] = field(default_factory=list)
    problems: list[dict] = field(default_factory=list)
    unchanged: int = 0


def known_records(data_import: DataImport) -> list[Known]:
    model = model_for(data_import.layer, data_import.source)
    records = model.objects.filter(city=data_import.city, source=data_import.source, layer=data_import.layer)
    records = records.prefetch_related("names")
    out = []
    for r in records:
        if isinstance(r, Place):
            values = {"type": r.type_id, "priority": r.priority, "owner": r.owner, "sector": r.sector}
        else:
            values = {"level": r.level, "has_footpath": r.has_footpath}
        values |= {f"name_{code}": text for code, text in r.texts().items()}
        values["source_ref"] = r.source_ref
        out.append(Known(r, metric(getattr(r, r.geometry_field), data_import.city), values))
    return out


def compare(data_import: DataImport, read: ReadResult) -> Result:
    city: City = data_import.city
    known = known_records(data_import)
    by_uid = {k.record.uid: k for k in known}
    by_ref = {k.record.source_ref: k for k in known if k.record.source_ref}
    result = Result()
    matches: dict[str, tuple[Row, GEOSGeometry]] = {}
    left: list[tuple[Row, GEOSGeometry]] = []

    for row in read.rows:
        shape = metric(row.geometry, city)
        match = by_uid.get(row.uid) if row.uid else None
        if row.uid and not match:
            text = f"Its permanent ID, {row.uid}, is not in this source's data."
            result.problems.append({"row": row.number, "name": first_text(_names(row.values)), "text": text})
            continue
        match = match or by_ref.get(row.ref)
        if match and match.record.uid not in matches:
            matches[match.record.uid] = (row, shape)
        elif match:
            text = f"It points to {match.record.uid}, which another row already uses."
            result.problems.append({"row": row.number, "name": first_text(_names(row.values)), "text": text})
        else:
            left.append((row, shape))

    spare = [k for k in known if k.record.uid not in matches]
    for i, uid in _pair(left, spare, data_import.layer).items():
        matches[uid] = left[i]
        left[i] = None  # type: ignore[call-overload]

    older = corrected(list(matches))
    for k in known:
        if k.record.uid in matches:
            row, shape = matches[k.record.uid]
            # A name that was corrected here stays, even when the source still has the old one.
            names = {n: v for n, v in row.values.items() if n.startswith("name_")}
            for n, v in names.items():
                if v in older.get((k.record.uid, n.removeprefix("name_")), ()):
                    del row.values[n]
            difference = _changes(data_import, k, row, shape)
            if difference:
                result.differences.append(difference)
            else:
                result.unchanged += 1
        elif not k.record.retired_at:
            # It may only be missing from this file, so it stays unless someone says otherwise.
            result.differences.append(_difference(data_import, Kind.MISSING, k, include=False))
    result.differences += [_new(data_import, *pair) for pair in left if pair]
    order = {Kind.CHANGED: 0, Kind.RETURNED: 1, Kind.NEW: 2, Kind.MISSING: 3}
    result.differences.sort(key=lambda d: (not d.doubtful, order[d.kind]))
    return result


def _pair(rows: list, spare: list[Known], layer: str) -> dict[int, str]:
    """Matches rows whose ID is unknown by what they are and where they are, nearest first."""
    cells: dict[tuple, list[Known]] = defaultdict(list)
    size = SAME_NAME_WITHIN
    for k in spare:
        c = k.metric.centroid
        cells[int(c.x // size), int(c.y // size)].append(k)
    options = []
    for i, (row, shape) in enumerate(rows):
        c = shape.centroid
        cx, cy = int(c.x // size), int(c.y // size)
        for k in (k for dx in (-1, 0, 1) for dy in (-1, 0, 1) for k in cells.get((cx + dx, cy + dy), [])):
            far = c.distance(k.metric.centroid)
            if far <= _reach(row, shape, k, layer):
                options.append((far, i, k.record.uid))
    found: dict[int, str] = {}
    used: set[str] = set()
    for _, i, uid in sorted(options):
        if i not in found and uid not in used:
            found[i] = uid
            used.add(uid)
    return found


def _reach(row: Row, shape: GEOSGeometry, k: Known, layer: str) -> float:
    """How far apart a row and a record may be and still be the same thing. Below zero means never."""
    if row.values.get("type") != k.values.get("type"):
        return -1
    if layer not in PLACE_LAYERS:
        size, old = (shape.area or shape.length), (k.metric.area or k.metric.length)
        return NO_NAME_WITHIN if abs(size - old) <= 0.02 * max(size, old) else -1
    names = [(_plain(row.values.get(n)), _plain(k.values.get(n))) for n in _name_fields(row.values, k.values)]
    if any(a and a == b for a, b in names) and not any(a and b and a != b for a, b in names):
        return SAME_NAME_WITHIN
    return NO_NAME_WITHIN if not any(a for a, _ in names) else -1


def _name_fields(*values: dict) -> list[str]:
    """The names in any of these, each under its field: name_en, name_mr and so on."""
    return sorted({key for v in values for key in v if key.startswith("name_")})


def _names(values: dict) -> dict[str, str]:
    return {key.removeprefix("name_"): text for key, text in values.items() if key.startswith("name_") and text}


def _plain(name: str | None) -> str:
    return " ".join((name or "").casefold().split())


def _changes(data_import: DataImport, k: Known, row: Row, shape: GEOSGeometry) -> Difference | None:
    changes: list[dict] = []
    values = {**row.values, **({"source_ref": row.ref} if row.ref else {})}
    for name in (*_name_fields(values), *FIELDS):
        # An empty cell says nothing, so it never wipes what the register knows.
        if name in values and values[name] != k.values.get(name):
            changes.append({"field": name, "before": k.values.get(name), "after": values[name]})
    move = _move(k.metric, shape)
    if move:
        changes.append(move)
    both = [n for n in _name_fields(values) if values[n] and k.values.get(n)]
    renamed = bool(both) and all(_plain(values[n]) != _plain(k.values[n]) for n in both)
    doubtful = bool(renamed and move and move.get("metres", 0) > OTHER_PLACE)
    if k.record.retired_at:
        return _difference(data_import, Kind.RETURNED, k, row, changes, doubtful=doubtful, include=not doubtful)
    if not changes:
        return None
    return _difference(data_import, Kind.CHANGED, k, row, changes, doubtful=doubtful, include=not doubtful)


def _move(old: GEOSGeometry, new: GEOSGeometry) -> dict | None:
    a, b = old.centroid, new.centroid
    metres = a.distance(b)
    if old.geom_type == new.geom_type == "Point":
        if metres <= MOVED:
            return None
    elif _same_shape(old, new):
        return None
    turn = math.degrees(math.atan2(b.x - a.x, b.y - a.y)) % 360
    return {
        "field": "position" if old.geom_type == "Point" else "shape",
        "metres": round(metres, 1),
        "direction": DIRECTIONS[round(turn / 45) % 8],
    }


def _same_shape(old: GEOSGeometry, new: GEOSGeometry) -> bool:
    if old.equals_exact(new, MOVED):
        return True
    try:
        # The same outline may start at another corner or run the other way.
        edges = old.boundary if old.area else old, new.boundary if new.area else new
        return edges[0].buffer(MOVED).contains(edges[1]) and edges[1].buffer(MOVED).contains(edges[0])
    except GEOSException:
        return False


def _difference(data_import, kind, k: Known, row: Row | None = None, changes=(), **extra) -> Difference:
    return Difference(
        data_import=data_import,
        kind=kind,
        uid=k.record.uid,
        source_ref=k.record.source_ref,
        names=_names(k.values),
        type=k.values.get("type") or "",
        changes=list(changes),
        values={**row.values, **({"source_ref": row.ref} if row.ref else {})} if row else {},
        old_geometry=getattr(k.record, k.record.geometry_field),
        new_geometry=row.geometry if row else None,
        **extra,
    )


def _new(data_import: DataImport, row: Row, _shape: GEOSGeometry) -> Difference:
    return Difference(
        data_import=data_import,
        kind=Kind.NEW,
        source_ref=row.ref,
        names=_names(row.values),
        type=row.values.get("type", ""),
        values={**row.values, "source_ref": row.ref},
        new_geometry=row.geometry,
    )
