// The signs that people can start from. A template sets the layout, and the style sets the look.
import type { Names } from './languages.ts';
import { areaMap, blankCanvas, layer, mapLayers, type NewCanvas, type StartOptions } from './start.ts';
import type { Arrow, Direction, Layer, Outline, SheetSource } from './types.ts';

export interface TemplateOptions extends Omit<StartOptions, 'title'> {
  title: string;
  /** The languages of the project in their order, for the sample words. */
  languages: string[];
}
export interface Template {
  /** From the list of sign types in the design. */
  code: string;
  name: string;
  group: string;
  about: string;
  /** Size to start with, in millimetres. */
  w: number;
  h: number;
  /** It has a map, so it asks where that is. */
  map: boolean;
  /** Distance from which it is read, in metres. */
  read: number;
  make: (o: TemplateOptions) => NewCanvas;
}

/** Sample words. They are marked as samples, and block publishing until somebody replaces them. */
const SAMPLE: Record<string, Names> = {
  place: { en: 'Name of place', mr: 'ठिकाणाचे नाव' },
  street: { en: 'Name of street', mr: 'रस्त्याचे नाव' },
  area: { en: 'Area, PIN code', mr: 'परिसर, पिन कोड' },
  stop: { en: 'Name of stop', mr: 'थांब्याचे नाव' },
  towards: { en: 'Towards: last stop', mr: 'दिशा: शेवटचा थांबा' },
  routes: { en: 'Routes from this stop', mr: 'या थांब्यावरील मार्ग' },
  exits: { en: 'Exits', mr: 'बाहेर पडण्याचे मार्ग' },
  facility: { en: 'Name of facility', mr: 'सुविधेचे नाव' },
  hours: { en: 'Opening hours', mr: 'उघडण्याची वेळ' },
  story: { en: 'A short story about this place', mr: 'या ठिकाणाची थोडक्यात माहिती' },
};
/** In the languages of the project that have sample words. The main one always says something. */
function sample(word: string, languages: string[]): Names {
  const all = SAMPLE[word];
  const own = Object.fromEntries(languages.flatMap((code) => (all[code] ? [[code, all[code]]] : [])));
  return own[languages[0]] ? own : { [languages[0]]: all.en, ...own };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** The parts of a template, measured as shares of the sheet so that they also fit another size. */
function parts(o: TemplateOptions) {
  const m = Math.min(o.margin, o.w / 12, o.h / 12);
  const text = (id: string, name: string, word: string, x: number, y: number, size: number, more = {}) =>
    layer(id, name, {
      kind: 'text', text: '', names: sample(word, o.languages), x: round(x), y: round(y), size: Math.round(size), sample: true, ...more,
    }); // prettier-ignore
  const list = (x: number, y: number, w: number, size: number, rows: Omit<Direction, 'id' | 'names' | 'sample'>[]) =>
    layer('directions', 'Directions', {
      kind: 'directions', x: round(x), y: round(y), w: round(w), size: Math.round(size),
      rows: rows.map((r, i) => ({ id: `row-${i + 1}`, ...r, names: sample('place', o.languages), sample: true })),
    }); // prettier-ignore
  const badge = (id: string, name: string, text: string, x: number, y: number, size: number) =>
    layer(id, name, { kind: 'badge', text, form: 'round', x: round(x), y: round(y), size: round(size), sample: true });
  const sheet = (src: SheetSource, name: string, x: number, y: number, more = {}) =>
    layer(src, name, { kind: 'sheet', src, x: round(x), y: round(y), ...more });
  const mark = () => sheet('mark', 'Sign ID and copyright', m, o.h - m);
  const map = (x: number, y: number, w: number, h: number): Layer[] => [
    sheet('here', 'You are here', 0, 0),
    sheet('north', 'North arrow', x + w - 10, y + 16),
    layer('area', 'Area map', {
      kind: 'frame', x: round(x), y: round(y), w: round(w), h: round(h), cx: o.cx, cy: o.cy, scale: o.scale, bearing: o.bearing, layers: mapLayers('area', o.types, true),
    }),
  ]; // prettier-ignore
  const foot = (x: number, right: number): Layer[] => {
    const code = Math.round(Math.min(60, Math.max(30, o.w / 14)));
    return [
      sheet('qr', 'QR code', right - code, o.h - m - code - 4, { size: code }),
      sheet('scale', 'Scale bar', x, o.h - m - 20),
      sheet('credit', 'Data credit', x, o.h - m - 6),
      sheet('version', 'Version line', x, o.h - m - 1),
    ];
  };
  const canvas = (layers: Layer[], outline?: Outline): NewCanvas => ({
    ...blankCanvas(o), ...(outline ? { outline } : {}), layers,
  }); // prettier-ignore
  return { m, text, list, badge, sheet, mark, map, foot, canvas };
}

/** Points for letters that fill this height of the sheet, together with the lines of the other languages. */
const fill = (mm: number, languages: number) => ((mm / Math.max(1, languages)) * 72) / 25.4 / 1.25;
const arrows = (...list: Arrow[]) => list.map((arrow, i) => ({ arrow, minutes: (i + 1) * 3 }));

const WALKING = 'Walking maps and directions';
const STREETS = 'Streets and addresses';
const BUS = 'Bus, auto and cycle';
const STATIONS = 'Metro and rail stations';
const FACILITIES = 'Public facilities';
const PLACES = 'Parks, heritage and campuses';

export const TEMPLATES: Template[] = [
  {
    code: 'T1', name: 'Area map', group: WALKING, about: 'Streets and places within a short walk', w: 594, h: 841, map: true, read: 1,
    make: areaMap,
  },
  {
    code: 'T2', name: 'Map totem', group: WALKING, about: 'Place name, directions and an area map', w: 600, h: 1800, map: true, read: 4,
    make: (o) => {
      const { m, text, list, map, foot, canvas } = parts(o);
      const w = o.w - 2 * m;
      return canvas([
        text('title', 'Place name', 'place', m, m + o.h * 0.035, fill(o.h * 0.07, o.languages.length)),
        list(m, o.h * 0.13, w, fill(o.h * 0.045, o.languages.length), arrows('ahead', 'left', 'right')),
        ...map(m, o.h * 0.42, w, o.h * 0.48),
        ...foot(m, o.w - m),
      ]);
    },
  },
  {
    code: 'T4', name: 'Direction blade', group: WALKING, about: 'One arm on a pole: arrow, place, walking time', w: 900, h: 200, map: false, read: 10,
    make: (o) => {
      const { m, list, mark, canvas } = parts(o);
      const tip = Math.min(o.h / 2, o.w / 3);
      return canvas(
        [
          list(m, o.h * 0.14, o.w - 2 * m - tip, fill(o.h * 0.55, o.languages.length), [{ arrow: 'right', minutes: 5 }]),
          mark(),
        ],
        'blade-right',
      );
    },
  },
  {
    code: 'T5', name: 'Direction panel', group: WALKING, about: 'A list of places with arrows and walking times', w: 900, h: 600, map: false, read: 8,
    make: (o) => {
      const { m, list, mark, canvas } = parts(o);
      return canvas([
        list(m, m, o.w - 2 * m, fill(o.h * 0.15, o.languages.length), arrows('ahead', 'left', 'right')),
        mark(),
      ]);
    },
  },
  {
    code: 'T9', name: 'Street name plate', group: STREETS, about: 'Street name, with area or PIN code', w: 900, h: 300, map: false, read: 15,
    make: (o) => {
      const { text, mark, canvas } = parts(o);
      const size = fill(o.h * 0.56, o.languages.length);
      return canvas([
        text('title', 'Street name', 'street', o.w / 2, o.h * 0.1 + size * 0.36, size, { align: 'middle', bold: true }),
        text('area', 'Area or PIN code', 'area', o.w / 2, o.h * 0.79, fill(o.h * 0.14, o.languages.length), { align: 'middle' }),
        mark(),
      ]);
    },
  },
  {
    code: 'T15', name: 'Bus stop flag', group: BUS, about: 'Stop name, stop letter, route numbers, direction', w: 450, h: 450, map: false, read: 6,
    make: (o) => {
      const { m, text, badge, mark, canvas } = parts(o);
      const size = o.h * 0.15;
      return canvas([
        badge('letter', 'Stop letter', 'A', m, m, o.h * 0.22),
        layer('bus', 'Bus stop symbol', { kind: 'shape', form: 'circle', x: round(o.w - m - o.h * 0.22), y: round(m), w: round(o.h * 0.22), h: round(o.h * 0.22), tone: 'stop' }),
        text('title', 'Stop name', 'stop', m, o.h * 0.38, fill(o.h * 0.17, o.languages.length), { bold: true }),
        ...['1', '2', '3'].map((route, i) => badge(`route-${i + 1}`, `Route ${i + 1}`, route, m + i * size * 1.3, o.h * 0.57, size)),
        text('towards', 'Direction', 'towards', m, o.h * 0.81, fill(o.h * 0.11, o.languages.length)),
        mark(),
      ]);
    },
  },
  {
    code: 'T16', name: 'Bus shelter panel', group: BUS, about: 'Area map, routes and key stops', w: 1200, h: 900, map: true, read: 2,
    make: (o) => {
      const { m, text, map, foot, canvas, list } = parts(o);
      const left = o.w * 0.64;
      const wide = o.w - m - left;
      return canvas([
        text('title', 'Stop name', 'stop', m, m + o.h * 0.035, fill(o.h * 0.08, o.languages.length), { bold: true }),
        text('routes', 'Heading of the routes', 'routes', left, m + o.h * 0.035, fill(o.h * 0.055, o.languages.length), { bold: true }),
        list(left, o.h * 0.17, wide, fill(o.h * 0.045, o.languages.length), [{ badge: '1' }, { badge: '2' }, { badge: '3' }, { badge: '4' }]),
        ...map(m, o.h * 0.16, left - 2 * m, o.h * 0.68),
        ...foot(m, o.w - m),
      ]);
    },
  },
  {
    code: 'T25', name: 'Exit list', group: STATIONS, about: 'Each exit with the streets and places it leads to', w: 600, h: 900, map: false, read: 5,
    make: (o) => {
      const { m, text, list, mark, canvas } = parts(o);
      return canvas([
        text('title', 'Heading', 'exits', m, m + o.h * 0.04, fill(o.h * 0.1, o.languages.length), { bold: true }),
        list(m, o.h * 0.2, o.w - 2 * m, fill(o.h * 0.08, o.languages.length), [
          { badge: '1', arrow: 'left' }, { badge: '2', arrow: 'ahead' }, { badge: '3', arrow: 'right' }, { badge: '4', arrow: 'right' },
        ]),
        mark(),
      ]);
    },
  },
  {
    code: 'T31', name: 'Facility sign', group: FACILITIES, about: 'Symbol and name, such as toilet or hospital', w: 300, h: 400, map: false, read: 8,
    make: (o) => {
      const { text, mark, canvas } = parts(o);
      const size = Math.min(o.w, o.h * 0.75) * 0.7;
      return canvas([
        layer('symbol', 'Symbol', { kind: 'shape', form: 'round', x: round((o.w - size) / 2), y: round(o.h * 0.08), w: round(size), h: round(size), tone: 'toilet', sample: true }),
        text('title', 'Name', 'facility', o.w / 2, o.h * 0.75, fill(o.h * 0.2, o.languages.length), { align: 'middle', bold: true }),
        mark(),
      ]);
    },
  },
  {
    code: 'T39', name: 'Park or campus board', group: PLACES, about: 'Site map, facilities and hours', w: 1200, h: 900, map: true, read: 2,
    make: (o) => {
      const { m, text, map, foot, sheet, canvas } = parts(o);
      const left = o.w * 0.7;
      return canvas([
        text('title', 'Name', 'place', m, m + o.h * 0.035, fill(o.h * 0.08, o.languages.length), { bold: true }),
        sheet('key', 'Key', left, o.h * 0.16, { size: Math.max(9, Math.round(o.h / 40)) }),
        text('hours', 'Opening hours', 'hours', left, o.h * 0.68, fill(o.h * 0.05, o.languages.length)),
        ...map(m, o.h * 0.16, left - 2 * m, o.h * 0.68),
        ...foot(m, o.w - m),
      ]);
    },
  },
  {
    code: 'T40', name: 'Landmark panel', group: PLACES, about: 'Name, story and date of a place', w: 600, h: 400, map: false, read: 2,
    make: (o) => {
      const { m, text, mark, canvas } = parts(o);
      return canvas([
        text('title', 'Name', 'place', m, m + o.h * 0.08, fill(o.h * 0.2, o.languages.length), { bold: true }),
        layer('line', 'Line', { kind: 'shape', form: 'line', x: round(m), y: round(o.h * 0.4), w: round(o.w - 2 * m), h: 2, line: 1.5 }),
        text('story', 'Story', 'story', m, o.h * 0.52, fill(o.h * 0.11, o.languages.length)),
        mark(),
      ]);
    },
  },
]; // prettier-ignore

/** A new canvas from a template, with its reading distance. */
export const fromTemplate = (t: Template, o: TemplateOptions): NewCanvas => ({ ...t.make(o), read: t.read });
