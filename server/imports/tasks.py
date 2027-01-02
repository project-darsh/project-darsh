"""The two jobs of an import: read and compare the file, then update the register once it is accepted."""

from pathlib import Path

from django.db import IntegrityError, transaction
from django.db.models import Count, Sum
from django.utils import timezone
from procrastinate.contrib.django import app

from people.models import log
from register.models import BUS_STOP, Layer, Place, PlaceName, Record, Source, model_for, new_ids

from .matching import compare
from .models import DataImport, Difference, Kind, Status
from .readers import UnreadableFile, read_file

KEPT_PROBLEMS = 500  # shown to the editor; the count covers all of them
CHANGED_MEANWHILE = "The register changed while this import was waiting. The list below is new, so check it again."


def _records(data_import: DataImport):
    model = model_for(data_import.layer, data_import.source)
    return model.objects.filter(city=data_import.city, source=data_import.source, layer=data_import.layer)


def register_state(data_import: DataImport) -> str:
    """Changes whenever one of the records is added or changed, because versions only go up."""
    now = _records(data_import).aggregate(count=Count("pk"), versions=Sum("version"))
    return f"{now['count']}-{now['versions'] or 0}"


@app.task
def read_import(import_id: int, message: str = "") -> None:
    data_import = DataImport.objects.select_related("city", "source").get(pk=import_id)
    if data_import.status != Status.READING:
        return
    try:
        state = register_state(data_import)
        read = read_file(Path(data_import.file.path), data_import.file_name, data_import.layer, data_import.city)
        result = compare(data_import, read)
    except UnreadableFile as e:
        _finish(import_id, status=Status.FAILED, message=str(e))
        return
    except Exception:
        text = "Something went wrong while reading the file. Nothing in the register has changed."
        _finish(import_id, status=Status.FAILED, message=text)
        raise
    problems = sorted(read.problems + result.problems, key=lambda p: p["row"])
    with transaction.atomic():
        done = _finish(
            import_id,
            status=Status.READY,
            message=message,
            records=len(read.rows) + len(read.problems),
            unchanged=result.unchanged,
            matched_by=read.id_column[:100],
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


@app.task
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
    now = timezone.now()
    model = model_for(data_import.layer, data_import.source)
    chosen = list(data_import.differences.filter(include=True))
    existing = {r.uid: r for r in model.objects.filter(uid__in=[d.uid for d in chosen if d.uid])}

    new = [d for d in chosen if d.kind == Kind.NEW]
    for letter, group in _by_letter(data_import.layer, new).items():
        for d, uid in zip(group, new_ids(data_import.city_id, letter, len(group)), strict=True):
            d.uid = uid
    added = []
    for d in new:
        record = model(
            uid=d.uid, city=data_import.city, source=data_import.source, layer=data_import.layer,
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

    if model is Place:
        _save_names(chosen, {r.uid: r for r in (*added, *touched)})
    for d in chosen:
        d.applied = True
    Difference.objects.bulk_update(chosen, ["uid", "applied"], batch_size=1000)

    absent = data_import.differences.filter(kind=Kind.MISSING).values("uid")
    seen = _records(data_import).filter(retired_at=None, data_date__lt=data_import.data_date)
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
        if isinstance(record, Place) and name in ("name_en", "name_mr"):
            continue
        setattr(record, "type_id" if name == "type" else name, value)
    if geometry is not None:
        setattr(record, record.geometry_field, geometry)


def _save_names(chosen: list[Difference], places: dict[str, Place]) -> None:
    """A changed name loses its approval. The other language keeps its own."""
    wanted = {
        (places[d.uid].pk, language): d.values[f"name_{language}"]
        for d in chosen
        for language in ("en", "mr")
        if d.values.get(f"name_{language}")
    }
    names = PlaceName.objects.filter(place__in={pk for pk, _ in wanted})
    for n in names:
        text = wanted.pop((n.place_id, n.language), n.text)
        if text != n.text:
            n.text, n.approved_by, n.approved_at = text, None, None
            n.save()
    PlaceName.objects.bulk_create(
        [PlaceName(place_id=pk, language=language, text=text) for (pk, language), text in wanted.items()],
        batch_size=1000,
    )
