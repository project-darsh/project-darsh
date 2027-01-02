// Reads a finished PDF back, and says what a printer would refuse. It trusts nothing that the export says about itself.
import zlib from 'node:zlib';

const MM = 72 / 25.4;
/** How far a length may be off, in millimetres. */
const SLACK = 0.1;
const FONT = /\/Type\/Font\/Subtype\/CIDFontType2/g;

/** The drawing instructions of the page and of the groups on it. */
function drawings(pdf: Buffer): string {
  const text = pdf.toString('latin1');
  const page = text.match(/\/Contents (\d+) 0 R/)?.[1];
  let out = '';
  for (const m of text.matchAll(/\n(\d+) 0 obj\n<<([^\n]*)\/Filter\/FlateDecode\/Length (\d+)>>\nstream\n/g)) {
    if (m[1] !== page && !m[2].includes('/Subtype/Form')) continue;
    const from = m.index + m[0].length;
    out += zlib.inflateSync(pdf.subarray(from, from + +m[3])).toString('latin1') + '\n';
  }
  return out;
}
const box = (text: string, name: string) =>
  (text.match(new RegExp(`/${name}\\[([^\\]]+)\\]`))?.[1] ?? '0 0 0 0').split(' ').map((v) => +v / MM);

/** The layer names, from top to bottom as they were drawn. */
export const layersIn = (pdf: Buffer): string[] =>
  [...pdf.toString('latin1').matchAll(/\/Type\/OCG\/Name<FEFF([0-9A-F]*)>/g)].map((m) =>
    m[1].replace(/.{4}/g, (h) => String.fromCharCode(parseInt(h, 16))),
  );

export interface Expected {
  w: number;
  h: number;
  bleed: number;
  layers: string[];
}

/** An empty list means that the file is as it should be. */
export function inspectPdf(pdf: Buffer, want: Expected): string[] {
  const text = pdf.toString('latin1');
  const found: string[] = [];
  const [left, bottom, right, top] = box(text, 'TrimBox');
  const media = box(text, 'MediaBox');
  const near = (a: number, b: number) => Math.abs(a - b) < SLACK;
  if (!near(right - left, want.w) || !near(top - bottom, want.h))
    found.push(`The sheet is ${(right - left).toFixed(1)} × ${(top - bottom).toFixed(1)} mm, not ${want.w} × ${want.h} mm.`); // prettier-ignore
  if (![left, bottom, media[2] - right, media[3] - top].every((v) => near(v, want.bleed)))
    found.push(`The bleed is not ${want.bleed} mm on every side.`);
  const page = drawings(pdf);
  if (!/ [kK]$/m.test(page)) found.push('The page has no print colours.');
  if (/ (rg|RG|g|G|sc|SC|scn|SCN|cs|CS)$/m.test(page) || /\/DeviceRGB|\/ICCBased|\/CalRGB/.test(text))
    found.push('Some colours are not CMYK.');
  const fonts = text.match(FONT)?.length ?? 0;
  const inside = text.match(/\/FontFile2 \d+ 0 R/g)?.length ?? 0;
  if (fonts !== inside) found.push('A font is not inside the file.');
  const there = new Set(layersIn(pdf));
  const lost = want.layers.filter((l) => !there.has(l));
  if (lost.length) found.push(`These layers are missing from the file: ${lost.join(', ')}.`);
  return found;
}
