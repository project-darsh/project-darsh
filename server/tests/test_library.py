import io
import json
import zipfile
from pathlib import Path

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image
from test_maps import canvas, layer, lock, project, save, sheet  # noqa: F401

from library import google
from library.models import Font, PackItem, StyleVersion
from library.rules import failures
from library.svg import BadDrawing, clean
from maps.models import Canvas

ROOT = Path(__file__).resolve().parents[2]
FONTS = ROOT / "packages/print/fonts"
ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">{}</svg>'
SQUARE = ICON.format('<rect width="24" height="24" fill="#123456"/><circle cx="12" cy="12" r="6" fill="white"/>')
# The colours of the Light starter style.
LIGHT = {
    "paper": "#ffffff", "ground": "#f4f1e8", "ink": "#1d1b2a", "halo": "#ffffff", "here": "#d6201f",
    "accent": "#7a2e8e", "walk": "#fffdf6", "streetnames": "#1d1b2a", "metroline": "#5b2a86", "mainroad": "#ffd86b",
    "midroad": "#fff0bd", "streets": "#ffffff", "paths": "#d3cab6", "buildings": "#e2dccd", "parks": "#b9dca0",
    "water": "#a9d6ee", "metro": "#5b2a86", "stop": "#c2410c", "toilet": "#0f6e8c", "hospital": "#1f5fbf",
    "school": "#8a5a00", "garden": "#2e7d32",
}  # fmt: skip
DARK = {
    "paper": "#0d2440", "ground": "#143357", "ink": "#ffffff", "halo": "#0d2440", "here": "#ff5a4f",
    "accent": "#ffd23f", "walk": "#1b4069", "streetnames": "#ffffff", "metroline": "#ffd23f", "mainroad": "#7a9cc6",
    "midroad": "#5a80b0", "streets": "#3f6594", "paths": "#34567f", "buildings": "#1d4270", "parks": "#1f5f57",
    "water": "#0a1b31", "metro": "#ffd23f", "stop": "#ffb36b", "toilet": "#7fe0f0", "hospital": "#9cc4ff",
    "school": "#f2dc9b", "garden": "#8fe0a0",
}  # fmt: skip


def rules(**changes):
    sizes = {"street": 9, "place": 9, "station": 14, "lines": 1}
    return {"colors": {**LIGHT, **changes.pop("colors", {})}, "sizes": sizes, "print": {}, **changes}


def file(name, data):
    return SimpleUploadedFile(name, data.encode() if isinstance(data, str) else data)


def png(w=30, h=20):
    out = io.BytesIO()
    Image.new("RGB", (w, h), "red").save(out, "PNG")
    return out.getvalue()


def zipped(**files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return out.getvalue()


def add_pack(client, *files, **details):
    data = {"name": "Metro icons", "owner": "Sample Studio", "licence": "Own work", "files": list(files), **details}
    return client.post("/api/packs", data, format="multipart")


def share(client, uid="", **data):
    body = {"name": "Heritage", "rules": rules(), "share": True, **data}
    return (client.put if uid else client.post)(f"/api/styles{uid and '/' + uid}", body, format="json")


# Cleaning SVG


@pytest.mark.parametrize(
    "bad",
    [
        "<script>alert(1)</script>",
        '<foreignObject><body xmlns="http://www.w3.org/1999/xhtml" onload="x()"/></foreignObject>',
        '<image href="https://example.org/x.png" width="9" height="9"/>',
        '<use href="https://example.org/x.svg#a"/>',
        '<rect width="9" height="9" onclick="alert(1)" fill="url(https://example.org/#a)"/>',
        "<style>@import url(https://example.org/x.css); rect{fill:url(https://example.org/x)}</style>",
        '<a href="javascript:alert(1)"><path d="M0 0L9 9"/></a>',
        "<animate attributeName='href' values='javascript:alert(1)'/>",
        '<path d="M0 0&quot;/&gt;&lt;script&gt;"/>',
        '<g transform="url(javascript:1)"><path d="M0 0L9 9"/></g>',
        '<rect width="9" height="9" style="fill:expression(alert(1));stroke:#&quot;&gt;&lt;script&gt;"/>',
    ],
)
def test_nothing_unsafe_is_left_in_an_svg(bad):
    svg = clean(ICON.format(f'<path d="M1 1L2 2"/>{bad}').encode()).svg
    for word in ("script", "example", "alert", "onclick", "href", "import", "style", "expression"):
        assert word not in svg
    assert '<path d="M1 1L2 2"/>' in svg


def test_the_look_of_a_style_sheet_is_kept():
    d = clean(
        ICON.format(
            "<style>/* x */ .a{fill:#ABC;stroke-width:2px} #b{fill:red} .hidden{display:none}</style>"
            '<path class="a" fill="blue" d="M0 0L1 1"/><path id="b" class="a" d="M0 0L2 2"/>'
            '<path class="hidden" d="M0 0L3 3"/><path style="fill: rgb(1, 2, 3)" d="M0 0L4 4"/>'
        ).encode()
    )
    assert '<path d="M0 0L1 1" fill="#aabbcc" stroke-width="2"/>' in d.svg
    assert '<path d="M0 0L2 2" fill="#ff0000" stroke-width="2"/>' in d.svg
    assert "L3 3" not in d.svg and 'fill="#010203"' in d.svg
    assert not d.one_colour and not d.notes


def test_shared_parts_and_gradients_are_written_out():
    d = clean(
        b'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10mm" height="10">'
        b'<defs><linearGradient id="a"><stop offset="50%" stop-color="red"/></linearGradient>'
        b'<linearGradient id="b" xlink:href="#a" x1="0" x2="100%"/><circle id="dot" r="3" fill="url(#b)"/>'
        b'<clipPath id="c"><rect width="5" height="5"/></clipPath></defs>'
        b'<use xlink:href="#dot" x="4" y="5"/><g clip-path="url(#c)"><use href="#dot"/></g></svg>'
    )
    assert d.view_box == [0, 0, pytest.approx(37.795, abs=0.01), 10]
    assert 'transform="translate(4 5)"' in d.svg and d.svg.count("<circle") == 2
    assert d.svg.count("<linearGradient") == 1 and '<stop offset="0.5" stop-color="#ff0000"/>' in d.svg
    assert "<clipPath" in d.svg and 'id="a"' not in d.svg


@pytest.mark.parametrize(
    "bad",
    [
        b"not a drawing",
        b"<html/>",
        ICON.format("").encode(),
        ICON.format("<text>Only text</text>").encode(),
        b'<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L1 1"/></svg>',
        b'<!DOCTYPE svg [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><svg viewBox="0 0 1 1"><path d="M0 0L1 1"/>&b;</svg>',
        ICON.format('<g id="a"><use href="#a"/><path d="M0 0L1 1"/></g>').encode(),
        ICON.format("<g>" * 100 + '<path d="M0 0L1 1"/>' + "</g>" * 100).encode(),
    ],
)
def test_files_that_cannot_be_used_are_refused(bad):
    with pytest.raises(BadDrawing):
        clean(bad)


def test_illustrator_files_with_a_normal_heading_open():
    heading = '<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">'  # noqa: E501
    assert clean((heading + SQUARE).encode()).one_colour


# Packs


def test_a_pack_is_checked_then_shared_with_everyone(as_):
    editor = as_("editor")
    bundle = zipped(
        **{"icons/metro-exit.svg": SQUARE, "__MACOSX/icon.svg": "x", "READ.txt": "hello", "logo.png": png()}
    )
    files = [file("icons.zip", bundle), file("notes.pdf", b"%PDF"), file("bad.svg", "<svg")]
    checked = editor.post("/api/packs/check", {"files": files}, format="multipart")
    assert checked.status_code == 200, checked.data
    assert [i["name"] for i in checked.data["items"]] == ["Metro exit", "Logo"]
    assert "sharp up to 3 mm" in checked.data["items"][1]["notes"][0]
    assert [r["file"] for r in checked.data["refused"]] == ["notes.pdf", "bad.svg"]
    assert not PackItem.objects.exists()

    made = add_pack(editor, file("icons.zip", bundle))
    assert made.status_code == 201 and made.data["uid"] == "LIB-E-00001" and made.data["version"] == 1
    seen = as_("admin").get("/api/packs").data
    assert [i["name"] for i in seen[0]["items"]] == ["Metro exit", "Logo"] and seen[0]["added_by"] == "editor"
    exit_, logo = seen[0]["items"]
    assert exit_["one_colour"] and not exit_["png"] and not logo["one_colour"] and logo["png"]
    address = logo["svg"].split('"')[1]
    picture = as_("approver").get(address)
    assert picture["Content-Type"] == "image/png" and Image.open(io.BytesIO(picture.content)).mode == "RGBA"
    assert as_("approver").post("/api/packs/check", {"files": files}, format="multipart").status_code == 403


def test_a_new_version_keeps_old_items_for_the_canvases_that_use_them(as_, people, project):  # noqa: F811
    editor, admin = as_("editor"), as_("admin")
    pack = add_pack(editor, file("a.svg", SQUARE), file("b.svg", SQUARE.replace("123456", "654321"))).data
    a, b = (i["id"] for i in pack["items"])
    scene = sheet(layer("toilets", "loc", src="toilet", symbol=a))
    scene["layers"].append(layer("logo", "element", items=[{"item": b, "x": 10, "y": 10, "size": 20}]))
    made = editor.post(f"/api/projects/{project}/canvases", {"name": "Exit 1", "scene": scene}, format="json")
    assert made.status_code == 201, made.data
    assert Canvas.objects.get().parts == sorted([a, b, "light"])

    newer = admin.post(
        f"/api/packs/{pack['uid']}/versions",
        {"files": [file("A.svg", SQUARE.replace("123456", "abcdef")), file("b.svg", SQUARE.replace("123456", "654321")),
                   file("c.svg", SQUARE)]},
        format="multipart",
    ).data  # fmt: skip
    assert newer["version"] == 2 and newer["uses"] == 1
    assert [i["name"] for i in newer["items"]] == ["A", "B", "C"]
    assert newer["items"][0]["id"] != a and newer["items"][1]["id"] == b
    parts = editor.get(f"/api/library-parts?items={a},{b},i9999,x").data["items"]
    assert {p["id"]: p["newer"] for p in parts} == {a: newer["items"][0]["id"], b: None}
    assert "#123456" in next(p for p in parts if p["id"] == a)["svg"]

    gone = editor.post(f"/api/packs/{pack['uid']}/remove-items", {"remove": [b]}, format="json").data
    assert [i["name"] for i in gone["items"]] == ["A", "C"] and gone["version"] == 3
    assert editor.get(f"/api/library-parts?items={b}").data["items"][0]["svg"]


def test_who_may_change_a_pack(as_, people):
    pack = add_pack(as_("admin"), file("a.svg", SQUARE), licence="").data["uid"]
    change = {"licence": "CC0"}
    assert as_("editor").patch(f"/api/packs/{pack}", change, format="json").status_code == 403
    assert as_("editor").post(f"/api/packs/{pack}/retire", {"retired": True}, format="json").status_code == 403
    assert as_("admin2").patch(f"/api/packs/{pack}", change, format="json").data["licence"] == "CC0"
    assert as_("admin2").post(f"/api/packs/{pack}/retire", {"retired": True}, format="json").status_code == 204
    assert as_("editor").get("/api/packs?retired=1").data == []
    assert as_("admin").get("/api/packs?retired=1").data[0]["retired"] is True


def test_a_zip_that_is_too_large_when_opened(as_, monkeypatch):
    monkeypatch.setattr("library.uploads.MOST_UNZIPPED", 1000)
    answer = add_pack(as_("editor"), file("big.zip", zipped(**{"a.svg": " " * 100_000 + SQUARE})))
    assert answer.status_code == 400 and "too large" in answer.data["fields"]["files"]


# Styles


def test_the_checks_match_those_of_the_browser():
    for case in json.loads((ROOT / "packages/engine/test/checks.json").read_text()):
        colors = {**(LIGHT if case["from"] == "light" else DARK), **case["colors"]}
        expected = {rule: keys for rule, keys in case["fails"] if rule != "print"}
        assert failures(colors) == expected, case["name"]


def test_a_style_is_a_private_draft_until_it_is_shared(as_, people):
    editor, admin = as_("editor"), as_("admin")
    made = share(editor, share=False)
    assert made.status_code == 201, made.data
    uid = made.data["uid"]
    assert uid == "LIB-T-00001" and made.data["shared"] is None and made.data["draft"]["number"] == 1
    assert admin.get("/api/styles").data == [] and admin.get(f"/api/styles/{uid}").status_code == 403

    pale = rules(colors={"streetnames": "#cccccc"})
    refused = share(editor, uid, rules=pale)
    assert refused.status_code == 400 and "hard to read" in refused.data["fields"]["rules"]
    assert share(editor, uid, rules=pale, share=False).data["draft"]["rules"]["colors"]["streetnames"] == "#cccccc"

    done = share(editor, uid).data
    assert done["shared"]["number"] == 1 and done["draft"] is None
    assert admin.get("/api/styles").data[0]["made_by"] == "editor"


def test_a_shared_version_never_changes(as_, people, project):  # noqa: F811
    editor = as_("editor")
    uid = share(editor).data["uid"]
    scene = {**sheet(), "style": {"id": uid, "ver": 1}}
    made = as_("admin").post(f"/api/projects/{project}/canvases", {"name": "New", "scene": scene}, format="json")
    assert made.status_code == 201, made.data

    wine = rules(colors={"metroline": "#550000"})
    draft = share(editor, uid, rules=wine, share=False).data
    assert draft["shared"]["number"] == 1 and draft["draft"]["number"] == 2 and draft["uses"] == 1
    # Another admin's changes do not overwrite it, and nobody can use it yet.
    assert share(as_("admin"), uid).status_code == 409
    scene["style"]["ver"] = 2
    refused = as_("admin").post(f"/api/projects/{project}/canvases", {"name": "New", "scene": scene}, format="json")
    assert refused.status_code == 400 and "not been shared" in refused.data["fields"]["scene"]
    share(editor, uid, rules=wine)
    first, second = StyleVersion.objects.order_by("number")
    assert first.rules["colors"]["metroline"] == LIGHT["metroline"] and second.rules == wine
    part = editor.get(f"/api/library-parts?styles={uid}.1,light.1,{uid}.9").data["styles"]
    assert [(p["number"], p["newest"]) for p in part] == [(1, 2)]


def test_only_the_maker_or_an_admin_changes_a_style(as_, people):
    uid = share(as_("admin")).data["uid"]
    assert share(as_("editor"), uid).status_code == 403
    assert share(as_("approver")).status_code == 403
    assert share(as_("admin2"), uid, name="Heritage red").data["shared"]["name"] == "Heritage red"
    as_("admin2").post(f"/api/styles/{uid}/retire", {"retired": True}, format="json")
    assert as_("editor").get("/api/styles").data == []
    assert as_("editor").get(f"/api/library-parts?styles={uid}.1").data["styles"][0]["id"] == uid


@pytest.mark.parametrize(
    "change",
    [
        {"colors": {"ink": 'red" onload="x'}},
        {"extra": 1},
        {"halo": "1"},
        {"fonts": {"latin": "No Such Font"}},
        {"fonts": {"latin": "a'b"}},
        {"symbols": {"toilet": {"item": "i77"}}},
        {"print": {"ink": [0, 0, 0]}},
        {"streets": {"widths": [1, 2]}},
    ],
)
def test_unknown_parts_of_a_style_are_refused(as_, change):
    assert share(as_("editor"), rules=rules(**change)).status_code == 400


def test_a_style_with_every_rule_comes_back_unchanged(as_):
    editor = as_("editor")
    item = add_pack(editor, file("a.svg", SQUARE)).data["items"][0]["id"]
    full = rules(
        fonts={"latin": "Noto Sans"}, bold=["street"], halo=1.5, symbols={"toilet": {"item": item, "size": 1.2}},
        streets={"widths": [1, 1.2, 1, 0.5], "edge": 0.3}, metroline=2, walk="both", visible={"buildings": 8000},
    )  # fmt: skip
    full["print"] = {"ink": [0, 0, 0, 100]}
    uid = share(editor, rules=full).data["uid"]
    assert editor.get(f"/api/styles/{uid}").data["shared"]["rules"] == full
    parts = as_("admin").get(f"/api/library-parts?styles={uid}.1").data
    assert [i["id"] for i in parts["items"]] == [item]


# Fonts


def test_a_font_is_copied_from_google_once(as_, monkeypatch):
    asked = []

    def fetch(address):
        asked.append(address)
        if address.startswith(google.STYLES):
            return b"src: url(https://fonts.gstatic.com/r.ttf) src: url(https://fonts.gstatic.com/b.ttf)"
        if address.startswith(google.FILES):
            weight = "Regular" if address.endswith("r.ttf") else "Bold"
            return (FONTS / f"NotoSansDevanagari-{weight}.ttf").read_bytes()
        return b"The licence"

    monkeypatch.setattr(google, "fetch", fetch)
    editor = as_("editor")
    found = editor.get("/api/fonts/google?search=muk&script=deva").data
    assert [f["family"] for f in found] == ["Mukta"]
    made = editor.post("/api/fonts/google", {"family": "Mukta"}, format="json")
    assert made.status_code == 201, made.data
    assert made.data["scripts"] == ["deva"] and made.data["has_bold"] and made.data["from_google"]
    font = Font.objects.get()
    assert font.licence == "SIL Open Font License 1.1" and font.licence_text == "The licence"
    before = len(asked)
    answer = as_("approver").get(f"/api/fonts/{font.uid}/bold")
    assert answer["Content-Type"] == "font/ttf" and "immutable" in answer["Cache-Control"]
    assert len(asked) == before
    assert editor.post("/api/fonts/google", {"family": "Mukta"}, format="json").status_code == 409
    assert editor.get("/api/fonts/google?search=mukta&script=deva").data == []
    assert editor.post("/api/fonts/google", {"family": "../x"}, format="json").status_code == 400


def test_google_out_of_reach(as_, monkeypatch):
    def fetch(address):
        raise google.Unreachable

    monkeypatch.setattr(google, "fetch", fetch)
    answer = as_("editor").post("/api/fonts/google", {"family": "Hind"}, format="json")
    assert answer.status_code == 400 and "cannot be reached" in answer.data["fields"]["family"]


def test_samples_do_not_wait_for_google_again_and_again(as_, monkeypatch):
    asked = []

    def fetch(address):
        asked.append(address)
        problem = google.Unreachable()
        problem.down = True
        raise problem

    monkeypatch.setattr(google, "fetch", fetch)
    for family in ("Hind", "Mukta"):
        assert as_("editor").get(f"/api/fonts/sample?family={family}").status_code == 204
    assert len(asked) == 1


def test_a_font_of_ones_own_needs_proof_of_its_licence(as_, project):  # noqa: F811
    editor = as_("editor")
    data = (FONTS / "NotoSans-Regular.ttf").read_bytes()
    # Another name, because Noto Sans comes with Darsh.
    renamed = data.replace("Noto Sans".encode("utf-16-be"), "Moto Sans".encode("utf-16-be"))
    send = lambda **d: editor.post("/api/fonts", d, format="multipart")  # noqa: E731
    assert "proof" in send(regular=file("f.ttf", renamed), licence="Bought").data["fields"]
    proof = {"licence": "Bought", "proof": file("letter.pdf", b"%PDF")}
    assert send(regular=file("f.ttf", data), **proof).status_code == 409
    proof["proof"].seek(0)
    made = send(regular=file("f.ttf", renamed), **proof)
    assert made.status_code == 201 and made.data["family"] == "Moto Sans" and made.data["scripts"] == ["latin"]
    for bad in (b"junk", b"OTTO" + data[4:], data[:3000]):
        proof["proof"].seek(0)
        assert send(regular=file("f.ttf", bad), **proof).status_code == 400

    fonts = {"fonts": {"latin": "Moto Sans"}}
    assert editor.patch(f"/api/projects/{project}", fonts, format="json").status_code == 200
    assert editor.get(f"/api/projects/{project}").data["fonts"] == {"latin": "Moto Sans"}
    assert editor.patch(f"/api/projects/{project}", {"fonts": {"latin": None}}, format="json").status_code == 200
    assert editor.get(f"/api/projects/{project}").data["fonts"] == {}
    assert editor.patch(f"/api/projects/{project}", {"fonts": {"latin": "Nope"}}, format="json").status_code == 400


def test_a_project_can_choose_the_style_of_new_canvases(as_, project):  # noqa: F811
    editor = as_("editor")
    for style, code in (({"id": "dark", "ver": 1}, 200), ({"id": "dark", "ver": 2}, 400), (None, 200)):
        assert editor.patch(f"/api/projects/{project}", {"style": style}, format="json").status_code == code
    assert editor.get(f"/api/projects/{project}").data["style"] is None


def test_a_canvas_cannot_name_what_is_not_in_the_library(as_, canvas):  # noqa: F811
    editor = as_("editor")
    token = lock(editor, canvas)["token"]
    for part in (
        layer("x", "element", items=[{"item": "i5", "x": 1, "y": 1, "size": 5}]),
        layer("x", "text", text="a", x=1, y=1, size=5, font="Nope"),
    ):
        scene = sheet()
        scene["layers"].append(part)
        assert save(editor, canvas, token, 1, scene).status_code == 400
    assert save(editor, canvas, token, 1, {**sheet(), "style": {"id": "dark", "ver": 1}}).status_code == 200
