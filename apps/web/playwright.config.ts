import { defineConfig } from '@playwright/test';

// Needs the whole app running with sample data. See "Trying it" in the README.
export default defineConfig({
  testDir: 'tests',
  workers: 1,
  timeout: 60_000,
  use: {
    baseURL: process.env.DARSH_URL ?? 'http://localhost:5173',
    viewport: { width: 1280, height: 800 },
    launchOptions: {
      executablePath: process.env.CHROME_PATH,
      // The screens where the width of letters strays most from print, so that the tests notice it everywhere.
      args: ['--font-render-hinting=full'],
    },
  },
});
