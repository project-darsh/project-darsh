"""The languages of the world. The list is the engine's own, packages/engine/src/languages.json."""

import json
import re
from functools import cache
from typing import Annotated

from django.conf import settings
from django.core.exceptions import ValidationError
from fontTools import unicodedata
from pydantic import AfterValidator, StringConstraints

USUAL = {
    "latin": "en", "deva": "hi", "arab": "ur", "beng": "bn", "guru": "pa", "gujr": "gu", "orya": "or", "taml": "ta",
    "telu": "te", "knda": "kn", "mlym": "ml", "olck": "sat", "mtei": "mni-Mtei", "cyrl": "ru", "grek": "el",
    "hebr": "he", "thai": "th", "sinh": "si", "hani": "zh",
}  # fmt: skip
"""The language that letters most likely belong to, when neither the file nor the city says."""


@cache
def languages() -> dict[str, dict]:
    """Name and script of each language, by its code."""
    rows = json.loads(settings.LANGUAGE_LIST.read_text())["languages"]
    return {code: {"name": name, "script": script} for code, name, _own, script, _zero in rows}


def name_of(code: str) -> str:
    return languages().get(code, {}).get("name", code)


def check_language(code: str) -> str:
    """For model fields."""
    if code not in languages():
        raise ValidationError(f"“{code}” is not the code of a language.")
    return code


def _known(code: str) -> str:
    if code not in languages():
        raise ValueError("this is not the code of a language")
    return code


LanguageCode = Annotated[str, StringConstraints(pattern=r"^[a-z]{2,3}(-[A-Z][a-z]{3})?$"), AfterValidator(_known)]
"""For the parts of a scene."""


def script_of(text: str) -> str:
    """The script of the first letter, by the names of the engine. Empty when there are no letters."""
    for c in text:
        if c.isalpha():
            script = unicodedata.script(c)
            return {"Latn": "latin", "Deva": "deva"}.get(script, script.lower())
    return ""


def guess(text: str, usual: list[str]) -> str:
    """The language of a name that comes without one: the first usual language with the same letters."""
    script = script_of(text) or "latin"
    fitting = (code for code in usual if languages()[code]["script"] == script or code == USUAL.get(script))
    found = next(fitting, None) or USUAL.get(script)
    return found or next((c for c, known in languages().items() if known["script"] == script), "en")


@cache
def _by_name() -> dict[str, str]:
    return {re.sub(r"\W+", "_", known["name"].lower()): code for code, known in languages().items()}


def column_language(column: str) -> str:
    """The language of a column of names, such as name:mr, name_hi or marathi_name. Empty for any other column."""
    column = column.strip().lower()
    if found := re.fullmatch(r"(?:stop_)?name([:_])([a-z]{2,3})(?:[-_]([a-z]{4}))?", column):
        between, base, script = found.groups()
        code = f"{base}-{script.title()}" if script else base
        # name_id holds an ID far more often than an Indonesian name, and name_no a number.
        if between == "_" and code in ("id", "no"):
            return ""
        return code if code in languages() else ""
    found = re.fullmatch(r"(\w+?)_name", column)
    return _by_name().get(found[1], "") if found else ""
