import copy
from datetime import timedelta

import pytest
from conftest import LAT, LON, geojson, place, shape
from django.contrib.gis.geos import Point
from django.utils import timezone

from maps.mapdata import map_data
from maps.models import Canvas, CanvasVersion, MapFill
from maps.tasks import fill_map
from register.models import Place

MIDDLE = Point(LON, LAT, srid=4326).transform(32643, clone=True)


def layer(id, kind, **rest):
    return {"id": id, "name": id.title(), "kind": kind, "locked": False, "hidden": False, **rest}


def sheet(*map_layers, **frame):
    area = {"x": 20, "y": 50, "w": 200, "h": 200, "cx": MIDDLE.x, "cy": MIDDLE.y, "scale": 1000, "bearing": 0, **frame}
    inside = list(map_layers) or [layer("toilets", "loc", src="toilet"), layer("streets", "base", src="streets")]
    return {
        "w": 297, "h": 420, "bleed": 3, "margin": 15, "style": {"id": "light", "ver": 1}, "adjust": {}, "colors": {},
        "layers": [layer("title", "text", text="Exit 1\nबाहेर", x=20, y=20, size=34, bold=True),
                   layer("area", "frame", layers=inside, **area)],
    }  # fmt: skip


@pytest.fixture
def project(as_, town):
    made = as_("editor").post("/api/projects", {"name": "Sample Station", "city": "TST"}, format="json")
    assert made.status_code == 201, made.data
    return made.data["uid"]


@pytest.fixture
def canvas(as_, project):
    made = as_("editor").post(f"/api/projects/{project}/canvases", {"name": "Exit 1", "scene": sheet()}, format="json")
    assert made.status_code == 201, made.data
    return made.data["uid"]


def lock(client, uid, **data):
    return client.post(f"/api/canvases/{uid}/lock", data, format="json").data


def save(client, uid, token, version, scene, name="Exit 1", **extra):
    data = {"token": token, "version": version, "name": name, "scene": scene, **extra}
    return client.put(f"/api/canvases/{uid}", data, format="json")


def test_a_saved_canvas_comes_back_unchanged(as_, project, canvas):
    assert (project, canvas) == ("TST-J-00001", "TST-M-00001")
    editor = as_("editor")
    scene = sheet()
    scene["layers"].reverse()
    scene["layers"][0]["layers"][0].update(color="#123456", hidden=True, locked=True)
    done = save(editor, canvas, lock(editor, canvas)["token"], 1, scene, "Exit 1, Face A")
    assert done.status_code == 200 and done.data["version"] == 2
    seen = as_("approver").get(f"/api/canvases/{canvas}").data
    assert seen["scene"] == scene and seen["name"] == "Exit 1, Face A" and seen["saved_by"] == "editor"
    cards = as_("approver").get(f"/api/projects/{project}").data
    assert cards["canvas_count"] == 1 and cards["canvases"][0]["scene"] == scene


def test_names_signs_and_sheet_items_keep_their_settings(as_, canvas):
    editor = as_("editor")
    token = lock(editor, canvas)["token"]
    scene = sheet()
    scene["sign"] = "TST-S-00001"
    scene["layers"] += [
        layer("qr", "sheet", src="qr", x=10, y=10, size=40), layer("key", "sheet", src="key", x=10, y=60, cols=2),
        layer("here", "sheet", src="here", spot=[MIDDLE.x, MIDDLE.y]),
    ]  # fmt: skip
    scene["adjust"] = {
        "toilets": {"TST-P-00001": {"dx": 4.5, "dy": -2, "leader": True, "at": [MIDDLE.x, MIDDLE.y]},
                    "TST-P-00002": {"label": False}},
        "streets": {"TST-F-00001-2": {"along": 0.25}},
    }  # fmt: skip
    refused = save(editor, canvas, token, 1, scene)
    assert refused.status_code == 400 and "no sign TST-S-00001" in str(refused.data)

    outside = editor.post("/api/signs", {"city": "TST", "name": "Exit 1", "metres": [0, 0]}, format="json")
    assert outside.status_code == 400 and "outside Test town" in str(outside.data)
    spot = {"city": "TST", "name": "Exit 1", "metres": [MIDDLE.x, MIDDLE.y]}
    assert as_("approver").post("/api/signs", spot, format="json").status_code == 403
    assert editor.post("/api/signs", spot, format="json").data["uid"] == "TST-S-00001"
    found = editor.get("/api/signs", {"city": "TST", "search": "exit"}).data["results"]
    assert [s["name"] for s in found] == ["Exit 1"]

    assert save(editor, canvas, token, 1, scene).status_code == 200
    assert editor.get(f"/api/canvases/{canvas}").data["scene"] == scene


def test_an_old_version_is_never_saved_over_a_newer_one(as_, canvas):
    editor = as_("editor")
    token = lock(editor, canvas)["token"]
    wide = {**sheet(), "w": 500}
    assert save(editor, canvas, token, 1, wide).status_code == 200
    # The same save again means that the first answer got lost.
    assert save(editor, canvas, token, 1, wide).data["version"] == 2
    refused = save(editor, canvas, token, 1, sheet())
    assert refused.status_code == 409 and "Nothing was overwritten" in refused.data["message"]
    assert Canvas.objects.get(uid=canvas).scene["w"] == 500


def test_one_person_edits_at_a_time(as_, canvas):
    editor, admin = as_("editor"), as_("admin")
    mine = lock(editor, canvas)
    other = lock(admin, canvas, take_over=True)
    assert other == {"token": "", "version": 1, "held_by": "editor", "mine": False}
    assert save(admin, canvas, mine["token"], 1, sheet()).status_code == 409
    assert admin.delete(f"/api/canvases/{canvas}").status_code == 409

    assert lock(editor, canvas, token=mine["token"])["token"] == mine["token"]
    second_window = lock(editor, canvas)
    assert second_window["token"] == "" and second_window["mine"] is True
    assert lock(editor, canvas, take_over=True)["token"] not in ("", mine["token"])

    # A computer that went to sleep stops holding the lock.
    Canvas.objects.update(lock_until=timezone.now() - timedelta(seconds=1))
    theirs = lock(admin, canvas)
    assert theirs["token"] and lock(editor, canvas, token=mine["token"])["held_by"] == "admin"
    admin.post(f"/api/canvases/{canvas}/unlock", {"token": theirs["token"]}, format="json")
    assert lock(editor, canvas)["token"]


def test_an_approver_can_only_look(as_, project, canvas):
    approver = as_("approver")
    assert approver.get(f"/api/canvases/{canvas}").status_code == 200
    assert approver.post(f"/api/canvases/{canvas}/lock", {}, format="json").status_code == 403
    assert approver.patch(f"/api/projects/{project}", {"name": "X"}, format="json").status_code == 403
    assert approver.post("/api/projects", {"name": "X", "city": "TST"}, format="json").status_code == 403


def test_versions_are_kept_per_person_and_stretch_of_work(as_, canvas):
    editor, admin = as_("editor"), as_("admin")
    token = lock(editor, canvas)["token"]
    for n in (1, 2):
        save(editor, canvas, token, n, {**sheet(), "w": 300 + n})
    assert [v["number"] for v in editor.get(f"/api/canvases/{canvas}/versions").data] == [3]
    CanvasVersion.objects.update(started_at=timezone.now() - timedelta(minutes=11))
    save(editor, canvas, token, 3, {**sheet(), "w": 310})
    save(editor, canvas, token, 4, {**sheet(), "w": 311}, separate=True)
    editor.post(f"/api/canvases/{canvas}/unlock", {"token": token}, format="json")
    save(admin, canvas, lock(admin, canvas)["token"], 5, {**sheet(), "w": 320})
    entries = editor.get(f"/api/canvases/{canvas}/versions").data
    assert [(v["number"], v["saved_by"]) for v in entries] == [
        (6, "admin"),
        (5, "editor"),
        (4, "editor"),
        (3, "editor"),
    ]
    assert editor.get(f"/api/canvases/{canvas}/versions/3").data["scene"]["w"] == 302


def test_two_people_can_each_change_a_project_colour(as_, project):
    for name, colours in [
        ("editor", {"water": "#0000ff"}),
        ("admin", {"parks": "#00ff00"}),
        ("editor", {"water": None}),
    ]:
        assert as_(name).patch(f"/api/projects/{project}", {"colors": colours}, format="json").status_code == 200
    assert as_("editor").get(f"/api/projects/{project}").data["colors"] == {"parks": "#00ff00"}


def test_a_removed_canvas_leaves_the_project_but_stays_stored(as_, project, canvas):
    assert as_("editor").delete(f"/api/canvases/{canvas}").status_code == 204
    assert as_("editor").get(f"/api/canvases/{canvas}").status_code == 404
    assert as_("editor").get(f"/api/projects/{project}").data["canvases"] == []
    assert Canvas.objects.filter(uid=canvas).exists()


def _with(change):
    scene = copy.deepcopy(sheet())
    change(scene)
    return scene


@pytest.mark.parametrize(
    "change",
    [
        lambda s: s.update(w='1" onload="alert(1)'),
        lambda s: s.update(w=float(10**9)),
        lambda s: s.update(script="x"),
        lambda s: s["colors"].update(water="url(https://example.org)"),
        lambda s: s["colors"].update({'a"b': "#000000"}),
        lambda s: s["layers"][0].update(x="0"),
        lambda s: s["layers"][0].update(text="bell\x07"),
        lambda s: s["layers"][0].update(id="area"),
        lambda s: s["layers"][1].update(scale=0),
        lambda s: s["layers"][1].update(bearing=True),
        lambda s: s["layers"].append(layer("loose", "base", src="streets")),
        lambda s: s["layers"][1]["layers"].append(copy.deepcopy(s["layers"][1]) | {"id": "inner"}),
        lambda s: s["layers"].extend(layer(f"n{i}", "group", layers=[]) for i in range(300)),
        lambda s: s.update(layers=[layer("x", "picture")]),
    ],
)
def test_a_scene_with_unknown_or_unsafe_parts_is_refused(as_, project, change):
    made = as_("editor").post(
        f"/api/projects/{project}/canvases", {"name": "Bad", "scene": _with(change)}, format="json"
    )
    assert made.status_code == 400 and made.data["fields"]["scene"], made.data
    assert not Canvas.objects.exists()


@pytest.fixture
def fill(monkeypatch, django_capture_on_commit_callbacks):
    """Asks for map data, lets the background job run, and asks again."""
    jobs = []
    monkeypatch.setattr("maps.api.fill_map.defer", lambda fill_id: jobs.append(fill_id))

    def ask(client, query, run=True, **headers):
        with django_capture_on_commit_callbacks(execute=True):
            answer = client.get("/api/map-data", query, **headers)
        if answer.status_code == 202 and run:
            assert answer.json() == {"status": "waiting"} and len(jobs) == 1
            fill_map(jobs.pop())
            answer = client.get("/api/map-data", query, **headers)
        return answer

    ask.jobs = jobs
    return ask


def test_map_data_in_metres(fill, as_, town, source, osm, upload, accept):
    accept(upload(geojson(place("t1", "Toilet", "शौचालय", at=(50, 20)), place("t2", "Far", at=(3000, 0)))))
    streets = geojson(shape("s1", "LineString", [(-5000, 0), (5000, 0)], name_en="Long Road", level=1))
    accept(upload(streets, layer="streets", source=osm))
    yard = shape("b1", "Polygon", [(0, 0), (40, 0), (40, 40), (0, 40), (0, 0)])
    hole = shape("", "Polygon", [(10, 10), (20, 10), (20, 20), (10, 20), (10, 10)])
    yard["geometry"]["coordinates"] += hole["geometry"]["coordinates"]
    accept(upload(geojson(yard), layer="buildings", source=osm))

    client = as_("approver")
    box = ",".join(str(v) for v in (MIDDLE.x - 200, MIDDLE.y - 200, MIDDLE.x + 200, MIDDLE.y + 200))
    ask = {"city": "TST", "box": box, "layers": "streets,buildings,places"}
    answer = fill(client, ask)
    data = answer.json()
    assert [(p["names"]["en"], round(p["x"] - MIDDLE.x), round(p["y"] - MIDDLE.y)) for p in data["places"]] == [
        ("Toilet", 50, 20)
    ]
    assert data["streets"][0]["names"]["en"] == "Long Road" and data["streets"][0]["id"] == "TST-F-00001"
    assert len(data["streets"][0]["pts"]) == 2
    assert data["credits"] == ["Survey", "© OpenStreetMap contributors, openstreetmap.org/copyright"]
    assert data["types"] == [{"code": "toilet", "names": {"en": "Toilet", "mr": "शौचालय"}}]
    assert {"code": "here", "names": {"en": "You are here", "mr": "तुम्ही येथे आहात"}} in data["words"]
    # Nobody has approved the place yet, in either language, nor the Marathi words that came with Darsh.
    assert data["unapproved"]["en"] == ["TST-P-00001"]
    assert {"TST-P-00001", "type-toilet", "word-here"} <= set(data["unapproved"]["mr"])
    assert data["unlicensed"] == []

    def turn(ring):
        return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1], strict=True)) > 0

    outline, inner = [[[x - MIDDLE.x, y - MIDDLE.y] for x, y in ring] for ring in data["buildings"]]
    assert len(outline) == 4 and turn(outline) != turn(inner)
    assert fill(client, {**ask, "layers": "parks"}).json()["streets"] == []

    # Nothing is sent again until the register changes.
    tag = {"HTTP_IF_NONE_MATCH": answer["ETag"]}
    assert fill(client, ask, **tag).status_code == 304
    accept(upload(geojson(place("t3", "New", at=(10, 10)))))
    assert len(fill(client, ask, **tag).json()["places"]) == 2


def test_map_data_comes_from_one_background_job(fill, as_, town, monkeypatch):
    ask = {"city": "TST", "box": "0,0,100,100", "layers": "streets"}
    # Two people ask for the same area, and one job does the work.
    assert fill(as_("editor"), ask, run=False).status_code == 202
    assert fill(as_("approver"), ask, run=False).status_code == 202
    assert len(fill.jobs) == 1
    # A job that got lost with its worker is asked again.
    MapFill.objects.update(asked_at=timezone.now() - timedelta(minutes=3))
    assert fill(as_("editor"), ask, run=False).status_code == 202
    assert len(fill.jobs) == 2 and fill.jobs.pop() == fill.jobs[0]

    def broken(*args):
        raise RuntimeError("no such thing")

    monkeypatch.setattr("maps.tasks.map_data", broken)
    with pytest.raises(RuntimeError):
        fill_map(fill.jobs.pop())
    failed = fill(as_("editor"), ask)
    assert failed.status_code == 503 and "The last map stays as it was" in failed.data["message"]
    monkeypatch.setattr("maps.tasks.map_data", map_data)
    assert fill(as_("editor"), ask).status_code == 200

    monkeypatch.setattr("maps.mapdata.MOST", -1)
    refused = fill(as_("editor"), ask | {"layers": "parks"})
    assert refused.status_code == 400 and "covers too much ground" in refused.data["message"]


@pytest.mark.parametrize("box", ["", "1,2,3", "0,0,nan,5", "5,5,1,1", "0,0,999999,5"])
def test_map_data_needs_a_sensible_area(as_, town, box):
    assert as_("editor").get("/api/map-data", {"city": "TST", "box": box, "layers": "streets"}).status_code == 400


def test_a_canvas_lists_the_records_it_shows(as_, project, canvas, upload, accept):
    # The frame shows 200 by 200 m. Turned by 45 degrees, it loses its corners and reaches further north.
    accept(upload(geojson(
        place("t1", "Corner", at=(90, 90)), place("t2", "North", at=(0, 130)),
        place("h1", "Hospital", type="hospital", at=(5, 5)),
    )))  # fmt: skip
    editor = as_("editor")
    ids = {p.name("en"): p.uid for p in Place.objects.all()}
    token = lock(editor, canvas)["token"]
    used = lambda: {n for n, uid in ids.items() if editor.get("/api/canvases", {"uses": uid}).data["count"]}  # noqa: E731
    save(editor, canvas, token, 1, sheet(bearing=0.5))
    assert used() == {"Corner"}
    save(editor, canvas, token, 2, sheet(bearing=45))
    assert used() == {"North"}
    save(
        editor,
        canvas,
        token,
        3,
        sheet(layer("h", "loc", src="hospital"), layer("t", "loc", src="toilet") | {"hidden": True}),
    )
    assert used() == {"Hospital"}


def test_a_direction_list_names_places_of_the_register(fill, as_, project, canvas, upload, accept):
    accept(upload(geojson(place("t1", "Library", type="toilet"), place("t2", "Other", at=(50, 50)))))
    uid, other = Place.objects.order_by("uid").values_list("uid", flat=True)
    answer = fill(as_("editor"), {"city": "TST", "ids": f"{uid},TST-P-99999"}).json()
    assert list(answer["named"]) == [uid] and answer["named"][uid]["en"] == "Library"
    assert answer["places"] == [] and {w["code"] for w in answer["words"]} >= {"walk"}
    assert as_("editor").get("/api/map-data", {"city": "TST", "ids": "x" * 40}).status_code == 400

    editor = as_("editor")
    token = lock(editor, canvas)["token"]
    row = {"id": "row-1", "arrow": "left", "place": uid, "type": "toilet", "minutes": 5}
    signs = [
        layer("list", "directions", x=10, y=10, w=200, size=60, rows=[row]),
        layer("exit", "badge", text="3", form="round", x=10, y=100, size=40, sample=True),
        layer("line", "shape", form="arrow", x=10, y=150, w=50, h=20, turn=45, tone="ink"),
        layer("mark", "sheet", src="mark", x=10, y=180),
    ]
    scene = sheet() | {"layers": signs, "outline": "blade-right", "read": 10}
    assert save(editor, canvas, token, 1, scene).status_code == 200
    saved = Canvas.objects.get(uid=canvas)
    assert saved.uses == [uid] and saved.format == 3
    for wrong in ({"arrow": "up"}, {"place": "<b>"}, {"minutes": 0}, {"names": {"en": "a\x07"}}):
        bad = copy.deepcopy(scene)
        bad["layers"][0]["rows"][0] |= wrong
        assert save(editor, canvas, token, 2, bad).status_code == 400
    inside = sheet(signs[2])
    assert save(editor, canvas, token, 2, inside).status_code == 400
