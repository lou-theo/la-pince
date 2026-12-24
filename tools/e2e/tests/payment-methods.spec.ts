import { expect, type Page } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { balances, cents, openAs, openTab, synced, test, wake } from './app.ts';

/** Opens the sheet of a member from the grid of the group, from my page. */
async function openSheetOf(page: Page, me: string, member: string): Promise<void> {
  await page.getByRole('link', { name: `Je suis ${me}` }).click();
  await page.getByRole('link', { name: 'Le groupe', exact: true }).click();
  await page.getByRole('link', { name: member, exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: member })).toBeVisible();
}

test('methods given on my sheet reach the payer, who pays the amount owed by PayPal.Me, changes them for me, and reads them offline', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'methods');
  await openAs(page, token, 'Gaspard');
  await page.getByRole('link', { name: 'Je suis Gaspard' }).click();
  const mine = page.getByRole('region', { name: 'Pour me rembourser' });
  const sheet = page.getByRole('dialog');
  await mine.getByRole('button', { name: 'Ajouter un moyen' }).click();
  await sheet.getByRole('button', { name: 'PayPal', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Mon nom PayPal.Me' }).fill('gaspard-demo');
  await sheet.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(sheet).toBeHidden();
  await mine.getByRole('button', { name: 'Ajouter un moyen' }).click();
  await sheet.getByRole('button', { name: 'Wero', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Mon numéro Wero' }).fill('06 98 76 54 32');
  await sheet.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(mine.getByRole('button', { name: 'Modifier Wero' })).toBeVisible();

  // Another browser, opened after: the methods come with the group, PayPal first, with the amount of my suggested transfer to Gaspard.
  const other = await browser.newContext();
  const payer = await other.newPage();
  await openAs(payer, token, 'Agathe');
  await openSheetOf(payer, 'Agathe', 'Gaspard');
  const methods = payer.getByRole('region', { name: 'Pour rembourser Gaspard' });
  const pay = methods.getByRole('link', { name: /^Payer .+ avec PayPal, dans un nouvel onglet$/ });
  const amount = cents((await pay.textContent()) ?? '');
  expect(amount).toBeGreaterThan(0);
  // My debt to Gaspard, by the name of its button, which holds no other number.
  const owed = payer.getByRole('region', { name: 'Lui doivent' }).getByRole('button', { name: /^C'est payé : Je dois .+ à Gaspard$/ });
  expect(cents((await owed.getAttribute('aria-label')) ?? '')).toBe(amount);
  await expect(pay).toHaveAttribute('href', `https://paypal.me/gaspard-demo/${(amount / 100).toFixed(2)}EUR`);
  await expect(pay).toHaveAttribute('target', '_blank');
  await expect(methods.getByText('06 98 76 54 32')).toBeVisible();

  // The payer corrects Gaspard's number, which Gaspard's browser reads at its next sync.
  await methods.getByRole('button', { name: 'Modifier les moyens de Gaspard' }).click();
  await methods.getByRole('button', { name: 'Modifier Wero' }).click();
  const form = payer.getByRole('dialog');
  await form.getByRole('textbox', { name: 'Son numéro Wero' }).fill('06 98 76 54 33');
  await form.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(form).toBeHidden();
  await methods.getByRole('button', { name: 'Terminé' }).click();
  await expect(methods.getByText('06 98 76 54 33')).toBeVisible();
  await wake(page);
  await expect(mine.getByText('06 98 76 54 33')).toBeVisible({ timeout: 20_000 });

  // Offline, after a restart: the methods are read from the copy on the phone, the link still holds the amount, and changes are greyed.
  await other.setOffline(true);
  await payer.reload();
  await expect(methods.getByText('06 98 76 54 33')).toBeVisible();
  await expect(pay).toHaveAttribute('href', `https://paypal.me/gaspard-demo/${(amount / 100).toFixed(2)}EUR`);
  await methods.getByRole('button', { name: 'Modifier les moyens de Gaspard' }).click();
  await expect(methods.getByRole('button', { name: 'Ajouter un moyen' })).toBeDisabled();
  await other.close();
});

test("my line to Gaspard opens « Rembourser Gaspard », whose PayPal link holds the line's amount and whose « C'est payé » reaches another browser to the cent", async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'pay-sheet');
  const before = balancesByName(demoGroup(token));
  await openAs(page, token, 'Gaspard');
  await page.getByRole('link', { name: 'Je suis Gaspard' }).click();
  const mine = page.getByRole('region', { name: 'Pour me rembourser' });
  await mine.getByRole('button', { name: 'Ajouter un moyen' }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('button', { name: 'PayPal', exact: true }).click();
  await form.getByRole('textbox', { name: 'Mon nom PayPal.Me' }).fill('gaspard-demo');
  await form.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(form).toBeHidden();

  // Agathe, in another browser opened after, pays Gaspard from her line of the suggested transfers.
  const other = await browser.newContext();
  const payer = await other.newPage();
  await openAs(payer, token, 'Agathe');
  await openTab(payer, 'Soldes');
  await payer.getByRole('link', { name: /remboursements? suggérés?$/ }).click();
  const line = payer.getByRole('button', { name: /^Rembourser Gaspard, .+, PayPal$/ });
  const amount = cents(((await line.getAttribute('aria-label')) ?? '').split(', ')[1] ?? '');
  expect(amount).toBeGreaterThan(0);
  await line.click();
  const sheet = payer.getByRole('dialog', { name: 'Rembourser Gaspard' });
  await expect(sheet.getByRole('link', { name: /^Payer .+ avec PayPal, dans un nouvel onglet$/ })).toHaveAttribute(
    'href',
    `https://paypal.me/gaspard-demo/${(amount / 100).toFixed(2)}EUR`,
  );
  await sheet.getByRole('button', { name: "C'est payé", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(payer.getByRole('status')).toContainText('Remboursement enregistré');
  await expect(payer.getByRole('listitem', { name: /^Payé : Moi → Gaspard/ })).toBeVisible();

  // Agathe gave the amount to Gaspard: she is owed it back, he owes it.
  const expected = new Map(before);
  expected.set('Agathe', (expected.get('Agathe') ?? 0) + amount);
  expected.set('Gaspard', (expected.get('Gaspard') ?? 0) - amount);
  await synced(payer);
  expect(await balances(payer)).toStrictEqual(expected);
  await page.reload();
  await expect.poll(() => balances(page)).toStrictEqual(expected);
  await other.close();
});
