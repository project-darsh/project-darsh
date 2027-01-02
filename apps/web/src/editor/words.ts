// Names and words that someone changed: on one canvas, in the whole project, or proposed for everyone.
import { typeKey, wordKey, type MapData, type Names, type Words } from '@darsh/engine';
import type { Doc } from './store';

export type WordScope = 'canvas' | 'project' | 'everyone';

/** The permanent ID of a street, without the number of the piece that carries the name. */
export const recordId = (id: string): string => id.match(/^[A-Z]{3}-[A-Z]-\d+/)?.[0] ?? id;

/** What the register says. */
export function registerNames(data: MapData, key: string): Names {
  const found = data.places.find((p) => p.id === key) ?? data.streets.find((s) => s.id === key);
  if (found) return found.names;
  const shared = [...Object.entries(data.types ?? {}).map(([c, n]) => [typeKey(c), n] as const),
    ...Object.entries(data.words ?? {}).map(([c, n]) => [wordKey(c), n] as const)]; // prettier-ignore
  return shared.find(([k]) => k === key)?.[1] ?? {};
}

const text = (names: Names) => JSON.stringify(Object.entries(names).sort());
/** A street is many pieces in a GIS file, and a changed name belongs to all of them. */
export function wordKeys(data: MapData, key: string): string[] {
  const street = data.streets.find((s) => s.id === key);
  if (!street) return [key];
  const names = text(street.names);
  return [...new Set(data.streets.filter((s) => text(s.names) === names).map((s) => s.id))];
}

function put(words: Words, key: string, code: string, value: string | undefined) {
  const names = { ...words[key] };
  delete names[code];
  if (value !== undefined) names[code] = value;
  delete words[key];
  if (Object.keys(names).length) words[key] = names;
}
/** A wider change only shows when nothing closer hides it. An empty text goes back to what the register says. */
export function setWord(doc: Doc, keys: string[], code: string, value: string, scope: 'canvas' | 'project'): void {
  const own = (doc.scene.words ??= {});
  for (const key of keys) {
    put(own, key, code, scope === 'canvas' && value ? value : undefined);
    if (scope === 'project' || !value) put(doc.projectWords, key, code, value || undefined);
  }
  if (!Object.keys(own).length) delete doc.scene.words;
}
/** Goes back one level: from the canvas to the project, and from there to the register. */
export function resetWord(doc: Doc, keys: string[], code: string): void {
  const own = doc.scene.words ?? {};
  const here = keys.some((key) => own[key]?.[code] !== undefined);
  for (const key of keys) put(here ? own : doc.projectWords, key, code, undefined);
  if (!Object.keys(own).length) delete doc.scene.words;
}
export const wordSource = (doc: Doc, key: string, code: string): 'canvas' | 'project' | 'register' =>
  doc.scene.words?.[key]?.[code] !== undefined
    ? 'canvas'
    : doc.projectWords[key]?.[code] !== undefined
      ? 'project'
      : 'register';

/** Only what differs, so that two people can each change something. null goes back to the register. */
export function wordChanges(now: Words, before: Words): Record<string, Record<string, string | null>> {
  const out: Record<string, Record<string, string | null>> = {};
  for (const key of new Set([...Object.keys(now), ...Object.keys(before)]))
    for (const code of new Set([...Object.keys(now[key] ?? {}), ...Object.keys(before[key] ?? {})]))
      if (now[key]?.[code] !== before[key]?.[code]) (out[key] ??= {})[code] = now[key]?.[code] ?? null;
  return out;
}
