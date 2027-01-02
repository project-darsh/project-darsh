"""Makes the print files. The drawing and the PDF come from packages/print, which runs in Node."""

import base64
import json
import logging
import subprocess
import tempfile
import zlib
from datetime import timedelta
from io import BytesIO
from pathlib import Path

from django.conf import settings
from django.core.files import File
from django.utils import timezone
from PIL import Image
from procrastinate.contrib.django import app

from library.models import Font, PackItem
from library.use import item_ids, rules_parts, styles_wanted

from .mapdata import WIDEST, TooMuch, map_data
from .models import MapFill, Proof
from .scene import Directions, Elements, Locations, read_scene, walk

logger = logging.getLogger(__name__)
Status = Proof.Status
TRY_AGAIN = "Something went wrong while making the files. Try again. If it happens twice, tell an admin."


FILLS_KEPT = timedelta(days=1)


class CannotPrint(Exception):
    """Says in plain words why there are no files."""


@app.task(lock="proofs")
def make_proof(proof_id: int) -> None:
    proof = Proof.objects.select_related("canvas__project__city").get(pk=proof_id)
    if proof.status != Status.WAITING:
        return
    try:
        _make(proof)
    except CannotPrint as e:
        _tell(proof, status=Status.FAILED, step="", message=str(e)[:500])
    except Exception:
        _tell(proof, status=Status.FAILED, step="", message=TRY_AGAIN)
        raise
    _tidy(proof)


@app.task
def fill_map(fill_id: int) -> None:
    """Collects what lies in a map frame. The last good map stays on the screen meanwhile."""
    found = MapFill.objects.filter(pk=fill_id, status=MapFill.Status.WAITING)
    fill = found.select_related("city").first()
    if not fill:
        return
    try:
        data = json.dumps(
            map_data(fill.city, tuple(fill.box) or None, set(fill.layers), fill.ids), separators=(",", ":")
        )
    except TooMuch as e:
        found.update(status=MapFill.Status.TOO_MUCH, message=str(e))
    except Exception:
        found.update(
            status=MapFill.Status.FAILED,
            message="Reading the map data for this frame failed. The last map stays as it was. Try again.",
        )
        raise
    else:
        found.update(status=MapFill.Status.READY, data=zlib.compress(data.encode(), 5))
    MapFill.objects.filter(asked_at__lt=timezone.now() - FILLS_KEPT).delete()


def _tell(proof: Proof, **values) -> None:
    Proof.objects.filter(pk=proof.pk).update(**values)


def _make(proof: Proof) -> None:
    canvas, project = proof.canvas, proof.canvas.project
    _tell(proof, status=Status.MAKING, step="Collecting the map data")
    job = {
        "name": proof.name,
        "canvas": proof.scene,
        "project": {"colors": project.colors, "languages": project.languages, "words": project.words},
        **_library(proof.scene, project.languages),
        "areas": [],
        "draft": f"DRAFT {canvas.uid}, version {proof.number}, {_day(proof)}. Not for public use.",
    }
    for need in _node(job, "needs"):
        if "ids" in need:
            job["areas"].append(map_data(project.city, None, set(), need["ids"]))
            continue
        west, south, east, north = need["box"]
        if max(east - west, north - south) > WIDEST:
            raise CannotPrint("A map frame covers too much ground. Choose a larger map scale.")
        try:
            job["areas"].append(map_data(project.city, tuple(need["box"]), set(need["layers"])))
        except TooMuch as e:
            raise CannotPrint(str(e)) from None
    _tell(proof, step="Drawing the sheet and checking the files")
    with tempfile.TemporaryDirectory() as folder:
        answer = _node(job, "files", folder)
        if answer["faults"]:
            logger.error("Proof %s failed its file checks: %s", proof.pk, answer["faults"])
            raise CannotPrint("The print file did not pass its checks. " + " ".join(answer["faults"]))
        for kind in ("pdf", "svg"):
            with (Path(folder) / f"sheet.{kind}").open("rb") as file:
                getattr(proof, kind).save(f"{canvas.uid}-{proof.pk}.{kind}", File(file), save=False)
    _tell(
        proof, status=Status.READY, step="", checks=answer["checks"], warnings=answer["warnings"],
        pdf=proof.pdf.name, svg=proof.svg.name,
    )  # fmt: skip


def _day(proof: Proof) -> str:
    return f"{proof.made_at.astimezone():%-d %b %Y}"


def _node(job: dict, *args: str):
    try:
        done = subprocess.run(  # noqa: S603
            [settings.NODE, "--disable-warning=ExperimentalWarning", str(settings.PRINT_JOB), *args],
            input=json.dumps(job).encode(), capture_output=True, timeout=settings.PRINT_SECONDS, check=False,
        )  # fmt: skip
    except subprocess.TimeoutExpired:
        raise CannotPrint(
            "This canvas took too long to draw. Hide the buildings, or make the map frame smaller."
        ) from None
    if done.returncode:
        raise RuntimeError(done.stderr.decode(errors="replace")[-4000:])
    return json.loads(done.stdout)


def _library(scene: dict, languages: dict | None) -> dict:
    """The style, drawings and font files that the canvas uses."""
    parts = read_scene(scene)
    styles = list(styles_wanted([(parts.style.id, parts.style.ver)]))
    codes: set[str] = set()
    chosen = [*(languages or {}).get("list", []), *(scene.get("languages") or {}).get("list", [])]
    families = {c["font"] for c in chosen if c.get("font")}
    for style in styles:
        items, more = rules_parts(style.rules)
        codes |= items
        families |= more
    for layer, _ in walk(parts.layers):
        if isinstance(layer, Elements):
            codes |= {i.item for i in layer.items}
        elif isinstance(layer, Directions):
            codes |= {row.symbol for row in layer.rows if row.symbol}
        elif isinstance(layer, Locations) and layer.symbol:
            codes.add(layer.symbol)
        families.add(getattr(layer, "font", None) or "")
    return {
        "styles": [
            {"id": s.style.uid, "number": s.number, "name": s.name, "shared": True, "rules": s.rules} for s in styles
        ],
        "items": [_item(i) for i in PackItem.objects.filter(pk__in=item_ids(codes)).select_related("pack")],
        "fonts": {
            f.family: {"regular": f.regular.path, **({"bold": f.bold.path} if f.bold else {})}
            for f in Font.objects.filter(family__in=families)
        },
    }


def _item(item: PackItem) -> dict:
    svg = item.svg
    if not svg:
        w, h = item.view_box[2:]
        svg = f'<image href="{_picture(item)}" width="{w:g}" height="{h:g}"/>'
    return {
        "id": item.code, "name": item.name, "vb": item.view_box, "svg": svg, "one_colour": item.one_colour,
        "png": not item.svg, "licence": item.pack.licence,
    }  # fmt: skip


def _picture(item: PackItem) -> str:
    """The picture itself, because a print file cannot point to this server."""
    with item.picture.open() as file, Image.open(file) as image:
        out = BytesIO()
        image.convert("RGBA").save(out, "PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode()


def _tidy(proof: Proof) -> None:
    others = proof.canvas.proofs.exclude(pk=proof.pk).exclude(status__in=Proof.UNFINISHED)
    for old in others[settings.PROOFS_KEPT - 1 :]:
        for file in (old.pdf, old.svg):
            if file:
                file.delete(save=False)
        old.delete()
