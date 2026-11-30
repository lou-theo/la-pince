import { expect, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { openAs, synced, wake } from './app.ts';

test('an emoji chosen offline in the picker, from the catalog the app keeps, reaches another browser with the expense', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'emoji');
  await openAs(page, token, 'Agathe');
  // The catalog of emoji is read when a form opens, then kept by the service worker.
  const catalog = page.waitForResponse((response) => response.url().includes('/assets/emoji-catalog-') && response.ok());
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await catalog;
  await page.goBack();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Je suis Agathe')).toBeVisible();
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await page.getByLabel('Quoi', { exact: true }).fill('Bière');
  const row = page.getByRole('group', { name: 'Emoji de la dépense' });
  await expect(row.getByRole('button', { pressed: true })).toHaveCount(1);
  await page.getByLabel('Montant', { exact: true }).fill('4,00');
  await row.getByRole('button', { name: "Plus d'emoji" }).click();
  const sheet = page.getByRole('dialog', { name: 'Choisir un emoji' });
  await expect(sheet.getByRole('region', { name: 'Drapeaux' })).toBeAttached();
  const search = sheet.getByRole('searchbox', { name: 'Rechercher un emoji' });
  await search.fill('frog');
  // The sheet sits inside the expense's form: Enter in the search saves nothing.
  await search.press('Enter');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'grenouille', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(row.getByRole('button', { name: 'grenouille', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Ajouter à parts égales', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Bière' })).toBeVisible();
  const detail = new URL(page.url()).pathname;
  await context.setOffline(false);
  await wake(page);
  await synced(page);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.goto(new URL(`${detail}/modifier`, second.url()).toString());
  await expect(second.getByRole('group', { name: 'Emoji de la dépense' }).getByRole('button', { pressed: true })).toHaveAccessibleName('grenouille');
  await other.close();
});
