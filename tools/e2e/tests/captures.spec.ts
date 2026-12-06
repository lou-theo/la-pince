import {
  captureVersion,
  convertTricount,
  encodeStoredCapture,
  operationBatchResponseSchema,
  operationSchema,
  receiptCaptureReadSchema,
} from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, openAs, wake } from './app.ts';

// A reading of an invented order, its boxes in pixels of the JPEG below.
const reading = receiptCaptureReadSchema.parse({
  status: 'read',
  platform: 'unknown',
  rows: [
    { role: 'dish', box: { x0: 20, y0: 100, x1: 700, y1: 130 }, text: 'Plat inventé', amount: 1250, quantity: 1 },
    { role: 'total', box: { x0: 20, y0: 400, x1: 700, y1: 430 }, text: 'Total 12,50 €', amount: 1250 },
  ],
});

/** A JPEG of 720 × 480 drawn by the page's canvas, as wide as a kept capture. */
async function drawnJpeg(page: Page): Promise<Uint8Array<ArrayBuffer>> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 480;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no 2d context');
    }
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 720, 480);
    context.fillStyle = '#222';
    context.fillRect(20, 100, 680, 30);
    return canvas.toDataURL('image/jpeg', 0.6).split(',')[1] ?? '';
  });
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

/** Whether the cache of the captures holds each address. */
const cached = (page: Page, urls: readonly string[]) =>
  page.evaluate(async (addresses) => {
    const cache = await caches.open('la-pince-captures');
    return Promise.all(addresses.map(async (address) => (await cache.match(address)) !== undefined));
  }, urls);

test('a capture kept with an expense is preloaded after the group is read, served offline by the service worker, and leaves with the group', async ({
  page,
  context,
}, info) => {
  const token = tokenFor(info.project.name, 'captures');
  const { members } = convertTricount(demoGroup(token));
  const payer = members.find((member) => member.name === 'Agathe')?.id;
  await openAs(page, token, 'Agathe');

  // Through the API, as the outbox of another phone sends it: the value first, then the revision that cites it.
  const jpeg = await drawnJpeg(page);
  const value = encodeStoredCapture({ reading, jpeg });
  const version = await captureVersion(value);
  // The server knows operation ids across groups: one per browser.
  const id = `e2e-captures-${info.project.name}`;
  const image = `/api/groups/${token}/operations/${id}/captures/${version}`;
  const sent = await fetch(`${appUrl()}${image}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: value });
  expect(sent.status).toBe(204);
  const operation = operationSchema.parse({
    id,
    revisionId: `${id}-r1`,
    title: 'Livraison',
    date: '2026-12-04',
    entry: { version: 1, kind: 'expense', payer, lines: [{ member: payer, amount: 1250 }] },
    captures: [{ version }],
  });
  const written = await fetch(`${appUrl()}/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations: [operation] }) });
  expect(operationBatchResponseSchema.parse(await written.json()).results).toMatchObject([{ status: 'written' }]);

  // Loaded in the background once the group is read again.
  await wake(page);
  await expect.poll(() => cached(page, [image, `${image}/reading`])).toStrictEqual([true, true]);
  // A capture the server does not keep is never kept: it may be there at the next try.
  const missing = `/api/groups/${token}/operations/${id}/captures/AAAAAAAAAAAAAAAAAAAAAA`;
  expect(await page.evaluate(async (address) => (await fetch(address)).status, missing)).toBe(404);
  expect(await cached(page, [missing])).toStrictEqual([false]);

  // Served without network after a restart, from the cache of the captures, not from the server.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Je suis Agathe')).toBeVisible();
  const served = await page.evaluate(async (address) => {
    // Past the browser's HTTP cache, which the server's `Cache-Control` fills too: only the service worker can answer.
    const [picture, read] = await Promise.all([fetch(address, { cache: 'no-store' }), fetch(`${address}/reading`, { cache: 'no-store' })]);
    return {
      type: picture.headers.get('Content-Type'),
      bytes: Array.from(new Uint8Array(await picture.arrayBuffer())),
      reading: (await read.json()) as unknown,
    };
  }, image);
  expect(served).toStrictEqual({ type: 'image/jpeg', bytes: Array.from(jpeg), reading });
  await context.setOffline(false);
  await wake(page);

  await page.getByRole('link', { name: 'Je suis Agathe', exact: true }).click();
  await page.getByRole('button', { name: 'Retirer ce groupe du téléphone' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Retirer', exact: true }).click();
  await expect(page).toHaveURL(`${appUrl()}/`);
  await expect.poll(() => cached(page, [image, `${image}/reading`])).toStrictEqual([false, false]);
});
