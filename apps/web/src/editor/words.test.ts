import { expect, it } from 'vitest';
import { blankCanvas, type MapData } from '@darsh/engine';
import { moveLanguage } from '../languages';
import type { Doc } from './store';
import { recordId, resetWord, setWord, wordChanges, wordKeys, wordSource } from './words';

const doc = (): Doc => ({
  name: 'C',
  scene: blankCanvas({ w: 99, h: 99, bleed: 0, margin: 0, style: { id: 'light', ver: 1 }, cx: 0, cy: 0, scale: 1, bearing: 0, title: '', types: [] }),
  projectColors: {},
  projectLanguages: null,
  projectWords: {},
}); // prettier-ignore

it('a wider name replaces the closer one, and reset goes back one level at a time', () => {
  const d = doc();
  setWord(d, ['a', 'b'], 'hi', 'one', 'canvas');
  expect([d.scene.words, wordSource(d, 'b', 'hi')]).toEqual([{ a: { hi: 'one' }, b: { hi: 'one' } }, 'canvas']);
  setWord(d, ['a', 'b'], 'hi', 'two', 'project');
  expect([d.scene.words, wordSource(d, 'a', 'hi')]).toEqual([undefined, 'project']);
  setWord(d, ['a'], 'hi', 'three', 'canvas');
  resetWord(d, ['a'], 'hi');
  expect(d.projectWords.a).toEqual({ hi: 'two' });
  resetWord(d, ['a'], 'hi');
  expect(d.projectWords).toEqual({ b: { hi: 'two' } });
});

it('sends only the names that differ', () => {
  expect(wordChanges({ a: { mr: '1', hi: '2' } }, { a: { mr: '1' }, b: { ur: '3' } })).toEqual({ a: { hi: '2' }, b: { ur: null } }); // prettier-ignore
});

it('finds every piece of a street', () => {
  const streets = [['s1', 'Long'], ['s2', 'Short'], ['s3', 'Long']].map(([id, en]) => ({ id, lvl: 1, names: { en }, pts: [] })); // prettier-ignore
  expect(wordKeys({ streets, places: [] } as unknown as MapData, 's1')).toEqual(['s1', 's3']);
  expect([recordId('TST-F-00001-2'), recordId('TST-P-123456'), recordId('word-here')]).toEqual(['TST-F-00001', 'TST-P-123456', 'word-here']); // prettier-ignore
});

it('the language at the top is always in full size', () => {
  const list = [{ code: 'mr' }, { code: 'ur', size: 0.85 }];
  expect(moveLanguage({ list }, 1, -1).list).toEqual([{ code: 'ur' }, { code: 'mr' }]);
});
