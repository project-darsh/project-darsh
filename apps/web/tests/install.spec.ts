import { expect, test } from '@playwright/test';

test('Darsh can be installed from its sign-in page', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByLabel('Email')).toBeVisible();
  const browser = await context.newCDPSession(page);
  const { installabilityErrors } = await browser.send('Page.getInstallabilityErrors');
  // Tests run in a private window, where nothing can be installed. Everything else has to be in order.
  expect(installabilityErrors.filter((e) => e.errorId !== 'in-incognito')).toEqual([]);

  // So the browser's offer is made up here. Without one, there is no button.
  const button = page.getByRole('button', { name: 'Install Darsh' });
  await expect(button).toBeHidden();
  const offer = () =>
    page.evaluate(() => {
      const event = Object.assign(new Event('beforeinstallprompt'), {
        prompt: async () => void (document.title = 'Asked to install'),
      });
      window.dispatchEvent(event);
    });
  await offer();
  await button.click();
  await expect(page).toHaveTitle('Asked to install');
  await expect(button).toBeHidden();

  await offer();
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(button).toBeHidden();
});
