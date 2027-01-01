import { expect, test, type Page } from '@playwright/test';
import { signIn } from './sign-in';

const PROJECT = `Test station ${Date.now()}`;
const row = (page: Page, name: string) => page.getByRole('treeitem', { name, exact: true });
const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
const stored = async (page: Page, address: string) => {
  const answer = await page.request.get(`/api/canvases/${address.split('/').pop()}`);
  const { name, scene } = await answer.json();
  return { name, scene };
};
/** The names of the layers, as the list shows them. */
const order = (page: Page) => page.getByRole('treeitem').evaluateAll((rows) => rows.map((r) => r.ariaLabel));

async function newProject(page: Page, name: string) {
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name').fill(name);
  await page.getByLabel('City').selectOption('TST');
  await page.getByRole('button', { name: 'Create project' }).click();
}

async function newCanvas(page: Page, name: string, size: string) {
  await page.getByRole('button', { name: 'New canvas' }).click();
  const setup = page.getByRole('dialog', { name: 'New canvas' });
  await setup.getByLabel('Name', { exact: true }).fill(name);
  await setup.getByRole('button', { name: size }).click();
  await setup.getByLabel('Facing').fill('20');
  await setup.getByRole('button', { name: 'Create canvas' }).click();
  await saved(page);
  // The map has arrived from the register.
  await expect(page.locator('.drawing [data-id]').first()).toBeAttached();
  return page.url();
}

test('two people each make a canvas, sign out, and find it unchanged', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));

  await signIn(page, 'editor');
  await newProject(page, PROJECT);
  const first = await newCanvas(page, 'Exit 1, Face A', 'A2');

  // Order, lock, hide and colour.
  await row(page, 'Toilets').dragTo(row(page, 'Hospitals'), { targetPosition: { x: 120, y: 3 } });
  const list = await order(page);
  expect(list.indexOf('Toilets')).toBe(list.indexOf('Hospitals') - 1);
  await page.getByRole('button', { name: 'Hide Gardens' }).click();
  await page.getByRole('button', { name: 'Unlock Parks' }).first().click();
  await row(page, 'Toilets').click();
  await page.getByLabel('Colour', { exact: true }).fill('#b4460f');
  await page.getByLabel('Colour', { exact: true }).press('Enter');
  await expect(page.locator('.drawing [fill="#b4460f"]').first()).toBeAttached();

  // Drag the title on the sheet, undo it, and do it again.
  const title = page.locator('.drawing [data-layer="title"] text').first();
  const before = (await title.boundingBox())!;
  await page.mouse.move(before.x + 10, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + 70, before.y + before.height / 2 + 5, { steps: 4 });
  await page.mouse.up();
  const moved = async () => Math.round((await title.boundingBox())!.x - before.x);
  expect(Math.abs((await moved()) - 60)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await moved()).toBe(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByRole('textbox', { name: 'Text' }).fill('Exit 1\nबाहेर पडा');
  // A locked layer ignores the mouse.
  await page.getByRole('button', { name: 'Lock Title' }).click();
  await page.mouse.click(before.x + 70, before.y + before.height / 2 + 5);
  await expect(row(page, 'Title')).toHaveAttribute('aria-selected', 'false');

  await row(page, 'Area map').click();
  await page.getByLabel('Facing').fill('125');
  await page.getByLabel('Facing').press('Enter');
  await saved(page);
  const mine = await stored(page, first);
  const names = await order(page);

  // While it is open, another person can look but not change it.
  const other = await (await browser.newContext()).newPage();
  other.on('pageerror', (e) => problems.push(e.message));
  await signIn(other, 'admin');
  await other.goto(first);
  await expect(other.getByText('Test editor is editing this canvas.')).toBeVisible();
  await expect(other.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await other.getByRole('link', { name: `Back to ${PROJECT}` }).click();
  const second = await newCanvas(other, 'Exit 2', 'A3');
  await row(other, 'Streets').first().click();
  await other.keyboard.press('Control+]');
  await saved(other);
  const theirs = await stored(other, second);

  for (const [who, role, address, was] of [
    [page, 'editor', first, mine],
    [other, 'admin', second, theirs],
  ] as const) {
    await who.getByRole('link', { name: `Back to ${PROJECT}` }).click();
    await who.getByRole('button', { name: 'Sign out' }).click();
    await signIn(who, role);
    await who.goto(address);
    await saved(who);
    expect(await stored(who, address)).toEqual(was);
  }
  expect(await order(page)).toEqual(names);
  await expect(page.locator('.drawing [data-layer="title"]')).toContainText('बाहेर पडा');
  await expect(page.locator('.drawing [fill="#b4460f"]').first()).toBeAttached();
  await expect(page.getByRole('button', { name: 'Show Gardens' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('a new map frame, new layers and an earlier version', async ({ page }) => {
  await signIn(page, 'editor');
  await newProject(page, `${PROJECT}, more`);
  const address = await newCanvas(page, 'Exit 3', 'A3');
  await page.keyboard.press('1');
  const desk = (await page.locator('.stage').boundingBox())!;
  const [x, y] = [desk.x + desk.width / 2, desk.y + desk.height / 2];
  await page.mouse.move(x - 60, y - 60);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 60, { steps: 4 });
  await page.mouse.up();
  await expect(row(page, 'Map frame')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: '+ Add layer' }).click();
  await page.getByRole('button', { name: /^Toilets \d+ here$/ }).click();
  await expect(row(page, 'Toilets')).toHaveCount(3);
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await expect(row(page, 'Toilets copy')).toBeVisible();
  await page.keyboard.press('Control+g');
  await expect(row(page, 'Group')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(row(page, 'Group')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'Group')).toBeVisible();
  await saved(page);

  // Someone else deletes the group, and then goes back to what it was.
  await page.getByRole('link', { name: /^Back to/ }).click();
  await signIn(page, 'admin');
  await page.goto(address);
  await saved(page);
  await row(page, 'Group').click();
  await page.keyboard.press('Delete');
  await expect(row(page, 'Group')).toHaveCount(0);
  await saved(page);
  await page.getByRole('button', { name: 'Versions' }).click();
  await page.getByRole('button', { name: 'Go back to this' }).click();
  await expect(row(page, 'Group')).toBeVisible();
  await saved(page);
});
