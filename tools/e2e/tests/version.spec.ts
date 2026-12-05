import { expect, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { enterExpense, fillTitle, openAs, openTab, synced, wake } from './app.ts';

test('an earlier version of an expense modified in another browser shows offline, its former title and amount', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'version');
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Bugnes', amount: '12,00', between: ['Agathe', 'Basile'] });
  await page.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(page);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.getByRole('link', { name: /^Bugnes/ }).click();
  await second.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(second, 'Bugnes au sucre');
  await second.getByLabel('Montant', { exact: true }).fill('15,00');
  await second.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(second.getByRole('heading', { name: 'Bugnes au sucre' })).toBeVisible();
  await second.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(second);
  await other.close();

  // The modification read, then the network gone: every version is on the phone.
  await wake(page);
  await openTab(page, 'Dépenses');
  await expect(page.getByRole('link', { name: /^Bugnes au sucre/ })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('link', { name: /^Bugnes au sucre/ }).click();
  await page.getByRole('link', { name: /Historique$/ }).click();
  await page.getByRole('button', { name: /^J'ai ajouté la dépense/ }).click();
  await page.getByRole('link', { name: 'Voir la version 1' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Version 1 / 2' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Bugnes' })).toBeVisible();
  await expect(page.getByText(/^Montant 12,00\s€$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Version précédente' })).toBeDisabled();
  await page.getByRole('link', { name: 'Version suivante' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Version 2 / 2' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Bugnes au sucre' })).toBeVisible();
  await expect(page.getByText(/^Montant 15,00\s€$/)).toBeVisible();
  await page.getByRole('link', { name: "Retour à l'historique" }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Historique' })).toBeVisible();
});
