import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import {
  areaMap,
  checkCanvas,
  draw,
  FONTS,
  joinMapData,
  mapNeeds,
  SIGN_ADDRESS,
  STARTER_STYLES,
} from '../src/index.ts';
import type { Canvas, FrameLayer, MapData, Names, Scene } from '../src/index.ts';
import { makeData, sampleScene } from '../src/sample/index.ts';

const none: MapData = {
  credit: 'Own survey', versionLine: 'Draft', streets: [], buildings: [], parks: [], waterLines: [], waterAreas: [], metroLines: [], places: [],
}; // prettier-ignore
const place = (id: string, x: number, y: number, type = 'toilet') => ({
  id,
  type,
  names: { en: `Place ${id}`, mr: 'जागा' } as Names,
  x,
  y,
});
const street = (id: string, lvl: 1 | 2 | 3, y: number, half = 2000) => ({
  id, lvl, names: { en: `Road ${id}`, mr: 'रस्ता' }, pts: [[-half, y], [half, y]] as [number, number][],
}); // prettier-ignore
function start(change: (c: Canvas) => void = () => {}): Scene {
  const types = ['metro', 'toilet'].map((code) => ({ code, name: code }));
  const made = areaMap({
    w: 594, h: 841, bleed: 3, margin: 15, style: { id: 'light', ver: 1 }, cx: 0, cy: 0, scale: 2500, bearing: 0, title: 'Exit 1', types,
  }); // prettier-ignore
  const canvas: Canvas = { id: 'c', name: 'C', ...made };
  change(canvas);
  return { format: 1, project: { name: '', colors: {} }, fonts: FONTS, styles: STARTER_STYLES, packs: [], canvases: [canvas] }; // prettier-ignore
}
const names = (scene: Scene, data: Partial<MapData>) => draw(scene, 'c', { ...none, ...data }).names;
const one = (scene: Scene, data: Partial<MapData>, id: string) => names(scene, data).find((n) => n.id === id)!;

describe('placing names', () => {
  it('leaves out a name that has no room, and says so', () => {
    const crowd = Array.from({ length: 40 }, (_, i) => place(`p${i}`, 200 + (i % 8) * 8, 200 + Math.floor(i / 8) * 8));
    const found = names(start(), { places: crowd });
    const out = found.filter((n) => n.state === 'full');
    expect(out.length).toBeGreaterThan(10);
    expect(found.length).toBe(40);
    const boxes = found.flatMap((n) => n.boxes);
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) expect(a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]).toBe(false);
  });

  it('gives a main road its spot before a small street that comes first in the data', () => {
    const found = names(start(), { streets: [street('small', 3, 200, 75), street('main', 1, 204, 75)] });
    expect(found.find((n) => n.id === 'main')!.state).toBe('shown');
    expect(found.find((n) => n.id === 'small')!.state).toBe('full');
    expect(one(start(), { streets: [street('tiny', 3, 200, 12)] }, 'tiny').state).toBe('short');
    // With room for one language only, the second one is left out.
    const half = one(start(), { streets: [street('half', 3, 200, 30)] }, 'half');
    expect([half.state, half.fewer]).toEqual(['shown', ['mr']]);
  });

  it('measures a hand position from the usual spot, whatever else moves', () => {
    const scene = start((c) => (c.adjust = { 'area-toilet': { a: { dx: 20, dy: -9, at: [200, 200] } } }));
    const alone = one(scene, { places: [place('a', 200, 200)] }, 'a');
    const crowded = one(scene, { places: [place('b', 212, 203), place('a', 200, 200)] }, 'a');
    expect(alone.boxes).toEqual(crowded.boxes);
    expect(alone.boxes[0][0]).toBeCloseTo(alone.usual![0] + 20);
    expect([alone.hand, alone.moved]).toEqual([true, false]);
    expect(one(scene, { places: [place('a', 230, 200)] }, 'a').moved).toBe(true);
  });

  it('tells when a name was put over something else', () => {
    const at = (dx: number) =>
      one(
        start((c) => (c.adjust = { 'area-toilet': { a: { dx, dy: 0 } } })),
        { places: [place('a', 200, 200), place('b', 260, 200)] },
        'a',
      ).over;
    expect([at(1), at(14), at(60)]).toEqual([false, true, false]);
  });

  it('slides, hides and brings back a street name', () => {
    const at = (own: object) => one(start((c) => (c.adjust = { 'area-names': { s: own } })), { streets: [street('s', 1, 150)] }, 's'); // prettier-ignore
    expect(at({ along: 0 }).start).toBe(3);
    expect(at({ along: 1 }).start).toBeCloseTo(3 + at({}).room!);
    expect([at({ label: false }).state, at({}).state]).toEqual(['off', 'shown']);
  });

  it('draws a line to a name that lies further away', () => {
    const scene = start((c) => (c.adjust = { 'area-toilet': { a: { dx: 20, dy: -20, leader: true } } }));
    expect(draw(scene, 'c', { ...none, places: [place('a', 200, 200)] }).svg).toContain('data-leader');
  });
});

describe('sheet items', () => {
  it('lists in the key only what the map shows', () => {
    const svg = draw(start(), 'c', { ...none, places: [place('a', 200, 200), place('m', 90000, 0, 'metro')] }).svg;
    const key = svg.match(/data-layer="key".*?<\/g><\/g>/s)![0] + svg.split('data-layer="key"')[1].split('</g></g>')[0];
    expect(key).toContain('शौचालय');
    expect(key).toContain('5 minutes’ walk');
    expect(key).not.toContain('Metro');
  });

  it('draws a QR code that a reader opens at the permanent address of the sign', () => {
    const svg = draw(start((c) => (c.sign = 'PUN-S-00001')), 'c', none).svg; // prettier-ignore
    const [, x, y, size] = svg.match(/data-qr="1"[^>]*><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)"/)!.map(Number);
    const d = svg.match(/data-qr.*?<path d="([^"]+)"/)![1];
    const dots = 400;
    const pixels = new Uint8ClampedArray(dots * dots * 4).fill(255);
    for (const m of d.matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)/g)) {
      const [left, top, w, h] = m.slice(1).map(Number);
      const px = (v: number) => Math.round((v * dots) / size);
      for (let row = px(top - y); row < px(top - y + h); row++)
        for (let col = px(left - x); col < px(left - x + w); col++) pixels.fill(0, (row * dots + col) * 4, (row * dots + col) * 4 + 3); // prettier-ignore
    }
    expect(jsQR(pixels, dots, dots)!.data).toBe(`${SIGN_ADDRESS}PUN-S-00001`);
  });

  it('puts “You are here” and the walk range on the chosen spot', () => {
    const spot = (s?: [number, number]) =>
      draw(start((c) => c.layers.forEach((l) => l.kind === 'sheet' && l.src === 'here' && s && (l.spot = s))), 'c', none).svg; // prettier-ignore
    const middle = (svg: string, layer: string) => svg.split(`data-layer="${layer}"`)[1].match(/cx="([\d.]+)"/)![1];
    expect(+middle(spot([100, 0]), 'here')).toBeCloseTo(+middle(spot(), 'here') + 40, 1);
    expect(middle(spot([100, 0]), 'area-walk')).toBe(middle(spot([100, 0]), 'here'));
  });
});

describe('checks', () => {
  const check = (scene: Scene, data: Partial<MapData> = {}) => {
    const all = { ...none, ...data };
    return checkCanvas(scene, scene.canvases[0], all, draw(scene, 'c', all)).map((p) => `${p.level} ${p.id}`);
  };
  it('finds nothing to stop a complete map', () => {
    const found = check(start((c) => (c.sign = 'PUN-S-00001')), { places: [place('a', 200, 200)] }); // prettier-ignore
    expect(found.filter((p) => p.startsWith('stop'))).toEqual([]);
  });
  it('finds what is missing, too small, hard to read or without a licence', () => {
    const scene = start((c) => {
      c.layers = c.layers.filter((l) => l.id !== 'credit');
      c.layers.find((l) => l.id === 'north')!.hidden = true;
      c.colors = { ink: '#dddddd', toilet: '#d6201f' };
      const area = c.layers.find((l) => l.id === 'area') as FrameLayer;
      Object.assign(
        area.layers.find((l) => l.id === 'area-names')!,
        { size: 6 },
      );
    });
    const found = check(scene, {
      places: [{ ...place('a', 200, 200), names: { mr: 'जागा' } }],
      unlicensed: ['Old survey'],
      unapproved: { mr: ['a'] },
    });
    for (const id of [
      'no-credit',
      'no-north',
      'no-sign',
      'names',
      'here-toilet',
      'small-area-names',
      'lacks-area-toilet-a',
      'source-Old survey',
    ])
      // prettier-ignore
      expect(found).toContain(`stop ${id}`);
    expect(found).toEqual(expect.arrayContaining(['advice unapproved-mr', 'advice hidden']));
  });
  it('asks for no map items on a sheet without a map', () =>
    expect(check(start((c) => (c.layers = [])))).toEqual([])); // prettier-ignore
});

it('asks for the ground of each map frame, and joins the answers', () => {
  const needs = mapNeeds(sampleScene().canvases[0]);
  expect(needs.length).toBe(2);
  expect(needs[0]).toHaveProperty('layers', expect.arrayContaining(['places']));
  const { credit, versionLine, types, words, station, ...rest } = makeData();
  const area = {
    ...rest,
    types: [{ code: 'stop', names: { en: 'Bus stop', mr: 'बस थांबा' } }],
    words: [],
    credits: ['A'],
    data_date: '2027-01-02',
  };
  const joined = joinMapData([area, { ...area, credits: ['A', 'B'] }]);
  expect(joined.places.length).toBe(rest.places.length);
  expect([joined.credit, joined.versionLine]).toEqual(['A. B', 'Draft. Data of 2 Jan 2027. Not for public use.']);
});
