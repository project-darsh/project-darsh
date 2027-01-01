import zlib from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeData, sampleScene } from '@darsh/engine/sample';
import { printCanvas, type PrintFiles } from '../src/index.ts';

const MM = 72 / 25.4;
const raw = (pdf: Buffer) => pdf.toString('latin1');
/** The page's drawing instructions. */
const content = (pdf: Buffer) => {
  const text = raw(pdf);
  const id = text.match(/\/Contents (\d+) 0 R/)![1];
  const from = text.indexOf('stream\n', text.indexOf(`\n${id} 0 obj\n`)) + 7;
  return zlib.inflateSync(pdf.subarray(from, text.indexOf('\nendstream', from))).toString('latin1');
};
const box = (pdf: Buffer, name: string) =>
  raw(pdf)
    .match(new RegExp(`/${name}\\[([^\\]]+)\\]`))![1]
    .split(' ')
    .map((v) => +v / MM);
const layers = (pdf: Buffer) =>
  [...raw(pdf).matchAll(/\/Type\/OCG\/Name<FEFF([0-9A-F]*)>/g)].map((m) =>
    m[1].replace(/.{4}/g, (h) => String.fromCharCode(parseInt(h, 16))),
  );

describe('print files', () => {
  let out: PrintFiles;
  beforeAll(async () => {
    out = await printCanvas(sampleScene(), 'a', makeData());
  });

  it('has the true size, with 3 mm of bleed on each side', () => {
    const [left, bottom, right, top] = box(out.pdf, 'TrimBox');
    expect([left, bottom, right - left, top - bottom].map((v) => +v.toFixed(2))).toEqual([3, 3, 420, 594]);
    expect(box(out.pdf, 'MediaBox').map((v) => +v.toFixed(2))).toEqual([0, 0, 426, 600]);
  });

  it('uses CMYK colours only', () => {
    const page = content(out.pdf);
    expect(page).toMatch(/ k$/m);
    expect(page).not.toMatch(/ (rg|RG|g|G|sc|SC|scn|SCN|cs|CS)$/m);
    expect(raw(out.pdf)).not.toContain('/DeviceRGB');
  });

  it('keeps the layer names', () => {
    expect(layers(out.pdf)).toEqual(expect.arrayContaining(['Area map', 'Bus stops', 'Street names', 'You are here']));
    expect(out.svg).toContain('inkscape:label="Bus stops"');
  });

  it('embeds the fonts', () => {
    expect(raw(out.pdf).match(/\/FontFile2 /g)!.length).toBeGreaterThanOrEqual(4);
  });

  it('gives the same file on a repeat run', async () => {
    expect((await printCanvas(sampleScene(), 'a', makeData())).pdf.equals(out.pdf)).toBe(true);
  });

  it('warns when a changed colour has no CMYK value', async () => {
    const scene = sampleScene();
    scene.canvases[0].colors.parks = '#00ff00';
    const { warnings } = await printCanvas(scene, 'a', makeData());
    expect(warnings.join()).toContain('#00ff00 has no CMYK value');
    expect(out.warnings.join()).not.toContain('#00ff00');
  });
});
