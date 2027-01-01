// Writes the print files of the made-up sample canvases: pnpm --filter @darsh/print sample [folder]
import fs from 'node:fs';
import path from 'node:path';
import { makeData, sampleScene } from '@darsh/engine/sample';
import { printCanvas } from './index.ts';

const args = process.argv.slice(2).filter((a) => a !== '--sample' && a !== '--');
const folder = path.resolve(args[0] ?? '../../out');
const scene = sampleScene();
fs.mkdirSync(folder, { recursive: true });
for (const canvas of scene.canvases) {
  const name = path.join(folder, canvas.name.replace(/\W+/g, '-').toLowerCase());
  const { pdf, svg, warnings } = await printCanvas(scene, canvas.id, makeData());
  fs.writeFileSync(`${name}.pdf`, pdf);
  fs.writeFileSync(`${name}.svg`, svg);
  console.log(`${name}.pdf and .svg written`);
  for (const w of warnings) console.log(`  Warning: ${w}`);
}
