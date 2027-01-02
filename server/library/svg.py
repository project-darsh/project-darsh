"""Cleans an uploaded SVG. Nothing of the file is passed on: a new, plain drawing is written from the shapes that are
known to be safe, in the few kinds of SVG that the print export understands too."""

import re
from dataclasses import dataclass, field
from hashlib import sha256
from xml.etree.ElementTree import Element, ParseError
from xml.sax.saxutils import quoteattr

from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import fromstring
from PIL import ImageColor

MOST_PARTS = 20_000
MOST_DEPTH = 60
MOST_TEXT = 500_000

SHAPES = {
    "path": ["d"],
    "rect": ["x", "y", "width", "height", "rx", "ry"],
    "circle": ["cx", "cy", "r"],
    "ellipse": ["cx", "cy", "rx", "ry"],
    "line": ["x1", "y1", "x2", "y2"],
    "polyline": ["points"],
    "polygon": ["points"],
}
GRADIENTS = {"linearGradient": ["x1", "y1", "x2", "y2"], "radialGradient": ["cx", "cy", "r", "fx", "fy"]}
LOOK = {
    "fill", "stroke", "fill-rule", "fill-opacity", "stroke-opacity", "opacity", "stroke-width", "stroke-linecap",
    "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "clip-path", "display", "visibility", "stop-color",
    "stop-opacity", "clip-rule",
}  # fmt: skip
WORDS = {
    "fill-rule": {"nonzero", "evenodd"},
    "clip-rule": {"nonzero", "evenodd"},
    "stroke-linecap": {"butt", "round", "square"},
    "stroke-linejoin": {"miter", "round", "bevel"},
}
HARMLESS = {"title", "desc", "metadata", "defs", "style", "symbol", "clipPath", "namedview", *GRADIENTS}
LEFT_OUT = {
    "text": "Text was left out. Turn it into outlines, then save the file again.",
    "image": "A picture inside the drawing was left out. Upload it as a PNG of its own.",
    "mask": "A mask was left out, so check how this looks.",
    "filter": "A shadow or blur was left out, so check how this looks.",
    "pattern": "A pattern was left out, so check how this looks.",
    "other": "A part that Darsh cannot draw was left out, so check how this looks.",
    "code": "Scripts and links to other websites were removed.",
}
NUMBER = r"[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?"
LENGTH = re.compile(rf"^\s*({NUMBER})\s*(px|pt|pc|mm|cm|in)?\s*$")
UNITS = {None: 1, "px": 1, "pt": 4 / 3, "pc": 16, "mm": 96 / 25.4, "cm": 96 / 2.54, "in": 96}
PERCENT = re.compile(rf"^\s*({NUMBER})%\s*$")
LIST = re.compile(rf"^[\s,]*(?:{NUMBER}[\s,]*)+$")
PATH = re.compile(r"^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]+$")
TRANSFORM = re.compile(
    rf"^\s*(?:(?:matrix|translate|scale|rotate|skewX|skewY)\s*\(\s*(?:{NUMBER}[\s,]*){{1,6}}\)[\s,]*)+$"
)
WHITE = "#ffffff"
BLACK = "#000000"


class BadDrawing(ValueError):
    """Says in plain words why a file cannot be used."""


@dataclass
class Drawing:
    view_box: list[float]
    svg: str
    one_colour: bool
    notes: list[str] = field(default_factory=list)


def number(value: str | None) -> float | None:
    found = LENGTH.match(value or "")
    return float(found[1]) * UNITS[found[2]] if found and len(value) < 40 else None


def text(value: float) -> str:
    return f"{value:.4f}".rstrip("0").rstrip(".") or "0"


def colour(value: str) -> str | None:
    value = value.strip().lower()
    if value in ("none", "transparent"):
        return "none"
    if value == "currentcolor":
        return BLACK
    try:
        return "#{:02x}{:02x}{:02x}".format(*ImageColor.getrgb(value)[:3])
    except ValueError:
        return None


def link(value: str | None) -> str | None:
    """The id in “url(#id)” or “#id”. Everything else points outside the file."""
    found = re.match(r"""^\s*(?:url\(\s*["']?)?#([^"')\s]+)["']?\s*\)?""", value or "")
    return found[1] if found else None


def name_of(element: Element) -> str:
    # Comments and processing instructions have a function as their tag.
    return element.tag.rpartition("}")[2] if isinstance(element.tag, str) else ""


def href(element: Element) -> str | None:
    return element.get("href") or element.get("{http://www.w3.org/1999/xlink}href")


class Cleaner:
    def __init__(self, data: bytes):
        try:
            self.root = fromstring(data, forbid_dtd=False, forbid_entities=True)
        except DefusedXmlException:
            raise BadDrawing("This SVG has coded parts that are not safe to open. Save it again as SVG 1.1.") from None
        except (ParseError, ValueError, LookupError, RecursionError):
            raise BadDrawing("This is not a readable SVG file.") from None
        if name_of(self.root) != "svg":
            raise BadDrawing("This is not a readable SVG file.")
        self.prefix = "g" + sha256(data).hexdigest()[:10]
        self.ids = {e.get("id"): e for e in self.root.iter() if e.get("id")}
        self.rules = self.read_css()
        self.notes: set[str] = set()
        self.colours: set[str] = set()
        self.defs: dict[str, str] = {}
        self.parts = 0

    def read_css(self) -> list[tuple[int, str, dict[str, str]]]:
        rules = []
        css = "".join(e.text or "" for e in self.root.iter() if name_of(e) == "style")
        css = re.sub(r"/\*.*?\*/|<!--|-->|@import[^;]*;", "", css, flags=re.S)
        for selectors, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
            look = self.declarations(body)
            for selector in selectors.split(","):
                selector = selector.strip()
                if re.fullmatch(r"[.#]?[\w-]+", selector):
                    rules.append(({".": 1, "#": 2}.get(selector[0], 0), selector, look))
        return sorted(rules, key=lambda r: r[0])

    @staticmethod
    def declarations(body: str) -> dict[str, str]:
        pairs = (part.partition(":") for part in body.split(";"))
        return {k.strip().lower(): re.sub(r"\s*!important\s*$", "", v.strip()) for k, _, v in pairs if k.strip() and v}

    def look(self, element: Element) -> dict[str, str]:
        """The look from attributes, then the style sheet, then the style attribute."""
        found = {k: v for k, v in element.attrib.items() if k in LOOK}
        names = {name_of(element), f"#{element.get('id')}", *(f".{c}" for c in (element.get("class") or "").split())}
        for _, selector, look in self.rules:
            if selector in names:
                found |= {k: v for k, v in look.items() if k in LOOK}
        found |= {k: v for k, v in self.declarations(element.get("style") or "").items() if k in LOOK}
        return found

    def paint(self, value: str, depth: int) -> str | None:
        if "url(" in value:
            target = self.ids.get(link(value))
            if target is not None and name_of(target) in GRADIENTS:
                return f"url(#{self.gradient(target, depth)})"
            self.notes.add("pattern")
            # A colour after the link is meant for this case.
            value = value.partition(")")[2].strip() or "none"
        found = colour(value)
        if found and found != "none":
            self.colours.add(found)
        return found

    def attributes(self, element: Element, depth: int) -> dict[str, str] | None:
        """The safe attributes for the look, or None when the part is hidden."""
        look = self.look(element)
        if look.get("display") == "none" or look.get("visibility") in ("hidden", "collapse"):
            return None
        out = {}
        for key, value in look.items():
            if key in ("fill", "stroke"):
                if value != "inherit" and (found := self.paint(value, depth)):
                    out[key] = found
            elif key in WORDS:
                if value in WORDS[key]:
                    out[key] = value
            elif key == "stroke-dasharray":
                if LIST.match(value) and len(value) < 400:
                    out[key] = value.strip()
            elif key == "clip-path":
                target = self.ids.get(link(value))
                if target is not None and name_of(target) == "clipPath":
                    out[key] = f"url(#{self.clip(target, depth)})"
            elif key not in ("display", "visibility", "stop-color", "stop-opacity"):
                share = PERCENT.match(value)
                n = float(share[1]) / 100 if share and "opacity" in key else number(value)
                if n is not None:
                    out[key] = text(max(0, min(1, n)) if "opacity" in key else n)
        if "mask" in element.attrib:
            self.notes.add("mask")
        if "filter" in element.attrib:
            self.notes.add("filter")
        if (move := element.get("transform")) and len(move) < 2000 and TRANSFORM.match(move):
            out["transform"] = move.strip()
        return out

    def define(self, element: Element, write) -> str:
        """Writes a gradient or a clip once, under an id that no other drawing on the map uses."""
        key = element.get("id")
        if key not in self.defs:
            self.defs[key] = ""  # Two that point to each other do not go round for ever.
            self.defs[key] = write(f"{self.prefix}-{len(self.defs)}")
        return re.search(r'id="([^"]+)"', self.defs[key])[1] if self.defs[key] else "none"

    def gradient(self, element: Element, depth: int) -> str:
        def write(new_id):
            chain, source = [], element
            while source is not None and source not in chain and len(chain) < 10 and name_of(source) in GRADIENTS:
                chain.append(source)
                source = self.ids.get(link(href(source)))
            attributes = {"id": new_id}
            for source in reversed(chain):
                for key in GRADIENTS[name_of(element)]:
                    value = source.get(key)
                    share = PERCENT.match(value or "")
                    if share:
                        attributes[key] = f"{share[1]}%"
                    elif (n := number(value)) is not None:
                        attributes[key] = text(n)
                if source.get("gradientUnits") in ("userSpaceOnUse", "objectBoundingBox"):
                    attributes["gradientUnits"] = source.get("gradientUnits")
                move = source.get("gradientTransform")
                if move and len(move) < 400 and TRANSFORM.match(move):
                    attributes["gradientTransform"] = move.strip()
            stops = next((s for c in chain if (s := [e for e in c if name_of(e) == "stop"])), [])
            inner = ""
            for stop in stops[:100]:
                look = self.look(stop)
                shade = colour(look.get("stop-color", BLACK)) or BLACK
                self.colours.add(shade)
                offset = stop.get("offset", "0")
                share = PERCENT.match(offset)
                at = float(share[1]) / 100 if share else number(offset) or 0
                values = {"offset": text(max(0, min(1, at))), "stop-color": shade}
                opacity = number(look.get("stop-opacity"))
                if opacity is not None and opacity < 1:
                    values["stop-opacity"] = text(max(0, opacity))
                inner += tag("stop", values)
            return tag(name_of(element), attributes, inner)

        return self.define(element, write)

    def clip(self, element: Element, depth: int) -> str:
        def write(new_id):
            inner = ""
            for child in element:
                if name_of(child) == "use":
                    child = self.ids.get(link(href(child)))
                if child is not None and name_of(child) in SHAPES:
                    inner += self.shape(child, {})
            return tag("clipPath", {"id": new_id}, inner)

        return self.define(element, write)

    def shape(self, element: Element, look: dict[str, str]) -> str:
        kind, values = name_of(element), {}
        for key in SHAPES[kind]:
            value = element.get(key)
            if value is None:
                continue
            if key == "d" or key == "points":
                if not (PATH if key == "d" else LIST).match(value):
                    return ""
                values[key] = re.sub(r"\s+", " ", value).strip()
            elif (n := number(value)) is not None:
                values[key] = text(n)
            elif value != "auto":
                self.notes.add("other")
                return ""
        return tag(kind, {**values, **look})

    def draw(self, element: Element, depth: int = 0, filled: bool = False) -> str:
        self.parts += 1
        if self.parts > MOST_PARTS or depth > MOST_DEPTH:
            raise BadDrawing("This drawing has too many parts. Make it simpler, then save it again.")
        kind = name_of(element)
        if any(re.match(r"(?i)on", k) for k in element.attrib):
            self.notes.add("code")
        if kind in ("script", "foreignObject", "iframe", "object", "embed"):
            self.notes.add("code")
            return ""
        if kind in ("svg", "g", "a", "switch", "use", *SHAPES):
            look = self.attributes(element, depth)
            if look is None:
                return ""
            filled = filled or "fill" in look
            if kind in SHAPES:
                if not filled:
                    self.colours.add(BLACK)  # as the SVG standard says
                return self.shape(element, look)
            if kind == "use":
                return self.used(element, look, depth, filled)
            if kind == "a":
                self.notes.add("code")
            if kind == "svg" and depth:
                self.notes.add("other")
                return ""
            inner = "".join(self.draw(child, depth + 1, filled) for child in element)
            return tag("g", look, inner) if look and inner else inner
        if kind and kind not in HARMLESS and ("}" not in element.tag or "/svg}" in element.tag):
            self.notes.add(kind if kind in LEFT_OUT else "other")
        return ""

    def used(self, element: Element, look: dict[str, str], depth: int, filled: bool) -> str:
        target = self.ids.get(link(href(element)))
        if target is None:
            self.notes.add("code" if href(element) else "other")
            return ""
        x, y = number(element.get("x")) or 0, number(element.get("y")) or 0
        move = look.pop("transform", "")
        if x or y:
            move += f" translate({text(x)} {text(y)})"
        if name_of(target) == "symbol":
            box = [float(v) for v in re.findall(NUMBER, target.get("viewBox") or "")][:4]
            w, h = number(element.get("width")), number(element.get("height"))
            if len(box) == 4 and box[2] > 0 and box[3] > 0 and (w or h):
                k = min((w or h) / box[2], (h or w) / box[3])
                move += f" scale({k:.6f}) translate({text(-box[0])} {text(-box[1])})"
            inner = "".join(self.draw(child, depth + 1, filled) for child in target)
        else:
            inner = self.draw(target, depth + 1, filled)
        if move:
            look["transform"] = move.strip()
        return tag("g", look, inner) if inner else ""

    def view_box(self) -> list[float]:
        box = [float(v) for v in re.findall(NUMBER, self.root.get("viewBox") or "")]
        if len(box) != 4:
            box = [0, 0, number(self.root.get("width")) or 0, number(self.root.get("height")) or 0]
        if not (0 < box[2] < 1e6 and 0 < box[3] < 1e6 and abs(box[0]) < 1e6 and abs(box[1]) < 1e6):
            raise BadDrawing("This SVG does not say how large it is. Save it again with a size.")
        return box

    def clean(self) -> Drawing:
        box = self.view_box()
        inner = self.draw(self.root)
        defs = "".join(self.defs.values())
        svg = (f"<defs>{defs}</defs>" if defs else "") + inner
        if not inner:
            raise BadDrawing("There is nothing to draw in this file. Text has to be turned into outlines first.")
        if len(svg) > MOST_TEXT:
            raise BadDrawing("This drawing is too detailed. Make it simpler, then save it again.")
        strong = self.colours - {WHITE}
        return Drawing(box, svg, not defs and len(strong) == 1, sorted(LEFT_OUT[n] for n in self.notes))


def tag(kind: str, attributes: dict[str, str], inner: str = "") -> str:
    values = "".join(f" {k}={quoteattr(v)}" for k, v in attributes.items())
    return f"<{kind}{values}>{inner}</{kind}>" if inner else f"<{kind}{values}/>"


def clean(data: bytes) -> Drawing:
    return Cleaner(data).clean()
