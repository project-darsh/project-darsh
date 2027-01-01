import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DARSH_SAMPLE_PASSWORD ?? '';
const SAMPLES = process.env.DARSH_SAMPLES ?? path.resolve('../../out/sample-data');
// A source of its own each time, so that the test can run again on the same database.
const SOURCE = `Test survey ${Date.now()}`;

async function signIn(page: Page, role: string) {
  await page.goto('/');
  const signOut = page.getByRole('button', { name: 'Sign out' });
  await expect(signOut.or(page.getByLabel('Email'))).toBeVisible();
  if (await signOut.isVisible()) await signOut.click();
  await page.getByLabel('Email').fill(`${role}@example.org`);
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Data', exact: true })).toBeVisible();
}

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
  const streets = await upload(page, 'streets-first', 'streets', true);
  await send(page);
  await expect(page.getByRole('button', { name: /^Accept / })).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to Data' }).click();
  const places = await upload(page, 'places-first', 'places');
  await send(page);
  await accept(page, streets);
  await accept(page, places);

  await signIn(page, 'editor');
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

test('a wrong password is refused in plain words', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('nobody@example.org');
  await page.getByRole('textbox', { name: 'Password' }).fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('The email or password is not right');
});
