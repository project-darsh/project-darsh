import { fileURLToPath } from 'node:url';
import type { Fonts } from './pdf.ts';

const file = (name: string) => fileURLToPath(new URL(`../fonts/${name}.ttf`, import.meta.url));

/** Fixed-weight font files kept with the code, so that an old map prints the same years later. */
export const bundledFonts: Fonts = {
  'Noto Sans': { regular: file('NotoSans-Regular'), bold: file('NotoSans-Bold') },
  'Noto Sans Devanagari': {
    regular: file('NotoSansDevanagari-Regular'),
    bold: file('NotoSansDevanagari-Bold'),
  },
};
