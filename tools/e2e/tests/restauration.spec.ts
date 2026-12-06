import { type Change, changesResponseSchema, computeEffect, convertTricount } from '@la-pince/core';
import { expect, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, enterExpense, fillTitle, openAs, openTab, synced, wake } from './app.ts';

/** Every revision of the operations of that title, oldest first, read from the server's API as a phone does. */
const revisionsOf = async (token: string, title: RegExp): Promise<Change[]> => {
  const response = await fetch(`${appUrl()}/api/groups/${token}/changes`);
  const { changes } = changesResponseSchema.parse(await response.json());
  const id = changes.find((change) => title.test(change.title))?.id;
  return changes.filter((change) => change.id === id);
};

test('a version restored offline reaches the server once the network is back: another browser sees it, and balances equal those of that version to the cent', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'restoration');
  const { members } = convertTricount(demoGroup(token));
  const nameOf = new Map(members.map((member) => [member.id, member.name]));
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Crêpes de la Chandeleur', amount: '12,00', between: ['Agathe', 'Basile'] });
  await page.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(page);

  // Modified in a second browser: another title, another amount.
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.getByRole('link', { name: /^Crêpes de la Chandeleur/ }).click();
  await second.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(second, 'Galettes de la Chandeleur');
  await second.getByLabel('Montant', { exact: true }).fill('15,00');
  await second.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(second.getByRole('heading', { name: 'Galettes de la Chandeleur' })).toBeVisible();
  await second.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(second);
  await other.close();
  const [first] = await revisionsOf(token, /^Crêpes de la Chandeleur$/);
  if (first === undefined || !('entry' in first)) {
    throw new Error('the first version reached the server as an expense');
  }

  // The modification read, then the network gone: the first version is restored from the history, and waits in the outbox.
  await wake(page);
  await openTab(page, 'Dépenses');
  await expect(page.getByRole('link', { name: /^Galettes de la Chandeleur/ })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('link', { name: /^Galettes de la Chandeleur/ }).click();
  await page.getByRole('link', { name: /Historique$/ }).click();
  await page.getByRole('button', { name: /^J'ai ajouté la dépense/ }).click();
  await page.getByRole('button', { name: 'Restaurer la version 1' }).click();
  const sheet = page.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
  await expect(sheet.getByText(/^Ma part 7,50\s€.*6,00\s€$/)).toBeVisible();
  await sheet.getByRole('button', { name: 'Restaurer', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('status').getByText('Version 1 restaurée')).toBeVisible();
  const versions = page.locator('main ol > li');
  await expect(versions.nth(0)).toContainText("J'ai restauré la version 1");
  await expect(versions.nth(0)).toContainText(/Version 3 · .* · le titre, le montant · en attente d'envoi/);

  // The network back: the restoration leaves, a copy of the first version naming it.
  await context.setOffline(false);
  await wake(page);
  await page.getByRole('link', { name: 'Retour à la dépense' }).click();
  await synced(page);
  const restored = (await revisionsOf(token, /^Crêpes de la Chandeleur$/)).at(-1);
  expect(restored).toMatchObject({ title: 'Crêpes de la Chandeleur', restoredFrom: first.revisionId, entry: first.entry });

  // Another browser sees the first version again, restored by Agathe, and balances computed outside the app from that version.
  const expected = balancesByName(demoGroup(token));
  const effect = computeEffect(first.id, first.entry);
  for (const payment of effect.payments) {
    const name = nameOf.get(payment.member) ?? payment.member;
    expected.set(name, (expected.get(name) ?? 0) + payment.amount);
  }
  for (const share of effect.shares) {
    const name = nameOf.get(share.member) ?? share.member;
    expected.set(name, (expected.get(name) ?? 0) - share.amount);
  }
  const third = await browser.newContext();
  const reader = await third.newPage();
  await openAs(reader, token, 'Basile');
  await expect.poll(() => balances(reader)).toStrictEqual(expected);
  await openTab(reader, 'Dépenses');
  await reader.getByRole('link', { name: /^Crêpes de la Chandeleur/ }).click();
  await reader.getByRole('link', { name: /Historique$/ }).click();
  await expect(reader.locator('main ol > li').nth(0)).toContainText('Agathe a restauré la version 1');
  await third.close();
});
