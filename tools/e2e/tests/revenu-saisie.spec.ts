import {
  centsSchema,
  computeEffect,
  convertTricount,
  type Entry,
  entrySchema,
  type OperationId,
  operationIdSchema,
  refundShares,
} from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, enterExpense, fillField, openAs, openTab, synced, wake } from './app.ts';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const title = (page: Page) => page.getByLabel('Quoi', { exact: true });
const amount = (page: Page) => page.getByLabel('Montant', { exact: true });

/** The identifier of the operation whose detail shows. */
const openedId = async (page: Page): Promise<OperationId> => {
  await expect(page).toHaveURL(/\/operations\/[^/]+$/);
  return operationIdSchema.parse(new URL(page.url()).pathname.split('/').at(-1));
};

/** Opens the form of an income from the add button, by the sheet of the types. */
const startIncome = async (page: Page) => {
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await page.getByRole('button', { name: 'Nouvelle dépense, changer de type' }).click();
  await page.getByRole('dialog', { name: 'Type' }).getByRole('button', { name: 'Revenu', exact: true }).click();
  await expect(heading(page, 'Nouveau revenu, changer de type')).toBeVisible();
};

test('an income is entered offline on its expense, modified, and another without one, the balances equal to the cent on two phones', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'income-form');
  await page.setViewportSize({ width: 390, height: 664 });
  const before = balancesByName(demoGroup(token));
  const { members } = convertTricount(demoGroup(token));
  const named = (name: string) => {
    const member = members.find((candidate) => candidate.name === name);
    if (member === undefined) {
      throw new Error(`${name} is in the demo group`);
    }
    return member.id;
  };
  const [agathe, basile, capucine] = ['Agathe', 'Basile', 'Capucine'].map(named);
  /** The balances of the corpus with these operations added, as the core counts them. */
  const withEntries = (...added: readonly (readonly [OperationId, Entry])[]) => {
    const sums = new Map(before);
    for (const [id, entry] of added) {
      const { direction, payments, shares } = computeEffect(id, entry);
      const sign = direction === 'paid' ? 1 : -1;
      for (const { name, id: member } of members) {
        const of = (lines: readonly { member: string; amount: number }[]) =>
          lines.filter((line) => line.member === member).reduce((sum, line) => sum + line.amount, 0);
        sums.set(name, (sums.get(name) ?? 0) + sign * (of(payments) - of(shares)));
      }
    }
    return sums;
  };

  await openAs(page, token, 'Agathe');
  await context.setOffline(true);
  await enterExpense(page, { title: 'Chalet', amount: '120', between: ['Agathe', 'Basile', 'Capucine'], paidBy: 'Basile' });
  const chaletId = await openedId(page);
  const chalet = entrySchema.parse({
    version: 1,
    kind: 'expense',
    payer: basile,
    total: 12_000,
    lines: [agathe, basile, capucine].map((member) => ({ member, weight: 1 })),
  });

  // Given back 40,01 €, whose last cent goes by the rule of the core: received by Basile, who paid, for the three.
  await startIncome(page);
  await fillField(title(page), 'Chalet');
  await fillField(amount(page), '40,01');
  await page.getByRole('button', { name: /^Chalet · 120,00\s€$/ }).click();
  await expect(page.getByText(/^Pour « Chalet », reste 120,00\s€$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retirer la dépense' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Reçu par Basile', exact: true })).toBeVisible();
  // Its split opened and left as it was is still that of the expense.
  await page.getByRole('button', { name: /^(Préciser|Modifier) la répartition$/ }).click();
  await expect(heading(page, 'Répartition')).toBeVisible();
  await page.getByRole('button', { name: 'Revenir au revenu' }).click();
  await page.getByRole('button', { name: 'Ajouter le revenu', exact: true }).click();
  await expect(heading(page, 'Revenu')).toBeVisible();
  await expect(page.getByRole('link', { name: /^Pour « Chalet », 120,00\s€$/ })).toBeVisible();
  const refundId = await openedId(page);
  const givenBack = (cents: number) =>
    entrySchema.parse({
      version: 1,
      kind: 'income',
      payer: basile,
      lines: refundShares(refundId, centsSchema.parse(cents), { effect: computeEffect(chaletId, chalet), refunds: [] }),
    });
  const first = withEntries([chaletId, chalet], [refundId, givenBack(4_001)]);
  expect(await balances(page)).toStrictEqual(first);

  await context.setOffline(false);
  await wake(page);
  await synced(page);
  expect(await balances(page)).toStrictEqual(first);

  // Basile corrects the amount on his phone: the rest of the form as it was saved.
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await synced(second);
  expect(await balances(second)).toStrictEqual(first);
  await second.goto(`${appUrl()}/g/${token}/operations/${refundId}`);
  await second.getByRole('link', { name: 'Modifier' }).click();
  await expect(heading(second, 'Modifier le revenu')).toBeVisible();
  await expect(title(second)).toHaveValue('Chalet');
  await expect(second.getByText(/^Pour « Chalet », reste 120,00\s€$/)).toBeVisible();
  await fillField(amount(second), '100');
  await second.getByRole('button', { name: 'Enregistrer', exact: true }).last().click();
  await expect(heading(second, 'Revenu')).toBeVisible();
  const corrected = withEntries([chaletId, chalet], [refundId, givenBack(10_000)]);
  await synced(second);
  expect(await balances(second)).toStrictEqual(corrected);
  await other.close();
  await wake(page);
  await expect.poll(() => balances(page)).toStrictEqual(corrected);

  // A deposit for two, on no expense, what was typed kept through a change of type and back.
  await startIncome(page);
  await fillField(title(page), 'Consigne');
  await fillField(amount(page), '5,01');
  await page.getByRole('button', { name: 'Basile', exact: true }).click();
  await page.getByRole('button', { name: 'Nouveau revenu, changer de type' }).click();
  await page.getByRole('dialog', { name: 'Type' }).getByRole('button', { name: 'Dépense', exact: true }).click();
  await expect(heading(page, 'Nouvelle dépense, changer de type')).toBeVisible();
  await expect(title(page)).toHaveValue('Consigne');
  await page.getByRole('button', { name: 'Nouvelle dépense, changer de type' }).click();
  await page.getByRole('dialog', { name: 'Type' }).getByRole('button', { name: 'Revenu', exact: true }).click();
  await expect(title(page)).toHaveValue('Consigne');
  await expect(amount(page)).toHaveValue('5,01');
  await page.getByRole('button', { name: 'Ajouter le revenu', exact: true }).click();
  await expect(heading(page, 'Revenu')).toBeVisible();
  const deposit = entrySchema.parse({
    version: 1,
    kind: 'income',
    payer: agathe,
    total: 501,
    lines: [agathe, basile].map((member) => ({ member, weight: 1 })),
  });
  const all = withEntries([chaletId, chalet], [refundId, givenBack(10_000)], [await openedId(page), deposit]);
  await synced(page);
  expect(await balances(page)).toStrictEqual(all);
});

test('the sheet to choose an expense finds one by its title, greys one wholly given back, whose deletion says what goes with it', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'income-form-other');
  await page.setViewportSize({ width: 390, height: 664 });
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Téléphérique', amount: '30', between: ['Agathe', 'Basile'] });
  await startIncome(page);
  await page.getByRole('button', { name: 'Choisir une dépense' }).click();
  const sheet = page.getByRole('dialog', { name: 'Pour quelle dépense ?' });
  await sheet.getByRole('searchbox', { name: 'Chercher un titre' }).fill('telepherique');
  await expect(sheet.getByRole('listitem')).toHaveCount(1);
  await sheet.getByRole('button', { name: 'Fermer' }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'Choisir une dépense' }).click();
  await sheet.getByRole('searchbox', { name: 'Chercher un titre' }).fill('telepherique');
  await sheet.getByRole('button', { name: /^Téléphérique/ }).click();
  await expect(sheet).toBeHidden();
  await expect(title(page)).toHaveValue('Téléphérique');
  await fillField(amount(page), '30');
  await page.getByRole('button', { name: 'Ajouter le revenu', exact: true }).click();
  await expect(heading(page, 'Revenu')).toBeVisible();

  // Wholly given back, it is greyed in the sheet, and its deletion says the money goes with it.
  await startIncome(page);
  await page.getByRole('button', { name: 'Choisir une dépense' }).click();
  await expect(sheet.getByRole('button', { name: /^Téléphérique.*entièrement remboursée/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Fermer' }).click();
  await page
    .getByRole('link', { name: /^Téléphérique/ })
    .filter({ hasText: /payé/ })
    .click();
  await page.getByRole('button', { name: 'Supprimer la dépense' }).click();
  await expect(page.getByRole('dialog').getByText(/Les 30,00\s€ rendus seront supprimés aussi\./)).toBeVisible();
});
