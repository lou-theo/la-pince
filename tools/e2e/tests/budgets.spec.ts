import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { computeBalances, computeEffect, convertTricount, suggestTransfers } from '@la-pince/core';
// The test of Playwright, not that of `./app.ts`: its clock would fake `performance.now`, which the budgets measure by; the real day is kept.
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';

import { demoGroup } from '../src/corpus.ts';
import { budgetGroup } from '../src/groups.ts';
import { appUrl, fillTitle, openAs } from './app.ts';

// Recording a trace would slow the page these budgets time, set on CI runs without one.
test.use({ trace: 'off' });

/** Budgets on the corpus repeated 10 times (about 2,700 operations); targets and how limits are set: docs/architecture/tests.md, Performance; the CI measures they rest on: PR #14, and PR #112 for catching up from 0. */
const budgets = {
  // Ceiling set by the maintainer rather than twice the CI measure (5 to 9 ms), which failed on runner noise alone.
  balancesMs: 100,
  offlineOpenMs: 550,
  // Against the app of the base, timed in turn on the same machine: the same code against itself came out from 15 % faster to 16 % slower in
  // 40 comparisons on ten machines of the CI, whose speed alone takes the time itself from 26 to 42 ms. The ceiling catches what adds up change after change.
  entrySlowdownPercent: 25,
  entryVisibleMs: 80,
  // The first opening of a large group, rare: 1.5 times the highest CI measure (2,002 ms), docs/decisions/budgets-de-performance.md.
  catchUpMs: 3_000,
  // What a single change may add to the JS of the shell over its base, not a ceiling (docs/decisions/budget-de-la-coquille.md).
  shellGrowthKb: 10,
  // Measured at 81 Ko on emojibase-data 18: a version of emojibase adds a few dozen emoji, a new field or language would cross it.
  emojiCatalogKb: 100,
  // Measured at 2,166 Ko: a size, which does not vary from one run to the next; a core with the legacy engine (2,455 Ko) or the full French model
  // (7,600 Ko) crosses it.
  readerKb: 2_300,
};

// Measured on one browser: the budgets watch the app, not the engines; the computation of the core runs in the Node of the test runner, V8 as in Chromium.
test.skip(({ browserName }) => browserName !== 'chromium', 'Budgets measured on Chromium only');

function measure(name: string, value: number, unit: string, budget?: number) {
  const line = `${name} : ${value.toFixed(1)} ${unit}${budget === undefined ? '' : ` (budget ${String(budget)} ${unit})`}`;
  test.info().annotations.push({ type: 'mesure', description: line });
  // In the CI log, where the bases of the budgets are read.
  process.stdout.write(`MESURE ${line}\n`);
}

function report(name: string, value: number, unit: string, budget: number) {
  measure(name, value, unit, budget);
  expect(value, name).toBeLessThan(budget);
}

// One entry alone varied from simple to double on the CI: the budgets hold the median of 9 entries, after two left out, the first slower in local runs.
const entryRuns = 9;

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;

test('balances and suggested transfers of 2,500 operations', () => {
  const group = convertTricount(demoGroup(budgetGroup.token, budgetGroup.copies));
  expect(group.operations.length).toBeGreaterThan(2_400);
  const runs = Array.from({ length: 21 }, () => {
    const start = performance.now();
    suggestTransfers(computeBalances(group.operations.map((operation) => computeEffect(operation.id, operation.entry))));
    return performance.now() - start;
  });
  report('soldes et remboursements (cœur, Node)', median(runs), 'ms', budgets.balancesMs);
});

/** Kilobytes of the scripts of a built app, each compressed. */
async function shellKb(dist: string): Promise<number> {
  const assets = join(dist, 'assets');
  const scripts = (await readdir(assets)).filter((file) => file.endsWith('.js'));
  let bytes = 0;
  for (const file of scripts) {
    bytes += gzipSync(await readFile(join(assets, file))).length;
  }
  return bytes / 1024;
}

test('JS of the shell, compressed, against its base', async () => {
  const kb = await shellKb(process.env.E2E_DIST ?? '');
  measure('JS de la coquille (gzip)', kb, 'Ko');
  // The app of the base, built apart by the CI (.github/workflows/verifier.yml); a local run may point to one, or goes without the comparison.
  const base = process.env.E2E_BASE_DIST;
  if (base === undefined) {
    expect(process.env.CI, 'the CI sets E2E_BASE_DIST').toBeUndefined();
    test.info().annotations.push({ type: 'mesure', description: 'JS de la coquille : sans E2E_BASE_DIST, écart avec la base non contrôlé' });
    return;
  }
  const baseKb = await shellKb(base);
  measure('JS de la coquille de la base (gzip)', baseKb, 'Ko');
  report('JS de la coquille, écart avec la base (gzip)', kb - baseKb, 'Ko', budgets.shellGrowthKb);
});

test('catalog of emoji, compressed', async () => {
  const assets = join(process.env.E2E_DIST ?? '', 'assets');
  const catalogs = (await readdir(assets)).filter((file) => file.startsWith('emoji-catalog') && file.endsWith('.json'));
  expect(catalogs).toHaveLength(1);
  const bytes = gzipSync(await readFile(join(assets, catalogs[0] ?? ''))).length;
  report('catalogue des emoji (gzip)', bytes / 1024, 'Ko', budgets.emojiCatalogKb);
});

test('reader of tickets preloaded, compressed', async () => {
  const root = join(process.env.E2E_DIST ?? '', 'lecteur');
  const directories = await readdir(root);
  expect(directories).toHaveLength(1);
  const directory = join(root, directories[0] ?? '');
  const files = (await readdir(directory)).filter((file) => file.endsWith('.js') || file.endsWith('.gz'));
  // As transferred: the French data is already compressed, the scripts compressed by the host. A phone keeps one core, the heaviest counted.
  const size = async (file: string) => {
    const bytes = await readFile(join(directory, file));
    return file.endsWith('.gz') ? bytes.length : gzipSync(bytes).length;
  };
  const cores = files.filter((file) => file.startsWith('tesseract-core-'));
  expect(cores).toHaveLength(3);
  let bytes = Math.max(...(await Promise.all(cores.map(size))));
  for (const file of files.filter((other) => !cores.includes(other))) {
    bytes += await size(file);
  }
  expect(files).toHaveLength(7);
  report('lecteur précaché (gzip, cœur le plus lourd)', bytes / 1024, 'Ko', budgets.readerKb);
});

type Painted = WeakMap<Node, Promise<number>>;

/**
 * Run in the page before its own scripts: stamps each node added to the document with the `performance.now()` of the first frame drawn with it,
 * counted from the start of the page's navigation. A message posted from `requestAnimationFrame` is handled once that frame is drawn.
 */
function stampPaints() {
  const painted: Painted = new WeakMap();
  Object.assign(window, { painted });
  new MutationObserver((records) => {
    const at = new Promise<number>((resolve) => {
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          resolve(performance.now());
        };
        channel.port2.postMessage(null);
      });
    });
    for (const record of records) {
      for (const node of record.addedNodes) {
        painted.set(node, at);
      }
    }
  }).observe(document, { childList: true, subtree: true });
}

/**
 * Time from the start of the page's navigation to the first frame drawn with what `locator` finds, read in the page once Playwright sees it:
 * a measure taken around `toBeVisible` falls on the steps of its backoff between two checks (docs/architecture/tests.md, Performance).
 */
async function shownAt(locator: Locator, timeout?: number): Promise<number> {
  await expect(locator).toBeVisible(timeout === undefined ? {} : { timeout });
  return locator.evaluate((element) => {
    const { painted } = window as unknown as { painted: Painted };
    // A node added with its parent is stamped through the root of the subtree added.
    for (let node: Node | null = element; node !== null; node = node.parentNode) {
      const at = painted.get(node);
      if (at !== undefined) {
        return at;
      }
    }
    throw new Error('Node added before the stamps');
  });
}

test('catching up from 0, opening offline up to the balances', async ({ page, context }) => {
  await page.addInitScript(stampPaints);
  // From the link to « who am I », shown once the whole group is read.
  await page.goto(`${appUrl()}/g/${budgetGroup.token}`);
  report('rattrapage depuis 0', await shownAt(page.getByRole('button', { name: 'Agathe', exact: true }), 20_000), 'ms', budgets.catchUpMs);

  await openAs(page, budgetGroup.token, 'Agathe');
  await page.getByRole('link', { name: 'Soldes', exact: true }).click();
  await context.setOffline(true);
  await page.reload();
  const balances = page.getByRole('region', { name: 'Soldes' }).getByRole('link').first();
  report('ouverture hors ligne jusqu’aux soldes', await shownAt(balances), 'ms', budgets.offlineOpenMs);

  // The list, each line with its emoji: measured without a budget until the CI gives a base (docs/architecture/tests.md).
  await page.getByRole('link', { name: 'Dépenses', exact: true }).click();
  await page.reload();
  measure('ouverture hors ligne jusqu’à la liste', await shownAt(page.locator('main a[href*="/operations/"]').first()), 'ms');
});

/** Milliseconds from the click that adds an expense to the expense on screen, checked at each frame. */
async function timeEntry(page: Page, title: string): Promise<number> {
  // The list, from its menu at the first entry, then back from the detail of the one before, which has no menu.
  await page.getByRole('link', { name: /^(Dépenses|Retour aux dépenses)$/ }).click();
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, title);
  await page.getByLabel('Montant', { exact: true }).fill('12,00');
  // Measured in the page, without the round trips of the test driver.
  return page.evaluate(
    (expected) =>
      new Promise<number>((resolve, reject) => {
        const button = document.querySelector<HTMLButtonElement>('form button[type="submit"]');
        if (button === null) {
          reject(new Error('No button to add the expense'));
          return;
        }
        const clicked = performance.now();
        const look = () => {
          if ([...document.querySelectorAll('h1, h2')].some((heading) => heading.textContent === expected)) {
            resolve(performance.now() - clicked);
          } else if (performance.now() - clicked > 10_000) {
            reject(new Error('The expense added is not shown'));
          } else {
            requestAnimationFrame(look);
          }
        };
        button.click();
        look();
      }),
    title,
  );
}

/** A phone of its own on the budget group, offline so that no exchange with the server falls in a measure. */
async function phoneToTime(browser: Browser, url: string): Promise<{ readonly page: Page; readonly warmUp: number }> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await openAs(page, budgetGroup.token, 'Agathe', url);
    await context.setOffline(true);
    const warmUp = await timeEntry(page, 'Chauffe');
    // Left out too: the first to start from the detail, as those timed do.
    await timeEntry(page, 'Chauffe 2');
    return { page, warmUp };
  } catch (error) {
    await context.close();
    throw error;
  }
}

/** The phone on the app of the base; none when a change of the screens leaves these steps unable to drive the app before it: the ceiling alone then holds. */
async function basePhone(browser: Browser, url: string): Promise<Awaited<ReturnType<typeof phoneToTime>> | undefined> {
  try {
    return await phoneToTime(browser, url);
  } catch (error) {
    const line = `saisie visible de la base : non mesurée, écart non contrôlé (${String(error).split('\n', 1)[0] ?? ''})`;
    test.info().annotations.push({ type: 'mesure', description: line });
    process.stdout.write(`MESURE ${line}\n${process.env.CI === undefined ? '' : `::warning::${line}\n`}`);
    return undefined;
  }
}

test('an entry shown, against its base', async ({ browser }) => {
  test.setTimeout(120_000);
  const baseUrl = process.env.E2E_BASE_APP_URL;
  if (baseUrl === undefined) {
    expect(process.env.CI, 'the CI sets E2E_BASE_DIST').toBeUndefined();
  }
  const base = baseUrl === undefined ? undefined : await basePhone(browser, baseUrl);
  const { page, warmUp } = await phoneToTime(browser, appUrl());
  const shown: number[] = [];
  const baseShown: number[] = [];
  // In turn, so that a machine that slows down on the way slows both, each first one time out of two: always second, the same code came out faster.
  for (let entry = 1; entry <= entryRuns; entry++) {
    const title = `Mesure ${String(entry)}`;
    if (base !== undefined && entry % 2 === 1) {
      baseShown.push(await timeEntry(base.page, title));
    }
    shown.push(await timeEntry(page, title));
    if (base !== undefined && entry % 2 === 0) {
      baseShown.push(await timeEntry(base.page, title));
    }
  }
  await Promise.all([page.context().close(), base?.page.context().close()]);
  const values = (times: readonly number[]) => times.map((value) => value.toFixed(1)).join(', ');
  const runs = `médiane de ${String(entryRuns)}`;
  if (base !== undefined) {
    measure(`saisie visible de la base, ${runs} (${values(baseShown)} ; chauffe ${base.warmUp.toFixed(1)})`, median(baseShown), 'ms');
  }
  report(`saisie visible, ${runs} (${values(shown)} ; chauffe ${warmUp.toFixed(1)})`, median(shown), 'ms', budgets.entryVisibleMs);
  if (base !== undefined) {
    report('saisie visible, écart avec la base', (median(shown) / median(baseShown) - 1) * 100, '%', budgets.entrySlowdownPercent);
  }
});
