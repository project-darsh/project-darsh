import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.DARSH_SAMPLE_PASSWORD ?? '';

export async function signIn(page: Page, role: string) {
  await page.goto('/');
  const signOut = page.getByRole('button', { name: 'Sign out' });
  await expect(signOut.or(page.getByLabel('Email'))).toBeVisible();
  if (await signOut.isVisible()) await signOut.click();
  await page.getByLabel('Email').fill(`${role}@example.org`);
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  const send = page.getByRole('button', { name: 'Sign in' });
  await send.click();
  // Darsh allows ten sign-ins a minute for one person, and a quick run of all tests needs more. So wait, as it says.
  const limit = page.getByText(/Too many tries\. Wait \d+ seconds/);
  await expect(signOut.or(limit)).toBeVisible();
  if (await limit.isVisible()) {
    const seconds = Number((await limit.innerText()).match(/Wait (\d+)/)![1]) + 1;
    test.setTimeout(test.info().timeout + seconds * 1000);
    await page.waitForTimeout(seconds * 1000);
    await send.click();
  }
  await expect(signOut).toBeVisible();
}
