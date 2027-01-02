"""The shape of a saved canvas, the same as the types in packages/engine/src/types.ts.

The engine writes numbers and colours straight into SVG, so nothing unknown may get past this check.
"""

from collections.abc import Iterator
from typing import Annotated, Any, Literal

from pydantic import Field, StringConstraints, TypeAdapter, ValidationError, model_validator

from darsh.languages import LanguageCode
from darsh.parts import Colour, Colours, Family, Id, Part
from library.use import PLAIN, Missing, check_fonts, check_items, check_style

FORMAT = 3
"""2 added languages, words, and text in several languages. 3 added drawn shapes, badges, direction lists, the outline
of the sheet and the reading distance. All of it may be left out, so the earlier formats are still read."""
MOST_LAYERS = 300

# Control characters would make the exported SVG unreadable.
Name = Annotated[str, StringConstraints(min_length=1, max_length=120, pattern=r"^[^\x00-\x1f\x7f]*$")]
Millimetres = Annotated[float, Field(ge=-20_000, le=20_000)]
Size = Annotated[float, Field(gt=0, le=10_000)]
Metres = Annotated[float, Field(ge=-1e8, le=1e8)]
Points = Annotated[float, Field(gt=0, le=2000)]
Line = Annotated[str, StringConstraints(max_length=200, pattern=r"^[^\x00-\x1f\x7f]*$")]
Words = Annotated[str, StringConstraints(max_length=2000, pattern=r"^[^\x00-\x09\x0b-\x1f\x7f]*$")]
ByLanguage = Annotated[dict[LanguageCode, Line], Field(max_length=40)]
WordKey = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,40}$")]
"""The permanent ID of a place or street, or type- or word- and a code."""
MOST_WORDS = 2000
PlaceId = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}-[A-Z]-[0-9]{5,9}$")]


class LanguageChoice(Part):
    code: LanguageCode
    size: float | None = Field(None, ge=0.3, le=2)
    font: Family | None = None


class LanguageSettings(Part):
    """The same as in packages/engine/src/languages.ts. The first language is the main one."""

    list: Annotated[list[LanguageChoice], Field(min_length=1, max_length=40)]
    streets: int | None = Field(None, ge=1, le=40)
    digits: Literal["own"] | None = None

    @model_validator(mode="after")
    def _once(self):
        codes = [c.code for c in self.list]
        if len(set(codes)) < len(codes):
            raise ValueError("a language is in the list twice")
        return self


class LayerPart(Part):
    id: Id
    name: Name
    locked: bool
    hidden: bool
    color: Colour | None = None
    opacity: float | None = Field(None, ge=0, le=1)


class Base(LayerPart):
    kind: Literal["base"]
    src: Literal["streets", "buildings", "parks", "water", "walk", "metroline"]
    radius: float | None = Field(None, gt=0, le=20_000)
    look: Literal["area", "circle", "both"] | None = None


class Names(LayerPart):
    kind: Literal["names"]
    size: Points | None = None


class Locations(LayerPart):
    kind: Literal["loc"]
    src: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,20}$")]
    labels: bool | None = None
    size: Points | None = None
    scale: float | None = Field(None, gt=0, le=50)
    symbol: Id | None = None
    keep: bool | None = None
    ink: Colour | None = None


class Item(Part):
    item: Id
    x: Metres
    y: Metres
    size: Size


class Elements(LayerPart):
    kind: Literal["element"]
    items: list[Item] = Field(max_length=1000)


class Text(LayerPart):
    kind: Literal["text"]
    text: Words
    names: Annotated[dict[LanguageCode, Words], Field(max_length=40)] | None = None
    align: Literal["middle", "right"] | None = None
    x: Metres
    y: Metres
    size: Points
    bold: bool | None = None
    font: Family | None = None
    sample: bool | None = None


class Shape(LayerPart):
    kind: Literal["shape"]
    form: Literal["rect", "round", "circle", "triangle", "octagon", "line", "arrow"]
    x: Millimetres
    y: Millimetres
    w: Size
    h: Size
    turn: float | None = Field(None, ge=-360, le=360)
    tone: Id | None = None
    hollow: bool | None = None
    line: float | None = Field(None, gt=0, le=200)
    sample: bool | None = None


Short = Annotated[str, StringConstraints(max_length=12, pattern=r"^[^\x00-\x1f\x7f]*$")]


class Badge(LayerPart):
    kind: Literal["badge"]
    text: Short
    form: Literal["circle", "round"]
    x: Millimetres
    y: Millimetres
    size: Size
    tone: Id | None = None
    sample: bool | None = None


class Direction(Part):
    id: Id
    arrow: Literal["ahead", "ahead-right", "right", "back-right", "back", "back-left", "left", "ahead-left"] | None = (
        None
    )
    badge: Short | None = None
    symbol: Id | None = None
    type: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,20}$")] | None = None
    place: PlaceId | None = None
    names: ByLanguage | None = None
    minutes: int | None = Field(None, ge=1, le=600)
    sample: bool | None = None


class Directions(LayerPart):
    """A list of places with arrows. A place from the register keeps its ID, so that its name stays up to date."""

    kind: Literal["directions"]
    x: Millimetres
    y: Millimetres
    w: Size
    size: Points
    rows: list[Direction] = Field(max_length=40)
    plain: bool | None = None


class Sheet(LayerPart):
    kind: Literal["sheet"]
    src: Literal["here", "north", "scale", "credit", "version", "qr", "key", "mark"]
    x: Millimetres | None = None
    y: Millimetres | None = None
    size: float | None = Field(None, ge=4, le=500)
    cols: int | None = Field(None, ge=1, le=12)
    spot: Annotated[list[Metres], Field(min_length=2, max_length=2)] | None = None


class Group(LayerPart):
    kind: Literal["group"]
    layers: "list[Layer]"


class Frame(LayerPart):
    kind: Literal["frame"]
    x: Millimetres
    y: Millimetres
    w: Size
    h: Size
    cx: Metres
    cy: Metres
    scale: float = Field(ge=100, le=500_000)
    bearing: float = Field(ge=-360, le=360)
    layers: "list[Layer]"


Layer = Annotated[
    Base | Names | Locations | Elements | Text | Shape | Badge | Directions | Sheet | Group | Frame,
    Field(discriminator="kind"),
]


class StyleChoice(Part):
    id: Id
    ver: int = Field(ge=1)


class Adjustment(Part):
    dx: Millimetres | None = None
    dy: Millimetres | None = None
    along: float | None = Field(None, ge=0, le=1)
    leader: bool | None = None
    label: Literal[False] | None = None
    hidden: bool | None = None
    at: Annotated[list[Metres], Field(min_length=2, max_length=2)] | None = None


class Scene(Part):
    w: float = Field(ge=20, le=5000)
    h: float = Field(ge=20, le=5000)
    bleed: float = Field(ge=0, le=100)
    margin: float | None = Field(None, ge=0, le=500)
    outline: Literal["round", "circle", "triangle", "octagon", "blade-left", "blade-right"] | None = None
    read: float | None = Field(None, gt=0, le=500)
    sign: Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}-S-[0-9]{5,9}$")] | None = None
    style: StyleChoice
    adjust: dict[Id, dict[Id, Adjustment]]
    colors: Colours
    languages: LanguageSettings | None = None
    words: dict[WordKey, ByLanguage] | None = Field(None, max_length=MOST_WORDS)
    layers: list[Layer]


class SceneError(ValueError):
    """Says in plain words what is wrong with a scene."""


def walk(layers: list[Any], frame: Frame | None = None) -> Iterator[tuple[Any, Frame | None]]:
    for layer in layers:
        yield layer, frame
        if isinstance(layer, Group | Frame):
            yield from walk(layer.layers, layer if isinstance(layer, Frame) else frame)


def _check(adapter: TypeAdapter, data: Any) -> Any:
    try:
        return adapter.validate_python(data)
    except ValidationError as e:
        first = e.errors(include_url=False, include_input=False)[0]
        where = ".".join(str(p) for p in first["loc"])
        raise SceneError(f"The canvas has a part that Darsh does not understand: {where}. {first['msg']}.") from None
    except RecursionError:
        raise SceneError("The canvas has too many groups inside each other.") from None


SCENE = TypeAdapter(Scene)
STYLE_CHOICE = TypeAdapter(StyleChoice)
LANGUAGES = TypeAdapter(LanguageSettings)
WORD_CHANGES = TypeAdapter(
    Annotated[dict[WordKey, dict[LanguageCode, Line | None] | None], Field(max_length=MOST_WORDS)]
)
COLOUR_CHANGES = TypeAdapter(Annotated[dict[Id, Colour | None], Field(max_length=200)])


def read_scene(data: Any) -> Scene:
    scene = _check(SCENE, data)
    seen: set[str] = set()
    for layer, frame in walk(scene.layers):
        if layer.id in seen:
            raise SceneError(f"Two layers have the same id, {layer.id}.")
        seen.add(layer.id)
        if len(seen) > MOST_LAYERS:
            raise SceneError(f"A canvas can have up to {MOST_LAYERS} layers.")
        if isinstance(layer, Frame) and frame:
            raise SceneError("A map frame cannot lie inside another one.")
        if isinstance(layer, Base | Names | Locations) and not frame:
            raise SceneError(f"The layer “{layer.name}” shows map data, so it belongs inside a map frame.")
        if isinstance(layer, Sheet | Shape | Badge | Directions) and frame:
            raise SceneError(f"The layer “{layer.name}” belongs on the sheet, outside the map frame.")
    return scene


def read_colour_changes(data: Any) -> dict[str, str | None]:
    return _check(COLOUR_CHANGES, data)


def read_languages(data: Any) -> dict[str, Any]:
    return _check(LANGUAGES, data).model_dump(exclude_none=True)


def read_word_changes(data: Any) -> dict[str, dict[str, str | None] | None]:
    return _check(WORD_CHANGES, data)


def read_style_choice(data: Any) -> dict[str, Any]:
    return _check(STYLE_CHOICE, data).model_dump()


def items_used(scene: Scene) -> set[str]:
    """The pack items that a canvas names itself, and not through its style."""
    found = set()
    for layer, _ in walk(scene.layers):
        if isinstance(layer, Elements):
            found |= {i.item for i in layer.items}
        elif isinstance(layer, Directions):
            found |= {row.symbol for row in layer.rows if row.symbol}
        elif isinstance(layer, Locations) and layer.symbol and layer.symbol != PLAIN:
            found.add(layer.symbol)
    return found


def parts_used(scene: Scene) -> list[str]:
    """Checks that everything the canvas takes from the library is there, and lists it."""
    items = items_used(scene)
    try:
        check_style(scene.style.id, scene.style.ver)
        check_items(items)
        check_fonts(
            {layer.font for layer, _ in walk(scene.layers) if isinstance(layer, Text) and layer.font}
            | {c.font for c in (scene.languages.list if scene.languages else []) if c.font}
        )
    except Missing as e:
        raise SceneError(str(e)) from None
    return sorted({scene.style.id, *items})


def places_named(scene: Scene) -> set[str]:
    """Places that a direction list names."""
    lists = [layer for layer, _ in walk(scene.layers) if isinstance(layer, Directions) and not layer.hidden]
    return {row.place for directions in lists for row in directions.rows if row.place}


def frames(scene: Scene) -> list[Frame]:
    return [layer for layer, _ in walk(scene.layers) if isinstance(layer, Frame)]
