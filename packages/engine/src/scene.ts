import { CLASSIC, languageOf, type Language, type LanguageSettings, type Names } from './languages.ts';
import { FONT_FOR } from './styles.ts';
import type {
  Canvas,
  Colour,
  FrameLayer,
  Layer,
  LocationLayer,
  LocationType,
  PackItem,
  Point,
  Scene,
  SheetLayer,
  Style,
} from './types.ts';

/** Layer names for the types that have a symbol and colour of their own. */
export const LOCATION_TYPES: Record<LocationType, string> = {
  metro: 'Metro',
  stop: 'Bus stops',
  toilet: 'Toilets',
  hospital: 'Hospitals',
  school: 'Schools and libraries',
  garden: 'Gardens',
};

export const styleOf = (scene: Scene, canvas: Canvas): Style =>
  scene.styles.find((s) => s.id === canvas.style.id && s.ver === canvas.style.ver) ?? scene.styles[0];

/** Order of effect: the canvas, then the project. */
export const settingsOf = (scene: Scene, canvas: Canvas): LanguageSettings =>
  canvas.languages ?? scene.project.languages ?? CLASSIC;

/** A language as a canvas draws it. */
export interface DrawnLanguage extends Language {
  size: number;
  font: string;
  /** Neither the canvas nor the style names a font for it, and none comes with Darsh. */
  noFont?: boolean;
}
/** The languages of a canvas in their order. Their fonts: the chosen one, then the style's, then the one of Darsh. */
export function languagesOf(scene: Scene, canvas: Canvas): DrawnLanguage[] {
  const { fonts } = styleOf(scene, canvas);
  return settingsOf(scene, canvas).list.map(({ code, size, font }) => {
    const language = languageOf(code);
    const found = font ?? fonts?.[language.script] ?? FONT_FOR[code] ?? scene.fonts[language.script];
    return { ...language, size: size ?? 1, font: found ?? scene.fonts.latin, ...(found ? {} : { noFont: true }) };
  });
}
/** Every font for names, with the one for Latin letters first: credits and numbers use it. */
export function fontsOf(scene: Scene, canvas: Canvas): string[] {
  const list = languagesOf(scene, canvas);
  const latin =
    list.find((l) => l.script === 'latin')?.font ?? styleOf(scene, canvas).fonts?.latin ?? scene.fonts.latin;
  return [...new Set([latin, ...list.map((l) => l.font)])];
}
/** A name with what was changed by hand. Order of effect: the canvas, then the project, then the register. */
export const wordsOf = (scene: Scene, canvas: Canvas, key: string, names: Names): Names => {
  const [own, shared] = [canvas.words?.[key], scene.project.words?.[key]];
  return own || shared ? { ...names, ...shared, ...own } : names;
};

/** In place of a pack item: the built-in shape. */
export const PLAIN = 'plain';
/** The pack item that stands for a location layer, if it has one. */
export function symbolOf(scene: Scene, canvas: Canvas, layer: LocationLayer): PackItem | undefined {
  const id = layer.symbol ?? styleOf(scene, canvas).symbols?.[layer.src]?.item;
  return id && id !== PLAIN ? findItem(scene, id) : undefined;
}

/** The style colour a layer uses unless it has its own. */
export function colorKey(layer: Layer): string {
  if (layer.kind === 'sheet') return layer.src === 'here' ? 'here' : 'ink';
  if (layer.kind === 'base' || layer.kind === 'loc') return layer.src;
  if (layer.kind === 'names') return 'streetnames';
  if (layer.kind === 'shape' || layer.kind === 'badge') return layer.tone ?? 'accent';
  return layer.kind === 'text' || layer.kind === 'directions' ? 'ink' : 'accent';
}

/** Order of effect: the layer, then the canvas, then the project, then the style. */
export function color(scene: Scene, canvas: Canvas, layer: Layer, key = colorKey(layer), style?: Style): Colour {
  return (
    (key === colorKey(layer) && layer.color) ||
    canvas.colors[key] ||
    scene.project.colors[key] ||
    (style ?? styleOf(scene, canvas)).colors[key] ||
    (style ?? styleOf(scene, canvas)).colors.accent ||
    '#888888'
  );
}

export function walk(layers: Layer[], visit: (layer: Layer, frame?: FrameLayer) => void, frame?: FrameLayer): void {
  for (const layer of layers) {
    visit(layer, frame);
    if ('layers' in layer) walk(layer.layers, visit, layer.kind === 'frame' ? layer : frame);
  }
}

export function firstFrame(canvas: Canvas): FrameLayer | undefined {
  let found: FrameLayer | undefined;
  walk(canvas.layers, (layer) => {
    if (!found && layer.kind === 'frame') found = layer;
  });
  return found;
}

/** The sheet item for "You are here", if the canvas shows it. */
export function hereOf(canvas: Canvas): SheetLayer | undefined {
  let found: SheetLayer | undefined;
  const look = (layers: Layer[]) => {
    for (const l of layers) {
      if (l.hidden) continue;
      if (l.kind === 'sheet' && l.src === 'here') found ??= l;
      else if (l.kind === 'group') look(l.layers);
    }
  };
  look(canvas.layers);
  return found;
}

/** Map metres to sheet millimetres, turned so that the facing direction points up. */
export function project(frame: FrameLayer): (x: number, y: number) => Point {
  const turn = (frame.bearing * Math.PI) / 180;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const k = 1000 / frame.scale;
  return (x, y) => {
    const a = x - frame.cx;
    const b = y - frame.cy;
    return [frame.x + frame.w / 2 + (a * c - b * s) * k, frame.y + frame.h / 2 - (a * s + b * c) * k];
  };
}

/** Sheet millimetres back to map metres. */
export function unproject(frame: FrameLayer): (x: number, y: number) => Point {
  const turn = (frame.bearing * Math.PI) / 180;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const k = frame.scale / 1000;
  return (x, y) => {
    const a = (x - frame.x - frame.w / 2) * k;
    const b = -(y - frame.y - frame.h / 2) * k;
    return [frame.cx + a * c + b * s, frame.cy - a * s + b * c];
  };
}

export function findItem(scene: Scene, id: string): PackItem | undefined {
  for (const pack of scene.packs) for (const item of pack.items) if (item.id === id) return item;
  return undefined;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrast(a: Colour, b: Colour): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
