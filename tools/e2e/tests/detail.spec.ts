import { expect, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { enterExpense, fillTitle, openAs, openTab, synced, wake } from './app.ts';

// When the phone recorded a revision, on its clock: « sam. 5 déc. à 14:05 ».
const recorded = String.raw`\S+ \d+ \S+ à \d\d:\d\d`;

test('an expense modified in another browser says who modified it last and when, its bar leading back to the list', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'detail');
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Crêpes du détail', amount: '9,00', between: ['Agathe', 'Basile'] });
  await expect(page.getByText(new RegExp(`^Ajoutée par moi · ${recorded}$`))).toBeVisible();
  // The detail takes the whole screen: no menu, a bar back to the list.
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(page);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.getByRole('link', { name: /^Crêpes du détail/ }).click();
  await expect(second.getByText(new RegExp(`^Ajoutée par Agathe · ${recorded}$`))).toBeVisible();
  await second.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(second, 'Crêpes du détail au sucre');
  await second.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(second.getByRole('heading', { name: 'Crêpes du détail au sucre' })).toBeVisible();
  await expect(second.getByText(new RegExp(`^Modifiée par moi · ${recorded}$`))).toBeVisible();
  await second.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(second);
  await other.close();

  await wake(page);
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: /^Crêpes du détail au sucre/ }).click();
  await expect(page.getByText(new RegExp(`^Modifiée par Basile · ${recorded}$`))).toBeVisible();
});
