import { expect, type Page } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { balances, fillTitle, openAs, openTab, synced, test, typeTab, wake } from './app.ts';

const types = (page: Page) => page.getByRole('navigation', { name: 'Type' });

test('the tabs of the types replace the title of a new expense, « Dépense » changing nothing, and none on « Modifier »', async ({ page }, info) => {
  const token = tokenFor(info.project.name, 'expense-type');
  await openAs(page, token, 'Agathe');
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, 'Crêpes du type');
  await page.getByLabel('Montant', { exact: true }).fill('18,40');
  await page.getByRole('button', { name: 'Basile', exact: true }).click();

  // The title stays for screen readers, out of sight.
  await expect(page.getByRole('heading', { level: 1, name: 'Nouvelle dépense' })).toBeAttached();
  await expect(types(page).getByRole('button')).toHaveText(['Dépense', 'Remboursement', 'Revenu']);
  await expect(typeTab(page, 'Dépense')).toHaveAttribute('aria-current', 'page');
  await typeTab(page, 'Dépense').click();
  await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('Crêpes du type');
  await expect(page.getByLabel('Montant', { exact: true })).toHaveValue('18,40');
  await expect(page.getByRole('button', { name: 'Basile', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Ajouter à parts égales', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crêpes du type' })).toBeVisible();

  // Modified, the expense keeps its title without the tabs.
  await page.getByRole('link', { name: 'Modifier' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Modifier la dépense' })).toBeVisible();
  await expect(types(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remplir depuis un ticket/ })).toHaveCount(0);
});

test('« Remboursement », from its tab, records offline the amount typed, then reaches the server with balances equal to the cent', async ({
  page,
  context,
}, info) => {
  const token = tokenFor(info.project.name, 'expense-to-reimbursement');
  // A phone, whose question opens at the bottom of the screen, away from the second touch of a double touch on a tab.
  await page.setViewportSize({ width: 390, height: 664 });
  const before = balancesByName(demoGroup(token));
  await openAs(page, token, 'Agathe');
  await context.setOffline(true);
  await openTab(page, 'Dépenses');
  const add = page.getByRole('link', { name: 'Ajouter une dépense' });
  const tab = typeTab(page, 'Remboursement');
  const reimbursement = page.getByRole('heading', { level: 1, name: 'Nouveau remboursement' });
  const amount = page.getByLabel('Montant', { exact: true });

  // The browser's back leads to the list, not to an emptied expense. The second touch of a double touch on « Remboursement » lands on the same tab
  // of the reimbursement, which does nothing.
  await add.click();
  await amount.fill('18,40');
  await tab.dblclick();
  await expect(reimbursement).toBeAttached();
  await expect(tab).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'À : à choisir' })).toBeVisible();
  await expect(amount).toHaveValue('18,40');
  await page.goBack();
  await expect(add).toBeVisible();

  // More than the amount typed: asked first.
  await add.click();
  await fillTitle(page, 'Crêpes rendues');
  await amount.fill('18,40');
  await tab.click();
  const question = page.getByRole('dialog', { name: 'Passer en remboursement ?' });
  const keep = question.getByRole('button', { name: 'Garder la dépense' });
  await expect(question.getByText('Seul le montant sera gardé.')).toBeVisible();

  // Left by its button, Escape and the backdrop: the expense as it was; opened by the keyboard, the focus on its title, then back on the tab (a touch
  // on a button does not focus it in WebKit). Gone from the page, not only closed: it opens again only then.
  const gone = () => expect(page.getByRole('dialog', { name: 'Passer en remboursement ?', includeHidden: true })).toHaveCount(0);
  await keep.click();
  await gone();
  for (const leave of [() => keep.click(), () => page.keyboard.press('Escape'), () => page.mouse.click(195, 10)]) {
    await tab.focus();
    await page.keyboard.press('Enter');
    await expect(question.getByRole('heading', { name: 'Passer en remboursement ?' })).toBeFocused();
    // Past the time a second touch is not taken as closing it.
    await page.waitForTimeout(450);
    await leave();
    await gone();
    await expect(tab).toBeFocused();
    await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('Crêpes rendues');
    await expect(amount).toHaveValue('18,40');
  }

  // The browser's forward to the split's step, visited before, takes the question away: it does not open again on the way back.
  await page.getByRole('button', { name: 'Basile', exact: true }).click();
  await page.getByRole('button', { name: 'Préciser la répartition' }).click();
  const split = page.getByRole('heading', { level: 1, name: 'Répartition' });
  await expect(split).toBeVisible();
  await page.goBack();
  await tab.click();
  await expect(question).toBeVisible();
  await page.goForward();
  await expect(split).toBeVisible();
  await page.goBack();
  await expect(tab).toBeVisible();
  await gone();

  // The second touch of a double touch on the tab lands on the backdrop of the question, which stays.
  await tab.dblclick();
  await expect(question).toBeVisible();
  await page.waitForTimeout(500);
  await expect(question).toBeVisible();

  // The browser's back leaves the question with the expense, as it leaves any form.
  await page.goBack();
  await expect(question).toBeHidden();
  await expect(add).toBeVisible();
  await add.click();
  await fillTitle(page, 'Crêpes rendues');
  await amount.fill('18,40');
  await tab.click();
  await question.getByRole('button', { name: 'Passer en remboursement' }).click();
  await expect(reimbursement).toBeAttached();
  await expect(amount).toHaveValue('18,40');
  await page.getByRole('button', { name: 'Basile', exact: true }).click();
  await page.getByRole('button', { name: 'Ajouter le remboursement', exact: true }).click();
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

test('a reimbursement opened from the transfers passes its amount alone to an expense, which closes back to them and saves to the cent', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'reimbursement-to-expense');
  await page.setViewportSize({ width: 390, height: 664 });
  const before = balancesByName(demoGroup(token));
  await openAs(page, token, 'Agathe');
  await openTab(page, 'Soldes');
  await page.getByRole('link', { name: /remboursements? suggérés?$/ }).click();
  const transfers = page.url();
  const declare = page.getByRole('link', { name: 'Déclarer un autre remboursement' });
  const amount = page.getByLabel('Montant', { exact: true });

  // Who gives it, filled by the page, passes without a question; closing the income reached from it leads back to the transfers.
  await declare.click();
  await amount.fill('12,30');
  await typeTab(page, 'Revenu').click();
  await expect(typeTab(page, 'Revenu')).toHaveAttribute('aria-current', 'page');
  await expect(amount).toHaveValue('12,30');
  await expect(page.getByLabel('Quoi', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Fermer' }).click();
  await page.getByRole('button', { name: 'Abandonner' }).click();
  await expect(page).toHaveURL(transfers);

  // Who receives it chosen: asked first; the expense then saved, for Basile alone, paid by who I am.
  await declare.click();
  await page.getByRole('button', { name: 'Basile', exact: true }).click();
  await amount.fill('12,30');
  await typeTab(page, 'Dépense').click();
  const question = page.getByRole('dialog', { name: 'Passer en dépense ?' });
  await expect(question.getByText('Seul le montant sera gardé.')).toBeVisible();
  await question.getByRole('button', { name: 'Garder le remboursement' }).click();
  await expect(typeTab(page, 'Remboursement')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'À : Basile' })).toBeVisible();
  await typeTab(page, 'Dépense').click();
  await question.getByRole('button', { name: 'Passer en dépense' }).click();
  await expect(typeTab(page, 'Dépense')).toHaveAttribute('aria-current', 'page');
  await expect(typeTab(page, 'Dépense')).toBeFocused();
  await expect(amount).toHaveValue('12,30');
  await fillTitle(page, 'Courses rendues');
  await page.getByRole('button', { name: 'Basile', exact: true }).click();
  // Back from the split's step, the tabs, mounted again, do not take the focus a second time.
  await page.getByRole('button', { name: 'Préciser la répartition' }).click();
  await page.getByRole('button', { name: 'Revenir à la dépense' }).click();
  await expect(typeTab(page, 'Dépense')).toBeVisible();
  await expect(typeTab(page, 'Dépense')).not.toBeFocused();
  await page.getByRole('button', { name: 'Agathe (moi)', exact: true }).click();
  await page.getByRole('button', { name: 'Ajouter à parts égales', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Courses rendues' })).toBeVisible();
  const expected = new Map(before);
  expected.set('Agathe', (before.get('Agathe') ?? 0) + 1_230);
  expected.set('Basile', (before.get('Basile') ?? 0) - 1_230);
  await synced(page);
  expect(await balances(page)).toStrictEqual(expected);
});

for (const width of [360, 320]) {
  test(`the tabs stay whole and touchable at ${String(width)} px, on one line beside the cross or under it`, async ({ page }, info) => {
    // Read only: the group of the first test serves.
    const token = tokenFor(info.project.name, 'expense-type');
    await page.setViewportSize({ width, height: 640 });
    await openAs(page, token, 'Agathe');
    await openTab(page, 'Dépenses');
    await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
    const close = await page.getByRole('button', { name: 'Fermer' }).boundingBox();
    if (close === null) {
      throw new Error('the cross is on screen');
    }
    const tops = new Set<number>();
    for (const name of ['Dépense', 'Remboursement', 'Revenu'] as const) {
      const tab = typeTab(page, name);
      expect(await tab.evaluate((element) => getComputedStyle(element).fontSize)).toBe('14px');
      // Not cut: its text fits in it.
      expect(await tab.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      const box = await tab.boundingBox();
      if (box === null) {
        throw new Error(`${name} is on screen`);
      }
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(44);
      if (width === 320) {
        // Whether they fit beside the cross depends on the phone's font (system-ui): under it, or beside it, never over it.
        expect(box.y >= close.y + close.height || box.x >= close.x + close.width).toBe(true);
      } else {
        expect(box.y).toBeLessThan(close.y + close.height);
      }
      tops.add(box.y);
    }
    // One line of tabs, never split between two.
    expect(tops.size).toBe(1);
  });
}
