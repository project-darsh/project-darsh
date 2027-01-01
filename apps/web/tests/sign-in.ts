import { expect, type Page } from '@playwright/test';

const PASSWORD = process.env.DARSH_SAMPLE_PASSWORD ?? '';

export async function signIn(page: Page, role: string) {
  await page.goto('/');
  const signOut = page.getByRole('button', { name: 'Sign out' });
  await expect(signOut.or(page.getByLabel('Email'))).toBeVisible();
  if (await signOut.isVisible()) await signOut.click();
  await page.getByLabel('Email').fill(`${role}@example.org`);
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(signOut).toBeVisible();
}
