// Puts one canvas together with what the library and its project give it. The server sends these parts in the same
// form to the editor and to the print export.

import { FONTS, STARTER_STYLES } from './styles.ts';
import type { NewCanvas } from './start.ts';
import type { LanguageSettings } from './languages.ts';
import type { Colours, PackItem, Scene, Style, StyleRules, Words } from './types.ts';

/** A style version as the server sends it. */
export interface StyleAnswer {
  id: string;
  number: number;
  name: string;
  shared: boolean;
  rules: unknown;
}
/** A pack item as the server sends it. */
export interface ItemAnswer {
  id: string;
  name: string;
  vb: number[];
  svg: string;
  one_colour: boolean;
  png: boolean;
}
export const styleFrom = (v: StyleAnswer): Style => ({
  ...(v.rules as StyleRules),
  id: v.id,
  ver: v.number,
  name: v.name,
  shared: v.shared,
});
export const itemFrom = (i: ItemAnswer, licence: string): PackItem => ({
  id: i.id,
  name: i.name,
  vb: i.vb as PackItem['vb'],
  svg: i.svg,
  own: !i.one_colour,
  png: i.png,
  licence,
});

/** What the canvases of a project share. */
export interface ProjectLook {
  colors: Colours;
  languages?: LanguageSettings | null;
  words?: Words;
}
/** The engine wants a whole project. Darsh only ever draws one canvas of it at a time. */
export const sceneOf = (
  name: string,
  canvas: NewCanvas,
  look: ProjectLook,
  parts: { styles: Style[]; items: PackItem[] },
  id = 'canvas',
): Scene => ({
  format: 1,
  project: { name: '', colors: look.colors, languages: look.languages ?? undefined, words: look.words },
  fonts: FONTS,
  styles: parts.styles.length ? parts.styles : STARTER_STYLES,
  packs: [{ id: 'library', name: 'Library', licence: '', items: parts.items }],
  canvases: [{ id, name, ...canvas }],
});
