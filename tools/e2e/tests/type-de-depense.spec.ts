import { expect, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { balances, fillTitle, openAs, openTab, synced, wake } from './app.ts';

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
  await expect(sheet.getByRole('button', { name: 'Remboursement', exact: true })).toBeEnabled();
  await expect(sheet.getByRole('button', { name: /^Revenu bientôt$/ })).toBeDisabled();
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

test('« Remboursement », from the sheet of the types, records offline the amount typed, then reaches the server with balances equal to the cent', async ({
  page,
  context,
}, info) => {
  const token = tokenFor(info.project.name, 'expense-to-reimbursement');
  const before = balancesByName(demoGroup(token));
  await openAs(page, token, 'Agathe');
  await context.setOffline(true);
  await openTab(page, 'Dépenses');
  const add = page.getByRole('link', { name: 'Ajouter une dépense' });
  const toReimbursement = async () => {
    await page.getByRole('button', { name: 'Nouvelle dépense, changer de type' }).click();
    await page.getByRole('dialog', { name: 'Type' }).getByRole('button', { name: 'Remboursement', exact: true }).click();
  };
  const reimbursement = page.getByRole('heading', { level: 1, name: 'Remboursement' });
  const amount = page.getByLabel('Montant', { exact: true });

  // The browser's back leads to the list, not to an emptied expense.
  await add.click();
  await amount.fill('18,40');
  await toReimbursement();
  await expect(reimbursement).toBeVisible();
  await page.goBack();
  await expect(add).toBeVisible();

  // More than the amount typed: asked first.
  await add.click();
  await fillTitle(page, 'Crêpes rendues');
  await amount.fill('18,40');
  await toReimbursement();
  const question = page.getByRole('dialog', { name: 'Passer en remboursement ?' });
  const keep = question.getByRole('button', { name: 'Garder la dépense' });
  await expect(question.getByText('Seul le montant sera gardé.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Type', includeHidden: true })).toHaveCount(0);

  // Left by its button, Escape and the backdrop: the expense as it was, the focus back on the title.
  for (const leave of [() => keep.click(), () => page.keyboard.press('Escape'), () => page.mouse.click(195, 10)]) {
    await expect(keep).toBeFocused();
    await leave();
    await expect(page.getByRole('dialog', { name: 'Passer en remboursement ?', includeHidden: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Nouvelle dépense, changer de type' })).toBeFocused();
    await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('Crêpes rendues');
    await expect(amount).toHaveValue('18,40');
    await toReimbursement();
  }

  // The browser's back leaves the sheet with the expense, as it leaves any form.
  await page.goBack();
  await expect(question).toBeHidden();
  await expect(add).toBeVisible();
  await add.click();
  await fillTitle(page, 'Crêpes rendues');
  await amount.fill('18,40');
  await toReimbursement();
  await question.getByRole('button', { name: 'Passer en remboursement' }).click();
  await expect(reimbursement).toBeVisible();
  await expect(amount).toHaveValue('18,40');
  await page.getByRole('button', { name: 'Basile', exact: true }).click();
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText("J'ai remboursé Basile")).toBeVisible();
  const expected = new Map(before);
  expected.set('Agathe', (before.get('Agathe') ?? 0) + 1_840);
  expected.set('Basile', (before.get('Basile') ?? 0) - 1_840);
  expect(await balances(page)).toStrictEqual(expected);

  await context.setOffline(false);
  await wake(page);
  await synced(page);
  expect(await balances(page)).toStrictEqual(expected);
});
