import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './sign-in';

// The test of step 4: one person shares a style and a pack, and another person uses both on a new canvas.

const TAG = String(Date.now()).slice(-7);
const icon = (figure: string, ground = '#17242d') =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><script>alert(1)</script><rect width="24" height="24" rx="4" fill="${ground}"/><path fill="#fff" d="${figure}"/></svg>`,
  );
const file = (name: string, buffer: Buffer) => ({ name, mimeType: 'image/svg+xml', buffer });
const CROSS = 'M10 5h4v5h5v4h-5v5h-4v-5H5v-4h5z';
const ARROW = 'M12 3l6 9h-4v8h-4v-8H6z';
const row = (page: Page, name: string) => page.getByRole('treeitem', { name, exact: true });
const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();

/** A font under a name that no other font has: the letters of Noto Sans. */
function font(name: string): Buffer {
  const utf16 = (s: string) => Buffer.from(s, 'utf16le').swap16();
  const data = readFileSync(new URL('../../../packages/print/fonts/NotoSans-Regular.ttf', import.meta.url));
  const [from, to] = [utf16('Noto Sans'), utf16(name)];
  for (let at = data.indexOf(from); at >= 0; at = data.indexOf(from, at + 1)) to.copy(data, at);
  return data;
}

test('one person shares a style and a pack, and another uses both on a new canvas', async ({ page, browser }) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(15_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('dialog', () => problems.push('a script of an upload ran'));
  await signIn(page, 'editor');

  // A pack. What is not a drawing is refused with a reason.
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await page.getByRole('link', { name: 'Element packs' }).click();
  await page.getByRole('button', { name: 'Upload pack' }).click();
  await page
    .getByLabel('Files')
    .setInputFiles([file('notes.svg', Buffer.from('hello')), file('toilet.svg', icon(ARROW))]);
  await expect(page.getByText('This is not a readable SVG file.')).toBeVisible();
  await page.getByLabel('Files').setInputFiles([file('toilet.svg', icon(ARROW)), file('our-logo.svg', icon(CROSS))]);
  await expect(page.getByText('Files safe')).toBeVisible();
  await page.getByLabel('Pack name').fill(`Icons ${TAG}`);
  await page.getByLabel('Owner').fill('Test studio');
  await page.getByLabel('Licence').fill('Own work');
  await page.getByRole('button', { name: 'Upload and use' }).click();
  await expect(
    page.getByRole('region', { name: `Icons ${TAG}` }).getByRole('button', { name: 'Our logo' }),
  ).toBeVisible();

  // A font with proof of its licence.
  const family = `F${TAG.padStart(8, '0')}`;
  await page.getByRole('link', { name: 'Fonts' }).click();
  await page.getByRole('button', { name: 'Add font' }).click();
  await page.getByRole('button', { name: 'A font file' }).click();
  await page.getByLabel('Regular weight').setInputFiles({ name: 'f.ttf', mimeType: 'font/ttf', buffer: font(family) });
  await page.getByLabel('Licence', { exact: true }).fill('Made for this test');
  await page.getByLabel('Proof of the licence').setInputFiles({ name: 'proof.txt', mimeType: 'text/plain', buffer: Buffer.from('Yes') }); // prettier-ignore
  await page.getByRole('dialog').getByRole('button', { name: 'Add font' }).click();
  await expect(page.getByText(family)).toBeVisible();

  // A style from three colours, with a symbol of the pack and the font. Pale names stop it from being shared.
  await page.getByRole('link', { name: 'Styles' }).click();
  await page.getByRole('button', { name: 'New style' }).click();
  await page.getByLabel('Style name').fill(`Heritage ${TAG}`);
  await page.getByRole('button', { name: 'Suggest from 3 colours' }).click();
  for (const [label, colour] of [['Ground', '#f4e3cc'], ['Names', '#3b1f14'], ['Strong colour', '#0b6b66']]) {
    await page.getByLabel(`${label} to start from`, { exact: true }).fill(colour);
    await page.getByLabel(`${label} to start from`, { exact: true }).press('Enter');
  } // prettier-ignore
  await page.getByRole('button', { name: 'Use these' }).click();
  await expect(page.getByText('Names readable')).toBeVisible();
  await page.getByLabel('Street names', { exact: true }).fill('#d8d8d8');
  await page.getByLabel('Street names', { exact: true }).press('Enter');
  await expect(page.getByText('Names hard to read')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save and share' })).toBeDisabled();
  await page.getByLabel('Street names', { exact: true }).fill('#3b1f14');
  await page.getByLabel('Street names', { exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Symbols' }).click();
  await page.getByRole('button', { name: 'Choose a symbol for Toilets' }).click();
  await page.getByLabel('Search all packs').fill(TAG);
  await page.getByRole('button', { name: 'Toilet', exact: true }).click();
  await page.getByRole('button', { name: 'Text and fonts' }).click();
  await page.getByLabel('English font').selectOption(family);
  await page.getByRole('button', { name: 'Save and share' }).click();
  await expect(page.getByText(`Heritage ${TAG}`)).toBeVisible();

  // The other person.
  const other = await (await browser.newContext()).newPage();
  other.setDefaultTimeout(15_000);
  other.on('pageerror', (e) => problems.push(e.message));
  await signIn(other, 'admin');
  await other.getByRole('link', { name: 'Projects' }).click();
  await other.getByRole('button', { name: 'New project' }).click();
  await other.getByLabel('Project name').fill(`Library test ${TAG}`);
  await other.getByLabel('City').selectOption('TST');
  await other.getByRole('button', { name: 'Create project' }).click();
  await other.getByRole('button', { name: 'New canvas' }).click();
  const setup = other.getByRole('dialog', { name: 'New canvas' });
  await setup.getByLabel('Name', { exact: true }).fill('Exit 1');
  await setup.getByRole('button', { name: 'Choose a style' }).click();
  await other.getByRole('button', { name: `Heritage ${TAG}` }).click();
  await setup.getByRole('button', { name: 'Create canvas' }).click();
  await saved(other);
  const drawing = other.locator('.drawing');
  await expect(drawing.locator('[data-ground]').first()).toHaveAttribute('fill', '#f4e3cc');
  await expect(drawing.locator(`path[d="${ARROW}"]`).first()).toBeAttached();
  expect(await drawing.innerHTML()).toContain(family);
  expect(await drawing.innerHTML()).not.toContain('<script');

  // An item of the pack, dragged onto the sheet, and then another symbol for the hospitals.
  await other.keyboard.press('3');
  await other.getByLabel('Search all packs').fill(TAG);
  const logo = other.getByRole('button', { name: 'Our logo', exact: true });
  const stage = (await other.locator('.stage').boundingBox())!;
  await logo.dragTo(other.locator('.stage'), { targetPosition: { x: stage.width - 60, y: 60 } });
  await expect(row(other, 'Our logo')).toHaveAttribute('aria-selected', 'true');
  await expect(drawing.locator(`path[d="${CROSS}"]`)).toHaveCount(1);
  await other.getByRole('textbox', { name: /^Size/ }).fill('40');
  await other.getByRole('textbox', { name: /^Size/ }).press('Enter');
  await other.getByRole('region', { name: 'Library' }).getByRole('button', { name: 'Close' }).click();
  await row(other, 'Hospitals').first().click();
  await other.getByRole('button', { name: 'Change symbol' }).click();
  await other.getByLabel('Search all packs').fill(TAG);
  await other.getByRole('button', { name: 'Our logo', exact: true }).click();
  await expect.poll(() => drawing.locator(`path[d="${CROSS}"]`).count()).toBeGreaterThan(1);
  await saved(other);
  const before = await drawing.innerHTML();

  // The maker shares a new version. The finished canvas stays as it is until its editor accepts it.
  await page
    .getByRole('listitem')
    .filter({ hasText: `Heritage ${TAG}` })
    .getByRole('link', { name: 'Change' })
    .click();
  await page.getByLabel('Ground', { exact: true }).fill('#fbf3e6');
  await page.getByLabel('Ground', { exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Save and share' }).click();
  await expect(page.getByText('version 2')).toBeVisible();
  await other.reload();
  await saved(other);
  await expect(drawing.locator('[data-ground]').first()).toHaveAttribute('fill', '#f4e3cc');
  await expect.poll(() => drawing.innerHTML()).toBe(before);
  await other.getByRole('button', { name: 'Use version 2' }).click();
  await expect(drawing.locator('[data-ground]').first()).toHaveAttribute('fill', '#fbf3e6');
  await saved(other);
  expect(problems).toEqual([]);
});
