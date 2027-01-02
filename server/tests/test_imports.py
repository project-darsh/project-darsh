import io
import zipfile

import pytest
from conftest import geojson, place, shape, spot

from imports.models import DataImport
from register.models import OpenFeature, PartnerFeature, Place, PlaceName

TOWN = [
    place("t1", "Toilet", "शौचालय", at=(0, 0)),
    place("h1", "Hospital", "रुग्णालय", "hospital", at=(100, 50)),
    place("s1", "Library", "ग्रंथालय", "library", at=(-80, 20)),
]
ROADS = [
    shape("r1", "LineString", [(0, 0), (100, 0), (200, 10)], name="Udyan Road", highway="primary"),
    shape("r2", "LineString", [(0, 0), (0, 90)], highway="footway"),
]


def kinds(data_import):
    return [(d.kind, d.uid) for d in data_import.differences.all()]


def ids(model=Place):
    return dict(model.objects.values_list("source_ref", "uid"))


def without_ids(*features):
    return [{**f, "properties": {k: v for k, v in f["properties"].items() if k != "id"}} for f in features]


def test_nothing_changes_before_acceptance(upload):
    first = upload(geojson(*TOWN))
    assert first.status == "ready"
    assert [d.kind for d in first.differences.all()] == ["new"] * 3
    assert not Place.objects.exists()


@pytest.mark.parametrize(("layer", "features", "model"), [("places", TOWN, Place), ("streets", ROADS, PartnerFeature)])
@pytest.mark.parametrize("has_ids", [True, False])
def test_same_file_twice_keeps_every_id_and_lists_nothing(upload, accept, layer, features, model, has_ids):
    """The check that step 2 of the build plan has to pass."""
    data = geojson(*(features if has_ids else without_ids(*features)))
    assert accept(upload(data, layer=layer)).status == "accepted"
    before = list(model.objects.order_by("uid").values())
    again = upload(data, layer=layer)
    assert again.unchanged == len(features)
    assert kinds(again) == []
    assert list(model.objects.order_by("uid").values()) == before


def test_only_real_changes_are_listed(upload, accept):
    accept(upload(geojson(*TOWN)))
    known = ids()
    update = upload(
        geojson(
            place("t1", "Toilet", "शौचालय", at=(10, 10)),
            place("h1", "City Hospital", "रुग्णालय", "hospital", at=(100.2, 50)),
            place("g1", "Garden", "उद्यान", "garden", at=(30, 90)),
        )
    )
    found = {(d.kind, d.uid): d for d in update.differences.all()}
    assert set(found) == {("changed", known["t1"]), ("changed", known["h1"]), ("new", ""), ("missing", known["s1"])}
    assert found["changed", known["t1"]].changes == [{"field": "position", "metres": 14.1, "direction": "north-east"}]
    assert found["changed", known["h1"]].changes == [
        {"field": "name_en", "before": "Hospital", "after": "City Hospital"}
    ]
    assert found["missing", known["s1"]].include is False

    accept(update)
    assert {k: v for k, v in ids().items() if k in known} == known
    assert ids()["g1"] == "TST-P-00004"
    assert Place.objects.get(uid=known["s1"]).retired_at is None
    assert Place.objects.get(uid=known["h1"]).name("en") == "City Hospital"
    assert Place.objects.get(uid=known["t1"]).version == 2


def test_a_retired_place_gets_its_old_id_back(upload, accept):
    accept(upload(geojson(*TOWN)))
    library = ids()["s1"]
    gone = upload(geojson(*TOWN[:2]))
    gone.differences.update(include=True)
    accept(gone)
    assert Place.objects.get(uid=library).retired_at is not None
    assert kinds(upload(geojson(*TOWN[:2]))) == []
    back = upload(geojson(*TOWN))
    assert kinds(back) == [("returned", library)]
    accept(back)
    assert Place.objects.get(uid=library).retired_at is None


def test_renumbered_file_still_finds_its_places(upload, accept):
    accept(upload(geojson(*TOWN)))
    known = ids()
    renumbered = [{**f, "properties": {**f["properties"], "id": f"new-{i}"}} for i, f in enumerate(TOWN)]
    again = upload(geojson(*renumbered))
    assert sorted(kinds(again)) == sorted(("changed", uid) for uid in known.values())
    assert {c["field"] for d in again.differences.all() for c in d.changes} == {"source_ref"}


def test_another_place_with_a_reused_id_is_left_out(upload, accept):
    accept(upload(geojson(*TOWN)))
    reused = upload(geojson(place("t1", "Bus depot", "आगार", at=(900, 900)), *TOWN[1:]))
    [difference] = reused.differences.all()
    assert difference.doubtful and not difference.include


def test_a_changed_name_loses_only_its_own_approval(upload, accept, people):
    from django.utils import timezone

    accept(upload(geojson(*TOWN)))
    PlaceName.objects.update(approved_by=people["approver"], approved_at=timezone.now())
    accept(upload(geojson(place("t1", "Public toilet", "शौचालय"), *TOWN[1:])))
    names = {n.language: n for n in Place.objects.get(source_ref="t1").names.all()}
    assert names["en"].text == "Public toilet" and names["en"].approved_at is None
    assert names["mr"].approved_at is not None


def test_empty_cells_do_not_wipe_known_values(upload, accept):
    accept(upload(geojson(*TOWN)))
    assert kinds(upload(geojson(place("t1", "Toilet", ""), *TOWN[1:]))) == []


def test_open_map_data_stays_in_its_own_table(upload, accept, osm):
    accept(upload(geojson(*ROADS), layer="streets", source=osm))
    assert OpenFeature.objects.count() == 2
    assert not PartnerFeature.objects.exists()
    assert set(OpenFeature.objects.values_list("level", flat=True)) == {1, 4}


def test_sources_do_not_touch_each_other(upload, accept, osm):
    accept(upload(geojson(*TOWN)))
    other = upload(geojson(*TOWN), source=osm)
    assert [d.kind for d in other.differences.all()] == ["new"] * 3


def test_register_changed_while_waiting(upload, accept):
    accept(upload(geojson(*TOWN)))
    slow = upload(geojson(place("t1", "Toilet A", "शौचालय"), *TOWN[1:]))
    accept(upload(geojson(place("t1", "Toilet B", "शौचालय"), *TOWN[1:])))
    accept(slow)
    assert slow.status == "reading"
    assert Place.objects.get(source_ref="t1").name("en") == "Toilet B"


def test_bad_rows_are_listed_and_the_rest_goes_on(upload):
    swapped = place("x", "Toilet")
    swapped["geometry"]["coordinates"].reverse()
    read = upload(geojson(*TOWN, place("y", "Kiosk", type="kiosk"), swapped, place("t1", "Toilet"),
                          {"type": "Feature", "properties": {}, "geometry": None}))  # fmt: skip
    texts = [p["text"] for p in read.problems]
    assert read.records == 7 and read.problem_count == 4
    assert "“kiosk” is not a location type" in texts[0]
    assert "look swapped" in texts[1]
    assert "already used in row 1" in texts[2]
    assert "no usable position" in texts[3]
    assert read.differences.count() == 3


def test_moved_start_corner_is_not_a_change(upload, accept):
    corners = [(0, 0), (20, 0), (20, 20), (0, 20)]
    accept(upload(geojson(shape("b1", "Polygon", [*corners, corners[0]])), layer="buildings"))
    turned = corners[2:] + corners[:2]
    assert kinds(upload(geojson(shape("b1", "Polygon", [*turned, turned[0]])), layer="buildings")) == []
    bigger = [(0, 0), (20, 0), (20, 25), (0, 25), (0, 0)]
    [d] = upload(geojson(shape("b1", "Polygon", bigger)), layer="buildings").differences.all()
    assert d.changes[0]["field"] == "shape"


def test_broken_outline_is_repaired(upload):
    bow = [(0, 0), (20, 20), (20, 0), (0, 20), (0, 0)]
    read = upload(geojson(shape("b1", "Polygon", bow)), layer="buildings")
    assert read.differences.get().new_geometry.valid


def zipped(**files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, data in files.items():
            z.writestr(name.replace("__", "."), data)
    return out.getvalue()


def test_bus_feed(upload, accept):
    lon, lat = spot()
    stops = f"stop_id,stop_name,stop_lat,stop_lon,location_type\n1,Market,{lat},{lon},\n2,Big station,{lat},{lon},1\n"
    accept(upload(zipped(stops__txt=stops), "bus.zip", layer="stops"))
    assert Place.objects.get().uid == "TST-B-00001"


def test_csv_with_heading_row(upload):
    lon, lat = spot()
    read = upload(f"id,name,name_mr,type,latitude,longitude\n7,School,शाळा,school,{lat},{lon}\n".encode(), "a.csv")
    assert read.differences.get().names == {"en": "School", "mr": "शाळा"}


@pytest.mark.parametrize("driver", ["ESRI Shapefile", "GPKG"])
def test_gis_program_files(upload, tmp_path, driver):
    """Files in the metric system that GIS staff use, written by GDAL itself."""
    import shutil
    import subprocess

    if not shutil.which("ogr2ogr"):
        pytest.skip("needs ogr2ogr")
    (tmp_path / "in.geojson").write_bytes(geojson(*TOWN))
    out = tmp_path / ("out.gpkg" if driver == "GPKG" else "out.shp")
    subprocess.run(
        ["ogr2ogr", "-f", driver, "-t_srs", "EPSG:32643", "-lco", "ENCODING=UTF-8", out, tmp_path / "in.geojson"],
        check=True, capture_output=True,
    )  # fmt: skip
    if driver == "GPKG":
        read = upload(out.read_bytes(), "town.gpkg")
    else:
        parts = {f"town__{p.suffix[1:]}": p.read_bytes() for p in tmp_path.glob("out.*")}
        read = upload(zipped(**parts), "town.zip")
    assert read.status == "ready", read.message
    d = read.differences.get(source_ref="h1")
    assert d.names["mr"] == "रुग्णालय"
    assert d.new_geometry.coords == pytest.approx(spot(100, 50), abs=1e-7)


@pytest.mark.parametrize(
    ("name", "data", "says"),
    [
        ("a.geojson", b"{", "not a complete GeoJSON"),
        ("a.geojson", b'{"type": "FeatureCollection", "features": []}', "no records"),
        ("a.geojson", "{}".encode("utf-16"), "UTF-8"),
        ("a.csv", b"id,name\n1,x\n", "latitude"),
        ("a.zip", b"nope", "damaged"),
        ("a.zip", zipped(a__txt="x"), "1 to 50 shapefiles"),
        ("a.zip", zipped(a__shp="x", a__shx="x", a__dbf="x"), "no .prj"),
        ("a.zip", zipped(a__shp="<OGRVRTDataSource>", a__shx="x", a__dbf="x", a__prj="x"), "not a real shapefile"),
        ("a.gpkg", b"<OGRVRTDataSource/>", "not a GeoPackage"),
        ("a.vrt", b"<OGRVRTDataSource/>", "Use a GeoJSON"),
    ],
)
def test_unreadable_files_say_what_to_do(upload, name, data, says):
    read = upload(data, name)
    assert read.status == "failed"
    assert says in read.message


def test_zip_that_grows_too_large(upload, settings):
    settings.IMPORT_MAX_UNZIPPED = 1000
    assert "too large" in upload(zipped(stops__txt="x" * 5000), "bomb.zip", layer="stops").message


def test_cancelled_while_reading(upload, town):
    done = upload(geojson(*TOWN))
    DataImport.objects.filter(pk=done.pk).update(status="cancelled")
    from imports.tasks import read_import

    read_import(done.pk)
    done.refresh_from_db()
    assert done.status == "cancelled"
