import { expect, test } from '@playwright/test';

import { createGroupEmoji } from '../src/groupEmoji.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, fillTitle, openAs, synced, wake } from './app.ts';

test('the image of an emoji of the group, loaded after the group is read, shows offline in the picker without having been shown before', async ({
  page,
  context,
}, info) => {
  const token = tokenFor(info.project.name, 'group-emoji');
  const version = await createGroupEmoji(appUrl(), token, { id: 'squares', name: 'Carreaux' });
  const image = `/api/groups/${token}/emoji/squares/images/${version}`;
  await openAs(page, token, 'Agathe');
  await expect
    .poll(() => page.evaluate(async (address) => (await (await caches.open('la-pince-group-emoji')).match(address)) !== undefined, image))
    .toBe(true);
  // The catalog of emoji, kept once a form opens, so that the picker opens offline.
  const catalog = page.waitForResponse((response) => response.url().includes('/assets/emoji-catalog-') && response.ok());
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await catalog;
  await page.goBack();
  // The image also sits in the HTTP cache of the browser (`immutable`), which Chromium serves offline: emptied, so that only the service worker's
  // copy can show it. WebKit does not serve it offline from there.
  if (info.project.name === 'chromium') {
    await (await context.newCDPSession(page)).send('Network.clearBrowserCache');
  }
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Je suis Agathe')).toBeVisible();
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await page.getByRole('group', { name: 'Emoji de la dépense' }).getByRole('button', { name: "Plus d'emoji" }).click();
  const shown = page
    .getByRole('dialog', { name: 'Choisir un emoji' })
    .getByRole('region', { name: 'Emoji du groupe' })
    .getByRole('button', { name: 'Carreaux', exact: true })
    .locator('img');
  await expect(shown).toHaveAttribute('src', image);
  await expect.poll(() => shown.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth)).toBeGreaterThan(0);
  await context.setOffline(false);
});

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
  await fillTitle(page, 'Bière');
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
