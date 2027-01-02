// The languages of the world, from the Unicode language data, and what a project or canvas says about them.
// Every name on a map is kept per language: { en: 'Library', mr: 'ग्रंथालय' }. tools/languages.mjs makes the list.

import data from './languages.json' with { type: 'json' };

/** One text in several languages, by language code. */
export type Names = Record<string, string>;
export interface Language {
  /** Such as "mr", or "pa-Arab" for Punjabi in Arabic letters. */
  code: string;
  name: string;
  /** What its own speakers call it. Empty when the list does not know. */
  own: string;
  /** "latin", "deva", or the ISO 15924 code of another script. */
  script: string;
  /** The zero of its own numerals, if it has any. */
  zero: string;
  rtl: boolean;
}
export interface LanguageChoice {
  code: string;
  /** Share of the full text size. Without it, 1. */
  size?: number;
  /** A font family of its own, in place of the one for its script. */
  font?: string;
}
/** What a project decides, and what a canvas can decide differently. The first language is the main one. */
export interface LanguageSettings {
  list: LanguageChoice[];
  /** How many of them street names show. Without it, all. */
  streets?: number;
  /** Write numbers in each language's own numerals. */
  digits?: 'own';
}

const rtl = new Set(data.rtl);
export const LANGUAGES: Language[] = (data.languages as string[][]).map(([code, name, own, script, zero]) => ({
  code, name, own, script, zero, rtl: rtl.has(script),
})); // prettier-ignore
const byCode = new Map(LANGUAGES.map((l) => [l.code, l]));
/** What each script is called. */
export const SCRIPT_NAMES: Record<string, string> = data.scripts;
export const languageOf = (code: string): Language =>
  byCode.get(code) ?? { code, name: code, own: '', script: 'latin', zero: '', rtl: false };

/** Canvases made before languages could be chosen show these two, in one size. */
export const CLASSIC: LanguageSettings = { list: [{ code: 'en' }, { code: 'mr' }] };
/** What a new project starts with: the main language in full size, and two languages along streets. */
export const startLanguages = (codes: string[]): LanguageSettings => ({
  list: codes.map((code, i) => (i ? { code, size: 0.85 } : { code })),
  streets: 2,
});
/** Real names in these have been compared on screen and in print. A reader still has to look at any other one. */
export const TESTED = ['en', 'mr'];

/** Smallest text, in points. Most scripts need a little more than Latin letters (rules M11 and M46). */
export const SMALLEST = { latin: 8, other: 9 };
export const smallest = (script: string): number => (script === 'latin' ? SMALLEST.latin : SMALLEST.other);

/** A text in the first language of the list that has one. For lists and messages, not for drawing. */
export const firstName = (names: Names, order: string[] = []): string =>
  [...order, 'en', ...Object.keys(names)].map((code) => names[code]?.trim()).find(Boolean) ?? '';

/** Writes the digits of a text in the numerals of a language. */
export const ownDigits = (text: string, { zero }: Language): string =>
  zero ? text.replace(/[0-9]/g, (d) => String.fromCodePoint(zero.codePointAt(0)! + +d)) : text;

const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}\p{Script=Mandaic}\p{Script=Samaritan}\p{Script=Hanifi_Rohingya}]/u; // prettier-ignore
/** Whether a text starts from the right. Its first letter decides, as in the Unicode rules. */
export const startsRight = (text: string): boolean => RTL.test(text.match(/\p{L}/u)?.[0] ?? '');

/** Average width of a letter, where 1 is the text size. Measured with the Noto fonts on the names of languages. */
const WIDTH: [RegExp, number][] = [
  [/\p{Script=Devanagari}/u, 0.62],
  [/\p{Script=Arabic}/u, 0.47],
  [/\p{Script=Bengali}/u, 0.68],
  [/\p{Script=Gurmukhi}/u, 0.66],
  [/\p{Script=Gujarati}/u, 0.6],
  [/\p{Script=Oriya}/u, 0.72],
  [/\p{Script=Tamil}/u, 1.14],
  [/\p{Script=Telugu}/u, 0.72],
  [/\p{Script=Kannada}/u, 0.88],
  [/\p{Script=Malayalam}/u, 1.06],
  [/\p{Script=Ol_Chiki}|\p{Script=Meetei_Mayek}/u, 0.65],
  [/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u, 1],
];
/** A rough text width, the same on every computer, because the engine has no fonts to measure. */
export function textWidth(text: string, size: number): number {
  let width = 0;
  for (const c of text) {
    const code = c.codePointAt(0)!;
    if (code < 0x300 || (code >= 0x2000 && code < 0x2070)) width += /[il.,' ]/.test(c) ? 0.3 : 0.57;
    else width += /\p{M}/u.test(c) ? 0.12 : (WIDTH.find(([script]) => script.test(c))?.[1] ?? 0.66);
  }
  return width * size;
}

/** Space above and below the line that a font needs, where 1 is the text size. Nastaliq climbs along each word. */
export const reachOf = (font: string): { up: number; down: number } =>
  /nastaliq/i.test(font) ? { up: 1.6, down: 0.6 } : { up: 1, down: 0.15 };
