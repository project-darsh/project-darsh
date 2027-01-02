// The server's print job. It reads a job as JSON and answers in JSON:
//   node export.ts needs < job.json             which map data the canvas needs
//   node export.ts files <folder> < job.json    writes sheet.pdf and sheet.svg, and tells what to look at
import fs from 'node:fs';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import {
  checkCanvas,
  draw,
  itemFrom,
  joinMapData,
  mapNeeds,
  sceneOf,
  STARTER_STYLES,
  styleFrom,
  type AreaData,
  type ItemAnswer,
  type NewCanvas,
  type ProjectLook,
  type StyleAnswer,
} from '@darsh/engine';
import { bundledFonts, printCanvas, type Fonts } from './index.ts';
import { inspectPdf } from './inspect.ts';

export interface Job {
  name: string;
  canvas: NewCanvas;
  project: ProjectLook;
  styles: StyleAnswer[];
  items: (ItemAnswer & { licence: string })[];
  /** Files of the library's fonts, by family. */
  fonts: Fonts;
  /** One answer for each of the needs. */
  areas: AreaData[];
  draft?: string;
}

export async function makeFiles(job: Job) {
  const scene = sceneOf(job.name, job.canvas, job.project, {
    styles: [...STARTER_STYLES, ...job.styles.map(styleFrom)],
    items: job.items.map((i) => itemFrom(i, i.licence)),
  });
  const canvas = scene.canvases[0];
  if (!scene.styles.some((s) => s.id === canvas.style.id && s.ver === canvas.style.ver))
    throw new Error('The style of this canvas is missing.');
  const data = joinMapData(job.areas);
  const fonts = { ...bundledFonts, ...job.fonts };
  const { pdf, svg, warnings } = await printCanvas(scene, canvas.id, data, { fonts, draft: job.draft });
  const layers: string[] = [];
  const shown = (list: typeof canvas.layers) =>
    list.forEach((l) => {
      if (l.hidden) return;
      layers.push(l.name);
      if ('layers' in l) shown(l.layers);
    });
  shown(canvas.layers);
  const faults = inspectPdf(pdf, { w: canvas.w, h: canvas.h, bleed: canvas.bleed, layers });
  const checks = checkCanvas(scene, canvas, data, draw(scene, canvas.id, data).names);
  return { pdf, svg, faults, warnings, checks: checks.map(({ level, text }) => ({ level, text })) };
}

if (import.meta.main) {
  const [task, folder] = process.argv.slice(2);
  const job = JSON.parse(await text(process.stdin)) as Job;
  if (task === 'needs') console.log(JSON.stringify(mapNeeds(job.canvas)));
  else {
    const { pdf, svg, ...rest } = await makeFiles(job);
    fs.writeFileSync(path.join(folder, 'sheet.pdf'), pdf);
    fs.writeFileSync(path.join(folder, 'sheet.svg'), svg);
    console.log(JSON.stringify(rest));
  }
}
