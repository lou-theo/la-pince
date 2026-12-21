import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// The test of Playwright, not that of `./app.ts`: its clock leaves the page without the paint timing one test reads; no list of the demo group is
// read here, the real day is kept.
import { expect, type Page, test, type TestInfo } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { fillTitle, openAs, wake } from './app.ts';

/** A new deployment: the service worker changes, as with any new build. */
async function deploy(info: TestInfo, label: string): Promise<void> {
  const dist = process.env.E2E_DIST;
  if (dist === undefined) {
    throw new Error('E2E_DIST is set by the global setup');
  }
  await appendFile(join(dist, 'sw.js'), `\n// e2e deployment for ${info.project.name}, ${label}\n`);
}

/**
 * A new deployment whose service worker fetches one more file as it installs, as a new build fetches its new code, answered after 1.5 s (`delayFor`
 * of `src/serve.ts`, the routes of a context missing the service worker's requests): `missing`, a file the build lacks, which fails the install.
 * Returns what takes that file back out of the build that the next tests, of both engines, install from, as a deployment of its own.
 */
async function deploySlowInstall(info: TestInfo, label: string, file: 'logo.svg' | 'missing.svg'): Promise<() => Promise<void>> {
  const path = join(process.env.E2E_DIST ?? '', 'sw.js');
  const worker = await readFile(path, 'utf8');
  const shell = '"url":"index.html"}';
  if (!worker.includes(shell)) {
    throw new Error('sw.js precaches no index.html');
  }
  const url = `${file}?e2e-delay=1500&deployment=${encodeURIComponent(`${info.project.name}, ${label}`)}`;
  await writeFile(path, worker.replace(shell, `${shell},{"revision":null,"url":"${url}"}`));
  return () => writeFile(path, `${worker}\n// e2e deployment for ${info.project.name}, after ${label}\n`);
}

const updateScreen = (page: Page) => page.getByRole('dialog', { name: 'La Pince se met à jour' });

/** Marks the page, a mark a reload loses, and notes when a new service worker takes it over. */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.assign(window, { e2eSamePage: true, e2eControllerChanged: false });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      Object.assign(window, { e2eControllerChanged: true });
    });
  });
}

/** What a phone does when the app comes back to the foreground. */
async function comeBack(page: Page): Promise<void> {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

test('a new version waits for the expense being entered, then reloads the page once it is given up', async ({ page, browserName }, info) => {
  await openAs(page, tokenFor(browserName, 'update'), 'Agathe');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, 'Saisie en cours');
  await watch(page);

  await deploy(info, 'during an entry');
  await comeBack(page);
  await page.waitForFunction(() => 'e2eControllerChanged' in window && window.e2eControllerChanged === true);
  // The page reloads once the new service worker is activated, about a second later on Chromium: a reload that was due has started by then.
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  await page.waitForTimeout(500);

  expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(true);
  await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('Saisie en cours');
  await expect(updateScreen(page)).toHaveCount(0);

  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Fermer' }).click();
  // Enter held on the cross does not answer the question: the focus goes to its title.
  await expect(page.getByRole('heading', { name: 'Abandonner cette saisie ?' })).toBeFocused();
  await page.getByRole('button', { name: 'Abandonner' }).click();
  await reloaded;
  await expect(page.getByRole('link', { name: 'Ajouter une dépense' })).toBeVisible();
  expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(false);
});

test('a new version found while the reader of tickets preloads reloads the page within seconds', async ({ page, context, browserName }, info) => {
  // Chromium's way of activating a new service worker; WebKit's routing does not see these requests.
  test.skip(browserName !== 'chromium', "Chromium's activation of a new service worker");
  // The reader's files answered slowly, as on a phone's network, so that the new version is found while they load: without the fix, 15 runs
  // out of 15 failed at 100 ms, fewer above.
  let asked = false;
  await context.route(/\/lecteur\//, async (route) => {
    asked = true;
    await new Promise((resolve) => setTimeout(resolve, 100));
    await route.fallback();
  });
  await openAs(page, tokenFor(browserName, 'update'), 'Agathe');
  await expect.poll(() => asked).toBe(true);
  await watch(page);

  // Minutes on Chromium when the new service worker is left installed (`src/update/appUpdate.ts`).
  const reloaded = page.waitForEvent('load', { timeout: 10_000 });
  await deploy(info, 'while the reader preloads');
  await comeBack(page);
  await reloaded;
  expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(false);
});

test('a new version found while the page sends requests reloads the page within seconds, each time', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', "Chromium's activation of a new service worker");
  await openAs(page, tokenFor(browserName, 'update'), 'Agathe');
  for (const round of [1, 2, 3]) {
    // Requests sent as the new service worker is installed, when the old one is let go, as the reads of a return to the foreground may be.
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed') {
            for (let i = 0; i < 5; i += 1) {
              void fetch(`/manifest.webmanifest?request=${String(i)}`).catch(() => undefined);
            }
          }
        });
      });
    });
    await watch(page);
    const reloaded = page.waitForEvent('load', { timeout: 10_000 });
    await deploy(info, `while the page sends requests, ${String(round)}`);
    await comeBack(page);
    await reloaded;
    expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(false);
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  }
});

test('a new version found when the app comes back to the foreground reloads the page at once, without a blank wait', async ({
  page,
  browserName,
}, info) => {
  await openAs(page, tokenFor(browserName, 'update'), 'Agathe');
  await watch(page);

  const reloaded = page.waitForEvent('load');
  await deploy(info, 'on the list');
  await comeBack(page);
  await reloaded;
  await expect(page.getByRole('link', { name: 'Ajouter une dépense' })).toBeVisible();
  expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(false);

  // Reloaded before the new service worker is activated, the page stays blank about a second on Chromium; once it is, it paints as fast as any
  // start.
  const firstPaint = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? Infinity);
  process.stdout.write(`[${info.project.name}] first paint after a new version: ${firstPaint.toFixed(0)} ms\n`);
  expect(firstPaint).toBeLessThan(500);
});

test('a new version is found by a page left open, never coming back to the foreground, at the next read of the group', async ({
  page,
  browserName,
}, info) => {
  await openAs(page, tokenFor(browserName, 'update'), 'Agathe');
  await watch(page);

  const reloaded = page.waitForEvent('load');
  await deploy(info, 'on a page left open');
  // The read of the group the page sends every 30 s while it is shown, brought forward by `online`, which sends the same one: the answer names
  // another version of the app.
  await wake(page);
  await reloaded;
  await expect(page.getByRole('link', { name: 'Ajouter une dépense' })).toBeVisible();
  expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(false);
});

test('a new version that takes time to install shows the update screen until the page reloads', async ({ page, browserName }, info) => {
  await openAs(page, tokenFor(browserName, 'update'), 'Agathe');
  await watch(page);

  const reloaded = page.waitForEvent('load');
  const undeploy = await deploySlowInstall(info, 'slow install', 'logo.svg');
  try {
    await comeBack(page);
    await expect(updateScreen(page)).toBeVisible();
    await expect(updateScreen(page).getByRole('status')).toHaveText('Ça prend quelques secondes.');
    expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(true);

    await reloaded;
    expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(false);
    await expect(page.getByRole('link', { name: 'Ajouter une dépense' })).toBeVisible();
    await expect(updateScreen(page)).toHaveCount(0);
  } finally {
    await undeploy();
  }
});

test('a new version that fails to install takes the update screen away, the page going on', async ({ page, browserName }, info) => {
  await openAs(page, tokenFor(browserName, 'update'), 'Agathe');
  await watch(page);

  const undeploy = await deploySlowInstall(info, 'failed install', 'missing.svg');
  try {
    await comeBack(page);
    await expect(updateScreen(page)).toBeVisible();
    await expect(updateScreen(page)).toHaveCount(0);
    expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(true);
    await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
    await expect(page.getByLabel('Quoi', { exact: true })).toBeVisible();
  } finally {
    await undeploy();
  }
});
