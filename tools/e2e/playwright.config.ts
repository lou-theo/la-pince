import { defineConfig, devices } from '@playwright/test';

const ci = process.env.CI !== undefined;

// Run alone, once every other test is done: the budgets measure a quiet machine, the restore puts back the whole database and the update
// rewrites the service worker every page is served.
const alone = ['budgets.spec.ts', 'restore.spec.ts', 'update.spec.ts'];

export default defineConfig({
  testDir: 'tests',
  globalSetup: './src/global-setup.ts',
  // Each scenario that writes has its own group per browser (src/groups.ts); 3 leaves the fourth core of a runner of a public repository to
  // the stack (Worker, app server).
  workers: 3,
  forbidOnly: ci,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: ci ? [['list'], ['github']] : 'list',
  use: { locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'allow', trace: ci ? 'off' : 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: ['notifications.spec.ts', ...alone] },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testIgnore: ['notifications.spec.ts', ...alone] },
    // Push messages are delivered through the DevTools protocol of Chromium, in its new headless mode: the default headless shell keeps
    // notifications denied whatever the permission granted.
    { name: 'chromium-notifications', use: { ...devices['Desktop Chrome'], channel: 'chromium' }, testMatch: 'notifications.spec.ts' },
    {
      name: 'chromium-alone',
      use: { ...devices['Desktop Chrome'] },
      testMatch: alone,
      workers: 1,
      dependencies: ['chromium', 'webkit', 'chromium-notifications'],
    },
    { name: 'webkit-alone', use: { ...devices['Desktop Safari'] }, testMatch: alone, workers: 1, dependencies: ['chromium-alone'] },
  ],
});
