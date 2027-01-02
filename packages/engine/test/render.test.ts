import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { areaMap, contrast, FONTS, project, recolourBase, render, STARTER_STYLES, unproject } from '../src/index.ts';
import type { FrameLayer, MapData, Scene } from '../src/index.ts';
import { makeData, sampleScene } from '../src/sample/index.ts';
import golden from './golden.json' with { type: 'json' };

const MODES = { edit: { edit: true }, bleed: { bleed: true }, print: { bleed: true, print: true } };
const area = () => sampleScene().canvases[0].layers.find((l) => l.kind === 'frame') as FrameLayer;

describe('render', () => {
  // golden.json holds the output of the engine of 2 January 2027, which places main roads before smaller names.
  // A change here means every map looks different, so update it only on purpose.
  for (const [name, hash] of Object.entries(golden)) {
    it(`draws the tested sheet: ${name}`, () => {
      const [canvas, mode, version] = name.split(' ');
      const svg = render(sampleScene(), canvas, makeData(+version.slice(1)), MODES[mode as keyof typeof MODES]);
      expect(createHash('sha256').update(svg).digest('hex')).toBe(hash);
    });
  }

  it('keeps a label moved by hand in place when new data arrives', () => {
    const scene = sampleScene();
    scene.canvases[0].adjust = { 'a-hospital': { h1: { dx: 7, dy: -4 } } };
    const label = (version: number) => render(scene, 'a', makeData(version)).match(/<g data-label="h1".*?<\/g>/)![0];
    expect(label(1)).toContain('translate(7 -4)');
    expect(label(2)).toBe(label(1));
  });

  it('escapes names, so that data cannot add markup', () => {
    const data = makeData();
    data.places[1].names.en = '<script>alert("x")</script>';
    expect(render(sampleScene(), 'a', data)).not.toContain('<script');
  });

  it('says when a canvas does not exist', () => {
    expect(() => render(sampleScene(), 'zz', makeData())).toThrow('no canvas zz');
  });
});

describe('geometry and colour', () => {
  it('turns the map so that the facing direction is up', () => {
    const frame = { ...area(), bearing: 90 };
    const [x, y] = project(frame)(frame.cx + 100, frame.cy);
    expect(x).toBeCloseTo(frame.x + frame.w / 2);
    expect(y).toBeCloseTo(frame.y + frame.h / 2 - 40);
  });
  it('converts sheet positions back to the map', () => {
    const [x, y] = unproject(area())(...project(area())(123, -45));
    expect(x).toBeCloseTo(123);
    expect(y).toBeCloseTo(-45);
  });
  it('measures contrast', () => expect(contrast('#000000', '#ffffff')).toBeCloseTo(21));
});

describe('starting a canvas', () => {
  const start = (w: number, h: number) =>
    areaMap({
      w, h, bleed: 3, margin: 15, style: { id: 'light', ver: 1 }, cx: 380000, cy: 2050000, scale: 2500, bearing: 20,
      title: 'Exit 1', types: [{ code: 'metro', name: 'Metro' }, { code: 'bench', name: 'Benches' }],
    }); // prettier-ignore
  const draw = (canvas: ReturnType<typeof start>, data: Partial<MapData>) => {
    const scene: Scene = {
      format: 1, project: { name: '', colors: {} }, fonts: FONTS, styles: STARTER_STYLES, packs: [],
      canvases: [{ id: 'c', name: 'C', ...canvas }],
    }; // prettier-ignore
    const none = { streets: [], buildings: [], parks: [], waterLines: [], waterAreas: [], metroLines: [], places: [] };
    return render(scene, 'c', { credit: '', versionLine: '', ...none, ...data });
  };

  for (const [w, h] of [
    [594, 841],
    [841, 594],
    [297, 420],
    [1200, 300],
    [100, 150],
  ])
    // prettier-ignore
    it(`fits everything on a sheet of ${w} by ${h} mm`, () => {
      for (const l of start(w, h).layers) {
        if (l.kind === 'frame') expect([l.w > 20, l.h > 20, l.x + l.w <= w, l.y + l.h <= h]).toEqual(Array(4).fill(true));
        else if ('x' in l) expect([l.x! >= 0, l.y! >= 0, l.x! < w, l.y! < h]).toEqual(Array(4).fill(true));
      }
    });

  it('draws a street, a park and a name that only have corners outside the frame', () => {
    const at = (x: number, y: number): [number, number] => [380000 + x, 2050000 + y];
    const svg = draw(start(594, 841), {
      streets: [{ id: 's1', lvl: 1, names: { en: 'Long Road', mr: 'लांब रस्ता' }, pts: [at(-9000, 10), at(9000, 10)] }],
      parks: [{ id: 'p1', rings: [[at(-9000, -9000), at(9000, -9000), at(9000, 9000), at(-9000, 9000)]] }],
      buildings: [[at(5000, 5000), at(5010, 5000), at(5010, 5010)]],
    });
    expect(svg).toContain('data-id="s1" d=');
    expect(svg).toContain('Long Road');
    expect(svg).toContain('data-id="p1"');
    expect(svg).toMatch(/inkscape:label="Buildings"><path d=""/);
  });

  it('draws a type that has no symbol of its own yet', () => {
    const svg = draw(start(594, 841), {
      places: [{ id: 'x1', type: 'bench', names: { en: 'Bench', mr: 'बाक' }, x: 380000, y: 2050000 }],
    });
    expect(svg).toMatch(new RegExp(`data-id="x1"><path [^>]*fill="${STARTER_STYLES[0].colors.accent}"`));
  });

  it('keeps street names readable whatever ground colour is chosen', () => {
    for (const ground of ['#f4f1e8', '#143357', '#808080', '#ffcc00', '#000000', '#ffffff', '#c2410c']) {
      const c = recolourBase(ground);
      expect(Object.values(c).every((v) => /^#[0-9a-f]{6}$/.test(v))).toBe(true);
      expect(contrast(c.streetnames, c.halo)).toBeGreaterThan(4.5);
      expect(contrast(c.ink, c.paper)).toBeGreaterThan(4.5);
    }
  });
});
