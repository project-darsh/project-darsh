// The spreadsheet of translations: written for Excel, LibreOffice and Google Sheets, and read back from them.
import type { WordRow } from './api';
import { languageName } from './languages';

export const KINDS: Record<WordRow['kind'], string> = {
  word: 'Words of the sign', type: 'Location types', place: 'Places', street: 'Streets', text: 'Typed on a canvas',
}; // prettier-ignore

/** What a project shows now. */
export const nowOf = (row: WordRow, code: string): string => row.changed[code] ?? row.names[code] ?? '';

/** A cell that starts like a formula gets an apostrophe, or a spreadsheet program would run it. */
const cell = (text: string) => `"${(/^[=+\-@\t]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
const plain = (text: string) => text.trim().replace(/^'(?=[=+\-@])/, '').replace(/\s+/g, ' '); // prettier-ignore

export function toCsv(rows: WordRow[], codes: string[]): string {
  const head = ['ID', 'What', 'Name', ...codes.map((c) => `${languageName(c)} (${c})`)];
  const lines = rows
    .filter((r) => r.kind !== 'text')
    .map((r) => [r.keys[0], KINDS[r.kind], r.label, ...codes.map((c) => nowOf(r, c))]);
  // The mark at the start tells Excel that the letters are Unicode.
  return '\ufeff' + [head, ...lines].map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Splits a file into cells. Programs in other countries write semicolons or tabs in place of commas. */
export function readCells(text: string): string[][] {
  text = text.replace(/^\ufeff/, '');
  const first = text.slice(0, text.search(/[\r\n]|$/));
  const between = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [[]];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') value += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === between || c === '\n') {
      rows.at(-1)!.push(value);
      value = '';
      if (c === '\n') rows.push([]);
    } else if (c !== '\r') value += c;
  }
  rows.at(-1)!.push(value);
  return rows.filter((r) => r.some((v) => v.trim()));
}

export interface WordChange {
  row: WordRow;
  code: string;
  before: string;
  text: string;
}
/** What a filled-in file would change. An empty cell says nothing, so it takes no name away. */
export function readCsv(text: string, rows: WordRow[], codes: string[]): { changes: WordChange[]; unknown: number } {
  const [head = [], ...lines] = readCells(text);
  const columns = head.map((h) => h.match(/\(([a-zA-Z-]+)\)\s*$/)?.[1] ?? '').map((c) => (codes.includes(c) ? c : ''));
  const id = head.findIndex((h) => h.trim().toLowerCase() === 'id');
  if (id < 0 || !columns.some(Boolean))
    throw new Error('This file is not a list of translations from this project. Download the list, and fill in that file.'); // prettier-ignore
  const byKey = new Map(rows.filter((r) => r.kind !== 'text').flatMap((r) => r.keys.map((k) => [k, r] as const)));
  const changes: WordChange[] = [];
  let unknown = 0;
  for (const line of lines) {
    const row = byKey.get((line[id] ?? '').trim());
    if (!row) {
      unknown++;
      continue;
    }
    columns.forEach((code, i) => {
      const text = code ? plain(line[i] ?? '').slice(0, 200) : '';
      const before = code ? nowOf(row, code) : '';
      if (text && text !== before) changes.push({ row, code, before, text });
    });
  }
  return { changes, unknown };
}
