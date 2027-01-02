import { expect, it } from 'vitest';
import type { WordRow } from './api';
import { readCells, readCsv, toCsv } from './csv';

const row = (key: string, names: Record<string, string>, extra: Partial<WordRow> = {}): WordRow => ({
  kind: 'place', keys: [key], label: names.en ?? key, note: '', names, unapproved: [], changed: {}, waiting: {}, canvases: [], ...extra,
}); // prettier-ignore
const rows = [
  row('TST-P-00001', { en: 'Library, "old"', mr: 'ग्रंथालय' }, { changed: { mr: 'वाचनालय' } }),
  row('TST-P-00002', { en: '=1+1' }),
  row('TST-M-00001/note', { en: 'Exit' }, { kind: 'text' }),
];

it('a spreadsheet that comes back unchanged changes nothing', () => {
  const file = toCsv(rows, ['mr', 'en', 'ur']);
  expect(file).toContain(`"'=1+1"`);
  expect(file).not.toContain('Exit');
  expect(readCsv(file, rows, ['mr', 'en', 'ur'])).toEqual({ changes: [], unknown: 0 });
});

it('lists what was filled in, whatever program wrote the file', () => {
  const file = 'ID;Name;Urdu (ur);Marathi (mr);Tamil (ta)\nTST-P-00001;x;کتب خانہ;;நூலகம்\nTST-P-00009;;x;;\n\n';
  const { changes, unknown } = readCsv(file, rows, ['mr', 'ur']);
  expect(unknown).toBe(1);
  expect(changes.map((c) => [c.row.keys[0], c.code, c.before, c.text])).toEqual([
    ['TST-P-00001', 'ur', '', 'کتب خانہ'],
  ]);
  expect(readCells('a\t"b\n""c"""\r\n')).toEqual([['a', 'b\n"c"']]);
  expect(() => readCsv('a,b\n1,2', rows, ['mr'])).toThrow('not a list of translations');
});
