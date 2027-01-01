"""Map data for the engine: what the register holds in one area, in the metric position system of its city."""

import hashlib
import math
from collections.abc import Iterable

from django.contrib.gis.db.models.functions import ForcePolygonCW, Transform
from django.contrib.gis.geos import GEOSGeometry, Polygon
from django.db.models import Max

from imports.models import DataImport
from register.models import City, Layer, OpenFeature, PartnerFeature, Place, Source

from .scene import Base, Frame, Locations, Names, Scene, frames, walk

MOST = 60_000
WIDEST = 40_000  # metres
BASE_LAYERS = {
    "streets": Layer.STREETS,
    "buildings": Layer.BUILDINGS,
    "parks": Layer.PARKS,
    "water": Layer.WATER,
    "metroline": Layer.METRO,
}
Box = tuple[float, float, float, float]


class TooMuch(ValueError):
    """The area holds more than one map can show."""


def _area(city: City, box: Box) -> Polygon:
    area = Polygon.from_bbox(box)
    area.srid = city.srid
    return area.transform(4326, clone=True)


def _in_area(model, city: City, area: Polygon, field: str):
    return model.objects.filter(city=city, retired_at=None, **{f"{field}__intersects": area})


def _points(coords: Iterable) -> list[list[float]]:
    return [[round(x, 2), round(y, 2)] for x, y, *_ in coords]


def _parts(shape: GEOSGeometry) -> tuple[list, list]:
    """Splits any shape into lines and rings. A ring does not repeat its first point."""
    lines, rings = [], []
    if shape.geom_type == "Polygon":
        rings = [_points(ring.coords[:-1]) for ring in shape]
    elif shape.geom_type == "LineString":
        lines = [_points(shape.coords)]
    elif shape.num_geom > 1 or shape.geom_type.startswith(("Multi", "Geometry")):
        for part in shape:
            more_lines, more_rings = _parts(part)
            lines += more_lines
            rings += more_rings
    return lines, rings


def stamp(city: City) -> str:
    """Changes whenever the register of the city may have changed."""
    last = DataImport.objects.filter(city=city, status="accepted").aggregate(n=Max("decided_at"), i=Max("id"))
    sources = Source.objects.order_by("id").values_list("id", "credit", "name")
    return hashlib.sha256(repr((city.pk, last, list(sources))).encode()).hexdigest()[:20]


def map_data(city: City, box: Box, layers: set[str]) -> dict:
    """What lies in the box. `layers` holds base map layers, and "places" for all places and stops."""
    area = _area(city, box)
    out: dict = {k: [] for k in ("streets", "buildings", "parks", "waterLines", "waterAreas", "metroLines", "places")}
    sources: set[int] = set()
    dates = []
    total = 0
    wanted = [layer for name, layer in BASE_LAYERS.items() if name in layers]
    for model in (OpenFeature, PartnerFeature) if wanted else ():
        # Holes run the other way round than outlines, which is how the engine tells them apart.
        rows = (
            _in_area(model, city, area, "shape")
            .filter(layer__in=wanted)
            .annotate(metres=ForcePolygonCW(Transform("shape", city.srid)))
            .order_by("uid")[: MOST + 1 - total]
        )
        for r in rows:
            total += 1
            sources.add(r.source_id)
            dates.append(r.data_date)
            lines, rings = _parts(r.metres)
            if r.layer == Layer.STREETS:
                for pts in lines:
                    out["streets"].append(
                        {"id": r.uid, "lvl": r.level or 3, "en": r.name_en, "mr": r.name_mr, "pts": pts}
                    )
            elif r.layer == Layer.BUILDINGS:
                out["buildings"] += rings
            elif r.layer == Layer.PARKS and rings:
                out["parks"].append({"id": r.uid, "rings": rings})
            elif r.layer == Layer.WATER:
                out["waterLines"] += lines
                out["waterAreas"] += rings
            elif r.layer == Layer.METRO:
                out["metroLines"] += lines
    if "places" in layers:
        rows = (
            _in_area(Place, city, area, "position")
            .annotate(metres=Transform("position", city.srid))
            .prefetch_related("names")
            .order_by("priority", "uid")[: MOST + 1 - total]
        )
        for p in rows:
            total += 1
            sources.add(p.source_id)
            dates.append(p.data_date)
            out["places"].append(
                {"id": p.uid, "type": p.type_id, "en": p.name("en"), "mr": p.name("mr"),
                 "x": round(p.metres.x, 2), "y": round(p.metres.y, 2)}
            )  # fmt: skip
    if total > MOST:
        raise TooMuch("This map frame covers too much ground. Choose a larger map scale, or hide the buildings.")
    credits = Source.objects.filter(pk__in=sources).order_by("id")
    out["credits"] = [s.credit or s.publisher or s.name for s in credits]
    out["data_date"] = max(dates).isoformat() if dates else None
    return out


def records_used(city: City, scene: Scene) -> list[str]:
    """The records inside the map frames, as far as a layer shows them."""
    found: set[str] = set()
    for frame in frames(scene):
        area = frame_area(city, frame)
        inside = [layer for layer, _ in walk(frame.layers) if not layer.hidden]
        types = {x.src for x in inside if isinstance(x, Locations)}
        if types:
            found.update(_in_area(Place, city, area, "position").filter(type__in=types).values_list("uid", flat=True))
        base = {BASE_LAYERS[x.src] for x in inside if isinstance(x, Base) and x.src in BASE_LAYERS}
        if any(isinstance(x, Names) for x in inside):
            base.add(Layer.STREETS)
        base.discard(Layer.BUILDINGS)
        if base:
            for model in (OpenFeature, PartnerFeature):
                rows = _in_area(model, city, area, "shape").filter(layer__in=base)
                found.update(rows.values_list("uid", flat=True))
    return sorted(found)


def frame_area(city: City, frame: Frame) -> Polygon:
    """The ground that a map frame shows, turned to its facing direction."""
    turn = math.radians(frame.bearing)
    c, s, k = math.cos(turn), math.sin(turn), frame.scale / 1000
    corners = []
    for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1)):
        a, b = a * frame.w / 2 * k, b * frame.h / 2 * k
        corners.append((frame.cx + a * c + b * s, frame.cy - a * s + b * c))
    return Polygon(corners, srid=city.srid).transform(4326, clone=True)


def what_it_shows(scene: Scene) -> list:
    """The parts of a scene that decide which records it uses."""
    return [
        (f.cx, f.cy, f.w, f.h, f.scale, f.bearing, f.hidden,
         sorted((x.kind, x.src if isinstance(x, Base | Locations) else "") for x, _ in walk(f.layers) if not x.hidden))
        for f in frames(scene)
    ]  # fmt: skip
