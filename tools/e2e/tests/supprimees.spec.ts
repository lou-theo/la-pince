import { type Change, changesResponseSchema, convertTricount, operationIdSchema } from '@la-pince/core';
import { expect } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { effectOf } from '../src/effect.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, enterExpense, openAs, openTab, synced, test, wake } from './app.ts';

/** Every revision of that operation, oldest first, read from the server's API as a phone does. */
const revisionsOf = async (token: string, id: string): Promise<Change[]> => {
  const response = await fetch(`${appUrl()}/api/groups/${token}/changes`);
  const { changes } = changesResponseSchema.parse(await response.json());
  return changes.filter((change) => change.id === id);
};

test('an expense deleted in one browser, opened and restored offline in another, comes back everywhere with balances equal to the cent', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'deleted');
  const { members } = convertTricount(demoGroup(token));
  const nameOf = new Map(members.map((member) => [member.id, member.name]));
  const before = balancesByName(demoGroup(token));

  // Agathe adds an expense, then deletes it.
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Raclette du jeudi', amount: '30,00', between: ['Agathe', 'Basile', 'Capucine'] });
  const id = operationIdSchema.parse(new URL(page.url()).pathname.split('/').at(-1));
  await page.getByRole('button', { name: 'Supprimer la dépense' }).click();
  await page.getByRole('button', { name: 'Supprimer', exact: true }).click();
  // Back to the list, in place of the detail.
  await expect(page).toHaveURL(`${appUrl()}/g/${token}/`);
  await synced(page);
  expect(await balances(page)).toStrictEqual(before);
  const [added] = await revisionsOf(token, id);
  if (added === undefined || !('entry' in added)) {
    throw new Error('the expense reached the server');
  }

  // Basile reads the deletion, then, without network, opens the deleted expense, as the touch of its notification does, and restores it.
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await synced(second);
  await other.setOffline(true);
  await second.goto(`${appUrl()}/g/${token}/operations/${id}`);
  await expect(second.getByRole('heading', { level: 1, name: 'Dépense supprimée' })).toBeVisible();
  await expect(second.getByRole('link', { name: /^Supprimée par Agathe/ })).toBeVisible();
  await second.getByRole('button', { name: 'Restaurer', exact: true }).click();
  const sheet = second.getByRole('dialog', { name: 'Restaurer « Raclette du jeudi » ?' });
  await expect(sheet.getByText(/^La dépense revient/)).toHaveText(
    /^La dépense revient telle qu'Agathe l'avait laissée avant de la supprimer \(version 1, 30,00\s€\), et compte de nouveau dans les soldes\.$/,
  );
  await expect(sheet.getByText(/^Ma part 0,00\s€.*10,00\s€$/)).toBeVisible();
  await sheet.getByRole('button', { name: 'Restaurer', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(second.getByRole('heading', { level: 1, name: 'Dépense', exact: true })).toBeVisible();
  await expect(second.getByRole('link', { name: 'Modifier' })).toBeVisible();
  await expect(second.getByRole('status').getByText('Dépense restaurée')).toBeVisible();
  await expect(second.getByText("En attente d'envoi")).toBeVisible();

  // The network back: the restoration leaves, a copy of the version deleted naming it.
  await other.setOffline(false);
  await wake(second);
  await synced(second);
  const restored = (await revisionsOf(token, id)).at(-1);
  expect(restored).toMatchObject({ title: 'Raclette du jeudi', restoredFrom: added.revisionId, entry: added.entry });
  await other.close();

  // Agathe sees it again, and balances computed outside the app with it, to the cent.
  const expected = new Map(before);
  const effect = effectOf(added.id, added.entry);
  for (const payment of effect.payments) {
    const name = nameOf.get(payment.member) ?? payment.member;
    expected.set(name, (expected.get(name) ?? 0) + payment.amount);
  }
  for (const share of effect.shares) {
    const name = nameOf.get(share.member) ?? share.member;
    expected.set(name, (expected.get(name) ?? 0) - share.amount);
  }
  await wake(page);
  await expect.poll(() => balances(page)).toStrictEqual(expected);
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: /^Raclette du jeudi/ }).click();
  await page.getByRole('link', { name: /Historique$/ }).click();
  await expect(page.locator('main ol > li').nth(0)).toContainText('Basile a restauré la dépense');
});
