import { operationIdSchema } from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { balanceOf, reference, type ReferenceOperation, type TagRules, tagStats } from '../src/reference.ts';
import { balances, finishExpense, keepWholeCorpus, openAs, openTab, startExpense, synced, wake } from './app.ts';
import { readHeading, readStats, readTags } from './figures.ts';

const TITLE = 'Raclette au chalet';
// The tag the scenario creates, on its three expenses: no title of the corpus has the words, which the reference checks.
const RULES: TagRules = [[TITLE, 'Montagne']];

const row = (page: Page) => page.getByRole('group', { name: 'Étiquettes', exact: true });

/** Ends the expense of the title, paid by who I am, split equally between `between`; gives its identifier, from the address of its detail. */
async function save(page: Page, amount: string, between: readonly string[]): Promise<string> {
  await finishExpense(page, { title: TITLE, amount, between });
  return operationIdSchema.parse(new URL(page.url()).pathname.split('/').at(-1));
}

/**
 * The same expense as the reference counts it, outside the app, paid by Agathe: amounts that split equally to the cent, the rule of the cent over
 * being the core's (`offline.spec.ts`). Its day counts in no check, the scenario setting no period.
 */
function expense(total: number, between: readonly string[]): ReferenceOperation {
  if (total % between.length !== 0) {
    throw new Error(`${String(total)} does not split to the cent between ${String(between.length)}`);
  }
  return {
    title: TITLE,
    day: '2026-12-01',
    spending: true,
    total,
    payer: 'Agathe',
    shares: new Map(between.map((member) => [member, total / between.length])),
  };
}

test('a tag created from the entry, preselected offline, seen on another phone with its list, statistics and balances to the cent, then its type deleted there, amounts and balances unchanged', async ({
  page,
  context,
  browser,
}, info) => {
  expect(reference.operations.filter((operation) => operation.title.toLowerCase().includes('raclette'))).toHaveLength(0);
  const token = tokenFor(info.project.name, 'tags-end-to-end');
  const added = [
    expense(4_860, ['Agathe', 'Basile', 'Capucine']),
    expense(3_150, ['Agathe', 'Basile']),
    expense(2_700, ['Agathe', 'Basile', 'Capucine']),
  ];
  await keepWholeCorpus(page);
  await openAs(page, token, 'Agathe');

  // The group has « Catégorie » alone, empty: the first expense, saved without a tag, gets « Montagne » created from the sheet of its change.
  await startExpense(page, TITLE);
  // Nothing to offer: the waiting text, which names the type, and the « + » alone.
  await expect(row(page).getByRole('button', { name: 'Catégorie', exact: true })).toBeVisible();
  await expect(row(page).getByRole('button', { name: 'Ajouter une étiquette' })).toBeVisible();
  await expect(row(page).getByRole('button')).toHaveCount(2);
  const first = await save(page, '48,60', ['Agathe', 'Basile', 'Capucine']);
  await page.getByRole('link', { name: 'Modifier' }).click();
  await row(page).getByRole('button', { name: 'Ajouter une étiquette' }).click();
  const sheet = page.getByRole('dialog', { name: 'Étiquettes' });
  await sheet.getByRole('searchbox', { name: 'Chercher ou créer' }).fill('Montagne');
  await sheet.getByRole('button', { name: 'Créer « Montagne » dans Catégorie' }).click();
  await expect(sheet.getByRole('searchbox', { name: 'Chercher ou créer' })).toHaveValue('');
  await sheet.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  const shown = page.getByRole('list', { name: 'Étiquettes' }).getByRole('listitem');
  await expect(shown).toHaveText(['Montagne']);

  // One past expense of the title carries it: only offered, chosen by a touch.
  await startExpense(page, TITLE);
  await row(page).getByRole('button', { name: 'Montagne, proposée, toucher pour choisir' }).click();
  await save(page, '31,50', ['Agathe', 'Basile']);
  await expect(shown).toHaveText(['Montagne']);

  // The other phone opens the group now, so that the expense entered offline reaches it by its sync.
  const other = await browser.newContext();
  const second = await other.newPage();
  await keepWholeCorpus(second);
  await openAs(second, token, 'Basile');

  // Offline, two of two: the app chooses it, saved without a touch and sent when the network comes back.
  await context.setOffline(true);
  await startExpense(page, TITLE);
  await expect(row(page).getByRole('button', { name: "Montagne, choisie par l'app, toucher pour retirer" })).toBeVisible();
  const offline = await save(page, '27,00', ['Agathe', 'Basile', 'Capucine']);
  await expect(page.getByText("En attente d'envoi")).toBeVisible();
  await expect(shown).toHaveText(['Montagne']);
  await context.setOffline(false);
  await wake(page);
  await synced(page);

  // The other phone, at its next sync: the expense entered offline with its tag, the change of the first in its history.
  await openTab(second, 'Dépenses');
  // Woken again until it shows: a wake that falls during a reading already on its way joins it, and may miss the expense.
  await expect(async () => {
    await wake(second);
    await expect(second.locator(`a[href$="/operations/${offline}"]`)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await second.locator(`a[href$="/operations/${offline}"]`).click();
  const seen = second.getByRole('list', { name: 'Étiquettes' }).getByRole('listitem');
  await expect(seen).toHaveText(['Montagne']);
  await openTab(second, 'Dépenses');
  await second.locator(`a[href$="/operations/${first}"]`).click();
  await expect(seen).toHaveText(['Montagne']);
  await second.getByRole('link', { name: /^Modifiée par Agathe .*Historique$/ }).click();
  const versions = second.locator('main ol > li');
  await expect(versions.nth(0)).toContainText('Agathe · les étiquettes');
  await versions.nth(0).getByRole('button').first().click();
  await expect(versions.nth(0)).toContainText('Étiquette ajoutée : Montagne');
  await second.getByRole('link', { name: 'Retour à la dépense' }).click();

  // Balances of the corpus and of the three expenses, computed outside the app.
  const expected = new Map(reference.members.map((member) => [member, balanceOf(member, added)]));
  expect(await balances(second)).toStrictEqual(expected);
  const total = (operations: readonly ReferenceOperation[]) => operations.reduce((sum, operation) => sum + operation.total, 0);
  const addedShareOf = (member: string) => added.reduce((sum, operation) => sum + (operation.shares.get(member) ?? 0), 0);
  const groupTotal = total(reference.operations.filter((operation) => operation.spending)) + total(added);

  // The statistics without a filter: the three expenses under « Montagne », the corpus's under « Sans catégorie ». `toPass` as in `stats.spec.ts`: a
  // render on its way may not have the form of the texts yet.
  await openTab(second, 'Stats');
  await expect(async () => {
    expect(await readTags(second, 'Catégorie')).toStrictEqual(tagStats({}, 'Basile', RULES, 'Sans catégorie', added));
  }).toPass({ timeout: 10_000 });
  await expect(async () => {
    expect((await readStats(second)).figures.total).toBe(groupTotal);
  }).toPass({ timeout: 10_000 });

  // Filtered on « Montagne » from the list: the three expenses, their total and my share, in the list and in the tab.
  await openTab(second, 'Dépenses');
  await second.getByRole('button', { name: 'Filtres' }).click();
  const filters = second.getByRole('dialog', { name: 'Filtres' });
  await filters.getByRole('button', { name: 'Choisir les étiquettes' }).click();
  const choice = second.getByRole('dialog', { name: 'Étiquettes' });
  await choice.getByRole('button', { name: 'Montagne' }).click();
  await choice.getByRole('button', { name: 'OK' }).click();
  await filters.getByRole('button', { name: 'Voir 3 dépenses' }).click();
  await expect(second.getByRole('main').locator('a[href*="/operations/"]')).toHaveCount(3);
  await expect(async () => {
    expect(await readHeading(second)).toStrictEqual({ label: 'Total', amount: total(added), count: 3, detail: addedShareOf('Basile') });
  }).toPass({ timeout: 10_000 });
  await openTab(second, 'Stats');
  await expect(second.getByRole('button', { name: 'Modifier les filtres : Montagne' })).toBeVisible();
  await expect(async () => {
    const { figures } = await readStats(second);
    expect(figures).toMatchObject({ total: total(added), count: 3, share: addedShareOf('Basile'), paid: 0, paidCount: 0 });
    expect(await readTags(second, 'Catégorie')).toStrictEqual([['Montagne', 3, total(added), 100]]);
  }).toPass({ timeout: 10_000 });

  // « Catégorie » deleted on this phone, its alert naming the three expenses and the section leaving the entry.
  await second.getByRole('link', { name: 'Je suis Basile', exact: true }).click();
  await second.getByRole('link', { name: 'Le groupe', exact: true }).click();
  await second.getByRole('link', { name: 'Étiquettes du groupe', exact: true }).click();
  await second.getByRole('link', { name: 'Réglages du type Catégorie' }).click();
  await second.getByRole('button', { name: /^Supprimer le type/ }).click();
  const alert = second.getByRole('dialog');
  await expect(alert).toContainText('Son étiquette sera retirée des 3 dépenses. Les montants ne changent pas.');
  await expect(alert).toContainText('La section Étiquettes disparaît de la saisie.');
  await alert.getByRole('button', { name: 'Supprimer le type', exact: true }).click();
  await expect(second).toHaveURL(/\/moi\/groupe\/etiquettes$/);
  await expect(second.getByText('Aucun type', { exact: true })).toBeVisible();
  await second.getByRole('link', { name: 'Retour au groupe' }).click();

  // The filter left with its tag: the whole list again, my balance over it, no line « Étiquettes » in the sheet; the three expenses, found by their
  // title, of the same total and share; no block « Par étiquette » and the same total in the tab; no tag on the expense.
  await openTab(second, 'Dépenses');
  await expect(second.getByRole('button', { name: /^Modifier les filtres/ })).toHaveCount(0);
  await expect(async () => {
    expect(await readHeading(second)).toStrictEqual({ kind: 'balance', balance: balanceOf('Basile', added) });
  }).toPass({ timeout: 10_000 });
  await second.getByRole('button', { name: 'Filtres' }).click();
  await expect(filters.getByRole('searchbox')).toBeVisible();
  await expect(filters.getByRole('region', { name: 'Étiquettes' })).toHaveCount(0);
  await filters.getByRole('searchbox').fill('raclette');
  await filters.getByRole('button', { name: 'Voir 3 dépenses' }).click();
  await expect(async () => {
    expect(await readHeading(second)).toStrictEqual({ label: 'Total', amount: total(added), count: 3, detail: addedShareOf('Basile') });
  }).toPass({ timeout: 10_000 });
  await second.getByRole('button', { name: 'Retirer les filtres' }).click();
  await openTab(second, 'Stats');
  await expect(async () => {
    expect((await readStats(second)).figures.total).toBe(groupTotal);
  }).toPass({ timeout: 10_000 });
  await expect(second.locator('main table caption').filter({ hasText: /^Par étiquette/ })).toHaveCount(0);
  await openTab(second, 'Dépenses');
  await second.locator(`a[href$="/operations/${offline}"]`).click();
  await expect(second.getByRole('heading', { level: 2, name: TITLE })).toBeVisible();
  await expect(second.getByRole('list', { name: 'Étiquettes' })).toHaveCount(0);
  expect(await balances(second)).toStrictEqual(expected);
  await other.close();

  // The first phone, at its next reading of the group: no tag on the expense, no section in the entry, the same balances.
  await page.reload();
  await openTab(page, 'Dépenses');
  await page.locator(`a[href$="/operations/${offline}"]`).click();
  await expect(page.getByRole('heading', { level: 2, name: TITLE })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Étiquettes' })).toHaveCount(0);
  expect(await balances(page)).toStrictEqual(expected);
  await startExpense(page, TITLE);
  await expect(row(page)).toHaveCount(0);
});
