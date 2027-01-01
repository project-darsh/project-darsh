"""Checks a font file and makes the fixed regular and bold copies that maps use."""

import io
from dataclasses import dataclass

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
LETTERS = {"latin": ENGLISH, "deva": MARATHI}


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
    found = [script for script, letters in LETTERS.items() if {ord(c) for c in letters} <= has]
    if "deva" in found:
        # Without these tables the letters are there, but do not join.
        rules = font["GSUB"].table.ScriptList.ScriptRecord if "GSUB" in font else []
        if not {"deva", "dev2"} & {r.ScriptTag for r in rules}:
            found.remove("deva")
    return found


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
        raise BadFont("This font has neither all the letters for Marathi nor those for English.")
    return Checked(family, scripts, licence, regular_file, heavy_file)
