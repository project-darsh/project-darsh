// Which map data a canvas needs, and how the answers become one set. The editor and the print export both use this,
// so that they draw from the same data.

import { walk } from './scene.ts';
import type { Names } from './languages.ts';
import type { FrameLayer, LocationType, MapData } from './types.ts';

/** What the server sends for one area. */
export interface AreaData extends Omit<MapData, 'credit' | 'versionLine' | 'types' | 'words'> {
  types: { code: LocationType; names: Names }[];
  words: { code: string; names: Names }[];
  credits: string[];
  /** Names that were asked for by permanent ID. */
  named?: Record<string, Names>;
  data_date: string | null;
}
export interface Need {
  /** West, south, east and north, in metres. */
  box: [number, number, number, number];
  layers: string[];
}
/** Places that are only named on the sign. */
export interface NamesNeed {
  ids: string[];
}

const MARGIN = 60; // metres, for names and wide roads that reach into the frame

/** The ground a frame needs, widened to a grid so that small moves do not ask the server again. */
function need(frame: FrameLayer, buildings: boolean): Need {
  const turn = (frame.bearing * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  const k = frame.scale / 2000;
  const x = (frame.w * c + frame.h * s) * k + MARGIN;
  const y = (frame.w * s + frame.h * c) * k + MARGIN;
  const grid = 100 * 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(x, y) / 400)));
  const down = (v: number) => Math.floor(v / grid) * grid;
  const up = (v: number) => Math.ceil(v / grid) * grid;
  const layers = new Set(['places']);
  walk(frame.layers, (l) => {
    if (l.hidden) return;
    if (l.kind === 'names') layers.add('streets');
    if (l.kind === 'base' && l.src !== 'walk' && (buildings || l.src !== 'buildings')) layers.add(l.src);
  });
  return {
    box: [down(frame.cx - x), down(frame.cy - y), up(frame.cx + x), up(frame.cy + y)],
    layers: [...layers].sort(),
  };
}

/** One request for each map frame that shows, always in the same order. */
export function mapNeeds(canvas: { layers: FrameLayer['layers'] }, buildings = true): (Need | NamesNeed)[] {
  const found = new Map<string, Need>();
  let ids: Set<string> | undefined;
  walk(canvas.layers, (l) => {
    if (l.kind === 'directions' && !l.hidden) {
      ids ??= new Set();
      for (const row of l.rows) if (row.place) ids.add(row.place);
    }
    if (l.kind !== 'frame' || l.hidden) return;
    const n = need(l, buildings);
    found.set(`${n.box}/${n.layers}`, n);
  });
  const areas = [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, n]) => n);
  // Also without places, because the walking time is a word that can be changed for everyone.
  return ids ? [...areas, { ids: [...ids].sort() }] : areas;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
/** 2027-01-02 as 2 Jan 2027, the same on every computer. */
export const plainDate = (iso: string): string => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};

const start = (line: number[][]) => line[0]?.join() + '/' + line.length;

/** Frames can overlap, so each record is taken once. */
export function joinMapData(answers: AreaData[]): MapData {
  const seen = new Set<string>();
  const once = <T>(pick: (a: AreaData) => T[], key: (item: T) => string) =>
    answers.flatMap((a) =>
      pick(a).filter((item) => {
        const k = key(item);
        return !seen.has(k) && !!seen.add(k);
      }),
    );
  const all = (pick: (a: AreaData) => string[] | undefined) => [...new Set(answers.flatMap((a) => pick(a) ?? []))];
  const byCode = (pick: (a: AreaData) => { code: string; names: Names }[]) =>
    Object.fromEntries(answers.flatMap((a) => pick(a).map((t) => [t.code, t.names])));
  const unapproved: Record<string, Set<string>> = {};
  for (const a of answers)
    for (const [code, ids] of Object.entries(a.unapproved ?? {}))
      ids.forEach((id) => (unapproved[code] ??= new Set()).add(id));
  const newest = answers.map((a) => a.data_date ?? '').sort().at(-1); // prettier-ignore
  return {
    credit: all((a) => a.credits).join('. '),
    versionLine: newest ? `Draft. Data of ${plainDate(newest)}. Not for public use.` : 'Draft. Not for public use.',
    streets: once((a) => a.streets, (s) => `s${s.id}/${start(s.pts)}`),
    buildings: once((a) => a.buildings, (b) => `b${start(b)}`),
    parks: once((a) => a.parks, (p) => `p${p.id}`),
    waterLines: once((a) => a.waterLines, (w) => `w${start(w)}`),
    waterAreas: once((a) => a.waterAreas, (w) => `a${start(w)}`),
    metroLines: once((a) => a.metroLines, (m) => `m${start(m)}`),
    places: once((a) => a.places, (p) => p.id),
    named: Object.assign({}, ...answers.map((a) => a.named)),
    types: byCode((a) => a.types),
    words: byCode((a) => a.words),
    unlicensed: all((a) => a.unlicensed),
    unapproved: Object.fromEntries(Object.entries(unapproved).map(([code, ids]) => [code, [...ids]])),
  }; // prettier-ignore
}
