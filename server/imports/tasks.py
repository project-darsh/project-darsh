"""The two jobs of an import: read and compare the file, then update the register once it is accepted."""

from pathlib import Path

from django.db import IntegrityError, transaction
from django.db.models import Count, Sum
from django.utils import timezone
from procrastinate.contrib.django import app

from people.models import log
from register.models import BUS_STOP, Layer, Place, Record, Source, model_for, new_ids

from .matching import compare
from .models import MIXED, DataImport, Difference, Kind, Status
from .readers import UnreadableFile, read_file

KEPT_PROBLEMS = 500  # shown to the editor; the count covers all of them
CHANGED_MEANWHILE = "The register changed while this import was waiting. The list below is new, so check it again."


LOOKS_OPEN = (
    "This looks like OpenStreetMap data, but its source, “{}”, is not marked as OpenStreetMap. The licence asks for "
    "that data to be kept apart. If it is, cancel this import and upload it again with a source for OpenStreetMap."
)


def _records(data_import: DataImport, layer: str):
    model = model_for(layer, data_import.source)
    return model.objects.filter(city=data_import.city, source=data_import.source, layer=layer)


def register_state(data_import: DataImport) -> str:
    """Changes whenever one of the records is added or changed, because versions only go up."""
    count = versions = 0
    for layer in Layer if data_import.layer == MIXED else [data_import.layer]:
        now = _records(data_import, layer).aggregate(count=Count("pk"), versions=Sum("version"))
        count += now["count"]
        versions += now["versions"] or 0
    return f"{count}-{versions}"


@app.task(lock="imports")
def read_import(import_id: int, message: str = "") -> None:
    data_import = DataImport.objects.select_related("city", "source").get(pk=import_id)
    if data_import.status != Status.READING:
        return
    try:
        state = register_state(data_import)
        path = Path(data_import.file.path)
        read = read_file(path, data_import.file_name, data_import.layer, data_import.city, data_import.choices)
        result = compare(data_import, read)
    except UnreadableFile as e:
        _finish(import_id, status=Status.FAILED, message=str(e))
        return
    except Exception:
        text = "Something went wrong while reading the file. Nothing in the register has changed."
        _finish(import_id, status=Status.FAILED, message=text)
        raise
    problems = sorted(read.problems + result.problems, key=lambda p: (p["part"], p["row"]))
    if read.looks_open and not data_import.source.open_map_data:
        message = " ".join(filter(None, [message, LOOKS_OPEN.format(data_import.source.name)]))
    with transaction.atomic():
        done = _finish(
            import_id,
            status=Status.READY,
            message=message,
            records=read.total,
            groups=read.groups,
            layers=result.layers,
            covered=result.covered,
            unchanged=result.unchanged,
            matched_by=read.id_column[:100],
            name_columns=read.name_columns,
            problems=problems[:KEPT_PROBLEMS],
            problem_count=len(problems),
            register_state=state,
        )
        if done:
            Difference.objects.filter(data_import=data_import).delete()
            Difference.objects.bulk_create(result.differences, batch_size=1000)


def _finish(import_id: int, **values) -> bool:
    """Saves the outcome, unless someone cancelled the import in the meantime."""
    return bool(DataImport.objects.filter(pk=import_id, status=Status.READING).update(**values))


@app.task(lock="imports")
def apply_import(import_id: int) -> None:
    try:
        with transaction.atomic():
            data_import = DataImport.objects.select_for_update().get(pk=import_id)
            if data_import.status != Status.APPLYING:
                return
            # One import at a time for each source.
            Source.objects.select_for_update().get(pk=data_import.source_id)
            if register_state(data_import) != data_import.register_state:
                _read_again(data_import)
                return
            count = _apply(data_import)
            data_import.status = Status.ACCEPTED
            data_import.decided_at = timezone.now()
            data_import.save()
            log(data_import.decided_by, f"accepted {count} changes", data_import)
    except IntegrityError:
        text = "Two records in the file claim the same ID, so nothing was changed. Correct it and upload it again."
        DataImport.objects.filter(pk=import_id).update(status=Status.FAILED, message=text, decided_by=None)
    except Exception:
        text = "Something went wrong while updating the register, so nothing was changed. Try accepting it again."
        DataImport.objects.filter(pk=import_id).update(status=Status.SENT, message=text, decided_by=None)
        raise


def _read_again(data_import: DataImport) -> None:
    data_import.status = Status.READING
    data_import.decided_by = None
    data_import.save()
    read_import.defer(import_id=data_import.pk, message=CHANGED_MEANWHILE)


def _apply(data_import: DataImport) -> int:
    layers = data_import.layers or [data_import.layer]  # imports from before mixed files have no list
    return sum(_apply_layer(data_import, layer) for layer in layers)


def _apply_layer(data_import: DataImport, layer: str) -> int:
    now = timezone.now()
    model = model_for(layer, data_import.source)
    found = data_import.differences.filter(layer=layer)
    chosen = list(found.filter(include=True))
    existing = {r.uid: r for r in model.objects.filter(uid__in=[d.uid for d in chosen if d.uid])}

    new = [d for d in chosen if d.kind == Kind.NEW]
    for letter, group in _by_letter(layer, new).items():
        for d, uid in zip(group, new_ids(data_import.city_id, letter, len(group)), strict=True):
            d.uid = uid
    added = []
    for d in new:
        record = model(
            uid=d.uid, city=data_import.city, source=data_import.source, layer=layer,
            data_date=data_import.data_date,
        )  # fmt: skip
        _fill(record, d.values, d.new_geometry)
        added.append(record)
    model.objects.bulk_create(added, batch_size=1000)

    touched = []
    for d in chosen:
        if d.kind == Kind.NEW:
            continue
        record = existing[d.uid]
        record.version += 1
        record.updated_at = now
        if d.kind == Kind.MISSING:
            record.retired_at = now
        else:
            record.retired_at = None
            # Moves too small to list are left alone, so the record does not drift.
            moved = any(c["field"] in ("position", "shape") for c in d.changes)
            _fill(record, d.values, d.new_geometry if moved else None)
        touched.append(record)
    if touched:
        names = [f.name for f in model._meta.concrete_fields if not f.primary_key and f.name != "uid"]
        model.objects.bulk_update(touched, names, batch_size=500)

    _save_names(model, chosen, {r.uid: r for r in (*added, *touched)}, data_import, now)
    for d in chosen:
        d.applied = True
    Difference.objects.bulk_update(chosen, ["uid", "applied"], batch_size=1000)

    absent = found.filter(kind=Kind.MISSING).values("uid")
    seen = _records(data_import, layer).filter(retired_at=None, data_date__lt=data_import.data_date)
    if data_import.covered:
        seen = seen.filter(**{f"{model.geometry_field}__coveredby": data_import.covered})
    seen.exclude(uid__in=absent).update(data_date=data_import.data_date)
    return len(chosen)


def _by_letter(layer: str, differences: list[Difference]) -> dict[str, list[Difference]]:
    groups: dict[str, list[Difference]] = {}
    for d in differences:
        letter = "F"
        if layer in (Layer.PLACES, Layer.STOPS):
            letter = "B" if d.values["type"] == BUS_STOP else "P"
        groups.setdefault(letter, []).append(d)
    return groups


def _fill(record: Record, values: dict, geometry) -> None:
    for name, value in values.items():
        if name.startswith("name_"):
            continue
        setattr(record, "type_id" if name == "type" else name, value)
    if geometry is not None:
        setattr(record, record.geometry_field, geometry)


def _save_names(model: type[Record], chosen: list[Difference], records: dict[str, Record], data_import, now) -> None:
    """A changed name of a place loses its approval. The other languages keep their own. Names of streets and other
    parts of the base map are approved with the import, because nobody checks thousands of them one by one."""
    table = model._meta.get_field("names").related_model
    owner = model._meta.get_field("names").field.attname
    approval = {} if model is Place else {"approved_by": data_import.decided_by, "approved_at": now}
    wanted = {
        (records[d.uid].pk, key.removeprefix("name_")): text
        for d in chosen
        for key, text in d.values.items()
        if key.startswith("name_") and text
    }
    changed = []
    for n in table.objects.filter(**{f"{owner}__in": {pk for pk, _ in wanted}}):
        text = wanted.pop((getattr(n, owner), n.language), n.text)
        if text != n.text:
            n.text = text
            n.approved_by, n.approved_at = approval.get("approved_by"), approval.get("approved_at")
            changed.append(n)
    table.objects.bulk_update(changed, ["text", "approved_by", "approved_at"], batch_size=500)
    table.objects.bulk_create(
        [table(**{owner: pk}, language=language, text=text, **approval) for (pk, language), text in wanted.items()],
        batch_size=1000,
    )
