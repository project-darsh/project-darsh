import { fileURLToPath } from 'node:url';
import { FONT_FOR, FONTS } from '@darsh/engine';
import type { Fonts } from './pdf.ts';

const file = (name: string) => fileURLToPath(new URL(`../fonts/${name}.ttf`, import.meta.url));

/** Fixed-weight font files kept with the code, so that an old map prints the same years later. */
export const bundledFonts: Fonts = Object.fromEntries(
  [...new Set([...Object.values(FONTS), ...Object.values(FONT_FOR)])].map((family) => {
    const name = family.replaceAll(' ', '');
    return [family, { regular: file(`${name}-Regular`), bold: file(`${name}-Bold`) }];
  }),
);
