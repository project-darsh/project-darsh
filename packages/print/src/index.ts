import { render, styleOf, type MapData, type Scene } from '@darsh/engine';
import { bundledFonts } from './fonts.ts';
import { toPdf, type Fonts } from './pdf.ts';

export { bundledFonts, toPdf };
export type { Fonts };

/** More ink than this can smear or stay wet on coated paper. */
const MAX_INK = 300;

export interface PrintFiles {
  /** For printing: CMYK, true size with bleed, live text. */
  pdf: Buffer;
  /** For editing in Illustrator, after running make-layers.jsx. */
  svg: string;
  warnings: string[];
}

export async function printCanvas(
  scene: Scene,
  canvasId: string,
  data: MapData,
  options: { fonts?: Fonts; outlines?: boolean; draft?: string } = {},
): Promise<PrintFiles> {
  const { draft } = options;
  const svg = '<?xml version="1.0" encoding="UTF-8"?>\n' + render(scene, canvasId, data, { bleed: true, draft });
  const canvas = scene.canvases.find((c) => c.id === canvasId)!;
  const { print } = styleOf(scene, canvas);
  const { pdf, warnings } = await toPdf(render(scene, canvasId, data, { bleed: true, print: true, draft }), {
    bleed: canvas.bleed,
    title: canvas.name,
    print,
    fonts: options.fonts ?? bundledFonts,
    outlines: options.outlines,
  });
  const heavy = Object.entries(print)
    .filter(([, ink]) => ink.reduce((a, b) => a + b) > MAX_INK)
    .map(([name]) => `The colour "${name}" uses more than ${MAX_INK}% ink.`);
  return { pdf, svg, warnings: [...heavy, ...warnings] };
}
