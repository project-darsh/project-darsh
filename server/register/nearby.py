"""The surroundings of one spot, for the small maps beside a record."""

from django.contrib.gis.db.models.functions import Transform
from django.contrib.gis.geos import GEOSGeometry, LinearRing, LineString, Point, Polygon

from .models import City, Layer, OpenFeature, PartnerFeature, Place

RADIUS = 220  # metres
MOST = 2000


def metric(geometry: GEOSGeometry, city: City) -> GEOSGeometry:
    return geometry.transform(city.srid, clone=True)


def lines(geometry: GEOSGeometry, centre: Point) -> list[list[list[float]]]:
    """Any shape as a list of lines, in metres east and north of the centre."""
    if geometry.geom_type == "Point":
        return [[[round(geometry.x - centre.x, 2), round(geometry.y - centre.y, 2)]]]
    if geometry.geom_type == "LineString":
        return [[[round(x - centre.x, 2), round(y - centre.y, 2)] for x, y in geometry.coords]]
    return [line for part in geometry for line in lines(_ring(part), centre)]


def _ring(part: GEOSGeometry) -> GEOSGeometry:
    return LineString(part.coords, srid=part.srid) if isinstance(part, LinearRing) else part


def local_name(record, city: City) -> str:
    """In the first of the city's languages that has one."""
    texts = record.texts()
    return next((texts[code] for code in city.languages if texts.get(code)), record.label)


def surroundings(city: City, spot: GEOSGeometry, skip: str = "") -> tuple[Point, list[dict]]:
    """Returns the middle of the small map in metres, and what is around it."""
    centre = metric(spot, city).centroid
    box = Polygon.from_bbox((centre.x - RADIUS, centre.y - RADIUS, centre.x + RADIUS, centre.y + RADIUS))
    box.srid = city.srid
    area = box.transform(4326, clone=True)
    found: list[dict] = []
    for model in (OpenFeature, PartnerFeature):
        rows = (
            model.objects.filter(city=city, retired_at=None, shape__intersects=area)
            .exclude(uid=skip)
            .prefetch_related("names")
            .annotate(metres=Transform("shape", city.srid))[:MOST]
        )
        for r in rows:
            found.append(
                {
                    "uid": r.uid,
                    "layer": r.layer,
                    "level": r.level,
                    "type": None,
                    "name": local_name(r, city),
                    "lines": lines(r.metres, centre),
                }
            )
    places = (
        Place.objects.filter(city=city, retired_at=None, position__within=area)
        .exclude(uid=skip)
        .prefetch_related("names")
        .annotate(metres=Transform("position", city.srid))[:MOST]
    )
    for p in places:
        found.append(
            {
                "uid": p.uid,
                "layer": Layer.PLACES.value,
                "level": None,
                "type": p.type_id,
                "name": local_name(p, city),
                "lines": lines(p.metres, centre),
            }
        )
    return centre, found
