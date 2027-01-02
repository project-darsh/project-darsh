import { describe, expect, it } from 'vitest';
import { areaMap, checkStyle, fromThree, render, rulesFrom, startRules, STARTER_STYLES, toCmyk } from '../src/index.ts';
import type { FrameLayer, LocationLayer, Scene, StyleRules } from '../src/index.ts';
import { makeData, sampleScene } from '../src/sample/index.ts';
import cases from './checks.json' with { type: 'json' };

const failing = (rules: StyleRules) => checkStyle(rules).filter((c) => !c.ok).map((c) => c.id); // prettier-ignore

describe('making a style', () => {
  it('starts with two styles that pass every check', () => {
    for (const style of STARTER_STYLES) expect(failing(style)).toEqual([]);
  });

  // The server reads the same file, so that the two agree on what may be shared.
  for (const c of cases)
    it(`checks: ${c.name}`, () => {
      const rules = startRules(c.from);
      Object.assign(rules.colors, c.colors);
      for (const key of c.no_print) delete rules.print[key];
      expect(checkStyle(rules).filter((x) => !x.ok).map((x) => [x.id, x.colours])).toEqual(c.fails); // prettier-ignore
    });

  it('makes a readable style from any three colours', () => {
    const hex = (n: number) => `#${((n * 2654435761) % 0xffffff | 0).toString(16).replace('-', '').padStart(6, '0').slice(0, 6)}`; // prettier-ignore
    for (let n = 1; n < 400; n += 3) {
      const three = [hex(n), hex(n + 1), hex(n + 2)] as const;
      const colors = fromThree(...three, ['bench']);
      expect([...three, ...failing({ ...startRules(), colors })]).toEqual([...three, 'print']);
    }
  });

  it('turns a canvas into a style', () => {
    const scene = sampleScene();
    const canvas = scene.canvases[0];
    scene.project.colors = { parks: '#00ff00' };
    canvas.colors = { ground: '#eeeeee' };
    const rules = rulesFrom(scene, canvas);
    expect(rules.colors).toMatchObject({ parks: '#00ff00', ground: '#eeeeee' });
    expect(rules.print.ground).toBeUndefined();
    expect(rules.print.ink).toBeDefined();
  });

  it('mixes ink for a screen colour', () => {
    expect(toCmyk('#ffffff')).toEqual([0, 0, 0, 0]);
    expect(toCmyk('#000000')).toEqual([0, 0, 0, 100]);
    expect(toCmyk('#ff0000')).toEqual([0, 100, 100, 0]);
  });
});

describe('drawing with the rules of a style', () => {
  const draw = (rules: Partial<StyleRules>, change?: (s: Scene) => void, scale = 2500) => {
    const canvas = areaMap({
      w: 420, h: 594, bleed: 3, margin: 15, style: { id: 'x', ver: 1 }, cx: 0, cy: 0, scale, bearing: 0, title: 'Exit 1',
      types: [{ code: 'hospital', name: 'Hospitals' }],
    }); // prettier-ignore
    const scene: Scene = {
      ...sampleScene(),
      styles: [{ ...startRules(), ...rules, id: 'x', name: 'X', ver: 1, shared: true }],
      canvases: [{ id: 'c', name: 'C', ...canvas }],
    };
    change?.(scene);
    return render(scene, 'c', makeData());
  };
  const item = sampleScene().packs[0].items[1];

  it('uses the symbol of the style, tinted but with white kept', () => {
    const svg = draw({ symbols: { hospital: { item: item.id } } });
    expect(svg).toContain(`fill="${startRules().colors.hospital}"`);
    expect(svg).toContain('<path d="M10.6 10h2.8v8h-2.8z');
    expect(svg).toContain('fill="#ffffff"/>');
    const plain = draw({ symbols: { hospital: { item: item.id } } }, (s) => {
      const frame = s.canvases[0].layers.find((l) => l.kind === 'frame') as FrameLayer;
      (frame.layers[0] as LocationLayer).symbol = 'plain';
    });
    expect(plain).not.toContain('M10.6 10h2.8v8h-2.8z');
  });
  it('leaves out what is too small at the map scale', () => {
    const buildings = /inkscape:label="Buildings"[^>]*><path/;
    expect(draw({ visible: { buildings: 5000 } })).toMatch(buildings);
    expect(draw({ visible: { buildings: 5000 } }, undefined, 10000)).not.toMatch(buildings);
  });
  it('takes the font of a language before that of the style', () => {
    expect(draw({ fonts: { latin: 'Hind' } })).toContain("'Hind','Noto Sans Devanagari'".replaceAll("'", '&#39;'));
    const own = draw(
      { fonts: { latin: 'Hind' } },
      (s) => (s.project.languages = { list: [{ code: 'en', font: 'Mukta' }, { code: 'mr' }] }),
    );
    expect(own).toContain('Mukta');
    expect(own).not.toContain('Hind');
  });
  it('draws street edges and a dashed walk range', () => {
    expect(draw({ walk: 'circle' })).toContain('stroke-dasharray="2 1.5"');
    const edged = draw({ streets: { edge: 0.3, widths: [1, 1, 1, 1] } });
    expect(edged.match(/<path/g)!.length).toBeGreaterThan(draw({}).match(/<path/g)!.length);
  });
});
