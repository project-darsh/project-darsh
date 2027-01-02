"""Every word on the signs of a project, for its table of translations."""

from register.changes import named, waiting
from register.models import LocationType, Place, Record, Word

from .mapdata import records_used
from .models import Canvas, Project
from .scene import Text, read_scene, walk


def project_words(project: Project) -> list[dict]:
    canvases = list(project.canvases.filter(removed_at=None).order_by("id"))
    used: dict[str, list[Canvas]] = {}
    for canvas in canvases:
        # Looked up afresh, because an import may have brought new places since the canvas was saved.
        for uid in records_used(project.city, read_scene(canvas.scene)):
            used.setdefault(uid, []).append(canvas)
    records = [(k, r) for k, r in named(list(used)) if isinstance(r, Place) or r.layer == "streets"]
    types = {r.type_id for _, r in records if isinstance(r, Place)}
    rows = [
        *(_row("word", [f"word-{w.code}"], w, note=w.note) for w in Word.objects.prefetch_related("names")),
        *(
            _row("type", [f"type-{t.code}"], t)
            for t in LocationType.objects.filter(pk__in=types).prefetch_related("names")
        ),
    ]
    # GIS files cut a street into many pieces, and nobody wants to translate each of them.
    groups: dict[tuple, dict] = {}
    for key, record in records:
        texts = tuple(sorted(record.texts().items()))
        if not isinstance(record, Place) and not texts:
            continue  # lanes without a name
        group = key if isinstance(record, Place) else (texts, str(project.words.get(key)))
        if group in groups:
            groups[group]["keys"].append(key)
        else:
            groups[group] = _row("place" if isinstance(record, Place) else "street", [key], record)
    rows += sorted(groups.values(), key=lambda r: (r["kind"], r["label"].casefold()))
    proposed = waiting([k for r in rows for k in r["keys"]])
    for row in rows:
        keys = row["keys"]
        row["changed"] = project.words.get(keys[0], {})
        row["waiting"] = proposed.get(keys[0], {})
        on = {c.pk: c for k in keys for c in used.get(k, [])} if row["kind"] in ("place", "street") else {}
        row["canvases"] = [
            {
                "uid": c.uid,
                "name": c.name,
                "words": next((w for k in keys if (w := (c.scene.get("words") or {}).get(k))), {}),
            }
            for c in (on.values() or canvases)
        ]
        # Words that stand on every canvas are only worth naming where one of them differs.
        if not on:
            row["canvases"] = [c for c in row["canvases"] if c["words"]]
    return rows + [row for c in canvases for row in _typed(c)]


def _row(kind: str, keys: list[str], thing: Record | LocationType | Word, note: str = "") -> dict:
    names = list(thing.names.all())
    return {
        "kind": kind,
        "keys": keys,
        "label": thing.label or keys[0],
        "note": note,
        "names": {n.language: n.text for n in names},
        "unapproved": [n.language for n in names if n.approved_at is None],
    }


def _typed(canvas: Canvas) -> list[dict]:
    """Text that someone typed on the canvas. It belongs to that canvas, so it changes only there."""
    rows = []
    for layer, _ in walk(read_scene(canvas.scene).layers):
        if isinstance(layer, Text) and layer.names:
            rows.append(
                {
                    "kind": "text",
                    "keys": [f"{canvas.uid}/{layer.id}"],
                    "label": next(iter(layer.names.values()), "") or layer.name,
                    "note": "",
                    "names": layer.names,
                    "unapproved": [],
                    "changed": {},
                    "waiting": {},
                    "canvases": [{"uid": canvas.uid, "name": canvas.name, "words": {}}],
                }
            )
    return rows
