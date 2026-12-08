import { changesResponseSchema } from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { seedTags } from '../src/tags.ts';
import { appUrl, fillTitle, openAs, openTab, synced, wake } from './app.ts';

const row = (page: Page) => page.getByRole('group', { name: 'Étiquettes', exact: true });

/** Opens a new expense and types its title, once its form holds the catalog of emoji. */
async function newExpense(page: Page, title: string): Promise<void> {
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, title);
}

/** Types the amount, shares it equally between Agathe and Basile and saves, the detail of the expense shown. */
async function saveFor(page: Page, title: string, amount: string): Promise<void> {
  await page.getByLabel('Montant', { exact: true }).fill(amount);
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  await page.getByRole('button', { name: /^Agathe( \(moi\))?$/ }).click();
  await page.getByRole('button', { name: 'Basile', exact: true }).click();
  await page.getByRole('button', { name: 'Ajouter à parts égales', exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

test('the tags of an expense: offered from its title, then preselected, saved and shown chosen again, one created from the sheet, and one chosen offline that reaches the server', async ({
  page,
  context,
}, info) => {
  const token = tokenFor(info.project.name, 'tags-entry');
  await seedTags(appUrl(), token);
  await openAs(page, token, 'Agathe');

  // One past « Péage A7 » carries Transport and Rallye: both only offered, a touch choosing Transport.
  await newExpense(page, 'Péage A7');
  await row(page).getByRole('button', { name: 'Transport, proposée, toucher pour choisir' }).click();
  await expect(row(page).getByRole('button', { name: 'Transport, choisie, toucher pour retirer' })).toBeVisible();
  await expect(row(page).getByRole('button', { name: 'Rallye, proposée, toucher pour choisir' })).toBeVisible();
  await saveFor(page, 'Péage A7', '12,40');

  // Two of two now carry Transport: it is chosen by the app, saved without a touch.
  await newExpense(page, 'Péage A7');
  await expect(row(page).getByRole('button', { name: "Transport, choisie par l'app, toucher pour retirer" })).toBeVisible();
  await saveFor(page, 'Péage A7', '9,80');
  const shown = page.getByRole('list', { name: 'Étiquettes' }).getByRole('listitem');
  await expect(shown).toHaveText(['Transport']);

  // Changed, it shows its tag chosen; « Plage » created from the sheet joins it.
  await page.getByRole('link', { name: 'Modifier' }).click();
  await expect(row(page).getByRole('button', { name: 'Transport, choisie, toucher pour retirer' })).toBeVisible();
  await row(page).getByRole('button', { name: 'Ajouter une étiquette' }).click();
  const sheet = page.getByRole('dialog', { name: 'Étiquettes' });
  await sheet.getByRole('searchbox', { name: 'Chercher ou créer' }).fill('plage');
  await sheet.getByRole('button', { name: 'Créer « Plage » dans Lieu' }).click();
  await expect(sheet.getByRole('searchbox', { name: 'Chercher ou créer' })).toHaveValue('');
  await sheet.getByRole('button', { name: 'OK' }).click();
  await expect(row(page).getByRole('button', { name: 'Plage, choisie, toucher pour retirer' })).toBeVisible();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(shown).toHaveText(['Transport', 'Plage']);

  // Offline, a tag of the group is chosen as ever, creating one waiting for the network.
  await context.setOffline(true);
  await newExpense(page, 'Marché du soir');
  await row(page).getByRole('button', { name: 'Ajouter une étiquette' }).click();
  await sheet.getByRole('searchbox', { name: 'Chercher ou créer' }).fill('cour');
  await expect(sheet.getByText(/^Pas de réseau : créer une étiquette demande une connexion\./)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Créer « Cour » dans Catégorie' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Courses', exact: true }).click();
  await sheet.getByRole('button', { name: 'OK' }).click();
  await saveFor(page, 'Marché du soir', '23,00');
  await expect(page.getByText("En attente d'envoi")).toBeVisible();
  await context.setOffline(false);
  await wake(page);
  await synced(page);
  const { changes } = changesResponseSchema.parse(await (await fetch(`${appUrl()}/api/groups/${token}/changes`)).json());
  const sent = changes.findLast((change) => change.title === 'Marché du soir');
  expect(sent !== undefined && 'tags' in sent ? sent.tags : undefined).toStrictEqual({ category: 't-groceries' });
});
