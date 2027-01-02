import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeData, sampleScene } from '@darsh/engine/sample';
import type { Job } from '../src/export.ts';
import { printCanvas, type PrintFiles } from '../src/index.ts';
import { inspectPdf, layersIn } from '../src/inspect.ts';

const sheet = { w: 420, h: 594, bleed: 3, layers: ['Area map', 'Bus stops', 'Street names', 'You are here'] };

describe('print files', () => {
  let out: PrintFiles;
  beforeAll(async () => {
    out = await printCanvas(sampleScene(), 'a', makeData());
  });

  it('has the true size, CMYK colours, its fonts and its layers', () => {
    expect(inspectPdf(out.pdf, sheet)).toEqual([]);
    expect(layersIn(out.pdf)).toEqual(expect.arrayContaining(sheet.layers));
    expect(out.pdf.toString('latin1').match(/\/FontFile2 /g)!.length).toBeGreaterThanOrEqual(4);
    expect(out.svg).toContain('inkscape:label="Bus stops"');
  });

  it('notices a file that a printer would refuse', () => {
    const changed = (from: string, to: string) =>
      inspectPdf(Buffer.from(out.pdf.toString('latin1').replaceAll(from, to), 'latin1'), sheet).join();
    expect(inspectPdf(out.pdf, { ...sheet, w: 400 }).join()).toContain('420.0 × 594.0 mm, not 400');
    expect(inspectPdf(out.pdf, { ...sheet, bleed: 5 }).join()).toContain('bleed is not 5 mm');
    expect(inspectPdf(out.pdf, { ...sheet, layers: ['Trees'] }).join()).toContain('missing from the file: Trees');
    expect(changed('/DeviceCMYK', '/DeviceRGB ')).toContain('not CMYK');
    expect(changed('/FontFile2', '/FontFile9')).toContain('font is not inside');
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

  it('prints Urdu from right to left, with each script in its own font', async () => {
    const scene = sampleScene();
    const data = makeData();
    data.places[0].names.ur = 'ٹیسٹ 25 (A)';
    const canvas = scene.canvases[0];
    canvas.languages = { list: [{ code: 'mr' }, { code: 'ur' }, { code: 'en', size: 0.8 }] };
    canvas.layers.push({
      id: 'tamil', name: 'Tamil', kind: 'text', text: 'மருத்துவமனை', x: 20, y: 440, size: 20, locked: false, hidden: false,
    }); // prettier-ignore
    const { pdf, warnings } = await printCanvas(scene, 'a', data);
    expect(warnings.filter((w) => w.includes('font') || w.includes('character'))).toEqual([]);
    expect(inspectPdf(pdf, sheet)).toEqual([]);
    for (const font of ['NotoNastaliqUrdu', 'NotoSansTamil', 'NotoSansDevanagari']) expect(pdf.toString('latin1')).toContain(font); // prettier-ignore
  });

  it('makes the files from a job of the server', () => {
    const { canvases, project } = sampleScene();
    const { id, name, ...canvas } = canvases[0];
    const { credit, versionLine, types, words, station, ...area } = makeData();
    const job: Job = {
      name, canvas, project: { colors: project.colors }, styles: [], fonts: {}, draft: 'DRAFT 7',
      items: ['mosaic', 'tree'].map((id) => ({
        id, name: id, vb: [0, 0, 10, 10], svg: '<path d="M0 0H10V10Z" fill="#000000"/>', one_colour: true, png: false, licence: '',
      })),
      areas: [{ ...area, types: [], words: [], credits: [credit], data_date: '2027-01-02' }],
    }; // prettier-ignore
    const run = (...args: string[]) => {
      const done = spawnSync(process.execPath, [path.join(import.meta.dirname, '../src/export.ts'), ...args], {
        input: JSON.stringify(job),
        encoding: 'utf8',
      });
      expect(done.stderr).toBe('');
      return JSON.parse(done.stdout);
    };
    expect(run('needs')).toHaveLength(2);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'darsh-'));
    const answer = run('files', folder);
    expect(answer.faults).toEqual([]);
    expect(answer.checks.map((c: { text: string }) => c.text)).toContain('Choose the sign that the QR code opens.');
    expect(fs.readFileSync(path.join(folder, 'sheet.svg'), 'utf8')).toContain('DRAFT 7');
    expect(layersIn(fs.readFileSync(path.join(folder, 'sheet.pdf')))).toContain('Draft mark');
    fs.rmSync(folder, { recursive: true });
  });
});
