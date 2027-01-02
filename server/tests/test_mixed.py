"""One file with several kinds of data, as people download it from OpenStreetMap or get it from a city office."""

import io
import shutil
import subprocess
import zipfile

import pytest
from conftest import geojson, place, shape, spot

from imports.models import DataImport
from people.models import Activity
from register.models import OpenFeature, PartnerFeature, Place


def box(x, y, size=20):
    return [(x, y), (x + size, y), (x + size, y + size), (x, y + size), (x, y)]


def dot(ref, at=(0, 0), **tags):
    return {"type": "Feature", "id": ref, "properties": tags, "geometry": {"type": "Point", "coordinates": spot(*at)}}


def drawn(ref, kind, points, **tags):
    return {**shape(None, kind, points, **tags), "id": ref}


TOWN = [
    dot("node/1", (0, 0), amenity="toilets", name="Toilet"),
    dot("node/2", (300, 0), highway="bus_stop", name="Market"),
    dot("node/3", (600, 0), railway="station", station="subway", name="Metro East"),
    dot("node/4", (0, 300), railway="station", name="Old railway"),
    dot("node/5", (0, 320), amenity="bench"),
    drawn("way/1", "LineString", [(0, 0), (600, 0)], highway="primary", name="Main Road"),
    drawn("way/2", "LineString", [(0, 0), (0, 300)], highway="residential_link"),
    drawn("way/3", "LineString", [(0, 50), (600, 50)], railway="subway"),
    drawn("way/4", "LineString", [(0, 90), (600, 90)], waterway="river", name="River"),
    drawn("way/5", "Polygon", box(40, 10), building="yes"),
    drawn("way/6", "Polygon", box(100, 100), building="hospital", amenity="hospital", name="City Hospital"),
    drawn("way/7", "Polygon", box(200, 100, 60), leisure="park", name="Park"),
    drawn("way/8", "Polygon", box(300, 100, 60), natural="water"),
]


@pytest.fixture
def mixed(upload, osm):
    def run(*features, name="map.geojson", **extra):
        data = features[0] if isinstance(features[0], bytes) else geojson(*features)
        return upload(data, name, layer="mixed", **{"source": osm, **extra})

    return run


def sorted_as(data_import):
    return {g["word"]: (g["layer"], g["type"], g["level"]) for g in data_import.groups}


def test_each_record_finds_its_kind(mixed):
    read = mixed(*TOWN)
    assert read.status == "ready" and read.message == ""
    assert sorted_as(read) == {
        "amenity: toilets": ("places", "toilet", None),
        "highway: bus_stop": ("stops", "stop", None),
        "railway: station (metro)": ("places", "metro", None),
        "railway: station": ("", "", None),
        "amenity: bench": ("", "", None),
        "highway: primary": ("streets", "", 1),
        "highway: residential_link": ("streets", "", 3),
        "railway: subway": ("metro", "", None),
        "waterway: river": ("water", "", None),
        "building": ("buildings", "", None),
        "amenity: hospital": ("places", "hospital", None),
        "leisure: park": ("parks", "", None),
        "natural: water": ("water", "", None),
    }
    assert read.records == len(TOWN) and read.problem_count == 0
    # The hospital is a building and a place, and two records have no kind.
    assert read.differences.count() == len(TOWN) - 2 + 1
    assert read.layers == ["buildings", "metro", "parks", "places", "stops", "streets", "water"]


def test_all_kinds_reach_the_register_and_come_back_unchanged(mixed, accept):
    assert accept(mixed(*TOWN)).status == "accepted"
    assert sorted(OpenFeature.objects.values_list("layer", flat=True)) == [
        "buildings", "buildings", "metro", "parks", "streets", "streets", "water", "water",
    ]  # fmt: skip
    assert {p.source_ref: p.uid[:5] for p in Place.objects.all()} == {
        "node/1": "TST-P", "node/2": "TST-B", "node/3": "TST-P", "way/6": "TST-P",
    }  # fmt: skip
    hospital = Place.objects.get(source_ref="way/6")
    outline = OpenFeature.objects.get(source_ref="way/6")
    assert outline.shape.contains(hospital.position)
    again = mixed(*TOWN)
    assert again.differences.count() == 0 and again.unchanged == len(TOWN) - 1


def test_a_smaller_file_says_nothing_about_the_rest_of_the_city(mixed, accept):
    far = dot("node/9", (5000, 5000), amenity="toilets", name="Far toilet")
    accept(mixed(*TOWN, far))
    Place.objects.update(data_date="2020-01-01")
    left = [f for f in TOWN if f["id"] not in ("node/3", "node/2")]
    read = mixed(*left)
    # Inside the area one place is gone. The only bus stop is gone too, but the file has no stops at all.
    assert [(d.kind, d.source_ref, d.include) for d in read.differences.all()] == [("missing", "node/3", False)]
    accept_all = DataImport.objects.filter(pk=read.pk)
    read.differences.update(include=True)
    accept(accept_all.get())
    dates = {p.source_ref: str(p.data_date) for p in Place.objects.all()}
    assert dates["node/9"] == dates["node/2"] == "2020-01-01" and dates["node/1"] != "2020-01-01"
    assert Place.objects.get(source_ref="node/9").retired_at is None


def test_the_same_place_twice_is_doubtful(mixed, accept):
    outline = drawn("way/20", "Polygon", box(100, 100), amenity="hospital", name="City Hospital")
    point = dot("node/20", (115, 105), amenity="hospital", name="City Hospital")
    other = dot("node/21", (120, 110), amenity="hospital", name="Eye clinic")
    read = mixed(point, outline, other)
    found = {d.source_ref: (d.doubtful, d.include) for d in read.differences.all()}
    assert found == {"node/20": (False, True), "way/20": (True, False), "node/21": (False, True)}
    accept(read)
    assert Place.objects.count() == 2
    # Left out once, it is not added without asking later either.
    [d] = mixed(point, outline, other).differences.all()
    assert (d.source_ref, d.doubtful, d.include) == ("way/20", True, False)


def test_an_editor_corrects_what_darsh_made_of_it(mixed, as_, osm, town, upload):
    read = mixed(*TOWN, source=osm)
    editor = as_("editor")
    url = f"/api/imports/{read.pk}"
    groups = {g["word"]: g for g in editor.get(url).json()["groups"]}

    def sort(**choice):
        return editor.post(f"{url}/sort", {"choices": [choice]}, format="json")

    bench, station = groups["amenity: bench"]["key"], groups["railway: station"]["key"]
    assert "cannot be streets" in str(sort(key=bench, layer="streets", level=1).json())
    assert "what kind of place" in str(sort(key=bench, layer="places").json())
    assert sort(key="nothing", layer="").status_code == 400
    assert as_("approver").post(f"{url}/sort", {"choices": []}, format="json").status_code == 403
    done = editor.post(
        f"{url}/sort",
        {"choices": [
            {"key": station, "layer": "places", "type": "metro"},
            {"key": groups["leisure: park"]["key"], "layer": ""},
        ]},
        format="json",
    )  # fmt: skip
    assert done.status_code == 200 and done.json()["status"] == "reading"
    assert Activity.objects.filter(action="sorted import").exists()
    # Until it has been read again, nobody can send the old list.
    assert editor.post(f"{url}/send").status_code == 409

    from imports.tasks import read_import

    read_import(read.pk)
    read.refresh_from_db()
    assert sorted_as(read)["railway: station"] == ("places", "metro", None)
    assert "parks" not in read.layers
    assert read.differences.filter(type="metro").count() == 2

    # The next file from this source starts with the same choices.
    from django.core.files.uploadedfile import SimpleUploadedFile

    form = {"file": SimpleUploadedFile("later.geojson", geojson(*TOWN)), "city": "TST", "source": osm.pk,
            "layer": "mixed", "data_date": "2027-01-01"}  # fmt: skip
    later = DataImport.objects.get(pk=editor.post("/api/imports", form).json()["id"])
    read_import(later.pk)
    later.refresh_from_db()
    chosen = {g["word"]: g["layer"] for g in later.groups if g["chosen"]}
    assert chosen == {"railway: station": "places", "leisure: park": ""}


def test_choosing_all_leaves_doubtful_ones_for_a_person(mixed, as_):
    twice = [dot(f"node/{i}", (i, 0), amenity="toilets", name="Toilet") for i in (1, 5)]
    read = mixed(*twice, TOWN[1])
    url = f"/api/imports/{read.pk}/differences"
    as_("editor").post(f"{url}/choose", {"include": True}, format="json")
    assert read.differences.filter(include=True).count() == 2
    assert as_("editor").get(f"{url}?layer=stops").json()["count"] == 1


def test_data_from_a_city_office_is_sorted_by_its_layer_names(mixed, source, tmp_path):
    layers = {
        "Roads_2026": [
            shape(1, "LineString", [(0, 0), (90, 0)], name="A", level=2),
            shape(2, "LineString", [(0, 9), (90, 9)]),
        ],
        "Building footprints": [shape(1, "Polygon", box(0, 0))],
        "Amenities": [place(7, "School", type="school"), place(8, "Kiosk", type="kiosk")],
    }  # fmt: skip
    out = tmp_path / "office.gpkg"
    for name, features in layers.items():
        (tmp_path / "in.geojson").write_bytes(geojson(*features))
        _ogr("-f", "GPKG", "-update", "-append", "-nln", name, out, tmp_path / "in.geojson")
    read = mixed(out.read_bytes(), name="office.gpkg", source=source)
    assert read.status == "ready", read.message
    found = {(g["part"], g["word"]): (g["layer"], g["type"], g["level"], g["complete"]) for g in read.groups}
    assert found == {
        ("Roads_2026", "level: 2"): ("streets", "", 2, True),
        ("Roads_2026", ""): ("streets", "", None, False),
        ("Building footprints", ""): ("buildings", "", None, True),
        ("Amenities", "type: school"): ("places", "school", None, True),
        ("Amenities", "type: kiosk"): ("", "", None, False),
    }
    assert read.differences.count() == 3


def test_a_zip_with_many_shapefiles(mixed, accept, tmp_path):
    """Geofabrik hands out OpenStreetMap like this, with the type of everything in the column fclass."""
    parts = {
        "gis_osm_roads_free_1": [shape(None, "LineString", [(0, 0), (90, 0)], osm_id="11", fclass="secondary")],
        "gis_osm_buildings_a_free_1": [shape(None, "Polygon", box(0, 0), osm_id="12", fclass="building", type="house")],
        "gis_osm_landuse_a_free_1": [
            shape(None, "Polygon", box(50, 0), osm_id="13", fclass="park"),
            shape(None, "Polygon", box(90, 0), osm_id="14", fclass="residential"),
        ],
        "gis_osm_pois_a_free_1": [shape(None, "Polygon", box(50, 0), osm_id="13", fclass="park")],
    }
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, features in parts.items():
            (tmp_path / "in.geojson").write_bytes(geojson(*features))
            _ogr("-f", "ESRI Shapefile", tmp_path / f"{name}.shp", tmp_path / "in.geojson")
            for p in tmp_path.glob(f"{name}.*"):
                z.write(p, f"pune/{p.name}")
    read = mixed(out.getvalue(), name="pune.zip")
    assert read.status == "ready", read.message
    assert {d.source_ref: d.layer for d in read.differences.all()} == {
        "11": "streets",
        "12": "buildings",
        "13": "parks",
    }
    [twice] = read.problems
    assert "already used in row 1 of gis_osm_landuse_a_free_1" in twice["text"]
    accept(read)
    assert OpenFeature.objects.count() == 3 and not PartnerFeature.objects.exists()


def test_a_file_straight_from_openstreetmap(mixed, source):
    corners = [spot(*p) for p in ((0, 0), (30, 0), (30, 30), (0, 30), (80, 80))]
    tags = '<tag k="amenity" v="toilets"/><tag k="name" v="&quot;New&quot; toilet"/><tag k="name:mr" v="शौचालय"/>'
    nodes = "".join(
        f'<node id="{i}" version="1" lon="{x}" lat="{y}">{tags if i == 5 else ""}</node>'
        for i, (x, y) in enumerate(corners, 1)
    )  # fmt: skip
    ways = (
        '<way id="5" version="1"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/>'
        '<tag k="building" v="yes"/></way>'
        '<way id="6" version="1"><nd ref="1"/><nd ref="5"/><tag k="highway" v="footway"/></way>'
    )
    data = f'<?xml version="1.0" encoding="UTF-8"?><osm version="0.6">{nodes}{ways}</osm>'.encode()
    _ogr("--version")
    read = mixed(data, name="map.osm", source=source)
    assert read.status == "ready", read.message
    assert "not marked as OpenStreetMap" in read.message
    found = {d.source_ref: (d.layer, d.names) for d in read.differences.all()}
    assert found == {
        "node/5": ("places", {"en": '"New" toilet', "mr": "शौचालय"}), "way/5": ("buildings", {}),
        "way/6": ("streets", {}),
    }  # fmt: skip


def test_a_broken_openstreetmap_file_is_refused(mixed):
    _ogr("--version")
    read = mixed(b"<osm version='0.6'><node id='1'", name="map.osm")
    assert read.status == "failed" and "not a complete OpenStreetMap file" in read.message


def test_one_kind_from_a_file_with_more_says_what_to_choose(upload, tmp_path):
    for name in ("a", "b"):
        (tmp_path / "in.geojson").write_bytes(geojson(TOWN[0]))
        _ogr("-f", "GPKG", "-update", "-append", "-nln", name, tmp_path / "two.gpkg", tmp_path / "in.geojson")
    read = upload((tmp_path / "two.gpkg").read_bytes(), "two.gpkg")
    assert read.status == "failed" and "Several kinds" in read.message


def _ogr(*arguments):
    if not shutil.which("ogr2ogr"):
        pytest.skip("needs ogr2ogr")
    subprocess.run(["ogr2ogr", *map(str, arguments)], check=True, capture_output=True)
