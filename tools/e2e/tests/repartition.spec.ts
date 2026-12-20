import { expect, type Page } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { balances, fillTitle, openAs, openTab, synced, test } from './app.ts';

/** The balances once an expense paid by `payer` charges each member their share, in cents. */
function after(before: ReadonlyMap<string, number>, payer: string, shares: Readonly<Record<string, number>>): Map<string, number> {
  const result = new Map(before);
  const total = Object.values(shares).reduce((sum, share) => sum + share, 0);
  result.set(payer, (result.get(payer) ?? 0) + total);
  for (const [member, share] of Object.entries(shares)) {
    result.set(member, (result.get(member) ?? 0) - share);
  }
  return result;
}

/** Opens the form of the expense named `title` from the expenses tab. */
async function modify(page: Page, title: string): Promise<void> {
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await page.getByRole('link', { name: 'Modifier' }).click();
}

test('a split customized in amounts then in shares is saved to the cent, reaches another browser, and the way back of the browser walks the steps', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'split');
  const before = balancesByName(demoGroup(token));
  await openAs(page, token, 'Agathe');

  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, 'Apéro de la répartition');
  await page.getByLabel('Montant', { exact: true }).fill('10');
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of ['Agathe (moi)', 'Basile', 'Capucine']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Préciser la répartition' }).click();
  await expect(page.getByRole('heading', { name: 'Répartition' })).toBeVisible();
  await page.getByLabel('Montant de Basile', { exact: true }).fill('4');
  // The others share what is left, each placeholder the cent that is saved.
  await expect(page.getByLabel('Montant de Agathe (moi)', { exact: true })).toHaveAttribute('placeholder', '3,00');
  await expect(page.getByLabel('Montant de Capucine', { exact: true })).toHaveAttribute('placeholder', '3,00');

  // The browser's back leads to the expense's step, what was typed kept; forward again by the card's button.
  await page.goBack();
  await expect(page.getByRole('region', { name: 'Répartition précisée' })).toBeVisible();
  await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('Apéro de la répartition');
  await page.getByRole('button', { name: 'Modifier la répartition' }).click();
  await expect(page.getByLabel('Montant de Basile', { exact: true })).toHaveValue('4');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await page.getByRole('dialog', { name: "2 personnes n'ont pas de montant" }).getByRole('button', { name: 'Partager à parts égales' }).click();
  await expect(page.getByRole('heading', { name: 'Apéro de la répartition' })).toBeVisible();
  // Back from the detail: the list, not the form again.
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Ajouter une dépense' })).toBeVisible();
  await synced(page);
  const amounts = after(before, 'Agathe', { Agathe: 300, Basile: 400, Capucine: 300 });
  expect(await balances(page)).toStrictEqual(amounts);

  // Reopened, the split shows in its card; in shares, Basile counts twice.
  await modify(page, 'Apéro de la répartition');
  await expect(page.getByRole('region', { name: 'Répartition précisée' })).toContainText('1 montant fixé, le reste à parts égales');
  await page.getByRole('button', { name: 'Modifier la répartition' }).click();
  await page.getByRole('tab', { name: 'En parts' }).click();
  await page.getByRole('button', { name: 'Une part de plus pour Basile' }).click();
  await expect(page.getByLabel('Part de Basile', { exact: true })).toHaveText('5,00');
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Apéro de la répartition' })).toBeVisible();
  await synced(page);
  const shares = after(before, 'Agathe', { Agathe: 250, Basile: 500, Capucine: 250 });
  expect(await balances(page)).toStrictEqual(shares);

  // Computed again by another browser from what the server holds: the same balances, to the cent.
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await expect.poll(() => balances(second)).toStrictEqual(shares);
  await other.close();
});
