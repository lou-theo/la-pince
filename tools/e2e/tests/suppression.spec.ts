import { expect, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, enterExpense, openAs, synced, wake } from './app.ts';

// A phone whose sheet lays its red button over the link that opens it.
test.use({ viewport: { width: 390, height: 664 } });

test('the sheet that asks for a deletion changes nothing when left, and goes when another phone deletes the expense first', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'deletion');
  const before = balancesByName(demoGroup(token));
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Luge', amount: '30,00', between: ['Agathe', 'Basile', 'Capucine'] });
  const detail = page.url();
  await synced(page);
  await page.goto(detail);
  const opener = page.getByRole('button', { name: 'Supprimer la dépense' });
  const sheet = page.getByRole('dialog', { name: 'Supprimer « Luge » ?' });

  // Left by « Annuler », Escape and the backdrop, the focus back on the link.
  for (const leave of [
    () => sheet.getByRole('button', { name: 'Annuler' }).click(),
    () => page.keyboard.press('Escape'),
    () => page.mouse.click(195, 40),
  ]) {
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(sheet).toBeVisible();
    await leave();
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();
    expect(page.url()).toBe(detail);
  }

  // The second touch of a double touch on the link lands on the red button, and does not answer.
  const link = await opener.boundingBox();
  await opener.dblclick();
  await expect(sheet).toBeVisible();
  const button = await sheet.getByRole('button', { name: 'Supprimer', exact: true }).boundingBox();
  if (link === null || button === null) {
    throw new Error('the link and the button of the sheet are on screen');
  }
  const touched = link.y + link.height / 2;
  expect(touched).toBeGreaterThan(button.y);
  expect(touched).toBeLessThan(button.y + button.height);
  expect(page.url()).toBe(detail);

  // The way back of the browser leaves the sheet with the detail.
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toBeHidden();
  await page.goto(detail);

  // Basile deletes it while Agathe is asked: her sheet goes, the detail saying who did.
  await opener.click();
  await expect(sheet).toBeVisible();
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.goto(detail);
  await second.getByRole('button', { name: 'Supprimer la dépense' }).click();
  await second.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(second).toHaveURL(`${appUrl()}/g/${token}/`);
  await synced(second);
  expect(await balances(second)).toStrictEqual(before);
  await other.close();
  await wake(page);
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Dépense supprimée' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Supprimée par Basile/ })).toBeVisible();
});
