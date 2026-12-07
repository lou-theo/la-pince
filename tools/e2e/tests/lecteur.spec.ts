import { expect, type Page, test } from '@playwright/test';

import { appUrl } from './app.ts';

const READER_CACHE = 'la-pince-lecteur';

/** Paths of the reader's files kept on this phone. */
const kept = (page: Page) =>
  page.evaluate(async (name) => (await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname).sort(), READER_CACHE);

test('the reader is kept in the background after the first load, then served offline to the page and to a worker of its own', async ({
  page,
  context,
}) => {
  // The page without group: the reader belongs to the phone, preloaded wherever the app opens.
  await page.goto(appUrl());
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await expect.poll(() => kept(page), { timeout: 30_000 }).toHaveLength(5);
  const paths = await kept(page);
  const directory = paths[0]?.replace(/[^/]+$/, '') ?? '';
  expect(directory).toMatch(/^\/lecteur\/[0-9a-f]+\/$/);
  // One core, the one this browser's WebAssembly runs (relaxed SIMD in the Chromium and the WebKit of Playwright).
  expect(paths.map((path) => path.slice(directory.length))).toStrictEqual([
    'fra.traineddata.gz',
    expect.stringMatching(/^lecture-[0-9a-f]+\.js$/),
    expect.stringMatching(/^tesseract-core-(relaxedsimd|simd)-lstm\.wasm\.js$/),
    'tesseract.esm.min.js',
    'worker.min.js',
  ]);

  await context.setOffline(true);
  // The reading of the captures and the library imported by the page, then a dedicated worker of the same origin that loads its core by `importScripts` and fetches the French
  // data: each from the cache through the service worker of the page, which serves a worker's requests too. Without the data, the start never ends
  // (tried): the test fails by its timeout.
  const core = paths.find((path) => path.includes('tesseract-core-')) ?? '';
  const readingPath = paths.find((path) => path.includes('/lecture-')) ?? '';
  const started = await page.evaluate(
    async ({ dir, corePath, readingUrl }) => {
      interface Worker {
        readonly terminate: () => Promise<unknown>;
      }
      interface Library {
        readonly createWorker: (language: string, oem: number, options: Record<string, unknown>) => Promise<Worker>;
      }
      const reading = (await import(/* @vite-ignore */ readingUrl)) as Record<string, unknown>;
      if (typeof reading.createCaptureReader !== 'function' || typeof reading.readTicket !== 'function') {
        return false;
      }
      const library = (await import(/* @vite-ignore */ `${dir}tesseract.esm.min.js`)) as { readonly default: Library };
      // Engine 1: LSTM only, the one of the cores served.
      const worker = await library.default.createWorker('fra', 1, {
        workerPath: `${dir}worker.min.js`,
        corePath,
        langPath: dir,
        workerBlobURL: false,
        cacheMethod: 'none',
      });
      await worker.terminate();
      return true;
    },
    { dir: directory, corePath: core, readingUrl: readingPath },
  );
  expect(started).toBe(true);
});
