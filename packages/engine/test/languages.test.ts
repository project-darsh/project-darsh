import { describe, expect, it } from 'vitest';
import {
  areaMap,
  checkCanvas,
  draw,
  LANGUAGES,
  languageOf,
  ownDigits,
  sceneOf,
  STARTER_STYLES,
  startLanguages,
  startsRight,
  type LanguageSettings,
  type MapData,
  type NewCanvas,
  type Words,
} from '../src/index.ts';

const NAMES = { en: 'Library', mr: 'ग्रंथालय', hi: 'पुस्तकालय', ur: 'کتب خانہ' };
const data: MapData = {
  credit: 'Own survey', versionLine: 'Draft', buildings: [], parks: [], waterLines: [], waterAreas: [], metroLines: [],
  streets: [{ id: 's', lvl: 1, names: { en: 'Long Road', mr: 'लांब रस्ता', hi: 'लंबा मार्ग' }, pts: [[-2000, 200], [2000, 200]] }],
  places: [{ id: 'a', type: 'toilet', names: NAMES, x: 200, y: 100 }],
  unapproved: { hi: ['a', 'type-toilet'] },
}; // prettier-ignore
const types = [{ code: 'toilet', name: 'Toilets' }];
function make(languages?: LanguageSettings, more: Partial<NewCanvas> = {}, words?: Words) {
  const canvas = areaMap({
    w: 594, h: 841, bleed: 3, margin: 15, style: { id: 'light', ver: 1 }, cx: 0, cy: 0, scale: 2500, bearing: 0, title: 'Exit 1', types,
  }); // prettier-ignore
  const scene = sceneOf('Sign', { ...canvas, ...more }, { colors: {}, languages, words }, { styles: STARTER_STYLES, items: [] }); // prettier-ignore
  const drawing = draw(scene, 'canvas', data);
  return { ...drawing, checks: checkCanvas(scene, scene.canvases[0], data, drawing) };
}
const label = (svg: string) => svg.match(/<g data-label="a".*?<\/g>/)![0];
const texts = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]);
const list = (...codes: string[]): LanguageSettings => ({ list: codes.map((code) => ({ code })) });

describe('languages', () => {
  it('knows the languages of the world, with their script and direction', () => {
    expect(LANGUAGES.length).toBeGreaterThan(500);
    for (const code of [
      'as',
      'bn',
      'brx',
      'doi',
      'gu',
      'hi',
      'kn',
      'ks',
      'kok',
      'mai',
      'ml',
      'mni',
      'mr',
      'ne',
      'or',
      'pa',
      'sa',
      'sat',
      'sd',
      'ta',
      'te',
      'ur',
    ])
      // prettier-ignore
      expect(languageOf(code).name, code).not.toBe(code);
    expect(languageOf('ur')).toMatchObject({ script: 'arab', rtl: true, own: 'اردو' });
    expect(languageOf('pa-Arab').name).toBe('Punjabi (Arabic)');
    expect(ownDigits('10 min', languageOf('mr'))).toBe('१० min');
    expect([startsRight('کتب A'), startsRight('5 A کتب')]).toEqual([true, false]);
  });

  it('draws one, two, three or four languages in the chosen order', () => {
    expect(texts(label(make(list('mr', 'hi', 'en')).svg))).toEqual([NAMES.mr, NAMES.hi, NAMES.en]);
    expect(texts(label(make(list('hi')).svg))).toEqual([NAMES.hi]);
    expect(texts(label(make(list('hi', 'en', 'ur', 'mr')).svg)).length).toBe(4);
    // Without a choice, as before languages could be chosen.
    expect(texts(label(make().svg))).toEqual([NAMES.en, NAMES.mr]);
    expect(texts(label(make(list('en'), { languages: list('ur') }).svg))).toEqual([NAMES.ur]);
  });

  it('starts Urdu from the right, in its own font', () => {
    const urdu = label(make(list('en', 'ur')).svg);
    expect(urdu).toMatch(/direction="rtl" text-anchor="end">کتب/);
    expect(make(list('en', 'ur')).svg).toContain(
      "'Noto Sans','Noto Nastaliq Urdu',sans-serif".replaceAll("'", '&#39;'),
    );
    // A font that has letters of both languages must not draw the other one too.
    const two = make({ list: [{ code: 'en', font: 'Poppins' }, { code: 'mr' }] }).svg; // prettier-ignore
    expect(label(two)).toMatch(/font-family="&#39;Noto Sans Devanagari&#39;,[^>]*>ग्रंथालय/);
    expect(urdu).not.toMatch(/direction[^>]*>Library/);
  });

  it('makes other languages smaller, but never too small to read', () => {
    const { svg: small } = make({ list: [{ code: 'mr' }, { code: 'en', size: 0.5 }] });
    // The full size is 9 pt, which is 3.18 mm. English may not go below 8 pt.
    expect(label(small)).toMatch(/font-size="3.18"[^]*font-size="2.82">Library/);
  });

  it('shows fewer languages along streets when asked to', () => {
    const street = (s: LanguageSettings) => make(s).svg.match(/<textPath[^>]*>(.*?)<\/textPath>/)![1];
    expect(street(startLanguages(['mr', 'hi', 'en']))).not.toContain('Long');
    expect(street(list('mr', 'hi', 'en'))).toContain('Long Road');
  });

  it('takes a changed word from the canvas, then the project, then the register', () => {
    const project = { a: { mr: 'वाचनालय', en: 'Reading room' }, 'word-here': { mr: 'आपण येथे आहात' } };
    const { svg } = make(undefined, { words: { a: { mr: 'पुस्तकघर' } } }, project);
    expect(texts(label(svg))).toEqual(['Reading room', 'पुस्तकघर']);
    expect(svg).toContain('आपण येथे आहात');
  });

  it('writes a text layer in every language, and numbers in its own numerals', () => {
    const title = { id: 't', name: 'Title', kind: 'text', text: 'Exit', names: { en: 'Exit 1', ur: 'باہر' }, x: 50, y: 50, size: 20, align: 'right', locked: false, hidden: false } as const; // prettier-ignore
    const { svg } = make(list('en', 'ur'), { layers: [title] });
    expect(svg).toMatch(/text-anchor="end">Exit 1</);
    expect(svg).toMatch(/direction="rtl" text-anchor="start">باہر</);
    const key = make({ ...list('mr'), digits: 'own' }).svg;
    expect(key).toContain('५ मिनिटे चालत');
  });

  it('asks for the main language, and only mentions what others lack', () => {
    const ids = (s: LanguageSettings) => make(s).checks.map((c) => `${c.level} ${c.id}`);
    expect(ids(list('ta', 'en'))).toEqual(expect.arrayContaining(['stop lacks-area-toilet-a', 'stop lacks-word-word-here', 'advice untested-ta'])); // prettier-ignore
    const found = ids(list('en', 'hi'));
    expect(found).toEqual(expect.arrayContaining(['advice missing-hi', 'advice unapproved-hi']));
    expect(found.filter((id) => id.startsWith('stop lacks'))).toEqual([]);
    expect(ids(list('th'))).toContain('stop font-th');
  });
});
