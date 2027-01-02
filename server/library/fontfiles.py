"""Checks a font file and makes the fixed regular and bold copies that maps use."""

import io
import json
from dataclasses import dataclass
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

MOST_BYTES = 15 * 1024 * 1024

ENGLISH = {*map(chr, range(0x20, 0x7F))} | {*"–’“”"}
# Everything that Marathi is written with today, its digits, and the joiners that shape it.
MARATHI = {
    *"अआइईउऊऋएऐओऔअॅऑकखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहळ",
    *"ािीुूृेैोौ्ंःँॅॉ",
    *"०१२३४५६७८९",
}
# What each other script needs, made by packages/engine/tools/languages.mjs from the Unicode language data.
OTHERS = json.loads((Path(__file__).parent / "letters.json").read_text())
LETTERS = {s: {*map(ord, letters)} for s, letters in {**OTHERS, "latin": ENGLISH, "deva": MARATHI}.items()}
JOINING = {
    "deva": {"deva", "dev2"}, "beng": {"beng", "bng2"}, "guru": {"guru", "gur2"}, "gujr": {"gujr", "gjr2"},
    "orya": {"orya", "ory2"}, "taml": {"taml", "tml2"}, "telu": {"telu", "tel2"}, "knda": {"knda", "knd2"},
    "mlym": {"mlym", "mlm2"}, "arab": {"arab"}, "sinh": {"sinh"}, "mymr": {"mymr", "mym2"}, "khmr": {"khmr"},
    "syrc": {"syrc"}, "tibt": {"tibt"},
}  # fmt: skip
"""Without one of these tables the letters are there, but do not join."""


class BadFont(ValueError):
    """Says in plain words why a font cannot be used."""


@dataclass
class Checked:
    family: str
    scripts: list[str]
    licence: str
    regular: bytes
    bold: bytes


def _open(data: bytes) -> TTFont:
    if len(data) > MOST_BYTES:
        raise BadFont("This font file is larger than 15 MB.")
    if data[:4] == b"OTTO":
        raise BadFont("This is an OpenType font with PostScript outlines. Ask for the TTF version of the font.")
    if data[:4] not in (b"\x00\x01\x00\x00", b"true"):
        raise BadFont("Choose a TTF font file.")
    return TTFont(io.BytesIO(data), lazy=False, recalcTimestamp=False)


def _scripts(font: TTFont) -> list[str]:
    has = set(font.getBestCmap() or {})
    rules = font["GSUB"].table.ScriptList.ScriptRecord if "GSUB" in font else []
    tags = {r.ScriptTag for r in rules}
    return [s for s, letters in LETTERS.items() if letters <= has and (s not in JOINING or JOINING[s] & tags)]


def _name(font: TTFont, *numbers: int) -> str:
    return next((str(n) for i in numbers if (n := font["name"].getDebugName(i))), "").strip()


def _fixed(font: TTFont, weight: int) -> bytes:
    """One weight of a variable font, with its other axes at their usual place."""
    if "fvar" in font:
        places = {a.axisTag: a.defaultValue for a in font["fvar"].axes}
        for axis in font["fvar"].axes:
            if axis.axisTag == "wght":
                places["wght"] = min(axis.maxValue, max(axis.minValue, weight))
        font = instancer.instantiateVariableFont(font, places)
    out = io.BytesIO()
    font.save(out)
    return out.getvalue()


def check(regular: bytes, bold: bytes = b"") -> Checked:
    try:
        font = _open(regular)
        if "glyf" not in font:
            raise BadFont("Choose a TTF font file.")
        if font["OS/2"].fsType & 0x000F == 0x0002:
            raise BadFont("The maker of this font does not allow it to be put into PDF files.")
        scripts = _scripts(font)
        family, licence = _name(font, 16, 1), _name(font, 13)[:2000]
        weights = [a for a in font["fvar"].axes if a.axisTag == "wght"] if "fvar" in font else []
        if bold:
            heavy = _open(bold)
            if "glyf" not in heavy or not set(scripts) <= set(_scripts(heavy)):
                raise BadFont("The bold file does not have the same letters as the regular one.")
            heavy_file = _fixed(heavy, 700)
        else:
            heavy_file = _fixed(_open(regular), 700) if weights and weights[0].maxValue >= 600 else b""
        regular_file = _fixed(font, 400)
    except BadFont:
        raise
    except Exception:  # fontTools raises many kinds of error for a broken file.
        raise BadFont("This font file cannot be read. It may be damaged.") from None
    if not scripts:
        raise BadFont("This font does not have all the letters of any script that Darsh knows.")
    return Checked(family, scripts, licence, regular_file, heavy_file)
