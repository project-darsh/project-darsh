// What the app says about languages. The list itself is the engine's.
import { FONT_FOR, FONTS, LANGUAGES, languageOf, SCRIPT_NAMES, type LanguageSettings, type Names } from '@darsh/engine';

export const languageName = (code: string): string => languageOf(code).name;
/** A font with the letters of the language, for lists and fields. The reader's computer may not have one. */
export function wordStyle(code: string): { fontFamily: string } | undefined {
  const { script } = languageOf(code);
  const font = FONT_FOR[code] ?? FONTS[script];
  return font && script !== 'latin' && script !== 'deva'
    ? { fontFamily: `'${font}', 'Nunito Sans', sans-serif` }
    : undefined;
}
export const PLACES = ['Main language', 'Second language', 'Third language'];
export const placeName = (i: number): string => PLACES[i] ?? `Language ${i + 1}`;

/** Words that show a script: what a few well-known languages call themselves, or a word from a sign. */
const SAMPLES: Record<string, string> = { latin: 'Library', deva: 'क्षेत्र ग्रंथालय', arab: 'کتب خانہ', cyrl: 'Библиотека' };
const USUAL: Record<string, string> = { beng: 'bn', guru: 'pa', hans: 'zh', jpan: 'ja' };
const sampleOf = (script: string): string => {
  const { own } = LANGUAGES.find((l) => l.script === script && (!USUAL[script] || l.code === USUAL[script]) && l.own) ?? { own: '' }; // prettier-ignore
  return SAMPLES[script] ?? own;
};
/** The scripts of the languages in the list, with those used most in Maharashtra first. */
export const SCRIPTS: Record<string, { name: string; sample: string }> = Object.fromEntries(
  ['deva', 'latin', 'arab', ...Object.keys(SCRIPT_NAMES).sort((a, b) => SCRIPT_NAMES[a].localeCompare(SCRIPT_NAMES[b]))]
    .filter((s) => LANGUAGES.some((l) => l.script === s))
    .map((s) => [s, { name: SCRIPT_NAMES[s] ?? s, sample: sampleOf(s) }]),
);

/** Finds languages by their English name, their own name or their code. Names that start with the text come first. */
export function findLanguages(search: string, not: string[] = []): typeof LANGUAGES {
  const text = search.trim().toLowerCase();
  const rank = (l: (typeof LANGUAGES)[number]) =>
    [l.code, l.name, l.own].some((v) => v.toLowerCase().startsWith(text)) ? 0 : 1;
  return LANGUAGES.filter(
    (l) => !not.includes(l.code) && [l.code, l.name, l.own].some((v) => v.toLowerCase().includes(text)),
  ).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export const moveLanguage = (s: LanguageSettings, i: number, by: number): LanguageSettings => {
  const list = [...s.list];
  const [moved] = list.splice(i, 1);
  list.splice(i + by, 0, moved);
  return tidy({ ...s, list });
};
/** The main language always has the full size. */
export const tidy = (s: LanguageSettings): LanguageSettings => ({
  ...s,
  list: s.list.map((c, i) => {
    const { size, ...rest } = c;
    if (!i) return rest;
    return size === undefined || size === 1 ? rest : { ...rest, size };
  }),
});

/** Names by language, from the list that the register sends. */
export const namesOf = (list: { language: string; text: string }[]): Names =>
  Object.fromEntries(list.map((n) => [n.language, n.text]));
