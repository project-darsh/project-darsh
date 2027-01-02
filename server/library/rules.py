"""The rules of a style, the same as StyleRules in packages/engine/src/types.ts, and the checks before sharing."""

from typing import Annotated, Any, Literal

from pydantic import Field, StringConstraints, TypeAdapter, ValidationError

from darsh.parts import Colour, Colours, Family, Id, Part

# The colours that are not for a location type, as in packages/engine/src/generate.ts.
NEEDED = {
    "paper", "ground", "walk", "ink", "halo", "here", "accent", "streetnames", "metroline", "mainroad", "midroad",
    "streets", "paths", "buildings", "parks", "water",
}  # fmt: skip
MAP_COLOURS = NEEDED | {"streetedge"}
TEXT_CONTRAST = 4.5
SYMBOL_CONTRAST = 3
RED_DISTANCE = 30

Points = Annotated[float, Field(gt=0, le=200)]
Factor = Annotated[float, Field(ge=0.1, le=10)]
Ink = Annotated[float, Field(ge=0, le=100)]


class Sizes(Part):
    street: Points
    place: Points
    station: Points
    lines: Factor


Script = Annotated[str, StringConstraints(pattern=r"^[a-z]{4,5}$")]
"""latin, deva, or the code of another script."""


class Symbol(Part):
    item: Id | None = None
    size: Factor | None = None


class Streets(Part):
    widths: Annotated[list[Factor], Field(min_length=4, max_length=4)] | None = None
    edge: float | None = Field(None, ge=0, le=5)


class Rules(Part):
    colors: Colours
    sizes: Sizes
    print: dict[Id, Annotated[list[Ink], Field(min_length=4, max_length=4)]]
    fonts: dict[Script, Family] | None = Field(None, max_length=40)
    bold: list[Literal["street", "place"]] | None = Field(None, max_length=2)
    halo: float | None = Field(None, ge=0, le=5)
    symbols: dict[Id, Symbol] | None = Field(None, max_length=100)
    streets: Streets | None = None
    metroline: Factor | None = None
    walk: Literal["area", "circle", "both"] | None = None
    visible: dict[Id, Annotated[float, Field(ge=100, le=1_000_000)]] | None = Field(None, max_length=100)


RULES = TypeAdapter(Rules)


def read_rules(data: Any) -> Rules:
    """Raises a ValueError in plain words."""
    try:
        rules = RULES.validate_python(data)
    except ValidationError as e:
        first = e.errors(include_url=False, include_input=False)[0]
        where = ".".join(str(p) for p in first["loc"])
        raise ValueError(f"The style has a part that Darsh does not understand: {where}. {first['msg']}.") from None
    if missing := NEEDED - rules.colors.keys():
        raise ValueError(f"The style has no colour for {', '.join(sorted(missing))}.")
    rules.print = {k: v for k, v in rules.print.items() if k in rules.colors}
    return rules


def _rgb(colour: Colour) -> list[int]:
    return [int(colour[i : i + 2], 16) for i in (1, 3, 5)]


def contrast(a: Colour, b: Colour) -> float:
    def light(colour):
        r, g, b = (c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in (v / 255 for v in _rgb(colour)))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b

    x, y = light(a), light(b)
    return (max(x, y) + 0.05) / (min(x, y) + 0.05)


def failures(colors: dict[str, str]) -> dict[str, list[str]]:
    """What stops a style from being shared: each broken rule, with the colours to change."""
    types = [k for k in colors if k not in MAP_COLOURS]

    def less(a, b, least):
        return contrast(colors[a], colors[b]) < least

    pairs = (("ink", "halo"), ("ink", "paper"), ("streetnames", "halo"))
    here = _rgb(colors["here"])
    found = {
        "names": list(dict.fromkeys(a for a, b in pairs if less(a, b, TEXT_CONTRAST))),
        "symbols": [
            k for k in (*types, "here") if less(k, "ground", SYMBOL_CONTRAST) or less(k, "walk", SYMBOL_CONTRAST)
        ],
        "here": [
            k
            for k in (*types, "accent", "metroline")
            if sum((v - h) ** 2 for v, h in zip(_rgb(colors[k]), here, strict=True)) < RED_DISTANCE**2
        ],
    }
    return {rule: keys for rule, keys in found.items() if keys}


REASONS = {
    "names": "Names are hard to read",
    "symbols": "Some symbols are hard to see on the ground",
    "here": "Another colour is too close to the red of “You are here”",
}


def reasons(failed: dict[str, list[str]]) -> str:
    return ". ".join(REASONS[rule] for rule in failed) + ". Save it as a draft, or change the colours first."
