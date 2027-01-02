import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './sign-in';

const SAMPLES = process.env.DARSH_SAMPLES ?? path.resolve('../../out/sample-data');
// A source of its own each time, so that the test can run again on the same database.
const SOURCE = `Test survey ${Date.now()}`;

async function upload(page: Page, file: string, layer: string, isNew = false) {
  await page.getByRole('link', { name: 'Import a GIS file' }).click();
  await page
    .getByLabel('File', { exact: false })
    .first()
    .setInputFiles(path.join(SAMPLES, `${file}.geojson`));
  await page.getByLabel('What the file holds').selectOption(layer);
  await page.getByLabel('City').selectOption('TST');
  await page.getByRole('combobox', { name: 'Source' }).selectOption(isNew ? 'new' : { label: SOURCE });
  if (isNew) {
    await page.getByLabel('Source name').fill(SOURCE);
    await page.getByLabel('Licence').fill('Made for testing');
  }
  await page.getByRole('button', { name: 'Upload and compare' }).click();
  await expect(page.getByText('Ready to check')).toBeVisible({ timeout: 30_000 });
  return page.url();
}

async function send(page: Page) {
  await page.getByRole('button', { name: /^Send .* for approval$/ }).click();
  await expect(page.getByText('Waiting for approval')).toBeVisible();
}

async function accept(page: Page, url: string) {
  await signIn(page, 'approver');
  await page.goto(url);
  await page.getByRole('button', { name: /^Accept / }).click();
  await expect(page.getByText('Accepted', { exact: true })).toBeVisible({ timeout: 30_000 });
}

test('an import goes from file to register, and the same file again changes nothing', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));

  await signIn(page, 'editor');
  await page.getByRole('link', { name: 'Data', exact: true }).click();
  const streets = await upload(page, 'streets-first', 'streets', true);
  await send(page);
  await expect(page.getByRole('button', { name: /^Accept / })).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to Data' }).click();
  const places = await upload(page, 'places-first', 'places');
  await send(page);
  await accept(page, streets);
  await accept(page, places);

  await signIn(page, 'editor');
  await page.getByRole('link', { name: 'Data', exact: true }).click();
  await upload(page, 'places-first', 'places');
  await expect(page.getByText('Nothing differs.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to Data' }).click();

  await upload(page, 'places-update', 'places');
  await expect(page.getByText('10 match, 3 differ')).toBeVisible();
  await expect(page.getByText(/Moved 2\d m north/)).toBeVisible();
  await expect(page.getByText('English name: “Library” becomes “Central Library”')).toBeVisible();
  await page.getByRole('button', { name: 'Show Test Stop 2 on the map' }).click();
  await page.getByRole('button', { name: 'Leave out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send 2 changes for approval' })).toBeVisible();

  await page.getByRole('link', { name: 'Places', exact: true }).click();
  await page.getByRole('searchbox').fill('रुग्णालय');
  await page.getByRole('link', { name: 'रुग्णालय Hospital' }).first().click();
  await expect(page.getByText('Not approved yet')).toHaveCount(2);
  expect(problems).toEqual([]);
});

test('one file with several kinds of data is sorted, corrected and sent', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const source = `Mixed survey ${Date.now()}`;
  const form = async () => {
    await page.goto('/data/new');
    await page.getByLabel('File', { exact: false }).first().setInputFiles(path.join(SAMPLES, 'mixed-first.geojson'));
    await expect(page.getByLabel('What the file holds')).toHaveValue('mixed');
    await page.getByLabel('City').selectOption('TST');
  };
  await signIn(page, 'editor');
  await form();
  await page.getByRole('combobox', { name: 'Source' }).selectOption('new');
  await page.getByLabel('Source name').fill(source);
  await page.getByLabel('Licence').fill('Made for testing');
  await page.getByRole('button', { name: 'Upload and compare' }).click();
  await expect(page.getByText('Ready to check')).toBeVisible({ timeout: 30_000 });
  const found = page.getByRole('region', { name: 'What Darsh found in the file' });
  await expect(
    found.getByText(/Places \d+ · Bus stops \d+ · Streets \d+ · Buildings [\d,]+ · Parks \d+/),
  ).toBeVisible();
  await expect(page.getByLabel('What “highway: primary” becomes')).toHaveValue('streets//1');

  // Nobody recognised the benches. Calling them gardens makes the list below out of date.
  await found.getByText('2 records in 1 group left out').click();
  await page.getByLabel('What “amenity: bench” becomes').selectOption({ label: 'Garden' });
  await expect(page.getByText('out of date until Darsh sorts again')).toBeVisible();
  const send = page.getByRole('button', { name: /^Send .* for approval$/ });
  await expect(send).toBeDisabled();
  await page.getByRole('button', { name: 'Sort again' }).click();
  await expect(page.getByText('1 group was sorted by an editor.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/left out\. Give a group/)).toHaveCount(0);
  await page.getByLabel('Kind of data').selectOption('metro');
  await expect(page.getByText('Metro line · New ID on acceptance')).toBeVisible();
  const url = page.url();
  await send.click();
  await expect(page.getByText('Waiting for approval')).toBeVisible();
  await accept(page, url);

  // The same file again is sorted the same way, and nothing differs.
  await signIn(page, 'editor');
  await form();
  await page.getByRole('combobox', { name: 'Source' }).selectOption({ label: source });
  await page.getByRole('button', { name: 'Upload and compare' }).click();
  await expect(page.getByText('Nothing differs.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Chosen by an editor')).toBeVisible();
  expect(problems).toEqual([]);
});

test('an admin adds a city, and sees when its edges are swapped', async ({ page }) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Data', exact: true }).click();
  await page.getByRole('link', { name: 'Add a city' }).click();
  // Letters that no earlier run has used, and the last of the list, so that other tests keep their first city.
  const any = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const letters = `Z${any()}${any()}`;
  await page.getByLabel('Code').fill(letters);
  await page.getByLabel('English').fill(`Made-up city ${letters}`);
  await page.getByLabel('West edge').fill('72.4');
  await page.getByLabel('East edge').fill('72.6');
  await page.getByLabel('South edge').fill('17.1');
  await page.getByLabel('North edge').fill('16.9');
  await expect(page.getByText('The south edge lies north of the north edge.')).toBeVisible();
  await page.getByLabel('South edge').fill('16.9');
  await page.getByLabel('North edge').fill('17.1');
  await expect(page.getByRole('img', { name: '21 km wide and 22 km high' })).toBeVisible();
  await page.getByRole('button', { name: 'Add city' }).click();
  await expect(page.getByLabel('City').locator('option', { hasText: letters })).toHaveCount(1);
});

test('a wrong password is refused in plain words', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('nobody@example.org');
  await page.getByRole('textbox', { name: 'Password' }).fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('The email or password is not right');
});
