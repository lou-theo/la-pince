import {
  type CaptureVersion,
  captureVersion,
  changesResponseSchema,
  convertTricount,
  encodeStoredCapture,
  operationBatchResponseSchema,
  operationSchema,
  readReceiptOrder,
  receiptCaptureReadSchema,
} from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, openAs, wake } from './app.ts';
import { keptCapture, pauletteBottom, pauletteTop, receiptCapture } from './receipt.ts';

// The reader of the page reads a capture added for real (Tesseract.js), its download included.
const READ_TIMEOUT = 60_000;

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

test('an expense kept with its captures opens in « Modifier » on another phone, online then offline, and a capture taken out leaves with its lines', async ({
  browser,
}, info) => {
  test.setTimeout(90_000);
  const token = tokenFor(info.project.name, 'captures-edit');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id ?? '';
  const [agathe, basile, capucine] = ['Agathe', 'Basile', 'Capucine'].map(idOf);
  const three = [agathe, basile, capucine];

  // As the outbox of a first phone sends an expense with a receipt: the value of each capture, then the revision that cites them.
  const id = `e2e-captures-edit-${info.project.name}`;
  const kept = [await keptCapture(browser, pauletteTop), await keptCapture(browser, pauletteBottom)];
  const versions: CaptureVersion[] = [];
  for (const capture of kept) {
    const value = encodeStoredCapture(capture);
    const version = await captureVersion(value);
    const sent = await fetch(`${appUrl()}/api/groups/${token}/operations/${id}/captures/${version}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: value,
    });
    expect(sent.status).toBe(204);
    versions.push(version);
  }
  const read = readReceiptOrder(kept.map((capture) => capture.reading));
  if (read.kind !== 'order') {
    throw new Error('the two captures read as one order');
  }
  const { dishes, fees } = read.order;
  // The first three dishes each to one, the rest shared by the three.
  const items = [
    ...dishes.map((dish, index) => ({
      label: dish.label,
      // Its choices, as the import fills its description.
      ...(dish.options === undefined ? {} : { description: dish.options.join(', ') }),
      amount: dish.amounts.reduce((sum, amount) => sum + amount, 0),
      members: index < 3 ? [three[index]] : three,
    })),
    ...fees.map((fee) => ({ label: fee.label, amount: fee.amount, members: three })),
  ];
  const revision = (revisionId: string) =>
    operationSchema.parse({
      id,
      revisionId,
      title: 'Chez Paulette Burgers',
      date: '2026-12-04',
      entry: { version: 2, kind: 'expense', payer: agathe, total: 6518, lines: [], items },
      captures: versions.map((version) => ({ version })),
    });
  const written = await fetch(`${appUrl()}/api/groups/${token}/operations`, {
    method: 'POST',
    body: JSON.stringify({ operations: [revision(`${id}-r1`)] }),
  });
  expect(operationBatchResponseSchema.parse(await written.json()).results).toMatchObject([{ status: 'written' }]);

  // Another phone opens the group: its captures preloaded in the background, then « Modifier la dépense ».
  const context = await browser.newContext();
  const page = await context.newPage();
  await openAs(page, token, 'Basile');
  const images = versions.map((version) => `/api/groups/${token}/operations/${id}/captures/${version}`);
  await expect.poll(() => cached(page, [...images, ...images.map((image) => `${image}/reading`)])).toStrictEqual([true, true, true, true]);
  const edit = `${appUrl()}/g/${token}/operations/${id}/modifier`;
  const band = page.getByRole('region', { name: '2 captures de la commande' });
  const viewer = page.getByRole('dialog', { name: /^Capture \d sur \d$/ });

  for (const offline of [false, true]) {
    await context.setOffline(offline);
    await page.goto(edit);
    await expect(band.getByText('gardées avec la dépense')).toBeVisible();
    await expect(band.getByRole('img', { name: 'Capture 2' })).toBeVisible();
    await band.getByRole('button', { name: 'Voir la capture 2' }).click();
    const second = viewer.getByRole('region', { name: 'Capture 2' });
    await expect(second.getByText('Lu sur la capture 2')).toBeVisible();
    await expect(second.getByText('compté une fois')).toBeVisible();
    await expect(second.getByRole('img', { name: 'Capture 2' })).toBeVisible();
    // A line opens the sheet of its separate amount, as the import's viewer does.
    await second.getByRole('button', { name: /^Frites patates douces/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Montant à part' });
    await expect(sheet.getByText('Lu sur la capture 2')).toBeVisible();
    await sheet.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(sheet).toBeHidden();
    await viewer.getByRole('button', { name: 'Fermer', exact: true }).click();
    await expect(viewer).toBeHidden();
  }
  await context.setOffline(false);

  // Capture 2 out: its fries and its fees leave, their 9,98 € going to the rest; the version saved cites capture 1 only.
  await page.goto(edit);
  await band.getByRole('button', { name: 'Voir la capture 2' }).click();
  await viewer.getByRole('button', { name: 'Retirer la capture 2' }).click();
  const removal = page.getByRole('dialog', { name: 'Retirer la capture 2 ?' });
  await expect(removal.getByText(/^Leur montant \(9,98\s€\) va au reste\.$/u)).toBeVisible();
  await removal.getByRole('button', { name: 'Retirer la capture', exact: true }).click();
  await expect(viewer.getByRole('heading', { level: 1 })).toHaveText('Capture 1 sur 1');
  await viewer.getByRole('button', { name: 'Fermer', exact: true }).click();
  await expect(page.getByRole('region', { name: '1 capture de la commande' })).toBeVisible();
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${token}/operations/${id}`);
  await expect
    .poll(async () => {
      const changes = changesResponseSchema.parse(await (await fetch(`${appUrl()}/api/groups/${token}/changes`)).json());
      const last = changes.changes.findLast((change) => change.id === id);
      return last !== undefined && 'entry' in last && last.entry.version === 2
        ? { captures: last.captures, labels: last.entry.items?.map((item) => item.label), total: last.entry.total }
        : undefined;
    })
    .toStrictEqual({ captures: [{ version: versions[0] }], labels: items.slice(0, 4).map((item) => item.label), total: 6518 });
  await context.close();
});

test('a capture added in « Modifier » to an expense kept with one capture is read after it, brings its new lines only, and reaches another phone', async ({
  browser,
}, info) => {
  test.setTimeout(150_000);
  const token = tokenFor(info.project.name, 'captures-add');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id ?? '';
  const [agathe, basile, capucine] = ['Agathe', 'Basile', 'Capucine'].map(idOf);
  const three = [agathe, basile, capucine];

  // A first phone saved the expense with the top of the order only, its amount typed as the sum of its dishes: the fries and the fees not read.
  const id = `e2e-captures-add-${info.project.name}`;
  const top = await keptCapture(browser, pauletteTop);
  const value = encodeStoredCapture(top);
  const version = await captureVersion(value);
  const sent = await fetch(`${appUrl()}/api/groups/${token}/operations/${id}/captures/${version}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: value,
  });
  expect(sent.status).toBe(204);
  const read = readReceiptOrder([top.reading]);
  if (read.kind !== 'order') {
    throw new Error('the top of the order reads as one order');
  }
  const items = read.order.dishes.map((dish, index) => ({
    label: dish.label,
    ...(dish.options === undefined ? {} : { description: dish.options.join(', ') }),
    amount: dish.amounts.reduce((sum, amount) => sum + amount, 0),
    members: index < 3 ? [three[index]] : three,
  }));
  const operation = operationSchema.parse({
    id,
    revisionId: `${id}-r1`,
    title: 'Chez Paulette Burgers',
    date: '2026-12-04',
    entry: { version: 2, kind: 'expense', payer: agathe, total: 5520, lines: [], items },
    captures: [{ version }],
  });
  const written = await fetch(`${appUrl()}/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations: [operation] }) });
  expect(operationBatchResponseSchema.parse(await written.json()).results).toMatchObject([{ status: 'written' }]);

  const bottom = await receiptCapture(browser, pauletteBottom);
  const [basileContext, agatheContext] = [await browser.newContext(), await browser.newContext()];
  const [page, other] = [await basileContext.newPage(), await agatheContext.newPage()];
  await openAs(page, token, 'Basile');
  await openAs(other, token, 'Agathe');
  const edit = `${appUrl()}/g/${token}/operations/${id}/modifier`;

  // Basile adds the bottom of the order: read after the capture kept, the wrap on both counted once.
  await page.goto(edit);
  const kept = page.getByRole('region', { name: '1 capture de la commande' });
  await expect(kept.getByRole('img', { name: 'Capture 1' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await kept.getByRole('button', { name: 'Ajouter une capture' }).click();
  await (await chooser).setFiles({ name: 'commande-2.png', mimeType: 'image/png', buffer: bottom });
  await expect(page.getByText('Capture 2 ajoutée : 3 lignes nouvelles.')).toBeVisible({ timeout: READ_TIMEOUT });
  // The amount typed kept until the one of the ticket is taken.
  await expect(page.getByText(/Montant tapé 55,20\s€, le ticket dit 65,18\s€\./u)).toBeVisible();
  await page.getByRole('button', { name: /^Prendre 65,18/u }).click();
  const split = page.getByRole('region', { name: '2 captures · total contrôlé' });
  await expect(split.getByText('2 captures seront gardées, visibles par tout le groupe.')).toBeVisible();
  await expect(page.getByText('1 plat à attribuer')).toBeVisible();
  await page
    .getByRole('list', { name: 'Montants à part' })
    .getByRole('button', { name: /^Frites patates douces/ })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Montant à part' });
  await expect(sheet.getByText('Lu sur la capture 2', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'Basile (moi)', exact: true }).click();
  await sheet.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.getByText('Tout est attribué')).toBeVisible();
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${token}/operations/${id}`);

  // The version saved cites the capture kept first, then the one added; the lines kept as they were, the fries and the fees after them.
  const saved = async () => {
    const changes = changesResponseSchema.parse(await (await fetch(`${appUrl()}/api/groups/${token}/changes`)).json());
    const last = changes.changes.findLast((change) => change.id === id);
    return last !== undefined && 'entry' in last && last.entry.version === 2 && last.captures?.length === 2 ? last : undefined;
  };
  await expect.poll(saved, { timeout: 20_000 }).toBeDefined();
  const last = await saved();
  if (last === undefined || !('entry' in last) || last.entry.version !== 2) {
    throw new Error('the expense saved with its capture added');
  }
  expect(last.captures?.[0]).toStrictEqual({ version });
  expect(last.entry.total).toBe(6518);
  expect(last.entry.items?.map((item) => [item.label, item.amount, item.members])).toStrictEqual([
    ...items.map((item) => [item.label, item.amount, item.members]),
    ['Frites patates douces', 450, [basile]],
    ['Frais de service', 249, three],
    ['Frais de livraison', 299, three],
  ]);

  // Agathe's phone, open meanwhile, reads the new version: its fries on the detail, then the two captures in « Modifier ».
  await other.goto(`${appUrl()}/g/${token}/operations/${id}`);
  await wake(other);
  await expect(other.getByText('Frites patates douces').first()).toBeVisible();
  await other.goto(edit);
  const both = other.getByRole('region', { name: '2 captures de la commande' });
  await expect(both.getByRole('img', { name: 'Capture 2' })).toBeVisible();
  await basileContext.close();
  await agatheContext.close();
});
