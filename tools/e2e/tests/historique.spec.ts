import { expect, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { enterExpense, fillTitle, openAs, openTab, synced, wake } from './app.ts';

test('the history of an expense modified in another browser reads offline, a version not sent yet marked as such', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'history');
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Gaufres', amount: '9,00', between: ['Agathe', 'Basile'] });
  await page.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(page);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.getByRole('link', { name: /^Gaufres/ }).click();
  await second.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(second, 'Gaufres au sucre');
  await second.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(second.getByRole('heading', { name: 'Gaufres au sucre' })).toBeVisible();
  await second.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(second);
  await other.close();

  // The modification read, then the network gone: every version is on the phone.
  await wake(page);
  await openTab(page, 'Dépenses');
  await expect(page.getByRole('link', { name: /^Gaufres au sucre/ })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('link', { name: /^Gaufres au sucre/ }).click();
  await page.getByRole('link', { name: /^Modifiée par Basile .*Historique$/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Historique' })).toBeVisible();
  // The versions of the thread, not the lines of a version unfolded.
  const versions = page.locator('main ol > li');
  await expect(versions.nth(0)).toContainText('Basile · le titre');
  await expect(versions.nth(0)).toContainText(/Version 2 · /);
  await expect(versions.nth(1)).toContainText('Moi a ajouté la dépense');
  await expect(versions.nth(1)).toContainText('Ma part 4,50 €');
  await versions.nth(0).getByRole('button').click();
  await expect(versions.nth(0).getByText('Gaufres', { exact: true })).toBeVisible();

  // A modification made offline waits in the outbox: the history shows it, marked.
  await page.getByRole('link', { name: 'Retour à la dépense' }).click();
  await page.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(page, 'Gaufres au chocolat');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('heading', { name: 'Gaufres au chocolat' })).toBeVisible();
  await page.getByRole('link', { name: /Historique$/ }).click();
  await expect(versions.nth(0)).toContainText('Moi · le titre');
  await expect(versions.nth(0)).toContainText(/Version 3 · .* · en attente d'envoi/);
  await expect(page.getByText('Gaufres au chocolat · 9,00 € · version 3')).toBeVisible();
});
