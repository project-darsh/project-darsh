"""Google Fonts: the list of families, and fetching one. The list is a copy kept with the code, made from the data of
the google-font-metadata package (MIT), so that it can be searched without a key or a connection."""

import json
import re
from functools import cache as once
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, quote_plus
from urllib.request import Request, urlopen

from django.core.cache import cache

from .fontfiles import MOST_BYTES

STYLES = "https://fonts.googleapis.com/css2?family="
FILES = "https://fonts.gstatic.com/"
TEXTS = "https://raw.githubusercontent.com/google/fonts/main/"
SAMPLE = {"latin": "Library", "deva": "क्षेत्र ग्रंथालय Library"}


class Unreachable(Exception):
    """Google did not answer, or not with a font."""

    down = False
    """Nothing at all came back, so asking for another font makes no sense either."""


@once
def families() -> dict[str, dict]:
    rows = json.loads((Path(__file__).parent / "google_fonts.json").read_text())
    return {name: {"family": name, "scripts": scripts, "licence": licence} for name, scripts, licence in rows}


def fetch(address: str) -> bytes:
    """Only ever called with the three addresses above."""
    # Without the name of a browser, Google answers with whole TTF files.
    request = Request(address, headers={"User-Agent": "Darsh"})  # noqa: S310
    try:
        with urlopen(request, timeout=8) as answer:  # noqa: S310
            data = answer.read(MOST_BYTES + 1)
    except OSError as e:
        problem = Unreachable(str(e))
        problem.down = not isinstance(e, HTTPError)
        raise problem from None
    if len(data) > MOST_BYTES:
        raise Unreachable("The file is too large.")
    return data


def _files(query: str) -> list[bytes]:
    css = fetch(STYLES + query).decode("utf-8", "replace")
    found = re.findall(r"url\((https://fonts\.gstatic\.com/[^)\s]+)\)", css)
    if not found:
        raise Unreachable("No font file in the answer.")
    return [fetch(address) for address in found[:2]]


def download(family: str) -> tuple[bytes, bytes]:
    """The regular and the bold file. The bold one is empty when the family has none."""
    name = quote_plus(family)
    try:
        regular, bold = _files(f"{name}:wght@400;700")
        return regular, bold
    except (Unreachable, ValueError):
        return _files(name)[0], b""


def sample(family: str) -> bytes:
    """A small file with only the letters of the sample words. A list of fonts asks for many of these at once."""
    key = f"font-sample-{quote_plus(family)}"
    if data := cache.get(key):
        return data
    if cache.get("google-down"):
        raise Unreachable
    script = "deva" if "deva" in families()[family]["scripts"] else "latin"
    try:
        data = _files(f"{quote_plus(family)}&text={quote(SAMPLE[script])}")[0]
    except Unreachable as e:
        if e.down:
            cache.set("google-down", True, 60)
        raise
    cache.set(key, data, 30 * 24 * 3600)
    return data


def licence_text(family: str, licence: str) -> str:
    folder, file = ("ofl", "OFL.txt")
    if licence.startswith("Apache"):
        folder, file = "apache", "LICENSE.txt"
    elif licence.startswith("Ubuntu"):
        folder, file = "ufl", "UFL.txt"
    try:
        return fetch(f"{TEXTS}{folder}/{re.sub(r'[^a-z0-9]', '', family.lower())}/{file}").decode("utf-8", "replace")
    except Unreachable:
        return ""
