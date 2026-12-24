import { expect, type Page } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, enterExpense, fillField, openAs, synced, test, wake } from './app.ts';

// A phone, whose sheet lays its buttons over the links that open it.
test.use({ viewport: { width: 390, height: 664 } });

const between = ['Agathe', 'Basile', 'Capucine'];
const opener = (page: Page) => page.getByRole('button', { name: 'Annulée ou remboursée ?' });
const sheetOf = (page: Page, title: string) => page.getByRole('dialog', { name: `${title} : combien a été rendu ?` });

test('a part of an expense then all the rest given back offline bring the balances back to the cent, on two phones, as does its deletion', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'given-back');
  const before = balancesByName(demoGroup(token));
  await openAs(page, token, 'Agathe');
  await context.setOffline(true);
  await enterExpense(page, { title: 'Chalet', amount: '100', between, paidBy: 'Basile' });
  const detail = page.url();
  const sheet = sheetOf(page, 'Chalet');

  await opener(page).click();
  await expect(sheet.getByRole('button', { name: /^Tout · 100,00\s€$/ })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByRole('button', { name: 'Une partie' }).click();
  await expect(sheet.getByLabel('Montant rendu')).toBeFocused();
  await fillField(sheet.getByLabel('Montant rendu'), '40,01');
  // Who received it is chosen in a sheet over this one, left here as it was.
  await sheet.getByRole('button', { name: 'Reçu par Basile', exact: true }).click();
  const receivers = page.getByRole('dialog', { name: 'Reçu par', exact: true });
  await receivers.getByRole('button', { name: 'Basile', exact: true }).click();
  await expect(receivers).toBeHidden();
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: /^Ajouter un revenu de 40,01\s€$/ }).click();
  await expect(sheet).toBeHidden();
  expect(page.url()).toBe(detail);
  await expect(page.getByRole('link', { name: /^40,01\s€ rendus reste 59,99\s€$/ })).toBeVisible();
  await expect(page.getByText(/^reste 59,99\s€$/)).toBeVisible();

  await opener(page).click();
  await expect(sheet.getByRole('button', { name: /^Tout le reste · 59,99\s€$/ })).toBeVisible();
  await sheet.getByRole('button', { name: /^Ajouter un revenu de 59,99\s€$/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Entièrement remboursée' })).toBeVisible();
  await expect(opener(page)).toBeHidden();
  expect(await balances(page)).toStrictEqual(before);

  await context.setOffline(false);
  await wake(page);
  await synced(page);
  expect(await balances(page)).toStrictEqual(before);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await synced(second);
  expect(await balances(second)).toStrictEqual(before);
  await second.goto(detail);
  await second.getByRole('button', { name: 'Entièrement remboursée' }).click();
  await expect(second.getByRole('dialog', { name: /^100,00\s€ rendus pour « Chalet »$/ }).getByRole('listitem')).toHaveCount(2);
  await second.keyboard.press('Escape');

  // Deleted, it takes both incomes with it.
  await second.getByRole('button', { name: 'Supprimer la dépense' }).click();
  await expect(second.getByRole('dialog').getByText(/Les 100,00\s€ rendus en 2 fois seront supprimés aussi\./)).toBeVisible();
  await second.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(second).toHaveURL(`${appUrl()}/g/${token}/`);
  await synced(second);
  expect(await balances(second)).toStrictEqual(before);
  await other.close();
});

test('the sheet notes nothing by a double touch or Enter held, follows another phone, and leaves to the form of an income', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'given-back-sheet');
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Luge', amount: '90', between, paidBy: 'Basile' });
  const detail = page.url();
  await synced(page);
  await page.goto(detail);
  const sheet = sheetOf(page, 'Luge');
  // Gone from the page, not only closed: the link opens it again only then.
  const gone = () => expect(page.getByRole('dialog', { name: 'Luge : combien a été rendu ?', includeHidden: true })).toHaveCount(0);

  // The second touch lands in the sheet, and answers nothing.
  await opener(page).dblclick();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await gone();
  await expect(page.getByText(/rendus?$/)).toHaveCount(0);

  // Left by Escape, the focus back on the link.
  await opener(page).focus();
  await page.keyboard.press('Enter');
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await gone();
  await expect(opener(page)).toBeFocused();

  // Enter held on the link opens the sheet and goes no further; held on the amount, it notes one income, the sheet not opening again.
  for (let held = 0; held < 4; held += 1) {
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
  await expect(sheet).toBeVisible();
  await expect(page.getByText(/rendus?$/)).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Une partie' }).click();
  await fillField(sheet.getByLabel('Montant rendu'), '30');
  for (let held = 0; held < 6; held += 1) {
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('link', { name: /^30,00\s€ rendus reste 60,00\s€$/ })).toBeVisible();
  await expect(page.getByText(/^reste 60,00\s€$/)).toBeVisible();
  await synced(page);

  // Basile notes 20,00 € while Agathe's sheet is open: hers says what is left now.
  await page.goto(detail);
  await opener(page).click();
  await expect(sheet.getByRole('button', { name: /^Tout le reste · 60,00\s€$/ })).toBeVisible();
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.goto(detail);
  await opener(second).click();
  await sheetOf(second, 'Luge').getByRole('button', { name: 'Une partie' }).click();
  await fillField(sheetOf(second, 'Luge').getByLabel('Montant rendu'), '20');
  await sheetOf(second, 'Luge')
    .getByRole('button', { name: /^Ajouter un revenu de 20,00\s€$/ })
    .click();
  await expect(second.getByText(/^reste 40,00\s€$/)).toBeVisible();
  await synced(second);
  await other.close();
  await wake(page);
  await expect(sheet.getByRole('button', { name: /^Tout le reste · 40,00\s€$/ })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^Ajouter un revenu de 40,00\s€$/ })).toBeVisible();

  // What the sheet holds passes to the form, kept by a reload; going back leads to the expense.
  await sheet.getByRole('button', { name: 'Répartir autrement' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Nouveau revenu' })).toBeAttached();
  await page.reload();
  await expect(page.getByText(/^Pour « Luge », reste 40,00\s€$/)).toBeVisible();
  await expect(page.getByLabel('Montant', { exact: true })).toHaveValue('40,00');
  await expect(page.getByRole('button', { name: 'Reçu par Basile', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ajouter le revenu', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Revenu' })).toBeVisible();
  await page.goBack();
  expect(page.url()).toBe(detail);
  await expect(page.getByRole('button', { name: 'Entièrement remboursée' })).toBeVisible();
});
