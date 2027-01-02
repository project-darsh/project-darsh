import { describe, expect, it } from 'vitest';
import {
  checkCanvas,
  draw,
  fromTemplate,
  mapNeeds,
  sceneOf,
  STARTER_STYLES,
  TEMPLATES,
  type DirectionLayer,
  type Template,
} from '../src/index.ts';
import { makeData } from '../src/sample/index.ts';

const data = makeData();
const make = (t: Template, style: string, languages: string[]) => {
  const canvas = fromTemplate(t, {
    w: t.w, h: t.h, bleed: 3, margin: 15, style: { id: style, ver: 1 }, cx: data.station![0], cy: data.station![1], scale: 2500, bearing: 0,
    title: t.name, types: ['metro', 'stop', 'toilet'].map((code) => ({ code, name: code })), languages,
  }); // prettier-ignore
  const list = languages.map((code, i) => (i ? { code, size: 0.85 } : { code }));
  return sceneOf(t.name, canvas, { colors: {}, languages: { list }, words: {} }, { styles: STARTER_STYLES, items: [] });
};
const look = (scene: ReturnType<typeof make>) => {
  const canvas = scene.canvases[0];
  return checkCanvas(scene, canvas, data, draw(scene, canvas.id, data));
};

describe.each(TEMPLATES)('$code $name', (t) => {
  it.each(['light', 'dark'])('passes the checks in %s, apart from what has to be filled in', (style) => {
    const rest = look(make(t, style, ['mr', 'en'])).filter(({ id }) => id !== 'no-sign' && !id.startsWith('sample-'));
    expect(rest.filter((p) => p.level === 'stop').map((p) => p.text)).toEqual([]);
    expect(rest.filter((p) => /^(far|tight)-/.test(p.id)).map((p) => p.text)).toEqual([]);
  });
  it('says something in a language without sample words', () => {
    const problems = look(make(t, 'light', ['ur', 'en'])).filter((p) => /^(lacks|tight)/.test(p.id) && !p.name);
    // Types and the fixed words come from the register, which has no Urdu here.
    expect(problems.filter((p) => !/word-(word|type)-/.test(p.id)).map((p) => p.text)).toEqual([]);
  });
});

it('blocks publishing until the sample words are replaced, and names places as the register does', () => {
  const scene = make(
    TEMPLATES.find((t) => t.code === 'T5')!,
    'light',
    ['mr', 'en'],
  );
  const list = scene.canvases[0].layers[0] as DirectionLayer;
  expect(look(scene).map((p) => p.text)).toContain('“Directions” still has 3 lines with sample words.');
  list.rows = [{ id: 'a', arrow: 'left', place: 'TST-P-00001', minutes: 5 }, { id: 'b', badge: '3', names: { mr: 'नाव', en: 'x'.repeat(90) } }]; // prettier-ignore
  expect(mapNeeds(scene.canvases[0])).toEqual([{ ids: ['TST-P-00001'] }]);
  const { svg, tight } = draw(scene, scene.canvases[0].id, { ...data, named: { 'TST-P-00001': { en: 'Library', mr: 'ग्रंथालय' } } }); // prettier-ignore
  expect(svg).toContain('Library');
  expect(svg).toContain('5 minutes’ walk');
  expect(tight.map((t) => t.row)).toEqual(['b']);
  expect(look(scene).some((p) => p.id.startsWith('sample-'))).toBe(false);
});

it('asks for the licence of a symbol in a direction list', () => {
  const scene = make(
    TEMPLATES.find((t) => t.code === 'T5')!,
    'light',
    ['mr', 'en'],
  );
  (scene.canvases[0].layers[0] as DirectionLayer).rows[0].symbol = 'i1';
  const item = { id: 'i1', name: 'Library', vb: [0, 0, 10, 10] as [number, number, number, number], svg: '<path d="M0 0h10v10z"/>', licence: '' }; // prettier-ignore
  scene.packs = [{ id: 'p', name: 'Icons', licence: '', items: [item] }];
  expect(look(scene).map((p) => p.id)).toContain('licence-i1');
});
