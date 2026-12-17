import { changesResponseSchema, convertTricount, receiptCaptureReadSchema } from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { effectOf } from '../src/effect.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, cents, expectVersions, openAs, openTab, shownId, synced, wake } from './app.ts';
import { pauletteBottom, pauletteOrder, pauletteTop, receiptCapture } from './receipt.ts';

// The reader of the page reads a capture for real (Tesseract.js, both passes): a few seconds in a browser of the CI, its download included.
const READ_TIMEOUT = 60_000;

test('an expense with a receipt: the order read on an invented capture fills the expense, its dishes are assigned, saved to the cent', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(150_000);
  const token = tokenFor(info.project.name, 'ticket');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id;
  const capture = await receiptCapture(browser, pauletteOrder);
  await openAs(page, token, 'Agathe');
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();

  // The type chosen from the title opens the gallery of the phone in the same touch.
  await page.getByRole('button', { name: 'Nouvelle dépense, changer de type' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page
    .getByRole('dialog', { name: 'Type' })
    .getByRole('button', { name: /^Dépense avec ticket/ })
    .click();
  await (await chooser).setFiles({ name: 'commande.png', mimeType: 'image/png', buffer: capture });
  await expect(page.getByRole('heading', { level: 1, name: 'Dépense avec ticket, changer de type' })).toBeVisible();
  await expect(page.getByText('1 capture lue', { exact: true })).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(page.getByText('Vérifie le titre, le montant et la date.')).toBeVisible();
  await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('Chez Paulette Burgers');
  await expect(page.getByLabel('Montant', { exact: true })).toHaveValue('65,18');
  // The local server keeps images: the capture will be kept with the expense.
  await expect(page.getByText('1 capture sera gardée, visible par tout le groupe.')).toBeVisible();

  // Three of the group, checked after the reading: the fees read follow them.
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of ['Agathe (moi)', 'Basile', 'Capucine']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Passer à la répartition' }).click();
  await expect(page.getByText('1 capture · total contrôlé')).toBeVisible();
  await expect(page.getByText('5 plats à attribuer')).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);

  // Saved too early: the dishes left are asked about, and the split goes on.
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  const question = page.getByRole('dialog', { name: 'Il reste 5 plats à attribuer' });
  await question.getByRole('button', { name: 'Continuer la répartition' }).click();
  await expect(question).toHaveCount(0);

  const items = page.getByRole('list', { name: 'Montants à part' });
  // Two dishes of the same name, told apart by the choices read under their name, in their description.
  for (const [dish, member] of [
    [/^Burger classique\s*Cheddar/, 'Agathe (moi)'],
    [/^Burger classique\s*Bacon/, 'Basile'],
    [/^Menu poulet croustillant/, 'Capucine'],
  ] as const) {
    await items.getByRole('button', { name: dish }).click();
    const sheet = page.getByRole('dialog', { name: 'Montant à part' });
    // Where it was read: its row cut out of the capture.
    await expect(sheet.getByText('Lu sur la capture 1', { exact: true })).toBeVisible();
    await expect(sheet.getByRole('img', { name: 'La ligne lue sur la capture 1' })).toBeVisible();
    await sheet.getByRole('button', { name: member, exact: true }).click();
    await sheet.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(sheet).toBeHidden();
  }
  await page.getByRole('button', { name: 'Partager les 2 à 3' }).click();
  await expect(page.getByText('Tout est attribué')).toBeVisible();
  // « Part de chacun », folded on what is left, unfolded on the shares the detail will say.
  const shares = page.getByRole('button', { name: /^Part de chacun/ });
  await expect(shares).toContainText('reste 0,00');
  await shares.click();
  const previewed = await Promise.all(
    ['Agathe', 'Basile', 'Capucine'].map(async (name) => cents((await page.getByLabel(new RegExp(`^Part de ${name}`)).textContent()) ?? '')),
  );
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Chez Paulette Burgers' })).toBeVisible();

  // What the server holds: every line read, at its price, for the members it was given; the core's shares to the cent on the detail.
  const savedOperation = async () =>
    changesResponseSchema
      .parse(await (await fetch(`${appUrl()}/api/groups/${token}/changes`)).json())
      .changes.findLast((change) => change.title === 'Chez Paulette Burgers');
  await expect.poll(savedOperation, { timeout: 20_000 }).toBeDefined();
  const saved = await savedOperation();
  if (saved === undefined || !('entry' in saved)) {
    throw new Error('the expense with a receipt reached the server as an expense');
  }
  const three = [idOf('Agathe'), idOf('Basile'), idOf('Capucine')];
  expect(saved.entry).toMatchObject({
    version: 2,
    total: 6_518,
    items: [
      { label: 'Burger classique', description: 'Cheddar', amount: 1_390, members: [idOf('Agathe')] },
      { label: 'Burger classique', description: 'Bacon', amount: 1_390, members: [idOf('Basile')] },
      { label: 'Menu poulet croustillant', description: 'Sauce barbecue', amount: 1_550, members: [idOf('Capucine')] },
      { label: 'Wrap végétarien', amount: 1_190, members: three },
      { label: 'Frites patates douces', amount: 450, members: three },
      { label: 'Frais de service', amount: 249, members: three },
      { label: 'Frais de livraison', amount: 299, members: three },
    ],
  });
  const effect = effectOf(saved.id, saved.entry);
  const split = page.getByRole('region', { name: 'Répartition' });
  const totals = (await split.getByRole('list', { name: 'Part de chacun' }).getByRole('listitem').allTextContents()).map((line) =>
    cents(/(\d[\d\s]*,\d\d)\s€$/u.exec(line)?.[1] ?? ''),
  );
  const shareOf = (name: string) => effect.shares.find((share) => share.member === idOf(name))?.amount;
  expect(totals).toStrictEqual([shareOf('Agathe'), shareOf('Basile'), shareOf('Capucine')]);
  expect(previewed).toStrictEqual(totals);
  // Counted apart from the core: each one's dish, and a third of the 21,88 € shared (wrap, fries and the fees), 7,29 € or 7,30 €.
  for (const [index, dish] of [1_390, 1_390, 1_550].entries()) {
    expect([729, 730]).toContain((totals[index] ?? 0) - dish);
  }
  expect(totals.reduce((sum, share) => sum + share, 0)).toBe(6_518);

  // The capture kept: cited by the expense, its reduced JPEG and its reading read back from the server.
  expect(saved.captures).toHaveLength(1);
  const version = saved.captures?.[0]?.version ?? '';
  const captureUrl = `${appUrl()}/api/groups/${token}/operations/${saved.id}/captures/${version}`;
  const image = await fetch(captureUrl);
  expect(image.status).toBe(200);
  expect(image.headers.get('Content-Type')).toBe('image/jpeg');
  const jpeg = new Uint8Array(await image.arrayBuffer());
  expect([jpeg[0], jpeg[1]]).toStrictEqual([0xff, 0xd8]);
  const reading = receiptCaptureReadSchema.parse(await (await fetch(`${captureUrl}/reading`)).json());
  expect(reading.status).toBe('read');
  expect(reading.rows.filter((row) => row.role === 'dish').map((row) => row.amount)).toStrictEqual([1_390, 1_390, 1_550, 1_190, 450]);
  // Its boxes in pixels of the JPEG kept, 720 px wide at most.
  expect(Math.max(...reading.rows.map((row) => row.box.x1))).toBeLessThanOrEqual(720);
  await expect(page.getByText(/non gardée/)).toHaveCount(0);
});

test('the viewer of the captures: two invented captures read as one order, slid from one to the other, a line opened, a capture taken out', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(150_000);
  const token = tokenFor(info.project.name, 'ticket-viewer');
  const captures = [await receiptCapture(browser, pauletteTop), await receiptCapture(browser, pauletteBottom)];
  await openAs(page, token, 'Agathe');
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await page.getByRole('button', { name: 'Nouvelle dépense, changer de type' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page
    .getByRole('dialog', { name: 'Type' })
    .getByRole('button', { name: /^Dépense avec ticket/ })
    .click();
  await (await chooser).setFiles(captures.map((buffer, index) => ({ name: `commande-${String(index + 1)}.png`, mimeType: 'image/png', buffer })));
  await expect(page.getByText('2 captures lues', { exact: true })).toBeVisible({ timeout: READ_TIMEOUT });
  // The wrap on both captures counted once: the lines land on the total.
  await expect(page.getByLabel('Montant', { exact: true })).toHaveValue('65,18');
  await page.getByRole('button', { name: 'Passer à la répartition' }).click();
  await expect(page.getByText('2 captures · total contrôlé')).toBeVisible();

  // Opened on the second capture: the track placed on it once the dialog is laid out, not left on the first.
  await page.getByRole('button', { name: 'Voir la capture 2' }).click();
  const viewer = page.getByRole('dialog', { name: /^Capture \d sur \d$/ });
  await expect(viewer.getByRole('heading', { level: 1 })).toHaveText('Capture 2 sur 2');
  const first = viewer.getByRole('region', { name: 'Capture 1' });
  await expect(viewer.getByRole('img', { name: 'Capture 2' })).toBeInViewport();
  await expect(first.getByRole('img', { name: 'Capture 1' })).not.toBeInViewport();
  await viewer.getByRole('button', { name: 'Fermer', exact: true }).click();
  await expect(viewer).toBeHidden();

  await page.getByRole('button', { name: 'Voir la capture 1' }).click();
  await expect(viewer.getByRole('heading', { level: 1 })).toHaveText('Capture 1 sur 2');
  await expect(first.getByRole('img', { name: 'Capture 1' })).toBeVisible();
  // Two burgers of the same name, told apart by the choice under it.
  await expect(first.getByRole('button', { name: /^Burger classique\s*Cheddar/ })).toBeVisible();

  // Slid by the wheel of a trackpad, as a finger would: the browser's own scrolling, which stops on the next capture.
  await first.getByRole('img', { name: 'Capture 1' }).hover();
  await page.mouse.wheel(page.viewportSize()?.width ?? 0, 0);
  await expect(viewer.getByRole('heading', { level: 1 })).toHaveText('Capture 2 sur 2');
  const second = viewer.getByRole('region', { name: 'Capture 2' });
  await expect(second.getByText('compté une fois')).toBeVisible();

  // A line touched opens its separate amount over the viewer, closed back to it.
  await second.getByRole('button', { name: /^Frites patates douces/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Montant à part' });
  await sheet.getByRole('button', { name: 'Agathe (moi)', exact: true }).click();
  await sheet.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(viewer).toBeVisible();

  // Taken out: the lines read on it only leave, their amount to the rest; the order read again on the first.
  await viewer.getByRole('button', { name: 'Retirer la capture 2' }).click();
  const removal = page.getByRole('dialog', { name: 'Retirer la capture 2 ?' });
  await expect(removal.getByRole('listitem')).toHaveText([/^Frites patates douces/, /^Frais de service/, /^Frais de livraison/]);
  await expect(removal.getByText(/^Leur montant \(9,98\s€\) va au reste\.$/u)).toBeVisible();
  await removal.getByRole('button', { name: 'Retirer la capture', exact: true }).click();
  await expect(viewer.getByRole('heading', { level: 1 })).toHaveText('Capture 1 sur 1');
  await viewer.getByRole('button', { name: 'Fermer', exact: true }).click();
  await expect(viewer).toBeHidden();
  const items = page.getByRole('list', { name: 'Montants à part' });
  await expect(items.getByRole('button', { name: /^Frites patates douces/ })).toHaveCount(0);
  await expect(items.getByRole('button', { name: /^Wrap végétarien/ })).toHaveCount(1);
  await expect(page.getByText(/^1 capture · il manque 9,98\s€$/u)).toBeVisible();
});

test('an expense with a receipt being saved: its lines cannot be touched, so that no change is left out unsaid', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const token = tokenFor(info.project.name, 'ticket-saving');
  const capture = await receiptCapture(browser, pauletteOrder);
  await openAs(page, token, 'Agathe');
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await page.getByRole('button', { name: 'Nouvelle dépense, changer de type' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page
    .getByRole('dialog', { name: 'Type' })
    .getByRole('button', { name: /^Dépense avec ticket/ })
    .click();
  await (await chooser).setFiles({ name: 'commande.png', mimeType: 'image/png', buffer: capture });
  await expect(page.getByText('1 capture lue', { exact: true })).toBeVisible({ timeout: READ_TIMEOUT });
  await page.getByRole('button', { name: 'Passer à la répartition' }).click();
  const items = page.getByRole('list', { name: 'Montants à part' });
  const sheet = page.getByRole('dialog', { name: 'Montant à part' });
  await items.getByRole('button', { name: /^Menu poulet croustillant/ }).click();
  await sheet.getByRole('button', { name: 'Agathe (moi)', exact: true }).click();
  await sheet.getByRole('button', { name: 'OK', exact: true }).click();
  await page.getByRole('button', { name: /^Partager les 4 à/ }).click();
  await expect(page.getByText('Tout est attribué')).toBeVisible();

  // The reduction of the capture held, as several long ones hold it on a slow phone.
  await page.evaluate(() => {
    const held = Promise.withResolvers<undefined>();
    const toBlob = Reflect.get<HTMLCanvasElement, 'toBlob'>(HTMLCanvasElement.prototype, 'toBlob');
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      void held.promise.then(() => {
        Reflect.apply(toBlob, this, args);
      });
    };
    window.addEventListener('release-reduction', () => {
      held.resolve(undefined);
    });
  });
  const wrap = items.getByRole('button', { name: /^Wrap végétarien/ });
  // Touched before the saving, at the same place, the line opens.
  await wrap.click({ force: true });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Enregistrement…' })).toBeVisible();
  await wrap.click({ force: true });
  await expect(sheet).toHaveCount(0);

  await page.evaluate(() => {
    window.dispatchEvent(new Event('release-reduction'));
  });
  await expect(page.getByRole('heading', { name: 'Chez Paulette Burgers' })).toBeVisible();
});

test('an expense with a receipt saved with dishes left, completed from another phone: counted once complete, to the cent, its capture and its fees kept', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(150_000);
  const token = tokenFor(info.project.name, 'ticket-to-complete');
  const before = balancesByName(demoGroup(token));
  const { members } = convertTricount(demoGroup(token));
  const three = ['Agathe', 'Basile', 'Capucine'].map((name) => members.find((member) => member.name === name)?.id);
  const capture = await receiptCapture(browser, pauletteOrder);
  await openAs(page, token, 'Agathe');
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await page.getByRole('button', { name: 'Nouvelle dépense, changer de type' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page
    .getByRole('dialog', { name: 'Type' })
    .getByRole('button', { name: /^Dépense avec ticket/ })
    .click();
  await (await chooser).setFiles({ name: 'commande.png', mimeType: 'image/png', buffer: capture });
  await expect(page.getByText('1 capture lue', { exact: true })).toBeVisible({ timeout: READ_TIMEOUT });
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of ['Agathe (moi)', 'Basile', 'Capucine']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Passer à la répartition' }).click();
  const give = async (on: Page, dish: RegExp, member: string) => {
    await on.getByRole('button', { name: dish }).click();
    const sheet = on.getByRole('dialog', { name: 'Montant à part' });
    await sheet.getByRole('button', { name: member, exact: true }).click();
    await sheet.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(sheet).toBeHidden();
  };
  await give(page, /^Burger classique\s*Cheddar/, 'Agathe (moi)');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  const question = page.getByRole('dialog', { name: 'Il reste 4 plats à attribuer' });
  await question.getByRole('button', { name: 'Enregistrer à compléter' }).click();
  // Everything but her burger and the fees, which are nothing of their own to the two others.
  await expect(page.getByText(/^Il reste 45,80\s€ à attribuer\. Il manque Basile et Capucine\.$/)).toBeVisible();
  await expectVersions(token, shownId(page), 1);
  expect(await balances(page)).toStrictEqual(before);

  const saved = async () => {
    const { changes } = changesResponseSchema.parse(await (await fetch(`${appUrl()}/api/groups/${token}/changes`)).json());
    const change = changes.findLast(({ title }) => title === 'Chez Paulette Burgers');
    if (change === undefined || !('entry' in change) || change.entry.version === 1) {
      throw new Error('the expense with a receipt reached the server with its lines');
    }
    return { version: change.entry.version, fees: change.entry.items?.filter((item) => item.common === true), captures: change.captures };
  };
  const waiting = await saved();
  expect(waiting).toMatchObject({
    version: 3,
    fees: [
      { label: 'Frais de service', amount: 249, members: three },
      { label: 'Frais de livraison', amount: 299, members: three },
    ],
  });
  expect(waiting.captures).toHaveLength(1);

  const context = await browser.newContext();
  const other = await context.newPage();
  await openAs(other, token, 'Basile');
  await synced(other);
  expect(await balances(other)).toStrictEqual(before);
  await openTab(other, 'Dépenses');
  await other.getByRole('link', { name: /^Chez Paulette Burgers/ }).click();
  await other.getByRole('link', { name: 'Compléter' }).click();
  await give(other, /^Burger classique\s*Bacon/, 'Basile (moi)');
  await other.getByRole('button', { name: 'Partager les 3 à 3' }).click();
  await other.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(other.getByRole('link', { name: 'Modifier' })).toBeVisible();
  await expect(other.getByRole('link', { name: 'Compléter' })).toHaveCount(0);

  // A burger of 13,90 € each for Agathe and Basile, and for the three a third of the 37,38 € shared: 12,46 €.
  const added: Readonly<Record<string, number>> = { Agathe: 6_518 - 2_636, Basile: -2_636, Capucine: -1_246 };
  const counted = new Map([...before].map(([name, balance]) => [name, balance + (added[name] ?? 0)]));
  for (const on of [other, page]) {
    await expect
      .poll(async () => {
        await wake(on);
        return balances(on);
      })
      .toStrictEqual(counted);
  }
  expect(await saved()).toStrictEqual({ ...waiting, version: 2 });
  await context.close();
});
