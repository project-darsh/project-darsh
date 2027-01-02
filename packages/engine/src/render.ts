import { ownDigits, reachOf, smallest, startsRight, textWidth, type Names } from './languages.ts';
import { qrCode } from './qr.ts';
import {
  color,
  contrast,
  findItem,
  firstFrame,
  fontsOf,
  hereOf,
  languagesOf,
  project,
  settingsOf,
  styleOf,
  symbolOf,
  wordsOf,
  type DrawnLanguage,
} from './scene.ts';
import { FONT_FOR, FONTS } from './styles.ts';
import type {
  Adjustment,
  BadgeLayer,
  BaseLayer,
  DirectionLayer,
  ElementLayer,
  FrameLayer,
  Layer,
  LocationLayer,
  LocationType,
  MapData,
  NamesLayer,
  PackItem,
  Place,
  Point,
  Scene,
  ShapeLayer,
  SheetLayer,
  Street,
  Style,
  TextLayer,
} from './types.ts';
import { arrowPath, outlinePath, shapePath } from './shapes.ts';
import { TYPE_NAMES, typeKey, wordKey, WORDS } from './words.ts';

export interface RenderOptions {
  /** Include the bleed around the sheet. */
  bleed?: boolean;
  /** Write style colours as print(name), so the print export can look up their CMYK values. */
  print?: boolean;
  /** Use layer ids in place of names, and let clicks pass through locked layers. */
  edit?: boolean;
  /** A line along the top edge that says the sheet is not finished. */
  draft?: string;
}
/** Left, top, right and bottom. */
export type Box = [number, number, number, number];

/** What became of one name, for the editor and the checks. Positions are millimetres on the sheet. */
export interface NameNote {
  layer: string;
  /** The permanent id, with the number of the piece for a further piece of the same street. */
  id: string;
  kind: 'place' | 'street';
  /** With what was changed by hand. */
  names: Names;
  /** Languages that were left out along a short street. */
  fewer?: string[];
  /** "full": other names or symbols are in the way. "short": the street is too short. "off": hidden by hand. */
  state: 'shown' | 'full' | 'short' | 'off';
  /** Placed by hand. */
  hand: boolean;
  /** The place has moved on the map since its name was moved by hand. */
  moved: boolean;
  /** Placed by hand over a symbol or another name. */
  over?: boolean;
  /** The symbol, or the middle of the street. */
  at: Point;
  /** What the name covers. */
  boxes: Box[];
  /** For a place: the top left corner of the usual spot, from which a hand position is measured. */
  usual?: Point;
  /** For a street: the line that the name follows, and where the name starts on it. */
  path?: Point[];
  start?: number;
  /** For a street: how far the start can slide. */
  room?: number;
}
/** A word of the sign itself, such as “You are here” or a type in the key. */
export interface WordNote {
  key: string;
  layer: string;
  /** A line of a direction list. */
  row?: string;
  names: Names;
}
export interface Drawing {
  svg: string;
  names: NameNote[];
  words: WordNote[];
  /** Lines of a direction list that are too long for it, or that lie below the sheet. */
  tight: { layer: string; row: string; names: Names; below?: boolean }[];
}

type Anchor = 'start' | 'end' | 'middle';
/** One line of a name: its text, and how that language is drawn. */
interface Row {
  text: string;
  lang: DrawnLanguage;
  size: number;
}
interface PlaceSpot {
  rows: Row[];
  /** Where each row stands, measured from the top. */
  lines: number[];
  left: number;
  top: number;
  w: number;
  h: number;
  anchor: Anchor;
  dx: number;
  dy: number;
}
interface StreetSpot {
  street: string;
  rows: Row[];
  path: Point[];
  start: number;
  size: number;
}

/** Millimetres in one point. */
const PT = 25.4 / 72;
const MARK: Record<LocationType, string> = {
  metro: 'M-1-1H1V1H-1Z',
  stop: 'M-1 0A1 1 0 1 1 1 0A1 1 0 1 1-1 0Z',
  toilet: 'M-1-.6Q-1-1-.6-1H.6Q1-1 1-.6V.6Q1 1 .6 1H-.6Q-1 1-1 .6Z',
  hospital: 'M-.36-1H.36V-.36H1V.36H.36V1H-.36V.36H-1V-.36H-.36Z',
  school: 'M0-1L1 0L0 1L-1 0Z',
  garden: 'M0-1L.95.8H-.95Z',
};
const MARK_SIZE: Record<LocationType, number> = {
  metro: 3.6,
  stop: 2.1,
  toilet: 1.8,
  hospital: 2.1,
  school: 1.8,
  garden: 1.9,
};
/** Which names get a spot first. Main roads come right after stations, and small streets last (rule M18). */
const RANK: Record<LocationType, number> = { metro: 0, stop: 2, landmark: 3, toilet: 4, hospital: 4 };
const ROAD_RANK = { 1: 1, 2: 6, 3: 7 } as const;
const OTHER_RANK = 5;
/** For types that have no symbol yet. */
const markOf = (type: LocationType) => MARK[type] ?? MARK.stop;
const markSize = (type: LocationType) => MARK_SIZE[type] ?? MARK_SIZE.stop;
/** Permanent address of a sign's map, with the sign's ID behind it. Printed codes depend on it, so it never changes. */
export const SIGN_ADDRESS = 'https://projectdarsh.in/s/';
/** Printed above the data credit of every map. The credit itself belongs to whoever made the data. */
export const COPYRIGHT = '© 2027 CDSA and Sarg Design Studio';
/** Metres in a minute. */
export const WALK_SPEED = 80;
export const QR_SIZE = 24;
export const KEY_SIZE = 9;
const ROAD_COLOUR = { 1: 'mainroad', 2: 'midroad', 3: 'streets', 4: 'paths' } as const;
const ROAD_WIDTH = { 1: 4.4, 2: 3, 3: 1.9, 4: 0.8 } as const;
/** The scripts that each font of Darsh is made for. */
const COVERS: Record<string, string[]> = {};
for (const [script, font] of Object.entries(FONTS)) (COVERS[font] ??= []).push(script);
const SCRIPTS = Object.fromEntries(
  Object.keys(FONTS).map((k) => [k, new RegExp(`\\p{Script=${{ latin: 'Latn' }[k] ?? k[0].toUpperCase() + k.slice(1)}}`, 'u')]),
); // prettier-ignore
for (const font of Object.values(FONT_FOR)) COVERS[font] = ['arab'];
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
const num = (n: number): string => (Math.round(n * 100) / 100).toString();
const line = (pts: Point[]): string => pts.map((p, i) => (i ? 'L' : 'M') + p.map(num).join(' ')).join('');

const inside = (frame: FrameLayer, [x, y]: Point, margin: number): boolean =>
  x > frame.x - margin && x < frame.x + frame.w + margin && y > frame.y - margin && y < frame.y + frame.h + margin;

const FLIPPED = { start: 'end', end: 'start', middle: 'middle' } as const;
/** Keeps a name in order where the text around it runs the other way. These characters print nothing. */
const apart = (text: string, right: boolean) => `${right ? '\u2067' : '\u2066'}${text}\u2069`;

const withPrintNames = (style: Style): Style => ({
  ...style,
  colors: Object.fromEntries(Object.entries(style.colors).map(([k, v]) => [k, style.print[k] ? `print(${k})` : v])),
});

/** Illustrator shows a group's id as its name, with _x20_ for a space. */
function layerNamer(): (name: string) => string {
  const used = new Map<string, number>();
  return (name) => {
    const id = [...name]
      .map((c, i) =>
        /[\p{L}\p{M}]/u.test(c) || (i && /[0-9.-]/.test(c)) ? c : `_x${c.codePointAt(0)!.toString(16).toUpperCase()}_`,
      )
      .join('');
    const count = (used.get(id) ?? 0) + 1;
    used.set(id, count);
    return count > 1 ? `${id}_${count - 1}_` : id;
  };
}

/**
 * Draws one canvas as SVG. The editor and the print export both call this, which is what keeps them the same.
 * It needs no browser, and the same scene and data always give the same text.
 */
export const render = (scene: Scene, canvasId: string, data: MapData, options: RenderOptions = {}): string =>
  draw(scene, canvasId, data, options).svg;

/** The same drawing, with what became of each name. */
export function draw(scene: Scene, canvasId: string, data: MapData, options: RenderOptions = {}): Drawing {
  const canvas = scene.canvases.find((c) => c.id === canvasId);
  if (!canvas) throw new Error(`There is no canvas ${canvasId} in this project.`);
  const style = options.print ? withPrintNames(styleOf(scene, canvas)) : styleOf(scene, canvas);
  const colors = { ...style.colors, ...scene.project.colors, ...canvas.colors };
  const bleed = options.bleed ? canvas.bleed : 0;
  const defs: string[] = [];
  const layerName = layerNamer();
  const colorOf = (layer: Layer, key?: string) => esc(color(scene, canvas, layer, key, style));
  const fonts = fontsOf(scene, canvas);
  const familyOf = (list: string[]) =>
    `font-family="${esc([...new Set(list)].map((f) => `'${f}',`).join('') + 'sans-serif')}"`;
  const family = familyOf(fonts);
  const languages = languagesOf(scene, canvas);
  const settings = settingsOf(scene, canvas);
  const mainRight = !!languages[0]?.rtl;
  const words: WordNote[] = [];
  const tight: Drawing['tight'] = [];
  /** A name in the order of the languages. One that has no text takes no room. */
  const rowsOf = (texts: Names, size: number): Row[] =>
    languages.flatMap((lang) => {
      const text = texts[lang.code]?.trim();
      // A second language never becomes too small to read because of its share.
      const least = Math.min(size, smallest(lang.script) * PT);
      return text ? [{ text, lang, size: Math.max(size * lang.size, least) }] : [];
    });
  /** The fixed words, and what was changed in them. */
  const word = (key: string, layer: string, texts: Names, n?: number): Names => {
    const found = wordsOf(scene, canvas, key, texts);
    words.push({ key, layer, names: found });
    if (n === undefined) return found;
    return Object.fromEntries(
      languages.flatMap((l) => {
        const text = found[l.code]?.replaceAll('{n}', String(n));
        return text ? [[l.code, settings.digits ? ownDigits(text, l) : text]] : [];
      }),
    );
  };
  const fixed = (code: string, layer: string, n?: number) => word(wordKey(code), layer, data.words?.[code] ?? WORDS[code], n); // prettier-ignore
  /** Font and size of one language, where they differ from those of the text around it. */
  const lookOf = (row: Row, size: number): string => {
    const before = fonts.slice(0, fonts.indexOf(row.lang.font));
    const clear = before.every((f) => COVERS[f] && !COVERS[f].includes(row.lang.script));
    return (clear ? '' : ` ${familyOf([row.lang.font, ...fonts])}`) + sizeOnly(row, size);
  };
  const sizeOnly = (row: Row, size: number) => (row.size === size ? '' : ` font-size="${num(row.size)}"`);
  /** All languages on one line. `right` says that the line as a whole starts from the right. */
  const inLine = (rows: Row[], size: number, right = false) => ({
    svg: rows
      .map((row, i) => {
        const look = lookOf(row, size);
        const text = esc(row.lang.rtl === right ? row.text : apart(row.text, row.lang.rtl));
        return (i ? '\u2002' : '') + (look ? `<tspan${look}>${text}</tspan>` : text);
      })
      .join(''),
    width: rows.reduce((sum, row, i) => sum + textWidth(row.text, row.size) + (i ? textWidth('\u2002', size) : 0), 0),
  });
  /** All languages below each other. Gives the line of each, and the height of them all. */
  const stack = (rows: Row[], gap = 0): { lines: number[]; h: number } => {
    let y = 0;
    const lines = rows.map((row, i) => {
      const before = rows[i - 1];
      y += (before ? (reachOf(before.lang.font).down + gap) * before.size : 0) + reachOf(row.lang.font).up * row.size;
      return y;
    });
    const last = rows.at(-1);
    return { lines, h: last ? y + (reachOf(last.lang.font).down + 0.05) * last.size : 0 };
  };
  /** Starts a text from its own side, and keeps it where it is. */
  const side = (text: string, anchor: Anchor, around: Anchor = 'start') =>
    startsRight(text)
      ? ` direction="rtl" text-anchor="${FLIPPED[anchor]}"`
      : anchor === around
        ? ''
        : ` text-anchor="${anchor}"`;
  const edge = 0.28 * (style.halo ?? 1);
  /** Small map scales leave out the parts that the style says are too small to read. */
  const shows = (part: string, frame: FrameLayer) => frame.scale <= (style.visible?.[part] ?? Infinity);
  const bold = (kind: 'street' | 'place') => (style.bold?.includes(kind) ? ' font-weight="700"' : '');
  const sizeOf = (type: LocationType) => markSize(type) * (style.symbols?.[type]?.size ?? 1);

  const main = firstFrame(canvas);
  const here = hereOf(canvas);
  /** The map position of the reader. */
  const reader = (frame: FrameLayer): Point => here?.spot ?? (main ? [main.cx, main.cy] : [frame.cx, frame.cy]);

  // Names are placed before anything is drawn, so that an important name does not lose its spot to a small one
  // that happens to lie higher in the layer list.
  const names: NameNote[] = [];
  const placed = new Map<string, PlaceSpot | StreetSpot>();
  const spotKey = (l: Layer, id: string) => `${l.id} ${id}`;
  const taken: Box[] = [];
  const clashes = (a: Box, except = '') =>
    taken.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1] && b.join() !== except);

  /** “You are here” beside its mark, with the middle of its lines level with the mark. */
  function hereRows(): { rows: Row[]; lines: number[] } {
    const rows = rowsOf(wordsOf(scene, canvas!, wordKey('here'), data.words?.here ?? WORDS.here), 12 * PT);
    const { lines } = stack(rows, 5.6 / (12 * PT) - 1.15);
    const middle = lines.length ? (lines[0] + lines.at(-1)!) / 2 : 0;
    return { rows, lines: lines.map((y) => y - middle + 1.8) };
  }

  function placeNames(): void {
    if (main && here) {
      const [x, y] = project(main)(...reader(main));
      const { rows, lines } = hereRows();
      const wide = Math.max(0, ...rows.map((row) => textWidth(row.text, row.size)));
      const last = rows.at(-1);
      const low = last ? lines.at(-1)! + (reachOf(last.lang.font).down + 0.18) * last.size : 0;
      taken.push([x - 5, y - 11, x + 6 + wide, y + Math.max(6, low)]);
    }
    const waiting: { rank: number; hand: boolean; place: () => void }[] = [];
    const visit = (layers: Layer[], frame?: FrameLayer) => {
      for (const l of layers) {
        if (l.hidden) continue;
        if (l.kind === 'frame') visit(l.layers, l);
        else if (l.kind === 'group') visit(l.layers, frame);
        else if (frame && l.kind === 'loc' && shows(l.src, frame)) placesOf(l, frame);
        else if (frame && l.kind === 'names' && shows('streetnames', frame)) streetsOf(l, frame);
      }
    };
    const placesOf = (l: LocationLayer, frame: FrameLayer) => {
      const at = project(frame);
      const z = sizeOf(l.src);
      for (const p of data.places) {
        if (p.type !== l.src) continue;
        const own = canvas!.adjust[l.id]?.[p.id] ?? {};
        const named = { ...p, names: wordsOf(scene, canvas!, p.id, p.names) };
        const [x, y] = at(p.x, p.y);
        if (own.hidden) {
          if (inside(frame, [x, y], 0)) note(l, named, 'place', p.id, own, { state: 'off', at: [x, y] });
          continue;
        }
        taken.push([x - z, y - z, x + z, y + z]);
        if (!inside(frame, [x, y], 0) || l.labels === false || !shows('names', frame)) continue;
        const hand = own.dx !== undefined || own.dy !== undefined;
        waiting.push({ rank: RANK[l.src] ?? OTHER_RANK, hand, place: () => placeName(l, frame, named, [x, y], own) });
      }
    };
    const streetsOf = (l: NamesLayer, frame: FrameLayer) => {
      const pieces = new Map<string, number>();
      for (const s of data.streets) {
        if (s.lvl >= 4) continue;
        const street = { ...s, names: wordsOf(scene, canvas!, s.id, s.names) };
        const piece = (pieces.get(street.id) ?? 0) + 1;
        pieces.set(street.id, piece);
        const id = piece > 1 ? `${street.id}-${piece}` : street.id;
        const own = canvas!.adjust[l.id]?.[id] ?? {};
        const rank = ROAD_RANK[street.lvl as 1 | 2 | 3];
        waiting.push({ rank, hand: own.along !== undefined, place: () => placeStreet(l, frame, street, id, own) });
      }
    };
    visit(canvas!.layers);
    // What a person placed stays where it is, so the rest has to make room for it.
    waiting.sort((a, b) => +b.hand - +a.hand || a.rank - b.rank);
    waiting.forEach((w) => w.place());
  }

  function note(
    l: Layer,
    named: { names: Names },
    kind: NameNote['kind'],
    id: string,
    own: Adjustment,
    rest: Pick<NameNote, 'state' | 'at'> & Partial<NameNote>,
  ): void {
    const hand = own.along !== undefined || own.dx !== undefined || own.dy !== undefined;
    names.push({ layer: l.id, id, kind, names: named.names, hand, moved: false, boxes: [], ...rest });
  }

  function placeName(l: LocationLayer, frame: FrameLayer, p: Place, [x, y]: Point, own: Adjustment): void {
    const size = (l.size || (l.src === 'metro' ? style.sizes.station : style.sizes.place)) * PT;
    const mark = sizeOf(l.src) * (l.scale || 1);
    const rows = rowsOf(p.names, size);
    const w = Math.max(0, ...rows.map((row) => textWidth(row.text, row.size)));
    const { lines, h } = stack(rows);
    const gap = (symbolOf(scene, canvas!, l) ? mark * 1.3 : mark) + 1;
    const choices: [number, number, Anchor][] = [
      [x + gap, y - h / 2, 'start'],
      [x - gap - w, y - h / 2, 'end'],
      [x - w / 2, y - gap - h, 'middle'],
      [x - w / 2, y + gap, 'middle'],
      // Further away, for a place right under “You are here”.
      [x - gap - w - 2, y - h / 2, 'end'],
      [x - w / 2, y + gap + 3, 'middle'],
    ];
    const usual: Point = [choices[0][0], choices[0][1]];
    const rest = { at: [x, y] as Point, usual };
    if (own.label === false) return note(l, p, 'place', p.id, own, { ...rest, state: 'off' });
    let spot: PlaceSpot | undefined;
    if (own.dx !== undefined || own.dy !== undefined) {
      const [dx, dy] = [own.dx ?? 0, own.dy ?? 0];
      const left = usual[0] + dx;
      // The lines of the name line up on the side of the symbol.
      const anchor = left + w < x ? 'end' : left > x ? 'start' : 'middle';
      spot = { rows, lines, left: usual[0], top: usual[1], w, h, anchor, dx, dy };
    } else {
      const free = choices.find(
        ([a, b]) =>
          a > frame.x + 1 &&
          a + w < frame.x + frame.w - 1 &&
          b > frame.y + 1 &&
          b + h < frame.y + frame.h - 1 &&
          !clashes([a, b, a + w, b + h]),
      );
      if (free) spot = { rows, lines, left: free[0], top: free[1], w, h, anchor: free[2], dx: 0, dy: 0 };
    }
    if (!spot) return note(l, p, 'place', p.id, own, { ...rest, state: 'full' });
    const box: Box = [spot.left + spot.dx, spot.top + spot.dy, spot.left + w + spot.dx, spot.top + h + spot.dy];
    const z = sizeOf(l.src);
    const symbolBox = [x - z, y - z, x + z, y + z].join();
    const over = clashes(box, symbolBox);
    taken.push(box);
    placed.set(spotKey(l, p.id), spot);
    const moved = !!own.at && Math.hypot(own.at[0] - p.x, own.at[1] - p.y) > 0.5;
    note(l, p, 'place', p.id, own, { ...rest, state: 'shown', boxes: [box], moved, over });
  }

  function placeStreet(l: NamesLayer, frame: FrameLayer, street: Street, id: string, own: Adjustment): void {
    const at = project(frame);
    const size = (l.size || style.sizes.street) * PT;
    const run = longestRun(closer(street.pts.map((p) => at(...p))), (p) => inside(frame, p, -6));
    if (run.length < 2) return;
    const path = run[0][0] > run.at(-1)![0] ? run.slice().reverse() : run;
    const length = path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0);
    const all = rowsOf(street.names, size).slice(0, settings.streets);
    const off = own.label === false || own.hidden;
    const boxes = (from: number, need: number): Box[] => {
      const list: Box[] = [];
      for (let d = from; d < from + need; d += size * 1.5) {
        const [x, y] = pointAlong(path, d);
        list.push([x - size * 0.7, y - size * 0.7, x + size * 0.7, y + size * 0.7]);
      }
      return list;
    };
    let failed: { state: NameNote['state']; room: number } | undefined;
    // Where all languages do not fit, the last one is left out first (rule M46).
    for (let count = Math.max(1, all.length); count > 0; count--) {
      const rows = all.slice(0, count);
      const need = inLine(rows, size).width;
      const room = length - need - 6;
      const rest = { at: pointAlong(path, length / 2), path, room };
      if (off) return note(l, street, 'street', id, own, { ...rest, state: 'off' });
      if (room < 0) {
        failed ??= { state: 'short', room };
        continue;
      }
      // Try the middle first, then further and further along the street.
      const start =
        own.along !== undefined
          ? 3 + room * Math.min(1, Math.max(0, own.along))
          : [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92]
              .map((q) => 3 + room * q)
              .find((from) => !boxes(from, need).some((b) => clashes(b)));
      if (start === undefined) {
        failed = { state: 'full', room };
        continue;
      }
      const covered = boxes(start, need);
      const over = covered.some((b) => clashes(b));
      const fewer = count < all.length ? { fewer: all.slice(count).map((row) => row.lang.code) } : {};
      taken.push(...covered);
      placed.set(spotKey(l, id), { street: street.id, rows, path, start, size });
      return note(l, street, 'street', id, own, { ...rest, state: 'shown', boxes: covered, start, over, ...fewer });
    }
    note(l, street, 'street', id, own, { at: pointAlong(path, length / 2), path, ...failed! });
  }

  function art(item: PackItem, x: number, y: number, size: number, tint?: string): string {
    const [vx, vy, vw, vh] = item.vb;
    const k = size / Math.max(vw, vh);
    let svg = item.svg;
    if (item.own) tint = undefined;
    // White stays white, so that a figure on a coloured square can still be seen.
    if (tint) svg = svg.replace(/(fill|stroke)="(?!none|#ffffff)[^"]*"/g, `$1="${esc(tint)}"`);
    const place = `translate(${num(x - (vw * k) / 2)} ${num(y - (vh * k) / 2)}) scale(${k.toFixed(5)})`;
    return `<g transform="${place} translate(${-vx} ${-vy})"${tint ? ` fill="${esc(tint)}"` : ''}>${svg}</g>`;
  }

  function drawBase(l: BaseLayer, frame: FrameLayer): string {
    const at = project(frame);
    const path = (pts: Point[]) => line(pts.map((p) => at(...p)));
    const visible = (pts: Point[], area = false) =>
      touches(
        frame,
        pts.map((p) => at(...p)),
        area,
      );
    const outlines = (rings: Point[][]) =>
      rings
        .filter((r) => visible(r, true))
        .map((r) => path(r) + 'Z')
        .join('');
    const zoom = Math.min(1.4, 2500 / frame.scale);
    switch (l.src) {
      case 'walk': {
        const [x, y] = at(...(data.station ?? reader(frame)));
        const r = ((l.radius || 400) * 1000) / frame.scale;
        const circle = (look: string) => `<circle cx="${num(x)}" cy="${num(y)}" r="${num(r)}" ${look}/>`;
        const look = l.look ?? style.walk ?? 'area';
        return (
          (look === 'circle' ? '' : circle(`fill="${colorOf(l)}"`)) +
          (look === 'area'
            ? ''
            : circle(`fill="none" stroke="${esc(colors.ink)}" stroke-width=".5" stroke-dasharray="2 1.5"`))
        );
      }
      case 'metroline':
        return `<path d="${data.metroLines
          .filter((m) => visible(m))
          .map(path)
          .join(
            '',
          )}" fill="none" stroke="${colorOf(l)}" stroke-width="${num((1.8 * zoom + 0.6) * (style.metroline ?? 1))}" stroke-dasharray="6 2"/>`;
      case 'water':
        return (
          `<path d="${data.waterLines
            .filter((w) => visible(w))
            .map(path)
            .join('')}" fill="none" stroke="${colorOf(l)}" stroke-width="${num(70000 / frame.scale)}"/>` +
          (data.waterAreas.length ? `<path d="${outlines(data.waterAreas)}" fill="${colorOf(l)}"/>` : '')
        );
      case 'parks':
        return data.parks
          .filter((p) => p.rings.some((r) => visible(r, true)))
          .map(
            (p) =>
              `<path data-id="${esc(p.id)}" d="${p.rings.map((r) => path(r) + 'Z').join('')}" fill="${colorOf(l)}"/>`,
          )
          .join('');
      case 'buildings':
        return `<path d="${outlines(data.buildings)}" fill="${colorOf(l)}"/>`;
      case 'streets':
        return drawStreets(l, frame, path, visible, zoom);
    }
  }

  function drawStreets(
    l: BaseLayer,
    frame: FrameLayer,
    path: (pts: Point[]) => string,
    visible: (pts: Point[]) => boolean,
    zoom: number,
  ): string {
    const edge = style.streets?.edge ?? 0;
    // Small streets first, so that main roads lie on top.
    const levels = ([4, 3, 2, 1] as const)
      .filter((lvl) => shows(ROAD_COLOUR[lvl], frame))
      .map((lvl) => ({
        lvl,
        width: ROAD_WIDTH[lvl] * (zoom * style.sizes.lines) * (style.streets?.widths?.[lvl - 1] ?? 1),
        streets: data.streets.filter((s) => s.lvl === lvl && visible(s.pts)),
      }));
    const stroke = (pts: Point[], look: string, width: number, id = '') =>
      `<path ${id}d="${path(pts)}" fill="none" stroke="${look}" stroke-width="${num(width)}" stroke-linejoin="round" stroke-linecap="round"/>`;
    // All edges lie below all streets, so that crossings stay open. Footpaths have none.
    const edges = edge
      ? levels.flatMap(({ lvl, width, streets }) =>
          lvl === 4 ? [] : streets.map((s) => stroke(s.pts, esc(colors.streetedge ?? colors.paths), width + 2 * edge)),
        )
      : [];
    return [
      ...edges,
      ...levels.flatMap(({ lvl, width, streets }) =>
        streets.map((s) => stroke(s.pts, colorOf(l, ROAD_COLOUR[lvl]), width, `data-id="${esc(s.id)}" `)),
      ),
    ].join('');
  }

  function drawStreetNames(l: NamesLayer): string {
    const size = (l.size || style.sizes.street) * PT;
    let out = '';
    let edges = '';
    for (const n of names) {
      const spot = n.layer === l.id && n.kind === 'street' && placed.get(spotKey(l, n.id));
      if (!spot || !('path' in spot)) continue;
      const id = esc(`${canvasId}-${l.id}-${n.id}`);
      defs.push(`<path id="${id}" d="${line(spot.path)}"/>`);
      const look = `font-size="${num(size)}" dy="${num(size * 0.34)}"`;
      const text = `<textPath href="#${id}" startOffset="${num(spot.start)}">${inLine(spot.rows, size).svg}</textPath>`;
      out += `<text data-id="${esc(spot.street)}" data-name="${esc(n.id)}" ${look}>${text}</text>`;
      if (options.edit) edges += `<text ${look}>${text}</text>`;
    }
    const edgeLook = `stroke="${esc(colors.halo)}" stroke-width="${num(size * edge)}" stroke-linejoin="round"`;
    const group = (look: string, inner: string) => `<g ${family} fill="${colorOf(l)}" ${look}${bold('street')}>${inner}</g>`; // prettier-ignore
    // Browsers paint the letters of a curved text one by one, so the edge of each would cover the one before.
    // The editor draws all edges first, as the PDF does.
    if (options.edit) return group(`${edgeLook} pointer-events="none"`, edges) + group('', out);
    return group(`${edgeLook} paint-order="stroke"`, out);
  }

  function symbol(l: LocationLayer, x: number, y: number, mark: number): string {
    const item = symbolOf(scene, canvas!, l);
    return item
      ? art(item, x, y, mark * 2.6, l.keep ? undefined : color(scene, canvas!, l, undefined, style))
      : `<path d="${markOf(l.src)}" transform="translate(${num(x)} ${num(y)}) scale(${num(mark)})" fill="${colorOf(l)}" stroke="${esc(colors.halo)}" stroke-width="${num(0.5 / mark)}"/>`;
  }

  function drawLocations(l: LocationLayer, frame: FrameLayer): string {
    const at = project(frame);
    const size = (l.size || (l.src === 'metro' ? style.sizes.station : style.sizes.place)) * PT;
    const mark = sizeOf(l.src) * (l.scale || 1);
    const halo = `stroke="${esc(colors.halo)}"`;
    let out = '';
    for (const p of data.places) {
      if (p.type !== l.src) continue;
      const [x, y] = at(p.x, p.y);
      const own = canvas!.adjust[l.id]?.[p.id];
      if (!inside(frame, [x, y], 0) || own?.hidden) continue;
      let label = '';
      let leader = '';
      const spot = placed.get(spotKey(l, p.id));
      if (spot && 'anchor' in spot) {
        const { rows, lines, left, top, w, h, anchor, dx, dy } = spot;
        const tx = anchor === 'start' ? left : anchor === 'end' ? left + w : left + w / 2;
        const row = (r: Row, i: number) =>
          `<text ${halo} stroke-width="${num(r.size * edge)}" paint-order="stroke" x="${num(tx)}" y="${num(top + lines[i])}"${lookOf(r, size)}${side(r.text, anchor, anchor)}>${esc(r.text)}</text>`;
        label = `<g data-label="${esc(p.id)}" transform="translate(${num(dx)} ${num(dy)})" text-anchor="${anchor}" font-size="${num(size)}"${l.src === 'metro' ? ' font-weight="700"' : bold('place')}>${rows.map(row).join('')}</g>`;
        if (own?.leader) {
          const to: Point = [
            Math.min(left + dx + w, Math.max(left + dx, x)),
            Math.min(top + dy + h, Math.max(top + dy, y)),
          ];
          if (Math.hypot(to[0] - x, to[1] - y) > mark)
            leader = `<path data-leader="1" d="${line([[x, y], to])}" fill="none" stroke="${esc(l.ink || colors.ink)}" stroke-width=".35"/>`;
        }
      }
      out += `<g data-id="${esc(p.id)}">${leader}${symbol(l, x, y, mark)}${label}</g>`;
    }
    return `<g ${family} fill="${esc(l.ink || colors.ink)}" stroke-linejoin="round"><g class="halo">${out}</g></g>`;
  }

  /** What the key explains: everything that the first map frame really shows. */
  function keyRows(key: string): { mark: (x: number, y: number, size: number) => string; names: Names }[] {
    if (!main) return [];
    const rows: ReturnType<typeof keyRows> = [];
    const at = project(main);
    const last: typeof rows = [];
    const seen = new Set<string>();
    const visit = (layers: Layer[]) => {
      for (const l of layers) {
        if (l.hidden) continue;
        if (l.kind === 'group') visit(l.layers);
        if (!('src' in l) || seen.has(l.src) || !shows(l.src, main)) continue;
        if (l.kind === 'loc') {
          const own = canvas!.adjust[l.id] ?? {};
          if (!data.places.some((p) => p.type === l.src && !own[p.id]?.hidden && inside(main, at(p.x, p.y), 0)))
            continue;
          seen.add(l.src);
          const names = word(typeKey(l.src), key, data.types?.[l.src] ?? TYPE_NAMES[l.src] ?? { en: l.name });
          const k = symbolOf(scene, canvas!, l) ? 1 / 2.6 : 0.42;
          rows.push({ names, mark: (x, y, size) => symbol(l, x, y, size * k) });
        } else if (l.kind === 'base' && l.src === 'metroline') {
          if (
            !data.metroLines.some((m) =>
              touches(
                main,
                m.map((p) => at(...p)),
                false,
                0,
              ),
            )
          )
            continue;
          seen.add(l.src);
          last.push({
            names: fixed('metroline', key),
            mark: (x, y, size) =>
              `<path d="M${num(x - size / 2)} ${num(y)}h${num(size)}" fill="none" stroke="${colorOf(l)}" stroke-width="${num(size * 0.28)}" stroke-dasharray="${num(size * 0.4)} ${num(size * 0.2)}"/>`,
          });
        } else if (l.kind === 'base' && l.src === 'walk') {
          seen.add(l.src);
          const minutes = Math.round((l.radius || 400) / WALK_SPEED);
          const area = (l.look ?? style.walk ?? 'area') === 'area';
          last.push({
            names: fixed('walk', key, minutes),
            mark: (x, y, size) =>
              `<circle cx="${num(x)}" cy="${num(y)}" r="${num(size * 0.45)}" fill="${colorOf(l)}" stroke="${esc(colors.ink)}" stroke-width=".3"${area ? '' : ' stroke-dasharray="1 .7"'}/>`,
          });
        }
      }
    };
    visit(main.layers);
    return [...rows, ...last];
  }

  function drawKey(l: SheetLayer): string {
    const { x = 0, y = 0 } = l;
    const size = (l.size || KEY_SIZE) * PT;
    const rows = keyRows(l.id).map((r) => ({ mark: r.mark, name: inLine(rowsOf(r.names, size), size, mainRight) }));
    const title = inLine(rowsOf(fixed('key', l.id), size), size, mainRight);
    const reach = Math.max(1, ...languages.map(({ font, size: part }) => reachOf(font).up * part));
    const step = size * (1 + reach);
    const wide = Math.max(0, ...rows.map((r) => r.name.width)) + size * 3.5;
    const cols = Math.max(1, l.cols ?? 1);
    const tall = Math.ceil(rows.length / cols);
    // With a main language that runs right to left, the key starts from the right too.
    const all = wide * Math.max(1, Math.ceil(rows.length / Math.max(1, tall))) - size * 1.6;
    const at = (dx: number) => (mainRight ? x + all - dx : x + dx);
    const text = (dx: number, ty: number, s: string) =>
      `<text x="${num(at(dx))}" y="${num(ty)}"${mainRight ? ' direction="rtl"' : ''}>${s}</text>`;
    return (
      `<g ${family} fill="${colorOf(l)}" font-size="${num(size)}" data-el="0"><g font-weight="700">${text(0, y + size * reach, title.svg)}</g>` +
      rows
        .map((r, i) => {
          const left = Math.floor(i / tall) * wide;
          const middle = y + size * (reach - 1) + step * (1.25 + (i % tall));
          return (
            r.mark(at(left + size * 0.7), middle, size * 1.4) +
            text(left + size * 1.9, middle + size * 0.35, r.name.svg)
          );
        })
        .join('') +
      '</g>'
    );
  }

  function drawElements(l: ElementLayer, frame?: FrameLayer): string {
    return l.items
      .map((e, i) => {
        const [x, y] = frame ? project(frame)(e.x, e.y) : [e.x, e.y];
        const item = findItem(scene, e.item);
        return `<g data-el="${i}">${item ? art(item, x, y, e.size, l.color) : ''}</g>`;
      })
      .join('');
  }

  function drawText(l: TextLayer, frame?: FrameLayer): string {
    const [x, y] = frame ? project(frame)(l.x, l.y) : [l.x, l.y];
    const size = l.size * PT;
    const align = { left: 'start', middle: 'middle', right: 'end' }[l.align ?? 'left'] as Anchor;
    if (l.names) words.push({ key: '', layer: l.id, names: l.names });
    const rows: { text: string; size: number; look: string; up: number; down: number }[] = l.names
      ? rowsOf(l.names, size).flatMap((row) =>
          row.text.split('\n').map((text) => ({
            text, size: row.size, look: l.font ? sizeOnly(row, size) : lookOf(row, size), ...reachOf(row.lang.font),
          })),
        ) // prettier-ignore
      : l.text.split('\n').map((text) => ({ text, size, look: '', up: 1, down: 0.15 }));
    let line = y;
    const lines = rows.map((row, i) => {
      if (i) line += (rows[i - 1].down + 0.15) * rows[i - 1].size + row.up * row.size;
      return `<text x="${num(x)}" y="${num(line)}"${row.look}${side(row.text, align)}>${esc(row.text)}</text>`;
    });
    // Letters of a script that no language of this canvas uses still get a font that has them.
    const more = Object.entries(FONTS).filter(([k]) => !languages.some((n) => n.script === k) && SCRIPTS[k].test(l.names ? '' : l.text)); // prettier-ignore
    const list = [...(l.font ? [l.font] : []), ...fonts, ...more.map(([, f]) => f)];
    return `<g ${familyOf(list)} fill="${colorOf(l)}" font-size="${num(size)}"${l.bold ? ' font-weight="700"' : ''} data-el="0">${lines.join('')}</g>`;
  }

  function drawShape(l: ShapeLayer, frame?: FrameLayer): string {
    const [x, y] = frame ? project(frame)(l.x, l.y) : [l.x, l.y];
    const c = colorOf(l);
    const line = l.line ?? 1;
    const turn = l.turn ? ` transform="rotate(${num(l.turn)} ${num(x + l.w / 2)} ${num(y + l.h / 2)})"` : '';
    const look =
      l.hollow || l.form === 'line' ? `fill="none" stroke="${c}" stroke-width="${num(line)}"` : `fill="${c}"`;
    return `<path data-el="0" d="${shapePath(l.form, x, y, l.w, l.h)}" ${look}${turn}/>`;
  }

  /** White or black, whichever is easier to read on a colour. */
  const onTop = (l: Layer) => {
    const c = color(scene, canvas!, l);
    return contrast(c, '#ffffff') >= contrast(c, '#000000') ? '#ffffff' : '#000000';
  };
  const badgeWidth = (text: string, size: number) => Math.max(size, textWidth(text, size * 0.62) + size * 0.5);
  function badge(
    text: string,
    form: BadgeLayer['form'],
    x: number,
    y: number,
    size: number,
    fill: string,
    ink: string,
  ) {
    const w = form === 'circle' ? size : badgeWidth(text, size);
    // A long text in a circle gets smaller, because the circle does not grow.
    const pt = Math.min(size * 0.62, (size * 0.8 * size * 0.62) / Math.max(0.01, textWidth(text, size * 0.62)));
    return `<path d="${shapePath(form, x, y, w, size)}" fill="${fill}"/><text x="${num(x + w / 2)}" y="${num(y + size / 2 + pt * 0.36)}" font-size="${num(pt)}" font-weight="700" fill="${ink}" text-anchor="middle">${esc(text)}</text>`;
  }
  function drawBadge(l: BadgeLayer, frame?: FrameLayer): string {
    const [x, y] = frame ? project(frame)(l.x, l.y) : [l.x, l.y];
    return `<g ${family} data-el="0">${badge(l.text, l.form, x, y, l.size, colorOf(l), onTop(l))}</g>`;
  }

  /** Rows with an arrow, a badge or symbol, a name in every language and the walking time. */
  function drawDirections(l: DirectionLayer, frame?: FrameLayer): string {
    const [x, y] = frame ? project(frame)(l.x, l.y) : [l.x, l.y];
    const size = l.size * PT;
    const c = colorOf(l);
    const mark = size * 1.5;
    const gap = size * 0.6;
    const accent = { ...l, kind: 'badge', color: undefined } as unknown as BadgeLayer;
    // With a main language that runs right to left, the whole list is turned around.
    const at = (dx: number) => (mainRight ? x + l.w - dx : x + dx);
    const box = (dx: number, w: number) => (mainRight ? at(dx) - w : at(dx));
    const column = (has: (d: DirectionLayer['rows'][number]) => unknown, w: number) => (l.rows.some(has) ? w + gap : 0);
    const arrows = column((d) => d.arrow, mark);
    const badges = column((d) => d.badge, Math.max(mark, ...l.rows.map((d) => badgeWidth(d.badge ?? '', mark))));
    const symbols = column((d) => d.symbol ?? d.type, mark);
    const from = arrows + badges + symbols;
    let top = y;
    let out = '';
    l.rows.forEach((d, i) => {
      const names = wordsOf(scene, canvas!, d.place ?? '', (d.place && data.named?.[d.place]) || d.names || {});
      words.push({ key: d.place ?? '', layer: l.id, row: d.id, names });
      const rows = rowsOf(names, size);
      const name = stack(rows);
      const times = d.minutes ? rowsOf(fixed('walk', l.id, d.minutes), size * 0.6) : [];
      const time = stack(times);
      const h = Math.max(mark, name.h, time.h);
      const wide = (list: Row[]) => Math.max(0, ...list.map((r) => textWidth(r.text, r.size)));
      if (from + wide(rows) + (times.length ? gap + wide(times) : 0) > l.w)
        tight.push({ layer: l.id, row: d.id, names });
      if (top + h > canvas!.h) tight.push({ layer: l.id, row: `${d.id}-below`, names, below: true });
      const middle = top + h / 2;
      let dx = 0;
      if (d.arrow) out += `<path d="${arrowPath(d.arrow, box(dx, mark) + mark / 2, middle, mark)}" fill="${c}"/>`;
      dx += arrows;
      if (d.badge) out += badge(d.badge, 'round', box(dx, badgeWidth(d.badge, mark)), middle - mark / 2, mark, colorOf(accent), onTop(accent)); // prettier-ignore
      dx += badges;
      if (d.symbol ?? d.type) {
        const item = findItem(scene, d.symbol ?? style.symbols?.[d.type ?? '']?.item ?? '');
        const type = d.type ?? '';
        const [mx, my] = [box(dx, mark) + mark / 2, middle];
        out += item
          ? art(item, mx, my, mark)
          : `<path transform="translate(${num(mx)} ${num(my)}) scale(${num(mark * 0.42)})" d="${markOf(type)}" fill="${colorOf({ ...l, kind: 'loc', src: type, color: undefined } as unknown as LocationLayer)}"/>`; // prettier-ignore
      }
      const lines = (list: Row[], spot: number, start: number, tops: number[], anchor: Anchor) =>
        list
          .map(
            (r, n) =>
              `<text x="${num(at(spot))}" y="${num(start + tops[n])}" font-size="${num(r.size)}" ${lookOf(r, r.size).trim()}${side(r.text, mainRight ? FLIPPED[anchor] : anchor)}>${esc(r.text)}</text>`,
          ) // prettier-ignore
          .join('');
      out += `<g font-weight="700">${lines(rows, from, middle - name.h / 2, name.lines, 'start')}</g>`;
      out += lines(times, l.w, middle - time.h / 2, time.lines, 'end');
      top += h + gap;
      if (!l.plain && i < l.rows.length - 1)
        out += `<path d="M${num(x)} ${num(top)}h${num(l.w)}" fill="none" stroke="${c}" stroke-width="${num(Math.max(0.3, size * 0.05))}"/>`;
      top += gap;
    });
    return `<g ${family} fill="${c}" data-el="0"><rect x="${num(x)}" y="${num(y)}" width="${num(l.w)}" height="${num(Math.max(size, top - y - 2 * gap))}" fill="none"/>${out}</g>`;
  }

  function drawSheetItem(l: SheetLayer): string {
    const c = colorOf(l);
    const { x = 0, y = 0 } = l;
    const frame = main;
    const text = (tx: number, ty: number, size: number, s: unknown, extra = '') =>
      `<text x="${num(tx)}" y="${num(ty)}" font-size="${num(size * PT)}" ${extra}>${esc(s)}</text>`;
    const wrap = (inner: string) => `<g ${family} fill="${c}" data-el="0">${inner}</g>`;
    switch (l.src) {
      case 'here': {
        if (!frame) return wrap('');
        const [hx, hy] = project(frame)(...reader(frame));
        const fill = esc(l.color || colors.here);
        const halo = esc(colors.halo);
        fixed('here', l.id);
        const { rows, lines } = hereRows();
        const beside = rows.map((row, i) => `<text x="${num(hx + 6)}" y="${num(hy + lines[i])}" font-size="${num(row.size)}" ${lookOf(row, row.size).trim()}${side(row.text, 'start')}>${esc(row.text)}</text>`); // prettier-ignore
        return `<g data-el="0" ${family}><circle cx="${num(hx)}" cy="${num(hy)}" r="4" fill="${fill}" stroke="${halo}" stroke-width=".8"/><path d="M${num(hx)} ${num(hy - 10)}l3 4.6h-6z" fill="${fill}" stroke="${halo}" stroke-width=".6"/><g fill="${esc(colors.ink)}" stroke="${halo}" stroke-width="1.1" paint-order="stroke" font-weight="700">${beside.join('')}</g></g>`;
      }
      case 'north':
        if (!frame) return wrap('');
        return wrap(
          `<g transform="translate(${num(x)} ${num(y)}) rotate(${-frame.bearing})"><path d="M0-7L3.4 5L0 2.6L-3.4 5Z" fill="${c}"/><text y="-8.4" font-size="4" text-anchor="middle">N</text></g>`,
        );
      case 'scale': {
        if (!frame) return wrap('');
        const unit = frame.scale > 8000 ? 500 : 100;
        const w = (unit * 1000) / frame.scale;
        const bar = (left: number, look: string) =>
          `<path d="M${num(left)} ${num(y)}h${num(w)}v2h${num(-w)}z" ${look}/>`;
        return wrap(
          bar(x, `fill="${c}"`) +
            bar(x + w, `fill="none" stroke="${c}" stroke-width=".3"`) +
            text(x, y - 1.4, 8, '0') +
            text(x + w, y - 1.4, 8, unit) +
            text(x + 2 * w, y - 1.4, 8, `${2 * unit} m`),
        );
      }
      case 'credit':
        return wrap(text(x, y - 3.6, 8, COPYRIGHT) + text(x, y, 8, data.credit));
      case 'mark':
        return wrap(text(x, y, 8, `${canvas!.sign ?? 'Choose a sign'} · ${COPYRIGHT}`));
      case 'version':
        return wrap(text(x, y, 8, data.versionLine));
      case 'key':
        return drawKey(l);
      case 'qr': {
        const size = l.size || QR_SIZE;
        const middle = 'text-anchor="middle"';
        if (canvas!.sign)
          return wrap(
            `<g data-qr="1" fill="#000000"><rect x="${num(x)}" y="${num(y)}" width="${num(size)}" height="${num(size)}" fill="#ffffff"/>${qrCode(SIGN_ADDRESS + canvas!.sign, x, y, size)}</g>` +
              text(x + size / 2, y + size + 8 * PT, 8, canvas!.sign, middle),
          );
        return wrap(
          `<rect x="${num(x)}" y="${num(y)}" width="${num(size)}" height="${num(size)}" fill="none" stroke="${c}" stroke-width=".4" stroke-dasharray="1.5 1"/>` +
            text(x + size / 2, y + size / 2 - 1, 8, 'QR code', middle) +
            text(x + size / 2, y + size / 2 + 3, 8, 'choose a sign', middle),
        );
      }
    }
  }

  function drawFrame(l: FrameLayer): string {
    const id = esc(`clip-${canvasId}-${l.id}`);
    const box = `x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}"`;
    defs.push(`<clipPath id="${id}"><rect ${box}/></clipPath>`);
    return `<g clip-path="url(#${id})"><rect data-ground="1" ${box} fill="${esc(colors.ground)}"/>${paint(l.layers, l)}</g><rect ${box} fill="none" stroke="${esc(colors.ink)}" stroke-width=".3"/>`;
  }

  function drawLayer(l: Layer, frame?: FrameLayer): string {
    switch (l.kind) {
      case 'frame':
        return drawFrame(l);
      case 'group':
        return paint(l.layers, frame);
      case 'base':
        return frame && shows(l.src, frame) ? drawBase(l, frame) : '';
      case 'names':
        return frame && shows('streetnames', frame) ? drawStreetNames(l) : '';
      case 'loc':
        return frame && shows(l.src, frame) ? drawLocations(l, frame) : '';
      case 'element':
        return drawElements(l, frame);
      case 'text':
        return drawText(l, frame);
      case 'shape':
        return drawShape(l, frame);
      case 'badge':
        return drawBadge(l, frame);
      case 'directions':
        return drawDirections(l, frame);
      case 'sheet':
        return drawSheetItem(l);
    }
  }

  // The top of the layer list is drawn last, so that it lies on top.
  function paint(layers: Layer[], frame?: FrameLayer): string {
    return layers
      .map((l) => {
        if (l.hidden) return '';
        const inner = drawLayer(l, frame);
        const id = options.edit ? esc(`${canvasId}-${l.id}`) : layerName(l.name);
        const opacity = l.opacity !== undefined && l.opacity < 1 ? ` opacity="${l.opacity}"` : '';
        const locked = options.edit && l.locked ? ' pointer-events="none"' : '';
        return `<g id="${id}" data-layer="${esc(l.id)}" inkscape:groupmode="layer" inkscape:label="${esc(l.name)}"${opacity}${locked}>${inner}</g>`;
      })
      .reverse()
      .join('\n');
  }

  placeNames();
  const draft = options.draft
    ? `<g id="${layerName('Draft mark')}" inkscape:groupmode="layer" inkscape:label="Draft mark"><text ${family} x="4" y="5" font-size="${num(8 * PT)}" fill="${esc(colors.ink)}" stroke="${esc(colors.paper)}" stroke-width=".8" paint-order="stroke">${esc(options.draft)}</text></g>\n`
    : '';
  // The printer cuts along this line. Elsewhere, what is cut off is greyed out.
  const cut = canvas.outline && outlinePath(canvas.outline, canvas.w, canvas.h);
  const around = `M${-bleed} ${-bleed}H${canvas.w + bleed}V${canvas.h + bleed}H${-bleed}Z`;
  const shape = !cut
    ? ''
    : options.print
      ? `<g id="${layerName('Cut line')}" inkscape:groupmode="layer" inkscape:label="Cut line"><path d="${cut}" fill="none" stroke="#000000" stroke-width=".25"/></g>\n`
      : `<path d="${around}${cut}" fill="#c9d0d6" fill-rule="evenodd" pointer-events="none"/>\n`;
  const body = paint(canvas.layers) + shape + draft;
  const w = canvas.w + 2 * bleed;
  const h = canvas.h + 2 * bleed;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${w}mm" height="${h}mm" viewBox="${-bleed} ${-bleed} ${w} ${h}"><defs>${defs.join('')}</defs><rect data-paper="1" x="${-bleed}" y="${-bleed}" width="${w}" height="${h}" fill="${esc(colors.paper)}"/>\n${body}</svg>`;
  return { svg, names, words, tight };
}

/** Whether a line or an area shows in the frame, also when all its corners lie outside. */
function touches(frame: FrameLayer, pts: Point[], area: boolean, margin = 12): boolean {
  if (pts.some((p) => inside(frame, p, margin))) return true;
  const { x, y, w, h } = frame;
  const middle: Point = [x + w / 2, y + h / 2];
  let around = false;
  for (let i = area ? 0 : 1; i < pts.length; i++) {
    const a = pts.at(i - 1)!;
    const b = pts[i];
    // Cut the line down to the part that lies between the sides, then between the top and bottom.
    let from = 0;
    let to = 1;
    for (const [start, step, low, high] of [
      [a[0], b[0] - a[0], x, x + w],
      [a[1], b[1] - a[1], y, y + h],
    ]) {
      if (step === 0) {
        if (start < low || start > high) to = -1;
        continue;
      }
      const ends = [(low - start) / step, (high - start) / step];
      from = Math.max(from, Math.min(...ends));
      to = Math.min(to, Math.max(...ends));
    }
    if (from <= to) return true;
    if (a[1] > middle[1] !== b[1] > middle[1]) {
      if (middle[0] < a[0] + ((middle[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) around = !around;
    }
  }
  return area && around;
}

/** Adds points to long straight pieces, so that a name can use the part inside the frame. */
function closer(pts: Point[]): Point[] {
  const all = pts.slice(0, 1);
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const length = Math.hypot(bx - ax, by - ay);
    const steps = length > 30 ? Math.min(Math.ceil(length / 10), 2000) : 1;
    for (let n = 1; n < steps; n++) all.push([ax + ((bx - ax) * n) / steps, ay + ((by - ay) * n) / steps]);
    all.push(pts[i]);
  }
  return all;
}

/** The longest unbroken stretch of points that pass the test. */
function longestRun(pts: Point[], keep: (p: Point) => boolean): Point[] {
  let run: Point[] = [];
  let best: Point[] = [];
  for (const p of pts) {
    if (keep(p)) run.push(p);
    else {
      if (run.length > best.length) best = run;
      run = [];
    }
  }
  return run.length > best.length ? run : best;
}

function pointAlong(pts: Point[], distance: number): Point {
  let left = distance;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const h = Math.hypot(bx - ax, by - ay);
    if (left <= h) return [ax + ((bx - ax) * left) / h, ay + ((by - ay) * left) / h];
    left -= h;
  }
  return pts.at(-1)!;
}
