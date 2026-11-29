import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, type Page, test, type TestInfo } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { openAs } from './app.ts';

/** A new deployment: the service worker changes, as with any new build. */
async function deploy(info: TestInfo, label: string): Promise<void> {
  const dist = process.env.E2E_DIST;
  if (dist === undefined) {
    throw new Error('E2E_DIST is set by the global setup');
  }
  await appendFile(join(dist, 'sw.js'), `\n// e2e deployment for ${info.project.name}, ${label}\n`);
}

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

test('a new version waits for the expense being entered, then reloads the page once it is given up', async ({ page }, info) => {
  await openAs(page, tokenFor(info.project.name, 'update'), 'Agathe');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await page.getByLabel('Quoi', { exact: true }).fill('Saisie en cours');
  await watch(page);

  await deploy(info, 'during an entry');
  await comeBack(page);
  await page.waitForFunction(() => 'e2eControllerChanged' in window && window.e2eControllerChanged === true);
  // The page reloads once the new service worker is activated, about a second later on Chromium: a reload that was due has started by then.
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  await page.waitForTimeout(500);

  expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(true);
  await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('Saisie en cours');

  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Fermer' }).click();
  await page.getByRole('button', { name: 'Oui, abandonner' }).click();
  await reloaded;
  await expect(page.getByRole('link', { name: 'Ajouter une dépense' })).toBeVisible();
  expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(false);
});

test('a new version found when the app comes back to the foreground reloads the page at once, without a blank wait', async ({ page }, info) => {
  await openAs(page, tokenFor(info.project.name, 'update'), 'Agathe');
  await watch(page);

  const reloaded = page.waitForEvent('load');
  await deploy(info, 'on the list');
  await comeBack(page);
  await reloaded;
  await expect(page.getByRole('link', { name: 'Ajouter une dépense' })).toBeVisible();
  expect(await page.evaluate(() => 'e2eSamePage' in window)).toBe(false);

  // Reloaded before the new service worker is activated, the page stays blank about a second on Chromium; once it is, it paints as fast as any
  // start. Past half a second, a screen saying that a new version installs would be due.
  const firstPaint = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? Infinity);
  process.stdout.write(`[${info.project.name}] first paint after a new version: ${firstPaint.toFixed(0)} ms\n`);
  expect(firstPaint).toBeLessThan(500);
});
