import { expect } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, enterExpense, fillTitle, openAs, synced, test, wake } from './app.ts';

// A phone whose sheet lays its buttons over the link that opens it.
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
  // Gone from the page, not only closed: the link opens it again only then.
  const gone = () => expect(page.getByRole('dialog', { name: 'Supprimer « Luge » ?', includeHidden: true })).toHaveCount(0);

  // Left by « Annuler », Escape and the backdrop, the focus back on the link.
  for (const leave of [
    () => sheet.getByRole('button', { name: 'Annuler' }).click(),
    () => page.keyboard.press('Escape'),
    // At the top of the screen, above the sheet.
    () => page.mouse.click(195, 40),
  ]) {
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(sheet.getByRole('button', { name: 'Annuler' })).toBeFocused();
    await leave();
    await gone();
    await expect(opener).toBeFocused();
    expect(page.url()).toBe(detail);
  }

  // The second touch of a double touch on the link lands on a button of the sheet, the one that deletes or the one under it by the height of the phone, and
  // does not answer.
  for (const [height, name] of [
    [664, "Indiquer l'argent rendu"],
    [724, 'Supprimer'],
  ] as const) {
    await page.setViewportSize({ width: 390, height });
    const link = await opener.boundingBox();
    await opener.dblclick();
    await expect(sheet).toBeVisible();
    const button = await sheet.getByRole('button', { name, exact: true }).boundingBox();
    if (link === null || button === null) {
      throw new Error('the link and the button of the sheet are on screen');
    }
    const touched = link.y + link.height / 2;
    expect(touched).toBeGreaterThan(button.y);
    expect(touched).toBeLessThan(button.y + button.height);
    expect(page.url()).toBe(detail);
    await page.keyboard.press('Escape');
    await gone();
  }
  await opener.click();
  await expect(sheet).toBeVisible();

  // The way back of the browser leaves the sheet with the detail.
  await page.goBack();
  await expect(sheet).toBeHidden();
  await page.goto(detail);

  // Basile renames it while Agathe is asked: her sheet follows. He then deletes it: her sheet goes, the detail saying who did.
  await opener.click();
  await expect(sheet).toBeVisible();
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.goto(detail);
  await second.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(second, 'Luge du samedi');
  await second.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(second.getByRole('heading', { level: 2, name: 'Luge du samedi' })).toBeVisible();
  await synced(second);
  await wake(page);
  const renamed = page.getByRole('dialog', { name: 'Supprimer « Luge du samedi » ?' });
  await expect(renamed).toBeVisible();
  await second.goto(detail);
  await second.getByRole('button', { name: 'Supprimer la dépense' }).click();
  await second.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(second).toHaveURL(`${appUrl()}/g/${token}/`);
  await synced(second);
  expect(await balances(second)).toStrictEqual(before);
  await other.close();
  await wake(page);
  await expect(renamed).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Dépense supprimée' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Supprimée par Basile/ })).toBeVisible();
});
