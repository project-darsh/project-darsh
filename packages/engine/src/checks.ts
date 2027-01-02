// Tests a canvas against the map design rules. It needs no browser, so the server can run the same checks.

import { checkStyle, MAP_COLOURS, rulesFrom } from './generate.ts';
import { firstName, type Names, SMALLEST, smallest, TESTED } from './languages.ts';
import { KEY_SIZE, QR_SIZE, type Drawing } from './render.ts';
import { firstFrame, fontsOf, findItem, hereOf, languagesOf, project, settingsOf, styleOf, symbolOf, walk } from './scene.ts'; // prettier-ignore
import type { Canvas, Layer, MapData, PackItem, Point, Scene, SheetSource } from './types.ts';

export interface Problem {
  id: string;
  /** "stop" has to be solved before a map can be published. "advice" is worth a look. */
  level: 'stop' | 'advice';
  text: string;
  /** What to choose, to solve it. */
  layer?: string;
  /** Where it is, in millimetres on the sheet. */
  at?: Point;
  /** The name that it is about. */
  name?: string;
  /** Opens the list of names. */
  names?: boolean;
}

/** Height of a capital letter, where 1 is the text size. */
const CAPITAL = 0.714;
/** A picture needs this many dots to the inch. */
const SHARP = 300;
/** Smaller codes only work from very close by. */
const SMALL_CODE = 30;
const NEEDED: Partial<Record<SheetSource, string>> = {
  here: '“You are here”',
  north: 'the north arrow',
  credit: 'the data credit',
  qr: 'the QR code',
  version: 'the version line',
};
/** Letters of other scripts need a little more room than Latin ones. */
const OTHER = /(?!\p{Script=Latin})\p{L}/u;
const several = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const list = (names: string[], most = 4) =>
  names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', ');

export function checkCanvas(
  scene: Scene,
  canvas: Canvas,
  data: MapData,
  { names, words, tight }: Omit<Drawing, 'svg'>,
): Problem[] {
  const stop: Problem[] = [];
  const advice: Problem[] = [];
  const style = styleOf(scene, canvas);
  const main = firstFrame(canvas);
  const shown: Layer[] = [];
  const hidden: Layer[] = [];
  const visit = (layers: Layer[]) => {
    for (const l of layers) {
      if (l.hidden) hidden.push(l);
      else {
        shown.push(l);
        if ('layers' in l) visit(l.layers);
      }
    }
  };
  visit(canvas.layers);
  const languages = languagesOf(scene, canvas);
  const order = languages.map((l) => l.code);
  const mainLanguage = languages[0];
  const called = (n: { id: string; names: Names }) => firstName(n.names, order) || n.id;
  const sheet = (src: SheetSource) => shown.find((l) => l.kind === 'sheet' && l.src === src);

  // What every map has to show (M2, M3, M9, M10).
  if (main)
    for (const [src, name] of Object.entries(NEEDED))
      if (!sheet(src as SheetSource)) stop.push({ id: `no-${src}`, level: 'stop', text: `Add ${name}, or show it.` });
  if (main && !data.credit)
    stop.push({
      id: 'no-data',
      level: 'stop',
      text: 'The register has no map data for this area yet.',
      layer: main.id,
    });
  if (!main && shown.length && !sheet('mark') && !sheet('qr'))
    stop.push({ id: 'no-mark', level: 'stop', text: 'Add the line with the sign ID and the copyright, or show it.' });
  const mark = sheet('mark');
  if (mark && !canvas.sign && !sheet('qr'))
    stop.push({ id: 'no-sign', level: 'stop', text: 'Choose the sign that this is, so that its ID shows.', layer: mark.id }); // prettier-ignore

  // Parts of a template that still have to be filled in (T-B).
  for (const l of shown) {
    const rows = l.kind === 'directions' ? l.rows.filter((d) => d.sample).length : 0;
    if (rows)
      stop.push({ id: `sample-${l.id}`, level: 'stop', text: `“${l.name}” still has ${several(rows, 'line')} with sample words.`, layer: l.id }); // prettier-ignore
    if ((l.kind === 'text' || l.kind === 'badge') && l.sample)
      stop.push({ id: `sample-${l.id}`, level: 'stop', text: `“${l.name}” still has sample words.`, layer: l.id });
    if (l.kind === 'shape' && l.sample)
      stop.push({
        id: `sample-${l.id}`,
        level: 'stop',
        text: `Put a symbol from the library in place of “${l.name}”.`,
        layer: l.id,
      });
    if (l.kind === 'directions' && !l.rows.length)
      advice.push({ id: `empty-${l.id}`, level: 'advice', text: `“${l.name}” has no lines yet.`, layer: l.id });
  }
  for (const id of new Set(tight.filter((t) => t.below).map((t) => t.layer)))
    stop.push({ id: `below-${id}`, level: 'stop', text: `“${shown.find((l) => l.id === id)?.name}” runs off the sheet. Make the text smaller, or take out a line.`, layer: id }); // prettier-ignore
  for (const t of tight.filter((t) => !t.below))
    advice.push({ id: `tight-${t.layer}-${t.row}`, level: 'advice', text: `“${firstName(t.names, order)}” is too long for the list. Make the list wider, the text smaller or the name shorter.`, layer: t.layer }); // prettier-ignore

  const qr = sheet('qr');
  if (qr?.kind === 'sheet') {
    const size = qr.size ?? QR_SIZE;
    const at: Point = [qr.x ?? 0, qr.y ?? 0];
    if (!canvas.sign)
      stop.push({ id: 'no-sign', level: 'stop', text: 'Choose the sign that the QR code opens.', layer: qr.id, at });
    if (size < SMALL_CODE)
      advice.push({
        id: 'small-code', level: 'advice', layer: qr.id, at,
        text: `The QR code is ${Math.round(size)} mm wide, so phones can read it from about ${Math.round(size)} cm. Make it larger if people stand further away.`,
      }); // prettier-ignore
  }
  const here = hereOf(canvas);
  if (main && here?.spot) {
    const [x, y] = project(main)(...here.spot);
    if (x < main.x || x > main.x + main.w || y < main.y || y > main.y + main.h)
      stop.push({ id: 'here-outside', level: 'stop', text: '“You are here” lies outside the map.', layer: here.id });
  }

  // Colours (M15, M16, M37).
  const rules = rulesFrom(scene, canvas);
  const types = new Set(shown.flatMap((l) => (l.kind === 'loc' ? [l.src] : [])));
  const used = ([k]: [string, unknown]) => MAP_COLOURS.includes(k) || types.has(k);
  const colors = Object.fromEntries(Object.entries(rules.colors).filter(used));
  const layerOf = (key: string) => shown.find((l) => l.kind === 'loc' && l.src === key);
  for (const { id, ok, colours } of checkStyle({ colors, print: rules.print })) {
    if (ok) continue;
    if (id === 'names')
      stop.push({
        id,
        level: 'stop',
        text: 'Some names are hard to read. Make the text or its edge lighter or darker.',
      });
    if (id === 'print')
      advice.push({ id, level: 'advice', text: `${several(colours.length, 'colour has', 'colours have')} no print colour. Set them in the style before the final print.` }); // prettier-ignore
    for (const key of id === 'symbols' || id === 'here' ? colours : []) {
      const layer = layerOf(key);
      if (!layer && key !== 'here' && id === 'symbols') continue;
      const what = layer ? `“${layer.name}”` : key === 'here' ? '“You are here”' : 'The metro line or strong colour';
      const why = id === 'here' ? 'is too close to the red of “You are here”' : 'is hard to see on the ground colour';
      stop.push({ id: `${id}-${key}`, level: 'stop', text: `${what} ${why}.`, layer: layer?.id });
    }
  }

  // Text sizes (M11).
  const small = (l: Layer, size: number, least: number, at?: Point) =>
    size < least &&
    stop.push({ id: `small-${l.id}`, level: 'stop', text: `“${l.name}” has text of ${size} pt. The smallest allowed is ${least} pt.`, layer: l.id, at }); // prettier-ignore
  const least = Math.min(...languages.map((l) => smallest(l.script)));
  const most = Math.max(...languages.map((l) => smallest(l.script)));
  // The share of a second language never takes it below its smallest size, unless the full size is below it too.
  // Smaller text is for people who have come closer.
  const largest = Math.max(0, ...shown.map((l) => (l.kind === 'directions' || l.kind === 'text' ? l.size : 0)));
  for (const l of shown) {
    if (l.kind === 'loc' && l.labels !== false && names.some((n) => n.layer === l.id))
      small(l, l.size ?? (l.src === 'metro' ? style.sizes.station : style.sizes.place), most);
    if (l.kind === 'names') small(l, l.size ?? style.sizes.street, most);
    if (l.kind === 'text') small(l, l.size, l.names ? least : OTHER.test(l.text) ? SMALLEST.other : SMALLEST.latin);
    // The walking time is smaller than the names.
    if (l.kind === 'directions')
      small(l, Math.round(l.size * (l.rows.some((d) => d.minutes) ? 0.6 : 1) * 10) / 10, least);
    // Capital letters have to be a 250th of the distance (T-E).
    if (canvas.read && (l.kind === 'directions' || l.kind === 'text') && l.size === largest) {
      const tall = (l.size * 25.4 * CAPITAL) / 72;
      const needed = (canvas.read * 1000) / 250;
      if (tall < needed * 0.99)
        advice.push({ id: `far-${l.id}`, level: 'advice', text: `The capital letters of “${l.name}” are ${Math.round(tall)} mm high. People who read from ${canvas.read} m need ${Math.round(needed)} mm.`, layer: l.id }); // prettier-ignore
    }
    if (l.kind === 'sheet' && l.src === 'key') small(l, l.size ?? KEY_SIZE, most);
  }

  // Names and words, in each language (M19, M21 to M23, L1 and L3). Only the main language has to be there.
  const drawn = names.filter((n) => n.state === 'shown');
  for (const n of drawn.filter((n) => !n.names[mainLanguage.code]?.trim()).slice(0, 20))
    stop.push({
      id: `lacks-${n.layer}-${n.id}`, level: 'stop', layer: n.layer, name: n.id, at: n.at,
      text: `${called(n)} has no name in ${mainLanguage.name}.`,
    }); // prettier-ignore
  const wordId = (w: (typeof words)[number]) => w.key || [w.layer, w.row].filter(Boolean).join('-');
  const layerName = (id: string) => shown.find((l) => l.id === id)?.name ?? '';
  for (const w of words.filter((w) => !w.names[mainLanguage.code]?.trim()))
    stop.push({
      id: `lacks-word-${wordId(w)}`, level: 'stop', layer: w.layer,
      text: `“${firstName(w.names, order) || layerName(w.layer)}” is not written in ${mainLanguage.name} yet.`,
    }); // prettier-ignore
  const streets = settingsOf(scene, canvas).streets ?? Infinity;
  for (const [i, l] of languages.entries()) {
    const lacks = (texts: Names) => !texts[l.code]?.trim();
    const wanted = drawn.filter((n) => n.kind === 'place' || i < streets);
    const found = new Set([...wanted.filter((n) => lacks(n.names)).map((n) => n.id), ...words.filter((w) => lacks(w.names)).map(wordId)]); // prettier-ignore
    if (i && found.size)
      advice.push({ id: `missing-${l.code}`, level: 'advice', text: `${several(found.size, 'name or word is', 'names and words are')} missing in ${l.name}, and left out.`, names: true }); // prettier-ignore
    const unknown = new Set(data.unapproved?.[l.code]);
    const waiting = new Set([...wanted.map((n) => n.id), ...words.map((w) => w.key)].filter((id) => unknown.has(id)));
    if (waiting.size)
      advice.push({ id: `unapproved-${l.code}`, level: 'advice', text: `${several(waiting.size, 'name or word', 'names and words')} in ${l.name} ${waiting.size === 1 ? 'is' : 'are'} not approved yet.` }); // prettier-ignore
    if (l.noFont)
      stop.push({ id: `font-${l.code}`, level: 'stop', text: `Choose a font for ${l.name}. Darsh comes with none for its letters.` }); // prettier-ignore
    if (!TESTED.includes(l.code))
      advice.push({ id: `untested-${l.code}`, level: 'advice', text: `${l.name} is not tested yet. Ask someone who reads it to compare this sheet with its proof.` }); // prettier-ignore
  }
  const fewer = drawn.filter((n) => n.fewer);
  if (fewer.length)
    advice.push({ id: 'fewer', level: 'advice', text: `${several(fewer.length, 'street')} had no room for all languages, so the last ones were left out there.`, names: true }); // prettier-ignore
  const out = names.filter((n) => n.state === 'full' || n.state === 'short');
  if (out.length)
    advice.push({ id: 'left-out', level: 'advice', text: `${several(out.length, 'name')} did not fit on the map.`, names: true }); // prettier-ignore
  for (const n of names.filter((n) => n.over))
    advice.push({ id: `over-${n.layer}-${n.id}`, level: 'advice', text: `The name ${called(n)} lies over a symbol or another name.`, layer: n.layer, name: n.id, at: n.at, names: true }); // prettier-ignore
  for (const n of names.filter((n) => n.moved))
    advice.push({ id: `moved-${n.layer}-${n.id}`, level: 'advice', text: `${called(n)} has moved since its name was placed by hand. Check the name.`, layer: n.layer, name: n.id, at: n.at, names: true }); // prettier-ignore

  // Licences (M42).
  for (const name of data.unlicensed ?? [])
    stop.push({ id: `source-${name}`, level: 'stop', text: `The data source “${name}” has no licence yet.` });
  const items = new Map<string, { item: PackItem; layer: Layer }>();
  for (const l of shown) {
    const found =
      l.kind === 'element'
        ? l.items.map((i) => findItem(scene, i.item))
        : l.kind === 'directions'
          ? l.rows.map((d) => (d.symbol ? findItem(scene, d.symbol) : undefined))
          : l.kind === 'loc'
            ? [symbolOf(scene, canvas, l)]
            : [];
    for (const item of found) if (item && !items.has(item.id)) items.set(item.id, { item, layer: l });
    if (l.kind === 'element')
      l.items.forEach((i) => {
        const item = findItem(scene, i.item);
        const sharp = item?.png ? (Math.max(item.vb[2], item.vb[3]) / SHARP) * 25.4 : Infinity;
        if (i.size > sharp)
          advice.push({ id: `blurred-${l.id}`, level: 'advice', text: `“${l.name}” is only sharp up to ${Math.floor(sharp)} mm in print.`, layer: l.id }); // prettier-ignore
      });
  }
  for (const { item, layer } of items.values())
    if (item.licence === '')
      stop.push({ id: `licence-${item.id}`, level: 'stop', text: `The drawing “${item.name}” comes from a pack without a licence.`, layer: layer.id }); // prettier-ignore

  // The sheet.
  walk(canvas.layers, (l, frame) => {
    if (frame || !shown.includes(l)) return;
    const spots: Point[] = l.kind === 'element' ? l.items.map((i) => [i.x, i.y]) : l.kind === 'text' || (l.kind === 'sheet' && l.src !== 'here') ? [[l.x ?? 0, l.y ?? 0]] : []; // prettier-ignore
    if (spots.some(([x, y]) => x < 0 || y < 0 || x > canvas.w || y > canvas.h))
      advice.push({ id: `off-${l.id}`, level: 'advice', text: `“${l.name}” lies outside the sheet.`, layer: l.id });
  });
  if (main && !sheet('key') && types.size)
    advice.push({ id: 'no-key', level: 'advice', text: 'There is no key that explains the symbols.' });
  const fonts = new Set(fontsOf(scene, canvas));
  const own = new Set(shown.flatMap((l) => (l.kind === 'text' && l.font && !fonts.has(l.font) ? [l.font] : [])));
  if (own.size > 1)
    advice.push({ id: 'fonts', level: 'advice', text: `Besides the fonts for the names, this canvas uses ${list([...own])}. One more font is enough.` }); // prettier-ignore
  if (hidden.length)
    advice.push({ id: 'hidden', level: 'advice', text: `Hidden layers are left out of the print file: ${list(hidden.map((l) => l.name))}.`, layer: hidden[0].id }); // prettier-ignore
  return [...stop, ...advice];
}
