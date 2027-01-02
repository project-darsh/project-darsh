"""Names in any language: where they come from, how they are changed, and what reaches the engine."""

import json
import re
from pathlib import Path

import pytest
from conftest import geojson, place, shape
from django.conf import settings
from test_maps import MIDDLE, canvas, layer, lock, project, save, sheet  # noqa: F401

from darsh.languages import column_language, guess
from library.fontfiles import check
from library.use import BUILT_IN_FONTS
from maps.mapdata import stamp
from maps.tasks import make_proof
from register.models import LocationType, NameChange, OpenFeature, Place, Word

FONTS = settings.PRINT_JOB.parents[1] / "fonts"
URDU = {"list": [{"code": "ur"}, {"code": "hi", "size": 0.85}, {"code": "en", "size": 0.7}], "streets": 2}


@pytest.mark.parametrize(
    ("column", "language"),
    {
        "name_en": "en", "name:mr": "mr", "NAME_HI": "hi", "name:pa-Arab": "pa-Arab", "marathi_name": "mr",
        "Urdu_Name": "ur",         "name:id": "id", "name_id": "", "name_no": "",
        "stop_name_ta": "ta", "name": "", "name:xx": "", "file_name": "",
        "old_name": "", "street_name": "",
    }.items(),
)  # fmt: skip
def test_columns_say_their_language(column, language):
    assert column_language(column) == language


def test_letters_tell_the_language_when_the_column_does_not():
    assert guess("ग्रंथालय", ["mr", "hi", "en"]) == "mr" and guess("पुस्तकालय", ["hi", "mr"]) == "hi"
    assert (
        guess("Library", ["mr", "en"]) == "en" and guess("நூலகம்", ["mr", "en"]) == "ta" and guess("12", ["mr"]) == "en"
    )


def test_a_file_brings_names_in_any_language(upload, accept):
    first = place("t1", "Library", "ग्रंथालय", **{"name:hi": "पुस्तकालय", "name:ur": "کتب خانہ"})
    second = place("t2", "", type="garden", name="बाग", at=(100, 0))
    read = upload(geojson(first, second))
    assert read.name_columns == {
        "name_en": ["en"], "name_mr": ["mr"], "name:hi": ["hi"], "name:ur": ["ur"], "name": ["mr"],
    }  # fmt: skip
    accept(read)
    library, garden = Place.objects.order_by("uid")
    assert library.texts() == {"en": "Library", "mr": "ग्रंथालय", "hi": "पुस्तकालय", "ur": "کتب خانہ"}
    assert garden.texts() == {"mr": "बाग"}
    # A file with fewer languages takes none away.
    assert upload(geojson(place("t1", "Library"), second)).unchanged == 2


def test_fixed_words_are_those_of_the_engine(db):
    source = (settings.LANGUAGE_LIST.parent / "words.ts").read_text()
    block = source[source.index("WORDS:") : source.index("TYPE_NAMES")]
    engine = {c: {"en": en, "mr": mr} for c, en, mr in re.findall(r"(\w+): \{ en: '(.*?)', mr: '(.*?)' \}", block)}
    assert engine and engine == {w.code: w.texts() for w in Word.objects.all()}


def change(client, key, language, text):
    return client.post("/api/name-changes", {"key": key, "language": language, "text": text}, format="json")


def test_a_new_name_waits_for_another_person(as_, upload, accept, town):
    accept(upload(geojson(place("t1", "Library", "ग्रंथालय"))))
    editor, admin, approver = as_("editor"), as_("admin"), as_("approver")
    assert change(approver, "TST-P-00001", "hi", "x").status_code == 403
    assert change(editor, "TST-P-09999", "hi", "x").status_code == 400
    assert change(editor, "TST-P-00001", "xx", "x").status_code == 400
    assert change(editor, "TST-P-00001", "hi", "  ").status_code == 400
    made = change(admin, "TST-P-00001", "hi", " पुस्तकालय ")
    assert made.status_code == 201 and made.data["text"] == "पुस्तकालय" and made.data["label"] == "Library"
    assert change(editor, "TST-P-00001", "hi", "other").status_code == 409
    library = Place.objects.get()
    assert library.name("hi") == ""

    address = f"/api/name-changes/{made.data['id']}"
    assert admin.post(f"{address}/accept").status_code == 403
    assert editor.post(f"{address}/accept").status_code == 403
    before = stamp(town)
    assert approver.post(f"{address}/accept").status_code == 200
    assert approver.post(f"{address}/accept").status_code == 409
    names = {n.language: n for n in library.names.all()}
    assert names["hi"].text == "पुस्तकालय" and names["hi"].approved_by.name == "approver"
    assert names["mr"].approved_at is None and stamp(town) != before


def test_a_name_can_be_approved_as_it_is(as_, upload, accept):
    accept(upload(geojson(place("t1", "Library", "ग्रंथालय"))))
    made = change(as_("editor"), "TST-P-00001", "mr", "ग्रंथालय")
    as_("approver").post(f"/api/name-changes/{made.data['id']}/accept")
    assert Place.objects.get().names.get(language="mr").approved_at
    assert change(as_("editor"), "TST-P-00001", "mr", "ग्रंथालय").status_code == 400


def test_rejected_and_withdrawn_changes_leave_the_register_alone(as_, db):
    editor, approver = as_("editor"), as_("approver")
    for end, client, code in (("reject", approver, 200), ("withdraw", approver, 403), ("withdraw", editor, 200)):
        made = change(editor, "word-here", "mr", "आपण येथे आहात")
        if made.status_code == 409:
            made.data["id"] = NameChange.objects.first().pk
        answer = client.post(f"/api/name-changes/{made.data['id']}/{end}", {"comment": "Not so"}, format="json")
        assert answer.status_code == code
    assert Word.objects.get(code="here").name("mr") == "तुम्ही येथे आहात"
    assert editor.get("/api/name-changes?status=waiting").data["results"] == []


def test_a_correction_survives_an_older_file(as_, upload, accept):
    file = geojson(place("t1", "Libary"))
    accept(upload(file))
    made = change(as_("editor"), "TST-P-00001", "en", "Library")
    as_("approver").post(f"/api/name-changes/{made.data['id']}/accept")
    assert upload(file).unchanged == 1
    newer = upload(geojson(place("t1", "City Library")))
    assert newer.differences.get().changes == [{"field": "name_en", "before": "Library", "after": "City Library"}]


def test_all_pieces_of_a_street_change_together(as_, upload, accept, osm):
    lines = [[(0, 0), (50, 0)], [(50, 0), (90, 0)], [(0, 50), (90, 50)]]
    names = ["Long Road", "Long Road", "Short Road"]
    road = [
        shape(f"s{i}", "LineString", pts, name_en=n, level=1)
        for i, (pts, n) in enumerate(zip(lines, names, strict=True))
    ]
    accept(upload(geojson(*road), layer="streets", source=osm))
    assert OpenFeature.objects.first().names.get().approved_at
    made = change(as_("editor"), "TST-F-00002", "mr", "लांब रस्ता")
    assert sorted(made.data["keys"]) == ["TST-F-00001", "TST-F-00002"]
    as_("approver").post(f"/api/name-changes/{made.data['id']}/accept")
    assert [f.name("mr") for f in OpenFeature.objects.order_by("uid")] == ["लांब रस्ता", "लांब रस्ता", ""]


def test_a_project_has_its_own_languages_and_words(as_, project):  # noqa: F811
    editor, address = as_("editor"), f"/api/projects/{project}"
    # The usual languages of the city, the main one first.
    start = {"list": [{"code": "mr"}, {"code": "en", "size": 0.85}], "streets": 2}
    assert editor.get(address).data["languages"] == start
    assert editor.patch(address, {"languages": URDU}, format="json").status_code == 200
    for bad in (
        None, {"list": []}, {"list": [{"code": "xx"}]}, {"list": [{"code": "mr"}, {"code": "mr"}]},
        {"list": [{"code": "mr", "size": 9}]}, {"list": [{"code": "mr"}], "digits": "roman"},
    ):  # fmt: skip
        assert editor.patch(address, {"languages": bad}, format="json").status_code == 400, bad
    for words in (
        {"word-key": {"ur": "فہرست", "hi": "सूची"}, "TST-P-00001": {"ur": "x"}},
        {"word-key": {"hi": "कुंजी"}, "TST-P-00001": {"ur": None}},
    ):
        assert editor.patch(address, {"words": words}, format="json").status_code == 200
    seen = editor.get(address).data
    assert seen["languages"] == URDU and seen["words"] == {"word-key": {"ur": "فہرست", "hi": "कुंजी"}}
    for bad in ({"word-key": {"ur": "a\nb"}}, {"<svg>": {"ur": "a"}}, {"word-key": {"zz": "a"}}):
        assert editor.patch(address, {"words": bad}, format="json").status_code == 400


def test_the_table_of_words_has_everything_on_the_signs(as_, project, canvas, upload, accept, osm):  # noqa: F811
    accept(upload(geojson(place("t1", "Toilet", "शौचालय", at=(50, 20)), place("t2", "Far", at=(3000, 0)))))
    lines = [[(0, 0), (40, 0)], [(40, 0), (80, 0)]]
    road = [shape(f"s{i}", "LineString", pts, name_en="Long Road", level=1) for i, pts in enumerate(lines)]
    accept(upload(geojson(*road, shape("s9", "LineString", lines[0], level=3)), layer="streets", source=osm))
    editor = as_("editor")
    scene = sheet()
    scene["languages"] = URDU
    scene["words"] = {"TST-P-00001": {"ur": "بیت الخلا"}}
    scene["layers"].append(
        layer("note", "text", text="Exit", names={"en": "Exit", "ur": "باہر"}, align="middle", x=9, y=9, size=20)
    )
    assert save(editor, canvas, lock(editor, canvas)["token"], 1, scene).status_code == 200
    assert editor.get(f"/api/canvases/{canvas}").data["scene"] == scene
    change(editor, "TST-P-00001", "hi", "शौचालय")

    rows = {r["keys"][0]: r for r in editor.get(f"/api/projects/{project}/words").data}
    assert {"word-here", "word-key", "word-walk", "word-metroline", "type-toilet"} < rows.keys()
    toilet, street = rows["TST-P-00001"], rows["TST-F-00001"]
    assert toilet["names"] == {"en": "Toilet", "mr": "शौचालय"} and toilet["unapproved"] == ["en", "mr"]
    assert toilet["waiting"] == {"hi": "शौचालय"} and toilet["canvases"][0]["words"] == {"ur": "بیت الخلا"}
    assert street["keys"] == ["TST-F-00001", "TST-F-00002"] and street["unapproved"] == []
    assert rows[f"{canvas}/note"]["names"] == {"en": "Exit", "ur": "باہر"}
    assert "TST-P-00002" not in rows and "TST-F-00003" not in rows


def test_a_proof_in_urdu_hindi_and_english(as_, project, canvas, upload, accept):  # noqa: F811
    names = {"name:ur": "کتب خانہ", "name:hi": "पुस्तकालय"}
    accept(upload(geojson(place("t1", "Library", type="toilet", at=(50, 20), **names))))
    editor = as_("editor")
    editor.patch(
        f"/api/projects/{project}", {"languages": URDU, "words": {"TST-P-00001": {"en": "Reading room"}}}, format="json"
    )
    scene = sheet(layer("toilets", "loc", src="toilet", labels=True))
    assert save(editor, canvas, lock(editor, canvas)["token"], 1, scene).status_code == 200
    proof = editor.post(f"/api/canvases/{canvas}/proofs").data
    make_proof(proof["id"])
    made = editor.get(f"/api/canvases/{canvas}/proofs").data[0]
    assert made["status"] == "ready", made["message"]
    svg = editor.get(f"/api/canvases/{canvas}/proofs/{proof['id']}/svg")
    text = b"".join(svg.streaming_content).decode()
    assert "کتب خانہ" in text and "पुस्तकालय" in text and "Reading room" in text and "Library" not in text


def test_every_font_that_comes_with_darsh_has_its_letters():
    used = json.loads((Path(__file__).parents[1] / "library/letters.json").read_text())
    for family, script in (("NotoSansTamil", "taml"), ("NotoNastaliqUrdu", "arab"), ("NotoSansBengali", "beng")):
        assert script in used and script in check((FONTS / f"{family}-Regular.ttf").read_bytes()).scripts
    files = {p.stem.removesuffix("-Regular") for p in FONTS.glob("*-Regular.ttf")}
    assert files == {f.replace(" ", "") for f in BUILT_IN_FONTS}


def test_location_types_keep_their_words_for_files(db):
    assert LocationType.objects.get(code="toilet").texts() == {"en": "Toilet", "mr": "शौचालय"}
