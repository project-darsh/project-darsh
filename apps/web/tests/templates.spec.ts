import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { sameText } from './pdf-text';
import { signIn } from './sign-in';

const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();

test('a direction sign is made from a template, with a place from the register', async ({ page }) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(15_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));

  await signIn(page, 'editor');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name').fill(`Templates ${Date.now()}`);
  await page.getByLabel('City').selectOption('TST');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('button', { name: 'New canvas' }).click();
  const setup = page.getByRole('dialog', { name: 'New canvas' });
  await setup.getByLabel('Name', { exact: true }).fill('To the library');
  await setup.getByRole('button', { name: /^Direction blade/ }).click();
  await expect(setup.getByLabel('Width')).toHaveValue('900');
  await expect(setup.getByLabel('Middle of the map')).toHaveCount(0);
  await expect(setup.locator('.preview svg')).toContainText('ठिकाणाचे नाव');
  await page.screenshot({ path: 'test-results/templates.png' });
  await setup.getByRole('button', { name: 'Create canvas' }).click();
  await saved(page);

  // The sample words block publishing until they are replaced.
  const drawing = page.locator('.drawing');
  await expect(drawing).toContainText('ठिकाणाचे नाव');
  await page.getByRole('button', { name: /^Checks/ }).click();
  const checks = page.getByRole('region', { name: 'Checks' });
  await expect(checks.getByText('1 line with sample words')).toBeVisible();
  await checks.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('treeitem', { name: /^Directions/ }).click();
  const line = page.getByRole('listitem', { name: 'Line 1' });
  await line.getByRole('searchbox').fill('Library');
  await line.getByRole('listitem').getByRole('button').first().click();
  await expect(line.getByText('Named as in the register')).toBeVisible();
  await expect(drawing).toContainText('Library');
  await expect(drawing).not.toContainText('ठिकाणाचे नाव');
  await line.getByLabel('Arrow').selectOption('left');
  await line.getByLabel('Walk').fill('7');
  await line.getByLabel('Walk').press('Enter');
  await expect(drawing).toContainText('7 minutes’ walk');
  await page.getByRole('button', { name: 'Add a line' }).click();
  await page.getByRole('listitem', { name: 'Line 2' }).getByLabel('English').fill('Exit to the garden');
  await page.getByRole('listitem', { name: 'Line 2' }).getByLabel('Number').fill('3');
  await expect(drawing).toContainText('Exit to the garden');
  await page.screenshot({ path: 'test-results/blade.png' });
  // Two lines are too many for a blade.
  await page.getByRole('button', { name: /^Checks/ }).click();
  await expect(checks.getByText('runs off the sheet')).toBeVisible();
  await checks.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('listitem', { name: 'Line 1' }).getByRole('button', { name: 'Delete line 1' }).click();
  await saved(page);

  await page.getByRole('button', { name: 'Proof' }).click();
  const proof = page.getByRole('dialog', { name: 'Proof' });
  await proof.getByRole('button', { name: 'Make print files' }).click();
  await expect(proof.getByText('The size, print colours, fonts and layers in the file are correct.')).toBeVisible({
    timeout: 60_000,
  });
  const waiting = page.waitForEvent('download');
  await proof.getByRole('link', { name: 'PDF', exact: true }).click();
  const pdf = await readFile(await (await waiting).path());
  // Layer names are written as UTF-16.
  expect(pdf.toString('latin1')).toContain(Buffer.from('Cut line', 'utf16le').swap16().toString('hex').toUpperCase());
  await sameText(page, pdf, 3);
  expect(problems).toEqual([]);
});
