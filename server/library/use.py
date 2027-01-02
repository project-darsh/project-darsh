"""What canvases and styles take from the library: which parts they name, and whether those exist."""

from django.db.models import Q

from .models import Font, PackItem, StyleVersion

STARTERS = {"light", "dark"}
"""The two styles that come with the engine (packages/engine/src/styles.ts). Each has only version 1."""
BUILT_IN_FONTS = {
    "Noto Sans", "Noto Sans Arabic", "Noto Nastaliq Urdu",
    *(f"Noto Sans {script}" for script in (
        "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Ol Chiki",
        "Meetei Mayek",
    )),
}  # fmt: skip
"""The fonts that come with Darsh, in packages/print/fonts."""
PLAIN = "plain"
"""In place of a pack item: the built-in shape."""


class Missing(ValueError):
    """Says in plain words which part is not in the library."""


def item_ids(codes) -> list[int]:
    return [int(c[1:]) for c in codes if c[:1] == "i" and c[1:].isdigit() and len(c) < 18]


def check_items(codes: set[str]) -> None:
    codes = codes - {PLAIN}
    if codes and PackItem.objects.filter(pk__in=item_ids(codes)).count() != len(codes):
        raise Missing("A drawing on this canvas is not in the library. Take it out, or choose it again.")


def check_fonts(families: set[str]) -> None:
    wanted = families - BUILT_IN_FONTS
    gone = wanted - set(Font.objects.filter(family__in=wanted).values_list("family", flat=True))
    if gone:
        raise Missing(f"The font {sorted(gone)[0]} is not in the library.")


def check_style(uid: str, number: int) -> None:
    if uid in STARTERS:
        found = number == 1
    else:
        found = StyleVersion.objects.filter(style__uid=uid, number=number).exclude(shared_at=None).exists()
    if not found:
        raise Missing("This style is not in the library, or has not been shared.")


def rules_parts(rules: dict) -> tuple[set[str], set[str]]:
    """The items and the font families that a style names."""
    items = {s["item"] for s in (rules.get("symbols") or {}).values() if s.get("item")} - {PLAIN}
    return items, {f for f in (rules.get("fonts") or {}).values() if f}


def styles_wanted(pairs: list[tuple[str, int]]):
    wanted = Q(pk=None)
    for uid, number in pairs:
        wanted |= Q(style__uid=uid, number=number)
    return StyleVersion.objects.filter(wanted).exclude(shared_at=None).select_related("style__added_by", "saved_by")
