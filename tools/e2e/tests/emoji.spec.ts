import { expect, type Locator, test } from '@playwright/test';

import { createGroupEmoji } from '../src/groupEmoji.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, enterExpense, fillTitle, openAs, searchEmoji, synced, wake } from './app.ts';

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
  await searchEmoji(sheet, 'frog');
  // The sheet sits inside the expense's form: Enter in the search saves nothing.
  await sheet.getByRole('searchbox', { name: 'Rechercher un emoji' }).press('Enter');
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

/** Whether the image of an element has loaded, from the network or a cache. */
const loaded = (image: Locator) => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0);

test('the icon of the group, chosen from its tab in the picker, stands alone before its name, greyed on an expense without emoji, offline and in another browser', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'group-icon');
  const version = await createGroupEmoji(appUrl(), token, { id: 'squares', name: 'Carreaux' });
  const image = `/api/groups/${token}/emoji/squares/images/${version}`;
  await openAs(page, token, 'Agathe');
  // Before the name in the band, the logo of the app until the group has an icon.
  const bandIcon = page.getByRole('banner').locator('img').first();
  await expect(bandIcon).toHaveAttribute('src', '/logo.svg');
  // A reimbursement shows 🤝, whatever the import wrote.
  await expect(
    page
      .getByRole('link', { name: / a remboursé / })
      .first()
      .locator('[aria-hidden="true"]')
      .first(),
  ).toHaveText('🤝');

  await page.getByRole('link', { name: 'Je suis Agathe' }).click();
  await page.getByRole('link', { name: 'Le groupe', exact: true }).click();
  await page.getByRole('button', { name: 'Icône du groupe' }).click();
  const sheet = page.getByRole('dialog', { name: 'Choisir un emoji' });
  await expect(sheet.getByRole('region', { name: 'Emoji du groupe' })).toBeAttached();
  await expect(sheet.getByRole('region', { name: /^Pour/ })).toHaveCount(0);
  await searchEmoji(sheet, 'carreaux');
  await sheet.getByRole('region', { name: 'Emoji du groupe' }).getByRole('button', { name: 'Carreaux', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Icône du groupe' }).locator('img')).toHaveAttribute('src', image);
  await page.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await expect(bandIcon).toHaveAttribute('src', image);
  await expect.poll(() => loaded(bandIcon)).toBe(true);

  // An expense whose title suggests no emoji is saved without one: its line shows the icon of the group, greyed.
  await enterExpense(page, { title: 'Qxw', amount: '3,00', between: ['Agathe'] });
  await page.getByRole('link', { name: 'Dépenses', exact: true }).click();
  const fallback = page.getByRole('link', { name: /^Qxw / }).locator('img').first();
  await expect(fallback).toHaveAttribute('src', image);
  await expect.poll(() => fallback.evaluate((element) => Number(getComputedStyle(element.parentElement ?? element).opacity))).toBeLessThan(0.5);

  // Offline, the page reloaded: the image the service worker kept, the HTTP cache of Chromium emptied (see above).
  await expect
    .poll(() => page.evaluate(async (address) => (await (await caches.open('la-pince-group-emoji')).match(address)) !== undefined, image))
    .toBe(true);
  if (info.project.name === 'chromium') {
    await (await context.newCDPSession(page)).send('Network.clearBrowserCache');
  }
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Je suis Agathe')).toBeVisible();
  await expect(bandIcon).toHaveAttribute('src', image);
  await expect.poll(() => loaded(bandIcon)).toBe(true);
  await context.setOffline(false);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  const secondIcon = second.getByRole('banner').locator('img').first();
  await expect(secondIcon).toHaveAttribute('src', image);
  await expect.poll(() => loaded(secondIcon)).toBe(true);
  await other.close();
});
