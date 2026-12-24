import { changesResponseSchema, convertTricount, operationBatchResponseSchema, operationSchema } from '@la-pince/core';
import { expect } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { effectOf } from '../src/effect.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, cents, fillTitle, leaveMeOut, openAs, openTab, synced, test } from './app.ts';

test('an expense in version 2 written through the API shows its separate amounts and its payers, with balances equal to the core’s to the cent, and opens in the form with its payers', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'version2');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id;
  const nameOf = new Map(members.map((member) => [member.id, member.name]));
  // Sent through the API, so that the test holds this entry whatever the form writes: shares with decimals, two separate amounts that do not split
  // into whole cents, and a co-payer.
  const operation = operationSchema.parse({
    // The server knows operation ids across groups: one per browser.
    id: `e2e-version2-${info.project.name}`,
    revisionId: `e2e-version2-${info.project.name}-r1`,
    title: 'Dîner à trois',
    date: '2026-11-20',
    entry: {
      version: 2,
      kind: 'expense',
      payer: idOf('Basile'),
      coPayers: [{ member: idOf('Capucine'), amount: 3_000 }],
      total: 10_001,
      lines: [
        { member: idOf('Agathe'), weightHundredths: 150 },
        { member: idOf('Basile'), weightHundredths: 100 },
        { member: idOf('Capucine'), weightHundredths: 100 },
      ],
      items: [
        { label: 'Vin', amount: 2_500, members: [idOf('Capucine'), idOf('Agathe'), idOf('Basile')] },
        { amount: 1_000, members: [idOf('Agathe'), idOf('Capucine'), idOf('Basile')] },
      ],
    },
  });
  const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations: [operation] }) });
  expect(operationBatchResponseSchema.parse(await response.json()).results).toMatchObject([{ status: 'written' }]);

  // The balances shown match the core's computation outside the app.
  const expected = balancesByName(demoGroup(token));
  const effect = 'entry' in operation ? effectOf(operation.id, operation.entry) : undefined;
  if (effect === undefined) {
    throw new Error('the operation sent has an entry');
  }
  for (const payment of effect.payments) {
    const name = nameOf.get(payment.member) ?? payment.member;
    expected.set(name, (expected.get(name) ?? 0) + payment.amount);
  }
  for (const share of effect.shares) {
    const name = nameOf.get(share.member) ?? share.member;
    expected.set(name, (expected.get(name) ?? 0) - share.amount);
  }
  await openAs(page, token, 'Agathe');
  expect(await balances(page)).toStrictEqual(expected);

  await page.goto(`${appUrl()}/g/${token}/operations/${operation.id}`);
  const split = page.getByRole('region', { name: 'Répartition' });
  const items = split.getByRole('list', { name: 'Montants à part' }).getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Vin');
  await expect(items.nth(1)).toContainText('Sans nom');
  await expect(split.getByText(/^Reste 65,01\s€ en 3,5 parts · 18,57\s€ la part$/)).toBeVisible();
  // Each member's total, who I am first, is their share in the core's effect to the cent.
  const lines = split.getByRole('list', { name: 'Part de chacun' }).getByRole('listitem');
  const totals = (await lines.allTextContents()).map((line) => cents(/(\d[\d\s]*,\d\d)\s€$/u.exec(line)?.[1] ?? ''));
  const shareOf = (name: string) => effect.shares.find((share) => share.member === idOf(name))?.amount;
  expect(totals).toStrictEqual([shareOf('Agathe'), shareOf('Basile'), shareOf('Capucine')]);
  await expect(lines.nth(0)).toContainText('Moi');
  // Each payer's line starts with the initial of their avatar, which is not read.
  await expect(page.getByRole('region', { name: 'Paiements' }).getByRole('listitem')).toHaveText([/Basile\s*70,01\s€$/, /Capucine\s*30,00\s€$/]);
  // Opened in the form and saved with only its title changed: the same payments and shares to the cent.
  await page.goto(`${appUrl()}/g/${token}/operations/${operation.id}/modifier`);
  await expect(page.getByRole('button', { name: 'Payé par Basile et Capucine' })).toBeVisible();
  await fillTitle(page, 'Dîner à trois du vendredi');
  // The page's clock, set on the demo day.
  const before = await page.evaluate(() => new Date().toISOString());
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dîner à trois du vendredi' })).toBeVisible();
  await synced(page);
  const after = await page.evaluate(() => new Date().toISOString());
  const changes = await fetch(`${appUrl()}/api/groups/${token}/changes`);
  const revisions = changesResponseSchema.parse(await changes.json()).changes.filter((change) => change.id === operation.id);
  const saved = revisions.at(-1);
  if (saved === undefined || !('entry' in saved)) {
    throw new Error('the expense saved again is on the server');
  }
  expect(saved.title).toBe('Dîner à trois du vendredi');
  // Both revisions read back, the one the phone wrote with the instant it recorded it, the one sent through the API without.
  expect(revisions.map((revision) => revision.revisionId)).toStrictEqual([operation.revisionId, saved.revisionId]);
  expect(revisions[0]?.recordedAt).toBeUndefined();
  expect(saved.recordedAt !== undefined && saved.recordedAt >= before && saved.recordedAt <= after).toBe(true);
  const again = effectOf(saved.id, saved.entry);
  expect(again.shares).toStrictEqual(effect.shares);
  expect(again.payments).toStrictEqual(effect.payments);
});

test('an expense in version 2 with a single payer opens in the form, and saved with only its title changed keeps the same shares to the cent', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'reopen');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id;
  // Shares with decimals and a separate amount for two: what the form now writes and reads back.
  const operation = operationSchema.parse({
    id: `e2e-version2-single-${info.project.name}`,
    revisionId: `e2e-version2-single-${info.project.name}-r1`,
    title: 'Courses à virgule',
    date: '2026-11-21',
    entry: {
      version: 2,
      kind: 'expense',
      payer: idOf('Agathe'),
      total: 9_001,
      lines: [
        { member: idOf('Agathe'), weightHundredths: 100 },
        { member: idOf('Basile'), weightHundredths: 200 },
        { member: idOf('Capucine'), weightHundredths: 150 },
      ],
      items: [{ label: 'Vin', amount: 1_801, members: [idOf('Agathe'), idOf('Basile')] }],
    },
  });
  if (!('entry' in operation)) {
    throw new Error('the operation sent has an entry');
  }
  const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations: [operation] }) });
  expect(operationBatchResponseSchema.parse(await response.json()).results).toMatchObject([{ status: 'written' }]);

  await openAs(page, token, 'Agathe');
  await page.goto(`${appUrl()}/g/${token}/operations/${operation.id}/modifier`);
  await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('Courses à virgule');
  await expect(page.getByText("Saisie avec une version plus récente de l'app")).toHaveCount(0);
  await fillTitle(page, 'Courses à virgule du samedi');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Courses à virgule du samedi' })).toBeVisible();
  await synced(page);

  const changes = await fetch(`${appUrl()}/api/groups/${token}/changes`);
  const saved = changesResponseSchema.parse(await changes.json()).changes.findLast((change) => change.id === operation.id);
  if (saved === undefined || !('entry' in saved)) {
    throw new Error('the expense saved again is on the server');
  }
  expect(saved.title).toBe('Courses à virgule du samedi');
  expect(effectOf(saved.id, saved.entry).shares).toStrictEqual(effectOf(operation.id, operation.entry).shares);
});

test('an expense with a discount written through the API shows the amount entered and what was paid, a share below zero in the detail and the list to the cent, and opens in the form unchanged', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'discount');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id;
  const nameOf = new Map(members.map((member) => [member.id, member.name]));
  // 30,00 € for three paid by Basile, a promo code of 15,00 € for Agathe alone: 15,00 € paid, her share -5,00 €, the expense owing her 5,00 €.
  const operation = operationSchema.parse({
    id: `e2e-discount-${info.project.name}`,
    revisionId: `e2e-discount-${info.project.name}-r1`,
    title: 'Pizzas en promo',
    date: '2026-11-22',
    entry: {
      version: 2,
      kind: 'expense',
      payer: idOf('Basile'),
      total: 3_000,
      lines: ['Agathe', 'Basile', 'Capucine'].map((name) => ({ member: idOf(name), weightHundredths: 100 })),
      items: [{ id: 'promo', label: 'Code promo', amount: -1_500, members: [idOf('Agathe')] }],
    },
  });
  if (!('entry' in operation)) {
    throw new Error('the operation sent has an entry');
  }
  const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations: [operation] }) });
  expect(operationBatchResponseSchema.parse(await response.json()).results).toMatchObject([{ status: 'written' }]);
  const effect = effectOf(operation.id, operation.entry);
  const shareOf = (name: string) => effect.shares.find((share) => share.member === idOf(name))?.amount;
  expect([effect.total, shareOf('Agathe')]).toStrictEqual([1_500, -500]);

  const expected = balancesByName(demoGroup(token));
  for (const { member, amount } of effect.payments) {
    const name = nameOf.get(member) ?? member;
    expected.set(name, (expected.get(name) ?? 0) + amount);
  }
  for (const { member, amount } of effect.shares) {
    const name = nameOf.get(member) ?? member;
    expected.set(name, (expected.get(name) ?? 0) - amount);
  }
  await openAs(page, token, 'Agathe');
  expect(await balances(page)).toStrictEqual(expected);

  // In the list, what the expense owes me rather than « Pas concerné ».
  await openTab(page, 'Dépenses');
  await expect(page.getByRole('link', { name: /^Pizzas en promo / })).toContainText(/On me doit\s*\+5,00\s€$/u);

  await page.goto(`${appUrl()}/g/${token}/operations/${operation.id}`);
  await expect(page.locator('header').filter({ hasText: 'Pizzas en promo' })).toContainText(/30,00\s€.*15,00\s€ payés/u);
  const split = page.getByRole('region', { name: 'Répartition' });
  await expect(split.getByRole('list', { name: 'Montants à part' }).getByRole('listitem')).toHaveText([/Code promo remisepour moi\s*15,00\s€$/u]);
  const lines = split.getByRole('list', { name: 'Part de chacun' }).getByRole('listitem');
  const totals = (await lines.allTextContents()).map((line) => cents(/(−?\d[\d\s]*,\d\d)\s€$/u.exec(line)?.[1] ?? ''));
  expect(totals).toStrictEqual([shareOf('Agathe'), shareOf('Basile'), shareOf('Capucine')]);
  await expect(lines.nth(0)).toContainText(/Moi\s*on me doit 5,00\s€/u);

  // Opened in the form and saved with only its title changed: the same entry, discount included.
  await page.goto(`${appUrl()}/g/${token}/operations/${operation.id}/modifier`);
  await expect(page.getByLabel('Montant', { exact: true })).toHaveValue('30,00');
  await fillTitle(page, 'Pizzas en promo du dimanche');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pizzas en promo du dimanche' })).toBeVisible();
  await synced(page);
  const changes = await fetch(`${appUrl()}/api/groups/${token}/changes`);
  const saved = changesResponseSchema
    .parse(await changes.json())
    .changes.filter((change) => change.id === operation.id)
    .at(-1);
  if (saved === undefined || !('entry' in saved)) {
    throw new Error('the expense saved again is on the server');
  }
  expect(saved.entry).toStrictEqual(operation.entry);
});

test('a discount typed on the screen for one member is saved below zero, shows what was paid and the share below zero, and opens again unchanged', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'discount-typed');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id;
  await openAs(page, token, 'Agathe');

  // 30,00 € for three paid by me, a promo code of 15,00 € for Capucine alone: 15,00 € paid, her share -5,00 €.
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, 'Pizzas du code promo');
  await page.getByLabel('Montant', { exact: true }).fill('30');
  await leaveMeOut(page);
  for (const member of ['Agathe (moi)', 'Basile', 'Capucine']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Modifier la répartition' }).click();
  await page.getByRole('button', { name: 'Montant à part ou remise' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remise', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Remise' });
  await expect(sheet.getByText('Pour qui · 3')).toBeVisible();
  await sheet.getByLabel('Quoi (facultatif)', { exact: true }).fill('Code promo');
  await sheet.getByLabel('Montant', { exact: true }).fill('15');
  await sheet.getByRole('button', { name: 'Effacer', exact: true }).click();
  await sheet.getByRole('button', { name: 'Agathe (moi)', exact: true }).click();
  await sheet.getByRole('button', { name: 'Capucine', exact: true }).click();
  await expect(sheet.getByText(/^15,00\s€ de moins pour Capucine$/u)).toBeVisible();
  await sheet.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(/^15,00\s€ payés$/u)).toBeVisible();
  await expect(page.getByLabel('Part de Capucine')).toHaveText('\u22125,00');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pizzas du code promo' })).toBeVisible();
  await synced(page);

  const response = await fetch(`${appUrl()}/api/groups/${token}/changes`);
  const saved = changesResponseSchema.parse(await response.json()).changes.findLast((change) => change.title === 'Pizzas du code promo');
  if (saved === undefined || !('entry' in saved)) {
    throw new Error('the expense reached the server');
  }
  expect(saved.entry).toMatchObject({ version: 2, total: 3_000, items: [{ label: 'Code promo', amount: -1_500, members: [idOf('Capucine')] }] });
  const effect = effectOf(saved.id, saved.entry);
  expect([effect.total, effect.shares.find((share) => share.member === idOf('Capucine'))?.amount]).toStrictEqual([1_500, -500]);

  // Its detail: the amount entered and what was paid, the share below zero.
  await page.goto(`${appUrl()}/g/${token}/operations/${saved.id}`);
  await expect(page.locator('header').filter({ hasText: 'Pizzas du code promo' })).toContainText(/30,00\s€.*15,00\s€ payés/u);
  await expect(page.getByRole('region', { name: 'Répartition' })).toContainText(/on lui doit 5,00\s€/u);

  // Opened again: the discount as typed, saved with only its title changed to the same entry.
  await page.goto(`${appUrl()}/g/${token}/operations/${saved.id}/modifier`);
  await expect(page.getByLabel('Montant', { exact: true })).toHaveValue('30,00');
  await page.getByRole('button', { name: 'Modifier la répartition' }).click();
  await page.getByRole('button', { name: /^Code promo/ }).click();
  const reopened = page.getByRole('dialog', { name: 'Remise' });
  await expect(reopened.getByLabel('Montant', { exact: true })).toHaveValue('15,00');
  await expect(reopened.getByRole('button', { name: 'Remise', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(reopened).toBeHidden();
  await page.getByRole('button', { name: 'Revenir à la dépense' }).click();
  await fillTitle(page, 'Pizzas du code promo, dimanche');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pizzas du code promo, dimanche' })).toBeVisible();
  await synced(page);
  const again = changesResponseSchema
    .parse(await (await fetch(`${appUrl()}/api/groups/${token}/changes`)).json())
    .changes.filter((change) => change.id === saved.id)
    .at(-1);
  expect(again !== undefined && 'entry' in again ? again.entry : undefined).toStrictEqual(saved.entry);
});
