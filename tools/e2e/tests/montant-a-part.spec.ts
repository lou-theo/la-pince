import { changesResponseSchema, convertTricount, type Operation } from '@la-pince/core';
import { expect } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { effectOf } from '../src/effect.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, cents, fillTitle, openAs, openTab, synced, test } from './app.ts';

/** The current revision of the operation of that title, read from the server's API as a phone does. */
const operationOf = async (token: string, title: string): Promise<Operation | undefined> => {
  const response = await fetch(`${appUrl()}/api/groups/${token}/changes`);
  const { changes } = changesResponseSchema.parse(await response.json());
  return changes.findLast((change) => change.title === title);
};

test('a restaurant with a separate amount typed on the screen, its description too, is saved in version 2, with balances in another browser equal to the core’s; whole shares stay in version 1', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'separate');
  const { members } = convertTricount(demoGroup(token));
  const nameOf = new Map(members.map((member) => [member.id, member.name]));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id;
  await openAs(page, token, 'Agathe');

  // 90,00 € for three, a bottle of 25,00 € for Agathe and Basile only, the rest shared by the three: a share of the rest in fractions of a cent.
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, 'Resto du montant à part');
  await page.getByLabel('Montant', { exact: true }).fill('90');
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of ['Agathe (moi)', 'Basile', 'Capucine']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Préciser la répartition' }).click();
  await page.getByRole('button', { name: 'Montant à part ou remise' }).click();
  const sheet = page.getByRole('dialog', { name: 'Montant à part' });
  await sheet.getByLabel('Quoi (facultatif)', { exact: true }).fill('Bouteille');
  await sheet.getByLabel('Montant', { exact: true }).fill('25');
  await sheet.getByLabel('Description (facultatif)', { exact: true }).fill('Côtes du Rhône');
  for (const member of ['Agathe (moi)', 'Basile']) {
    await sheet.getByRole('button', { name: member, exact: true }).click();
  }
  await expect(sheet.getByText('12,50 € chacun')).toBeVisible();
  await sheet.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(sheet).toBeHidden();
  const items = page.getByRole('list', { name: 'Montants à part' }).getByRole('listitem');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('BouteilleCôtes du Rhône');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Resto du montant à part' })).toBeVisible();
  await synced(page);

  const resto = await operationOf(token, 'Resto du montant à part');
  if (resto === undefined || !('entry' in resto)) {
    throw new Error('the restaurant reached the server as an expense');
  }
  expect(resto.entry).toMatchObject({
    version: 2,
    total: 9_000,
    items: [{ label: 'Bouteille', description: 'Côtes du Rhône', amount: 2_500, members: [idOf('Agathe'), idOf('Basile')] }],
  });

  // Computed again by another browser from what the server holds: the core's balances, to the cent.
  const expected = balancesByName(demoGroup(token));
  const effect = effectOf(resto.id, resto.entry);

  // Its detail says the split as typed: the bottle apart, what is left equally, each total the core's share to the cent.
  await page.goto(`${appUrl()}/g/${token}/operations/${resto.id}`);
  const split = page.getByRole('region', { name: 'Répartition' });
  await expect(split.getByRole('list', { name: 'Montants à part' })).toContainText('BouteilleCôtes du Rhône');
  await expect(split.getByRole('list', { name: 'Montants à part' })).toContainText('12,50 € chacun');
  await expect(split.getByText(/^Reste 65,00\s€ à 3 · 21,67\s€ chacun$/)).toBeVisible();
  const totals = (await split.getByRole('list', { name: 'Part de chacun' }).getByRole('listitem').allTextContents()).map((line) =>
    cents(/(\d[\d\s]*,\d\d)\s€$/u.exec(line)?.[1] ?? ''),
  );
  const shareOf = (name: string) => effect.shares.find((share) => share.member === idOf(name))?.amount;
  expect(totals).toStrictEqual([shareOf('Agathe'), shareOf('Basile'), shareOf('Capucine')]);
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
  await openAs(second, token, 'Basile');
  await expect.poll(() => balances(second)).toStrictEqual(expected);
  await other.close();

  // Whole shares need nothing the first version lacks: they are written in it, as before.
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, 'Courses à parts entières');
  await page.getByLabel('Montant', { exact: true }).fill('30');
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of ['Agathe (moi)', 'Basile']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Préciser la répartition' }).click();
  await page.getByRole('tab', { name: 'En parts' }).click();
  await page.getByRole('button', { name: 'Une part de plus pour Basile' }).click();
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Courses à parts entières' })).toBeVisible();
  await synced(page);
  const shopping = await operationOf(token, 'Courses à parts entières');
  expect(shopping !== undefined && 'entry' in shopping ? shopping.entry.version : undefined).toBe(1);
});
