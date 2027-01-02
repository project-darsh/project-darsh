import io
import re

import pytest
from conftest import geojson, place, shape
from django.core.files.base import ContentFile
from PIL import Image
from procrastinate.contrib.django.models import ProcrastinateJob
from test_maps import canvas, layer, project, sheet  # noqa: F401

from library.models import Pack, PackItem
from maps.models import Canvas, Proof
from maps.tasks import make_proof


@pytest.fixture
def finished(as_, people, canvas, source, upload, accept):  # noqa: F811
    """A canvas with map data, a picture from a pack and a hidden layer."""
    accept(upload(geojson(place("t1", "Toilet by the gate", "शौचालय", at=(50, 20)))))
    road = geojson(shape("s1", "LineString", [(-500, 0), (500, 0)], name_en="Long Road", level=1))
    accept(upload(road, layer="streets"))
    png = io.BytesIO()
    Image.new("P", (40, 20), 3).save(png, "PNG")
    pack = Pack.objects.create(uid="LIB-E-00001", name="Logos", owner="Test", added_by=people["editor"])
    logo = PackItem(pack=pack, name="Logo", view_box=[0, 0, 40, 20])
    logo.picture.save("logo.png", ContentFile(png.getvalue()))
    scene = sheet()
    scene["layers"] += [
        layer("logo", "element", items=[{"item": logo.code, "x": 250, "y": 20, "size": 30}]),
        {**layer("notes", "text", text="Not for the printer", x=20, y=400, size=12), "hidden": True},
    ]
    Canvas.objects.filter(uid=canvas).update(scene=scene)
    return canvas


def start(client, uid):
    return client.post(f"/api/canvases/{uid}/proofs")


def test_an_editor_makes_print_files(as_, finished, django_capture_on_commit_callbacks):
    editor = as_("editor")
    assert start(as_("approver"), finished).status_code == 403
    with django_capture_on_commit_callbacks(execute=True):
        made = start(editor, finished)
    assert made.status_code == 201 and made.data["status"] == "waiting"
    assert ProcrastinateJob.objects.get(task_name="maps.tasks.make_proof").args == {"proof_id": made.data["id"]}
    # A second press does not start the same work twice.
    assert start(editor, finished).data["id"] == made.data["id"]
    address = f"/api/canvases/{finished}/proofs/{made.data['id']}"
    assert editor.get(f"{address}/pdf").status_code == 404

    make_proof(made.data["id"])
    proof = as_("approver").get(f"/api/canvases/{finished}/proofs").data[0]
    assert proof["status"] == "ready", proof["message"]
    checks = {c["text"]: c["level"] for c in proof["checks"]}
    assert checks["Add the QR code, or show it."] == "stop"
    assert checks["The drawing “Logo” comes from a pack without a licence."] == "stop"
    assert "Hidden layers are left out of the print file: Notes." in checks

    answer = as_("approver").get(f"{address}/pdf")
    pdf = b"".join(answer.streaming_content)
    assert answer["Content-Disposition"] == f'attachment; filename="{finished}-version-1.pdf"'
    assert pdf.startswith(b"%PDF-1.6") and b"/Subtype/Image/Width 40/Height 20" in pdf
    svg = b"".join(as_("approver").get(f"{address}/svg").streaming_content).decode()
    assert "Toilet by the gate" in svg and "शौचालय" in svg and "data:image/png;base64," in svg
    assert "Not for the printer" not in svg and "/api/pictures" not in svg
    assert re.search(rf"DRAFT {finished}, version 1, \d+ \w+ \d{{4}}\. Not for public use\.", svg)


def test_a_failed_proof_says_why_and_old_ones_go(as_, people, finished, settings):
    sheet_ = Canvas.objects.get(uid=finished)

    def proof():
        return Proof.objects.create(
            canvas=sheet_, number=1, name="Exit 1", scene=sheet_.scene, made_by=people["editor"]
        )

    settings.PROOFS_KEPT = 2
    first = proof()
    make_proof(first.pk)
    first.refresh_from_db()
    assert first.pdf.storage.exists(first.pdf.name)
    sheet_.scene["layers"][1]["scale"] = 400_000
    wide = proof()
    make_proof(wide.pk)
    wide.refresh_from_db()
    assert (wide.status, wide.message) == (
        "failed", "A map frame covers too much ground. Choose a larger map scale.",
    )  # fmt: skip
    settings.NODE = "/no/such/program"
    with pytest.raises(FileNotFoundError):
        make_proof(proof().pk)
    assert Proof.objects.first().message.startswith("Something went wrong")
    settings.NODE = "node"
    make_proof(proof().pk)
    assert Proof.objects.count() == 2 and not first.pdf.storage.exists(first.pdf.name)
