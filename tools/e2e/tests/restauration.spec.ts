import { type Change, changesResponseSchema, convertTricount, type Effect } from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { effectOf } from '../src/effect.ts';
import { tokenFor } from '../src/groups.ts';
import { heading, stats } from '../src/reference.ts';
import { appUrl, balances, enterExpense, fillTitle, keepWholeCorpus, openAs, openTab, synced, wake } from './app.ts';
import { readHeading, readStats } from './figures.ts';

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
  const effect = effectOf(first.id, first.entry);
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

/** What an expense pays and owes by member name, in cents: the reference the app's balances are checked against. */
interface Figures {
  readonly total: number;
  readonly payments: Readonly<Record<string, number>>;
  readonly shares: Readonly<Record<string, number>>;
}

// 90,02 € paid by Agathe and Basile (30,00), a bottle of 25,00 € for the two of them apart, the rest equally between three: 12,50 each for the
// bottle, 65,02 / 3 = 21,67 each for the rest and a cent left over, which the core gives as the operation's id draws it. A restoration that
// moved this cent would shift the balances by 0,01 €.
const ORIGINAL = {
  total: 9_002,
  payments: { Agathe: 6_002, Basile: 3_000 },
  sharesWithoutCent: { Agathe: 3_417, Basile: 3_417, Capucine: 2_167 },
};
// Modified to 120,00 €, one more share for Capucine: the bottle as before, 95,00 / 4 = 23,75 a share for the rest, Agathe paying the 90,00 left.
const MODIFIED: Figures = {
  total: 12_000,
  payments: { Agathe: 9_000, Basile: 3_000 },
  shares: { Agathe: 3_625, Basile: 3_625, Capucine: 4_750 },
};

test('a modification, a restoration and the restoration of a deleted expense made offline on one phone reach the other, with balances, list heading and statistics back to the cent', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'round-trip');
  const title = 'Resto des deux payeurs';
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id;
  const nameOf = new Map<string, string>(members.map((member) => [member.id, member.name]));
  const byName = (amounts: readonly { readonly member: string; readonly amount: number }[]) =>
    Object.fromEntries(amounts.filter(({ amount }) => amount !== 0).map(({ member, amount }) => [nameOf.get(member) ?? member, amount]));
  const figuresOf = (effect: Effect): Figures => ({ total: effect.total, payments: byName(effect.payments), shares: byName(effect.shares) });
  const corpus = balancesByName(demoGroup(token));

  /** The balances, the heading of the list set to show deleted expenses and the key statistics `me` should read, `expense` live or deleted. */
  async function check(phone: Page, me: string, expense: Figures | undefined): Promise<void> {
    const expected = new Map(corpus);
    for (const [name, amount] of Object.entries(expense?.payments ?? {})) {
      expected.set(name, (expected.get(name) ?? 0) + amount);
    }
    for (const [name, amount] of Object.entries(expense?.shares ?? {})) {
      expected.set(name, (expected.get(name) ?? 0) - amount);
    }
    await expect.poll(() => balances(phone)).toStrictEqual(expected);

    const listed = heading({ deletedShown: true }, me);
    if (!('label' in listed)) {
      throw new Error('a list showing deleted expenses has figures');
    }
    const share = expense?.shares[me] ?? 0;
    const paid = expense?.payments[me] ?? 0;
    await openTab(phone, 'Dépenses');
    await expect(async () => {
      // Live, the expense adds to the figures under a plain « Total », the corpus having no deleted expense; deleted, it is listed struck and the
      // label says « , hors supprimées ».
      expect(await readHeading(phone)).toStrictEqual(
        expense === undefined
          ? listed
          : { label: 'Total', amount: listed.amount + expense.total, count: listed.count + 1, detail: listed.detail + share },
      );
    }).toPass({ timeout: 10_000 });

    // The statistics ignore the setting of deleted expenses: the live ones alone, the expense among them or not.
    const { figures } = stats({}, me, me, '2026-12-31');
    await openTab(phone, 'Stats');
    await expect(async () => {
      expect((await readStats(phone)).figures).toMatchObject(
        expense === undefined
          ? { total: figures.total, count: figures.count, share: figures.share, paid: figures.paid, paidCount: figures.paidCount }
          : {
              total: figures.total + expense.total,
              count: figures.count + 1,
              share: figures.share + share,
              paid: figures.paid + paid,
              paidCount: figures.paidCount + (paid > 0 ? 1 : 0),
            },
      );
    }).toPass({ timeout: 10_000 });
  }

  /** Shows deleted expenses in the list, a setting each phone keeps. */
  async function showDeleted(phone: Page): Promise<void> {
    await openTab(phone, 'Dépenses');
    await phone.getByRole('button', { name: 'Filtres', exact: true }).click();
    const sheet = phone.getByRole('dialog', { name: 'Filtres' });
    await sheet.getByRole('group', { name: 'Supprimées' }).getByRole('button', { name: 'Avec', exact: true }).click();
    await sheet.getByRole('button', { name: /^Voir / }).click();
    await expect(phone.getByRole('button', { name: 'Modifier les filtres : Avec les supprimées', exact: true })).toBeVisible();
  }

  const latest = async () => {
    const revision = (await revisionsOf(token, new RegExp(`^${title}$`))).at(-1);
    if (revision === undefined || !('entry' in revision)) {
      throw new Error('the expense is not live on the server');
    }
    return revision;
  };

  // Phone A: Agathe adds the expense, paid by two, with a separate amount.
  await keepWholeCorpus(page);
  await openAs(page, token, 'Agathe');
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, title);
  await page.getByLabel('Montant', { exact: true }).fill('90,02');
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of ['Agathe (moi)', 'Basile', 'Capucine']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Payé par Moi' }).click();
  const payers = page.getByRole('dialog', { name: 'Payé par' });
  await payers.getByRole('button', { name: 'Plusieurs payeurs' }).click();
  await payers.getByRole('button', { name: 'Basile', exact: true }).click();
  await payers.getByLabel('Montant payé par Basile', { exact: true }).fill('30');
  await payers.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(payers).toBeHidden();
  await page.getByRole('button', { name: 'Préciser la répartition' }).click();
  await page.getByRole('button', { name: 'Montant à part ou remise' }).click();
  const item = page.getByRole('dialog', { name: 'Montant à part' });
  await item.getByLabel('Quoi (facultatif)', { exact: true }).fill('Bouteille');
  await item.getByLabel('Montant', { exact: true }).fill('25');
  for (const member of ['Agathe (moi)', 'Basile']) {
    await item.getByRole('button', { name: member, exact: true }).click();
  }
  await item.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(item).toBeHidden();
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await synced(page);
  const added = await latest();
  expect(added.entry).toStrictEqual({
    version: 2,
    kind: 'expense',
    payer: idOf('Agathe'),
    coPayers: [{ member: idOf('Basile'), amount: 3_000 }],
    total: 9_002,
    lines: ['Agathe', 'Basile', 'Capucine'].map((name) => ({ member: idOf(name), weightHundredths: 100 })),
    items: [{ id: expect.any(String) as unknown, label: 'Bouteille', amount: 2_500, members: [idOf('Agathe'), idOf('Basile')] }],
  });
  const original = figuresOf(effectOf(added.id, added.entry));
  expect(original.total).toBe(ORIGINAL.total);
  expect(original.payments).toStrictEqual(ORIGINAL.payments);
  const leftOver = Object.entries(ORIGINAL.sharesWithoutCent).map(([name, share]) => (original.shares[name] ?? 0) - share);
  expect(leftOver.toSorted()).toStrictEqual([0, 0, 1]);

  // 1. The reference: both phones, the expense as added.
  const other = await browser.newContext();
  const second = await other.newPage();
  await keepWholeCorpus(second);
  await openAs(second, token, 'Basile');
  await showDeleted(second);
  await showDeleted(page);
  await check(second, 'Basile', original);
  await check(page, 'Agathe', original);

  // 2. Phone A offline modifies the amount and the split; the network back, phone B reads the new version.
  await context.setOffline(true);
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await page.getByRole('link', { name: 'Modifier' }).click();
  await page.getByLabel('Montant', { exact: true }).fill('120');
  await page.getByRole('button', { name: 'Modifier la répartition' }).click();
  await page.getByRole('tab', { name: 'En parts' }).click();
  await page.getByRole('button', { name: 'Une part de plus pour Capucine' }).click();
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText("En attente d'envoi")).toBeVisible();
  await context.setOffline(false);
  await wake(page);
  await synced(page);
  const modified = await latest();
  expect(modified.entry).toStrictEqual({
    ...added.entry,
    total: 12_000,
    lines: [
      { member: idOf('Agathe'), weightHundredths: 100 },
      { member: idOf('Basile'), weightHundredths: 100 },
      { member: idOf('Capucine'), weightHundredths: 200 },
    ],
  });
  expect(figuresOf(effectOf(modified.id, modified.entry))).toStrictEqual(MODIFIED);
  await wake(second);
  await check(second, 'Basile', MODIFIED);
  await openTab(second, 'Dépenses');
  await second.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await second.getByRole('link', { name: /^Modifiée par Agathe .*Historique$/ }).click();
  const secondVersions = second.locator('main ol > li');
  await expect(secondVersions.nth(0)).toContainText('Agathe · le montant, la répartition');
  const basile = String(original.shares.Basile ?? 0).replace(/(\d\d)$/, ',$1');
  await expect(secondVersions.nth(0)).toContainText(new RegExp(`Version 2 · .*Ma part ${basile}\\s€ →devient 36,25\\s€$`));
  await second.getByRole('link', { name: 'Retour à la dépense' }).click();
  await check(page, 'Agathe', MODIFIED);

  // 3. Phone A offline restores the first version from the history; the network back, both phones are back to step 1, to the cent.
  await context.setOffline(true);
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await page.getByRole('link', { name: /Historique$/ }).click();
  await page.getByRole('button', { name: /^J'ai ajouté la dépense/ }).click();
  await page.getByRole('button', { name: 'Restaurer la version 1' }).click();
  const restore = page.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
  await restore.getByRole('button', { name: 'Restaurer', exact: true }).click();
  await expect(restore).toBeHidden();
  await expect(page.getByRole('status').getByText('Version 1 restaurée')).toBeVisible();
  await expect(page.locator('main ol > li').nth(0)).toContainText(/Version 3 · .* · en attente d'envoi/);
  await context.setOffline(false);
  await wake(page);
  await page.getByRole('link', { name: 'Retour à la dépense' }).click();
  await synced(page);
  const restored = await latest();
  expect(restored.restoredFrom).toBe(added.revisionId);
  expect(restored.entry).toStrictEqual(added.entry);
  await wake(second);
  await check(second, 'Basile', original);
  await openTab(second, 'Dépenses');
  await second.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await second.getByRole('link', { name: /Historique$/ }).click();
  await expect(secondVersions.nth(0)).toContainText('Agathe a restauré la version 1');
  await second.getByRole('link', { name: 'Retour à la dépense' }).click();
  await check(page, 'Agathe', original);

  // 4. Phone B deletes it: out of every figure, shown struck in the list.
  await second.getByRole('button', { name: 'Supprimer la dépense' }).click();
  await second.getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(second).toHaveURL(`${appUrl()}/g/${token}/`);
  await synced(second);
  await check(second, 'Basile', undefined);
  await wake(page);
  await check(page, 'Agathe', undefined);
  await openTab(page, 'Dépenses');
  const deletedLine = page.getByRole('link', { name: new RegExp(`^${title}`) });
  await expect(deletedLine).toContainText('Supprimée par Basile');

  // Phone A offline opens it from the list and restores it; the network back, both phones are back to step 1 again.
  await context.setOffline(true);
  await deletedLine.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dépense supprimée' })).toBeVisible();
  await page.getByRole('button', { name: 'Restaurer', exact: true }).click();
  const undelete = page.getByRole('dialog', { name: `Restaurer « ${title} » ?` });
  await undelete.getByRole('button', { name: 'Restaurer', exact: true }).click();
  await expect(undelete).toBeHidden();
  await expect(page.getByRole('status').getByText('Dépense restaurée')).toBeVisible();
  await expect(page.getByText("En attente d'envoi")).toBeVisible();
  await context.setOffline(false);
  await wake(page);
  await synced(page);
  const undeleted = await latest();
  expect(undeleted.restoredFrom).toBe(restored.revisionId);
  expect(undeleted.entry).toStrictEqual(added.entry);
  await wake(second);
  await check(second, 'Basile', original);
  await openTab(second, 'Dépenses');
  await second.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await expect(second.getByRole('heading', { level: 1, name: 'Dépense', exact: true })).toBeVisible();
  await expect(second.getByRole('link', { name: 'Modifier' })).toBeVisible();
  await second.getByRole('link', { name: /Historique$/ }).click();
  await expect(secondVersions.nth(0)).toContainText('Agathe a restauré la dépense');
  await second.getByRole('link', { name: 'Retour à la dépense' }).click();
  await check(page, 'Agathe', original);
  await other.close();
});
