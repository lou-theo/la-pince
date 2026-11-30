import { changesResponseSchema, computeEffect, convertTricount, type Operation } from '@la-pince/core';
import { expect, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, openAs, synced } from './app.ts';

/** The current revision of the operation of that title, read from the server's API as a phone does. */
const operationOf = async (token: string, title: string): Promise<Operation | undefined> => {
  const response = await fetch(`${appUrl()}/api/groups/${token}/changes`);
  const { changes } = changesResponseSchema.parse(await response.json());
  return changes.find((change) => change.title === title);
};

test('an expense paid by two, typed on the screen, is saved with its co-payer, with balances in another browser equal to the core’s', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'payers');
  const { members } = convertTricount(demoGroup(token));
  const nameOf = new Map(members.map((member) => [member.id, member.name]));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id;
  await openAs(page, token, 'Agathe');

  // 100,01 € for three, Basile paying 30,00 beside me: I pay the rest, 70,01, and a cent is left over in the shares.
  await page.getByRole('link', { name: 'Dépenses', exact: true }).click();
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await page.getByLabel('Quoi', { exact: true }).fill('Courses à deux payeurs');
  await page.getByLabel('Montant', { exact: true }).fill('100,01');
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of ['Agathe (moi)', 'Basile', 'Capucine']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Payé par Moi' }).click();
  const sheet = page.getByRole('dialog', { name: 'Payé par' });
  await sheet.getByRole('button', { name: 'Plusieurs payeurs' }).click();
  await sheet.getByRole('button', { name: 'Basile', exact: true }).click();
  await sheet.getByLabel('Montant payé par Basile', { exact: true }).fill('30');
  await expect(sheet.getByLabel('Reste payé par Agathe (moi)')).toHaveText('70,01');
  await sheet.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Payé par Basile et moi' })).toBeVisible();
  await page.getByRole('button', { name: 'Ajouter à parts égales' }).click();
  await expect(page.getByRole('heading', { name: 'Courses à deux payeurs' })).toBeVisible();
  await synced(page);

  const shopping = await operationOf(token, 'Courses à deux payeurs');
  if (shopping === undefined || !('entry' in shopping)) {
    throw new Error('the expense reached the server as an expense');
  }
  expect(shopping.entry).toStrictEqual({
    version: 2,
    kind: 'expense',
    payer: idOf('Agathe'),
    coPayers: [{ member: idOf('Basile'), amount: 3_000 }],
    total: 10_001,
    lines: ['Agathe', 'Basile', 'Capucine'].map((name) => ({ member: idOf(name), weightHundredths: 100 })),
  });

  // Computed again by another browser from what the server holds: the core's balances, to the cent.
  const expected = balancesByName(demoGroup(token));
  const effect = computeEffect(shopping.id, shopping.entry);
  expect(effect.payments.map((payment) => [nameOf.get(payment.member), payment.amount]).toSorted()).toStrictEqual([
    ['Agathe', 7_001],
    ['Basile', 3_000],
  ]);
  // The three equal shares, the cent left over going to two of them as the operation's id draws it.
  expect(effect.shares.map((share) => nameOf.get(share.member)).toSorted()).toStrictEqual(['Agathe', 'Basile', 'Capucine']);
  expect(effect.shares.map((share) => share.amount).toSorted()).toStrictEqual([3_333, 3_334, 3_334]);
  for (const payment of effect.payments) {
    const name = nameOf.get(payment.member) ?? payment.member;
    expected.set(name, (expected.get(name) ?? 0) + payment.amount);
  }
  for (const share of effect.shares) {
    const name = nameOf.get(share.member) ?? share.member;
    expected.set(name, (expected.get(name) ?? 0) - share.amount);
  }
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Capucine');
  await expect.poll(() => balances(second)).toStrictEqual(expected);
  await other.close();
});
