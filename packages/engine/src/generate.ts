// The style generator: works out a whole style from three colours, and checks that a style can be read.

import { recolourBase, toHex, toHsl } from './recolour.ts';
import { languageOf } from './languages.ts';
import { color, colorKey, contrast, settingsOf, styleOf, walk } from './scene.ts';
import { STARTER_STYLES } from './styles.ts';
import type { Canvas, Cmyk, Colour, Colours, Layer, LocationType, Scene, StyleRules } from './types.ts';

/** Colours that are not for a location type. Everything else in a style is a type's colour. */
export const MAP_COLOURS = [
  'paper', 'ground', 'walk', 'ink', 'halo', 'here', 'accent', 'streetnames', 'metroline', 'mainroad', 'midroad', 'streets',
  'paths', 'streetedge', 'buildings', 'parks', 'water',
]; // prettier-ignore
/** Text needs this much contrast, and symbols the lower one (WCAG 2.2, 1.4.3 and 1.4.11). */
export const TEXT_CONTRAST = 4.5;
export const SYMBOL_CONTRAST = 3;
/** How far a colour has to stay from the red of "You are here", in steps of red, green and blue. */
const RED_DISTANCE = 30;

/** Makes a colour lighter or darker, and no other change, until it stands out from all the others. */
export function readable(colour: Colour, against: Colour[], least: number): Colour {
  const enough = (c: Colour) => against.every((a) => contrast(c, a) >= least);
  if (enough(colour)) return colour;
  const [h, s, l] = toHsl(colour);
  for (let step = 0.01; step < 1; step += 0.01)
    for (const to of [l - step, l + step]) {
      if (to < 0 || to > 1) continue;
      const tried = toHex(h, s, to);
      if (enough(tried)) return tried;
    }
  return contrast('#000000', against[0]) > contrast('#ffffff', against[0]) ? '#000000' : '#ffffff';
}

const TYPE_COLOURS: Record<LocationType, Colour> = {
  stop: '#1f5fbf',
  toilet: '#0f6e8c',
  hospital: '#7b2d8b',
  school: '#8a5a00',
  garden: '#2e7d32',
};

/** Works out every colour from the ground, the text and one strong colour, so that the result passes the checks. */
export function fromThree(ground: Colour, text: Colour, strong: Colour, types: LocationType[] = []): Colours {
  const dark = contrast(ground, '#ffffff') > contrast(ground, '#000000');
  // A ground halfway between light and dark leaves no room for strong symbols.
  const base = recolourBase(readable(ground, [dark ? '#ffffff' : '#000000'], 11));
  const ink = readable(text, [base.paper, base.halo], TEXT_CONTRAST + 0.2);
  const back = [base.ground, base.walk];
  const symbol = (c: Colour) => readable(c, back, SYMBOL_CONTRAST + 0.2);
  const here = symbol(dark ? '#ff5a4f' : '#d6201f');
  const apart = (c: Colour) => {
    for (let turn = 30; tooRed(c, here) && turn < 360; turn += 30) c = symbol(shiftHue(c, turn));
    return c;
  };
  const main = apart(symbol(strong));
  const all = [...new Set([...Object.keys(TYPE_COLOURS), ...types])].filter((t) => t !== 'metro');
  return {
    ...base,
    ink,
    streetnames: ink,
    here,
    accent: main,
    metroline: main,
    metro: main,
    streetedge: base.paths,
    ...Object.fromEntries(all.map((t) => [t, apart(symbol(TYPE_COLOURS[t] ?? strong))])),
  };
}

const shiftHue = (c: Colour, by: number): Colour => {
  const [h, s, l] = toHsl(c);
  return toHex((h + by) % 360, s, l);
};
const parts = (c: Colour) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
function tooRed(c: Colour, here: Colour): boolean {
  const b = parts(here);
  return Math.hypot(...parts(c).map((v, i) => v - b[i])) < RED_DISTANCE;
}

export interface Check {
  id: 'names' | 'symbols' | 'here' | 'print';
  ok: boolean;
  /** The colours to change. */
  colours: string[];
}
/**
 * The fixed rules of a style. The first three stop it from being shared. Missing print colours are only a warning.
 * The server applies the same rules (server/library/checks.py), and test/checks.json keeps the two the same.
 */
export function checkStyle(rules: Pick<StyleRules, 'colors' | 'print'>): Check[] {
  const c = rules.colors;
  const less = (a: string, b: string, least: number) => contrast(c[a], c[b]) < least;
  const names = (
    [
      ['ink', 'halo'],
      ['ink', 'paper'],
      ['streetnames', 'halo'],
    ] as const
  ).filter(([a, b]) => less(a, b, TEXT_CONTRAST));
  const types = Object.keys(c).filter((k) => !MAP_COLOURS.includes(k));
  const pale = [...types, 'here'].filter((k) => less(k, 'ground', SYMBOL_CONTRAST) || less(k, 'walk', SYMBOL_CONTRAST));
  const red = [...types, 'accent', 'metroline'].filter((k) => tooRed(c[k], c.here));
  const unset = Object.keys(c).filter((k) => !rules.print[k]);
  return [
    { id: 'names', ok: !names.length, colours: [...new Set(names.map(([a]) => a))] },
    { id: 'symbols', ok: !pale.length, colours: pale },
    { id: 'here', ok: !red.length, colours: red },
    { id: 'print', ok: !unset.length, colours: unset },
  ];
}

/** A first ink mix for a screen colour. A printer should look at it, because screens show colours that ink cannot. */
export function toCmyk(colour: Colour): Cmyk {
  const [r, g, b] = parts(colour).map((v) => v / 255);
  const k = 1 - Math.max(r, g, b);
  if (k > 0.999) return [0, 0, 0, 100];
  return [...[r, g, b].map((v) => Math.round(((1 - v - k) / (1 - k)) * 100)), Math.round(k * 100)] as Cmyk;
}

/** The look of a finished canvas as the start of a style: its own colours, then those of its project and style. */
export function rulesFrom(scene: Scene, canvas: Canvas): StyleRules {
  const { id: _, name: _n, ver: _v, shared: _s, ...rules } = structuredClone(styleOf(scene, canvas));
  const colors: Colours = { ...rules.colors, ...scene.project.colors, ...canvas.colors };
  const own = (layers: Layer[]) =>
    walk(layers, (l) => {
      if (l.color && (l.kind === 'loc' || l.kind === 'base' || l.kind === 'names'))
        colors[colorKey(l)] = color(scene, canvas, l);
      if (l.kind === 'loc' && l.symbol)
        rules.symbols = { ...rules.symbols, [l.src]: { ...rules.symbols?.[l.src], item: l.symbol } };
    });
  own(canvas.layers);
  // A print colour belongs to one screen colour, so a changed colour loses it.
  const print = Object.fromEntries(Object.entries(rules.print).filter(([k]) => colors[k] === rules.colors[k]));
  const chosen: Record<string, string> = {};
  for (const { code, font } of settingsOf(scene, canvas).list) if (font) chosen[languageOf(code).script] ??= font;
  const fonts = { ...rules.fonts, ...chosen };
  return { ...rules, colors, print, ...(Object.keys(fonts).length ? { fonts } : {}) };
}

/** What a style starts from when nothing else is chosen. */
export const startRules = (id = 'light'): StyleRules => {
  const { id: _, name: _n, ver: _v, shared: _s, ...rules } = structuredClone(STARTER_STYLES.find((s) => s.id === id)!);
  return rules;
};
