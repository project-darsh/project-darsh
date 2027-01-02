import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { signIn } from './sign-in';

// The test of build step 5: a designer makes a print-ready sign without help from a developer.
test('a designer makes a print-ready sign', async ({ page }) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const saved = () => expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
  const row = (name: string) => page.getByRole('treeitem', { name, exact: true });
  const drawing = page.locator('.drawing');

  await signIn(page, 'editor');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name').fill(`Print-ready sign ${Date.now()}`);
  await page.getByLabel('City').selectOption('TST');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('button', { name: 'New canvas' }).click();
  const setup = page.getByRole('dialog', { name: 'New canvas' });
  await setup.getByLabel('Name', { exact: true }).fill('Exit 1, Face A');
  await setup.getByRole('button', { name: 'A2' }).click();
  await setup.getByRole('button', { name: 'Create canvas' }).click();
  await saved();
  await expect(drawing.locator('[data-label]').first()).toBeAttached();

  // Drag the name of a place, give it a line, and hide another one.
  await page.keyboard.press('3');
  const label = drawing.locator('[data-layer="area"] [data-label]').first();
  const id = (await label.getAttribute('data-label'))!;
  const name = drawing.locator(`[data-layer="area"] [data-label="${id}"]`);
  const before = (await name.boundingBox())!;
  const [x, y] = [before.x + before.width / 2, before.y + before.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 24, { steps: 4 });
  await page.mouse.up();
  const moved = async () => (await name.boundingBox())!.x - before.x;
  await expect.poll(async () => Math.abs((await moved()) - 30)).toBeLessThan(3);
  await page.getByRole('button', { name: 'Leader line' }).click();
  await expect(drawing.locator('[data-leader]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Hide name' }).click();
  await expect(name).toHaveCount(0);
  await page.getByRole('button', { name: 'Show name' }).click();
  await expect(name).toHaveCount(1);

  // Slide a street name along its street.
  const street = drawing.locator('[data-name]').first();
  const path = street.locator('textPath');
  const start = Number(await path.getAttribute('startOffset'));
  const glyphs = await street.evaluate((t: SVGTextElement) => {
    const middle = Math.floor(t.getNumberOfChars() / 2);
    const matrix = t.getScreenCTM()!;
    const at = (i: number) => t.getStartPositionOfChar(i).matrixTransform(matrix);
    return [at(middle), at(0)].map((p) => [p.x, p.y]);
  });
  await page.mouse.move(glyphs[0][0], glyphs[0][1]);
  await page.mouse.down();
  await page.mouse.move(glyphs[1][0], glyphs[1][1], { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Number(await path.getAttribute('startOffset'))).toBeLessThan(start - 1);

  // Ten minutes' walk, from a spot beside the middle of the map.
  await page.keyboard.press('v');
  await row('Walk range').click();
  await page.getByRole('button', { name: 'Unlock Walk range' }).click();
  await page.getByRole('button', { name: '10 minutes' }).click();
  await expect(drawing.locator('[data-layer="key"]')).toContainText('10 minutes’ walk');
  const here = drawing.locator('[data-layer="here"] circle');
  const dot = (await here.boundingBox())!;
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(dot.x + 40, dot.y + 10, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await here.boundingBox())!.x - dot.x).toBeGreaterThan(25);

  // The checks say what is missing, and lead to it.
  await page.getByRole('button', { name: /^Checks/ }).click();
  const checks = page.getByRole('region', { name: 'Checks' });
  await checks.getByRole('button', { name: 'Choose the sign that the QR code opens.' }).click();
  await expect(row('QR code')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Choose sign' }).click();
  const signs = page.getByRole('dialog', { name: 'Choose a sign' });
  await signs.getByLabel('Add a new sign').fill('Exit 1, street level');
  await signs.getByRole('button', { name: 'Add and use it' }).click();
  await expect(signs).toHaveCount(0);
  await expect(drawing.locator('[data-layer="qr"]')).toContainText(/TST-S-\d{5}/);
  await expect(checks.getByText('Choose the sign')).toHaveCount(0);
  await expect(checks.getByRole('list', { name: 'To solve before publishing' })).toHaveCount(0);

  // The print files.
  await page.getByRole('button', { name: 'Proof' }).click();
  const proof = page.getByRole('dialog', { name: 'Proof' });
  await proof.getByRole('button', { name: 'Make print files' }).click();
  await expect(proof.getByText('The size, print colours, fonts and layers in the file are correct.')).toBeVisible({
    timeout: 60_000,
  });
  const file = async (kind: string) => {
    const waiting = page.waitForEvent('download');
    await proof.getByRole('link', { name: kind, exact: true }).click();
    const download = await waiting;
    expect(download.suggestedFilename()).toMatch(new RegExp(`^TST-M-\\d{5}-version-\\d+\\.${kind.toLowerCase()}$`));
    return readFile(await download.path());
  };
  const pdf = (await file('PDF')).toString('latin1');
  const [left, bottom, right, top] = pdf
    .match(/\/TrimBox\[([^\]]+)\]/)![1]
    .split(' ')
    .map(Number);
  expect([right - left, top - bottom].map((v) => Math.round((v / 72) * 25.4))).toEqual([420, 594]);
  // What is on the screen is what gets printed: the same names, in the same places.
  const svg = (await file('SVG')).toString('utf8');
  const places = (text: string) =>
    [...text.matchAll(/data-label="([^"]+)" transform="([^"]+)"/g)].map((m) => m.slice(1).join());
  expect(places(svg)).toEqual(places(await drawing.innerHTML()));
  expect(svg).toContain('© 2027 CDSA and Sarg Design Studio');
  const script = page.waitForEvent('download');
  await proof.getByRole('link', { name: 'this script' }).click();
  expect((await script).suggestedFilename()).toBe('make-layers.jsx');
  expect(problems).toEqual([]);
});
