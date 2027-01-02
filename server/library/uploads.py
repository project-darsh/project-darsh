"""Opens the files of an element pack: SVG, PNG, or a ZIP of them. Uploads are treated as unsafe."""

import io
import re
import unicodedata
import warnings
import zipfile
from dataclasses import dataclass, field
from pathlib import PurePosixPath

from PIL import Image

from .svg import BadDrawing, clean

MOST_ITEMS = 300
MOST_BYTES = 5 * 1024 * 1024
"""For one file."""
MOST_UNZIPPED = 60 * 1024 * 1024
MOST_PIXELS = 4000
DOTS = 300 / 25.4
"""Dots for a millimetre, for a sharp print."""
SMALL = 20
"""Millimetres. A picture that is only sharp below this size is too small for most signs."""


@dataclass
class NewItem:
    name: str
    view_box: list[float]
    svg: str = ""
    png: bytes = b""
    one_colour: bool = False
    notes: list[str] = field(default_factory=list)


@dataclass
class Opened:
    items: list[NewItem] = field(default_factory=list)
    refused: list[dict[str, str]] = field(default_factory=list)


def item_name(path: str) -> str:
    stem = unicodedata.normalize("NFC", PurePosixPath(path.replace("\\", "/")).stem)
    words = re.sub(r"[\x00-\x1f\x7f<>]|[_\s-]+", " ", stem).strip()
    return (words[:1].upper() + words[1:])[:80] or "Item"


def read_png(name: str, data: bytes) -> NewItem:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data), formats=["PNG"]) as picture:
                if max(picture.size) > MOST_PIXELS:
                    raise BadDrawing(f"This picture is larger than {MOST_PIXELS} pixels. Make it smaller first.")
                out = io.BytesIO()
                # Written again from its pixels, so that nothing else in the file is kept. The print export reads this.
                picture.convert("RGBA").save(out, "PNG", optimize=True)
                w, h = picture.size
    except BadDrawing:
        raise
    except Exception:  # Pillow raises many kinds of error for a broken file.
        raise BadDrawing("This is not a readable PNG file.") from None
    notes = []
    if (sharp := max(w, h) / DOTS) < SMALL:
        notes.append(f"Small for print: sharp up to {sharp:.0f} mm.")
    return NewItem(name, [0, 0, w, h], png=out.getvalue(), notes=notes)


def read_one(path: str, data: bytes, opened: Opened) -> None:
    try:
        if len(data) > MOST_BYTES:
            raise BadDrawing("This file is larger than 5 MB.")
        if data.startswith(b"\x89PNG"):
            item = read_png(item_name(path), data)
        elif path.lower().endswith(".svg"):
            d = clean(data)
            item = NewItem(item_name(path), d.view_box, d.svg, one_colour=d.one_colour, notes=d.notes)
        else:
            raise BadDrawing("Only SVG and PNG files can be used.")
        if len(opened.items) >= MOST_ITEMS:
            raise BadDrawing(f"A pack can hold up to {MOST_ITEMS} items.")
        if any(i.name.casefold() == item.name.casefold() for i in opened.items):
            raise BadDrawing("Another file in this pack has the same name.")
        opened.items.append(item)
    except BadDrawing as e:
        opened.refused.append({"file": path[-120:], "reason": str(e)})


def open_files(files) -> Opened:
    """Takes (name, bytes) pairs."""
    opened = Opened()
    for name, data in files:
        if not data.startswith(b"PK\x03\x04"):
            read_one(name, data, opened)
            continue
        try:
            read_zip(data, opened)
        except (zipfile.BadZipFile, NotImplementedError, RuntimeError, EOFError, OSError, ValueError):
            opened.refused.append({"file": name[-120:], "reason": "This ZIP file cannot be opened."})
    return opened


def read_zip(data: bytes, opened: Opened) -> None:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        left = MOST_UNZIPPED
        entries = [e for e in archive.infolist() if not e.is_dir()]
        for entry in entries[: MOST_ITEMS * 4]:
            path = PurePosixPath(entry.filename)
            if "__MACOSX" in path.parts or path.name.startswith("."):
                continue
            if path.suffix.lower() not in (".svg", ".png"):
                # A licence or a read-me is normal, so it is passed over.
                continue
            with archive.open(entry) as file:
                # The sizes written in a ZIP can be false, so what is really read counts.
                content = file.read(min(left, MOST_BYTES) + 1)
            left -= len(content)
            if left < 0:
                opened.refused.append({"file": entry.filename[-120:], "reason": "The ZIP is too large when opened."})
                return
            read_one(entry.filename, content, opened)
