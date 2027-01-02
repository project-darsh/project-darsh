import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { sameText } from './pdf-text';
import { signIn } from './sign-in';

// The test of build step 5A: one sign in Marathi, Hindi and English and another that includes Urdu, and both look the
// same on screen and in the print file. The Hindi and Urdu here are words for a test, and nobody has checked them.

const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
const languages = (page: Page) => page.getByRole('list', { name: 'Languages' }).getByRole('listitem');

async function addLanguage(page: Page, name: string) {
  await page.getByLabel('Add a language').fill(name);
  await page
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .first()
    .click();
}

async function newCanvas(page: Page, name: string) {
  await page.getByRole('button', { name: 'New canvas' }).click();
  const setup = page.getByRole('dialog', { name: 'New canvas' });
  await setup.getByLabel('Name', { exact: true }).fill(name);
  await setup.getByRole('button', { name: 'A2' }).click();
  await setup.getByRole('button', { name: 'Create canvas' }).click();
  await saved(page);
  await expect(page.locator('.drawing [data-label]').first()).toBeAttached();
}

/** Makes the print files, and checks that every name is in the same place and says the same as on the screen. */
async function samePrint(page: Page, fonts: string[]) {
  await page.getByRole('button', { name: 'Proof' }).click();
  const proof = page.getByRole('dialog', { name: 'Proof' });
  await proof.getByRole('button', { name: 'Make print files' }).click();
  await expect(proof.getByText('The size, print colours, fonts and layers in the file are correct.')).toBeVisible({
    timeout: 60_000,
  });
  const file = async (kind: string) => {
    const waiting = page.waitForEvent('download');
    await proof.getByRole('link', { name: kind, exact: true }).click();
    return readFile(await (await waiting).path());
  };
  const names = (svg: string) =>
    [...svg.matchAll(/<g[^>]* data-label="([^"]+)" transform="([^"]+)"[^>]*>(.*?)<\/g>/gs)].map(
      ([, id, at, inside]) => `${id} ${at} ${inside.replace(/<[^>]+>/g, '|')}`,
    );
  const printed = names((await file('SVG')).toString('utf8'));
  const shown = names(await page.locator('.drawing').innerHTML());
  expect(shown.length).toBeGreaterThan(3);
  expect(printed).toEqual(shown);
  const pdf = await file('PDF');
  for (const font of fonts) expect(pdf.toString('latin1')).toContain(font);
  await sameText(page, pdf);
  await proof.getByRole('button', { name: 'Close' }).click();
}

test('signs in Marathi, Hindi and English, and with Urdu, look the same on screen and in print', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const project = `Languages ${Date.now()}`;

  // A project starts with the usual languages of its city.
  await signIn(page, 'editor');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name').fill(project);
  await page.getByLabel('City').selectOption('TST');
  await page.getByRole('button', { name: 'Create project' }).click();
  await newCanvas(page, 'Three languages');
  await page.getByRole('link', { name: `Back to ${project}` }).click();
  await page.getByRole('link', { name: 'Languages', exact: true }).click();
  await expect(languages(page)).toHaveCount(2);
  await expect(languages(page).first()).toContainText('Marathi');
  await addLanguage(page, 'Hindi');
  await page.getByRole('button', { name: 'Move Hindi up' }).click();
  await expect(languages(page).nth(1)).toContainText('Hindi');
  await addLanguage(page, 'Urdu');

  // The translations of everything on the signs, filled in with a spreadsheet.
  const table = page.getByRole('region', { name: 'Translations' });
  await expect(table.getByLabel('You are here in Hindi')).toHaveValue('');
  const waiting = page.waitForEvent('download');
  await table.getByRole('button', { name: 'Download spreadsheet' }).click();
  const [head, ...lines] = (await readFile(await (await waiting).path(), 'utf8')).trim().split('\r\n');
  expect(head).toBe('"ID","What","Name","Marathi (mr)","Hindi (hi)","English (en)","Urdu (ur)"');
  const filled = lines.map((line, i) => {
    const cells = line.slice(1, -1).split('","');
    const walk = cells[0] === 'word-walk';
    cells[4] = walk ? '{n} मिनट पैदल' : `हिन्दी नाम ${i}`;
    cells[6] = walk ? '{n} منٹ پیدل' : `اردو نام ${i}`;
    return `"${cells.join('","')}"`;
  });
  await page.getByLabel('Spreadsheet with translations').setInputFiles({
    name: 'filled.csv', mimeType: 'text/csv', buffer: Buffer.from([head, ...filled].join('\r\n')),
  }); // prettier-ignore
  const check = page.getByRole('dialog', { name: 'Check the spreadsheet' });
  await expect(check.getByRole('heading')).toHaveText(`${filled.length * 2} differences`);
  await check.getByRole('button', { name: 'Use these words' }).click();
  await expect(table.getByLabel('You are here in Hindi')).toHaveValue(/^हिन्दी नाम \d+$/);
  // One more by hand, and then the project goes back to three languages.
  await table.getByLabel('You are here in Urdu').fill('آپ یہاں ہیں');
  await table.getByLabel('You are here in Urdu').press('Enter');
  await expect(table.getByText('Changed in this project').first()).toBeVisible();
  await page.getByRole('button', { name: 'Take out Urdu' }).click();
  await expect(languages(page)).toHaveCount(3);
  await expect(page.getByText('No reader has checked Hindi')).toBeVisible();

  // The first sign: three languages, one below the other.
  await page.getByRole('link', { name: `Back to ${project}` }).click();
  await page.getByRole('link', { name: 'Open Three languages' }).click();
  await saved(page);
  const drawing = page.locator('.drawing');
  const label = drawing.locator('[data-layer="area"] [data-label]').first();
  await expect(label).toContainText('हिन्दी नाम');
  await expect(drawing).not.toContainText('اردو');
  await samePrint(page, ['NotoSansDevanagari']);

  // The second sign has languages of its own, from the right, and a name that is only changed here.
  await page.getByRole('link', { name: `Back to ${project}` }).click();
  await newCanvas(page, 'With Urdu');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Change languages of this canvas' }).click();
  const dialog = page.getByRole('dialog', { name: 'Languages of this canvas' });
  await addLanguage(page, 'Urdu');
  await expect(languages(page)).toHaveCount(4);
  for (let i = 0; i < 3; i++) await dialog.getByRole('button', { name: 'Move Urdu up' }).click();
  await dialog.getByRole('button', { name: 'Take out Marathi' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(drawing.locator('[data-layer="here"]')).toContainText('آپ یہاں ہیں');
  await page.keyboard.press('3');
  await label.click();
  await page.getByRole('textbox', { name: 'Urdu' }).fill('کتب خانہ');
  await page.getByRole('textbox', { name: 'Urdu' }).press('Enter');
  await expect(label).toContainText('کتب خانہ');
  await expect(page.getByText('Changed on this canvas')).toBeVisible();

  // The same name for everyone waits for another person.
  await page.getByLabel('Applies to').selectOption('everyone');
  const name = `पुस्तकालय ${Date.now() % 100000}`;
  await page.getByRole('textbox', { name: 'Hindi' }).fill(name);
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.getByText(`“${name}” waits for approval`)).toBeVisible();
  await saved(page);
  await samePrint(page, ['NotoNastaliqUrdu', 'NotoSansDevanagari']);

  const other = await (await browser.newContext()).newPage();
  other.on('pageerror', (e) => problems.push(e.message));
  await signIn(other, 'approver');
  await other.getByRole('link', { name: 'Data', exact: true }).click();
  await other.getByRole('button', { name: `Accept ${name}` }).click();
  await expect(other.getByText(name)).toHaveCount(0);
  await other.getByRole('link', { name: 'Places', exact: true }).click();
  await other.getByRole('searchbox').fill(name);
  await expect(other.getByText(name)).toBeVisible();
  expect(problems).toEqual([]);
});
