import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { contrast, project, render, unproject, type FrameLayer } from '../src/index.ts';
import { makeData, sampleScene } from '../src/sample/index.ts';
import golden from './golden.json' with { type: 'json' };

const MODES = { edit: { edit: true }, bleed: { bleed: true }, print: { bleed: true, print: true } };
const area = () => sampleScene().canvases[0].layers.find((l) => l.kind === 'frame') as FrameLayer;

describe('render', () => {
  // golden.json holds the output of the engine that passed the map editor and print tests of 31 December 2026.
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
    data.places[1].en = '<script>alert("x")</script>';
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
