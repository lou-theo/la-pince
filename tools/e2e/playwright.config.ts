import { defineConfig, devices, type Project } from '@playwright/test';

const ci = process.env.CI !== undefined;

// Run alone, once every other test is done: the budgets measure a quiet machine, the restore puts back the whole database and the update
// rewrites the service worker every page is served.
const alone = ['budgets.spec.ts', 'restore.spec.ts', 'update.spec.ts'];

// E2E_BROWSER runs one engine only, as the CI does on two machines side by side; unset, both run on this one.
type Engine = 'chromium' | 'webkit';
const browser = process.env.E2E_BROWSER;
if (browser !== undefined && browser !== 'chromium' && browser !== 'webkit') {
  throw new Error(`E2E_BROWSER: chromium or webkit, not ${browser}`);
}

const shared: Record<Engine, Project[]> = {
  chromium: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: ['notifications.spec.ts', ...alone] },
    // Push messages are delivered through the DevTools protocol of Chromium, in its new headless mode: the default headless shell keeps
    // notifications denied whatever the permission granted.
    { name: 'chromium-notifications', use: { ...devices['Desktop Chrome'], channel: 'chromium' }, testMatch: 'notifications.spec.ts' },
  ],
  webkit: [{ name: 'webkit', use: { ...devices['Desktop Safari'] }, testIgnore: ['notifications.spec.ts', ...alone] }],
};
const device: Record<Engine, (typeof devices)[string]> = { chromium: devices['Desktop Chrome'], webkit: devices['Desktop Safari'] };
const runAlone = (engine: Engine, dependencies: string[]): Project => ({
  name: `${engine}-alone`,
  use: { ...device[engine] },
  testMatch: alone,
  workers: 1,
  dependencies,
});
const names = (projects: Project[]): string[] => projects.map((project) => project.name ?? '');

// One engine: its tests run alone wait for its other tests only. Both on one machine: they wait for every other test of both, then go one
// engine after the other.
const projects: Project[] =
  browser === undefined
    ? [
        ...shared.chromium,
        ...shared.webkit,
        runAlone('chromium', names([...shared.chromium, ...shared.webkit])),
        runAlone('webkit', ['chromium-alone']),
      ]
    : [...shared[browser], runAlone(browser, names(shared[browser]))];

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
  // A failure seen in CI only is read in its trace, which the workflow keeps when the job fails (`test-results`); the budgets record none.
  use: { locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'allow', trace: 'retain-on-failure' },
  projects,
});
