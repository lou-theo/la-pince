import { convertTricount } from '@la-pince/core';
import corpus from '@la-pince/core/fixtures/tricount-demo.json' with { type: 'json' };
import { expect, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { seedTags } from '../src/tags.ts';
import { appUrl, keepWholeCorpus, openAs, openTab } from './app.ts';

// The expenses of the demo group, none of which carries a tag: all of them « Sans catégorie », its reimbursements never.
const demoExpenses = convertTricount(corpus).operations.filter((operation) => operation.entry.kind === 'expense').length;

test('the tags narrow the list and the statistics: one of a type, an archived one, « Sans catégorie », never a reimbursement', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'tags-filters');
  await seedTags(appUrl(), token);
  await keepWholeCorpus(page);
  await openAs(page, token, 'Agathe');
  const lines = page.getByRole('main').locator('a[href*="/operations/"]');

  await page.getByRole('button', { name: 'Filtres' }).click();
  const sheet = page.getByRole('dialog', { name: 'Filtres' });
  await expect(sheet.getByRole('region', { name: 'Étiquettes' })).toContainText('Toutes');
  await sheet.getByRole('button', { name: 'Choisir les étiquettes' }).click();
  const choice = page.getByRole('dialog', { name: 'Étiquettes' });
  await choice.getByRole('button', { name: 'Rallye' }).click();
  await expect(sheet.getByRole('button', { name: 'Voir 2 dépenses' })).toBeVisible();
  await choice.getByRole('button', { name: 'OK' }).click();
  await sheet.getByRole('button', { name: 'Voir 2 dépenses' }).click();
  await expect(lines).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Modifier les filtres : Rallye' })).toHaveText('Rallye');

  // The statistics, under the same filter: the two expenses of 20,00 €.
  await openTab(page, 'Stats');
  await expect(page.getByRole('button', { name: 'Modifier les filtres : Rallye' })).toBeVisible();
  const figures = page.getByRole('region', { name: 'Chiffres clés' });
  await expect(figures.getByText(/^40,00/).first()).toBeVisible();
  await openTab(page, 'Dépenses');

  // The archived one, chosen in its sheet; then « Sans catégorie » instead.
  await page.getByRole('button', { name: /^Modifier les filtres :/ }).click();
  await sheet.getByRole('button', { name: 'Rallye, choisie, toucher pour retirer' }).click();
  await sheet.getByRole('button', { name: 'Choisir les étiquettes' }).click();
  await choice.getByRole('button', { name: 'Livraison, archivée' }).click();
  await expect(sheet.getByRole('button', { name: 'Voir 1 dépense' })).toBeVisible();
  await choice.getByRole('button', { name: 'Livraison, archivée, choisie, toucher pour retirer' }).click();
  await choice.getByRole('button', { name: 'Sans catégorie' }).click();
  await expect(sheet.getByRole('button', { name: `Voir ${String(demoExpenses)} dépenses` })).toBeVisible();
  await choice.getByRole('button', { name: 'OK' }).click();

  // Among the reimbursements alone, a tag keeps nothing.
  await sheet.getByRole('group', { name: 'Type' }).getByRole('button', { name: 'Remboursements' }).click();
  await expect(sheet.getByRole('button', { name: 'Aucun résultat' })).toBeVisible();
});
