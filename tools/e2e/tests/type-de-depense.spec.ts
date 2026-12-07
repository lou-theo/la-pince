import { expect, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { fillTitle, openAs, openTab } from './app.ts';

test('the sheet of the types opens from the title of a new expense and closes on the form as it was, « Dépense » changing nothing', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'expense-type');
  await openAs(page, token, 'Agathe');
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, 'Crêpes du type');
  await page.getByLabel('Montant', { exact: true }).fill('18,40');
  await page.getByRole('button', { name: 'Basile', exact: true }).click();

  const title = page.getByRole('button', { name: 'Nouvelle dépense, changer de type' });
  await expect(page.getByRole('heading', { level: 1, name: 'Nouvelle dépense, changer de type' })).toBeVisible();
  const sheet = page.getByRole('dialog', { name: 'Type' });
  await title.click();
  await expect(sheet.getByRole('button', { name: 'Dépense', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(sheet.getByRole('button', { name: /^Dépense avec ticket/ })).toBeEnabled();
  for (const soon of [/^Remboursement bientôt$/, /^Revenu bientôt$/]) {
    await expect(sheet.getByRole('button', { name: soon })).toBeDisabled();
  }
  // Escape leaves the form as it was.
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await title.click();
  await sheet.getByRole('button', { name: 'Dépense', exact: true }).click();
  await expect(sheet).toBeHidden();

  await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('Crêpes du type');
  await expect(page.getByLabel('Montant', { exact: true })).toHaveValue('18,40');
  await expect(page.getByRole('button', { name: 'Basile', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Ajouter à parts égales', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crêpes du type' })).toBeVisible();

  // Modified, the expense keeps its title without a sheet.
  await page.getByRole('link', { name: 'Modifier' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Modifier la dépense' })).toBeVisible();
  await expect(title).toHaveCount(0);
});
