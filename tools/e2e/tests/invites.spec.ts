import { computeBalances, computeEffect, convertTricount, honouredReferents, suggestTransfers } from '@la-pince/core';
import { expect, type Page } from '@playwright/test';

import { demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, cents, openAs, test, withoutMark } from './app.ts';

/** Opens the sheet of a member from the grid of the group, from my page. */
async function openSheetOf(page: Page, me: string, member: string): Promise<void> {
  await page.getByRole('link', { name: `Je suis ${me}` }).click();
  await page.getByRole('link', { name: 'Le groupe', exact: true }).click();
  await page.getByRole('link', { name: member, exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: member })).toBeVisible();
}

/** Opens the grid « X règle avec » from the sheet open. */
async function openChoice(page: Page, member: string) {
  await page
    .getByRole('region', { name: 'Règle avec' })
    .getByRole('button', { name: /^Règle avec : / })
    .click();
  const sheet = page.getByRole('dialog', { name: `${member} règle avec` });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The transfers still to pay on the screen, by their « C'est payé » (« Isidore doit 3,84 € à Agathe (moi) »), as `from>to:cents` by name. */
async function dueTransfers(page: Page, me: string): Promise<string[]> {
  const labels = await page
    .getByRole('button', { name: /^C'est payé : / })
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label') ?? ''));
  return labels
    .map((label) => {
      const match = /^C'est payé : (?:Je dois|(.+) doit) (.+) à (.+)$/.exec(label);
      if (match === null) {
        throw new Error(`not a suggested transfer: ${label}`);
      }
      const [, from = me, amount = '', to = ''] = match;
      return `${withoutMark(from)}>${withoutMark(to)}:${String(cents(amount))}`;
    })
    .sort();
}

/**
 * The core's suggested transfers on the corpus of the group, outside the app, `guest` settling with `referent`, as `from>to:cents` by name: the
 * greedy part orders members by their ids, drawn again for each group.
 */
function transfersByName(data: unknown, guest: string, referent: string): string[] {
  const group = convertTricount(data);
  const idOf = (name: string) => group.members.find((member) => member.name === name)?.id;
  const nameOf = (id: string) => group.members.find((member) => member.id === id)?.name ?? id;
  const members = group.members.map((member) => (member.id === idOf(guest) ? { ...member, settlesWith: idOf(referent) } : member));
  const balances = computeBalances(group.operations.map((operation) => computeEffect(operation.id, operation.entry)));
  return suggestTransfers(balances, honouredReferents(members)).map(({ from, to, amount }) => `${nameOf(from)}>${nameOf(to)}:${String(amount)}`);
}

test("Isidore settles with Agathe from his sheet: the suggested transfers are the core's to the cent, and his reimbursement paid leaves the others unchanged", async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'guests');
  await openAs(page, token, 'Agathe');
  await openSheetOf(page, 'Agathe', 'Isidore');
  await (await openChoice(page, 'Isidore')).getByRole('radio', { name: 'Agathe (moi)' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('region', { name: 'Règle avec' }).getByRole('button', { name: 'Règle avec : Moi. Changer' })).toBeVisible();
  await expect(page.getByText('invité', { exact: true })).toBeVisible();

  const expected = transfersByName(demoGroup(token), 'Isidore', 'Agathe');
  expect(expected).toContain('Isidore>Agathe:384');
  await page.goto(`${appUrl()}/g/${token}/soldes/remboursements`);
  await expect(page.getByRole('heading', { level: 1, name: 'Remboursements suggérés' })).toBeVisible();
  // The page opens on the copy this phone saved, possibly from before the choice, then catches up with the server.
  await expect.poll(() => dueTransfers(page, 'Agathe')).toStrictEqual(expected.toSorted());
  // The cards keep the order the screen opened with, from that copy: opened again on the server's, his card comes right after mine.
  await page.reload();
  await expect.poll(() => dueTransfers(page, 'Agathe')).toStrictEqual(expected.toSorted());
  // My card at the sum of its lines, what Isidore owes me included.
  const heads = page.getByRole('heading', { level: 2 });
  await expect(heads.nth(0)).toHaveAttribute('aria-label', 'Je dois 102,94 € au groupe.');
  await expect(heads.nth(1)).toHaveAttribute('aria-label', 'Isidore, invité, doit, 3,84 €');

  // Isidore pays me back: his line is paid, the others stay as they were, and so does my card.
  await page.getByRole('button', { name: "C'est payé : Isidore doit 3,84 € à Agathe (moi)" }).click();
  await expect(page.getByRole('listitem', { name: /^Payé : Isidore → Moi/ })).toBeVisible();
  await expect.poll(() => dueTransfers(page, 'Agathe')).toStrictEqual(expected.filter((transfer) => !transfer.startsWith('Isidore>')).toSorted());
  await expect(heads.nth(0)).toHaveAttribute('aria-label', 'Je dois 102,94 € au groupe.');
});

test('a choice made stale by another browser is refused, read again and said, the grid up to date', async ({ page, browser }, info) => {
  const token = tokenFor(info.project.name, 'guests-refusal');
  await openAs(page, token, 'Basile');
  await openSheetOf(page, 'Basile', 'Isidore');
  const sheet = await openChoice(page, 'Isidore');

  // Gaspard, in another browser, makes Capucine settle with Désiré, then Joséphine with Isidore.
  const other = await browser.newContext();
  const elsewhere = await other.newPage();
  await openAs(elsewhere, token, 'Gaspard');
  await openSheetOf(elsewhere, 'Gaspard', 'Capucine');
  await (await openChoice(elsewhere, 'Capucine')).getByRole('radio', { name: 'Désiré' }).click();
  await expect(elsewhere.getByRole('dialog')).toBeHidden();

  await sheet.getByRole('radio', { name: 'Capucine', exact: true }).click();
  await expect(sheet.getByRole('alert')).toHaveText("Capucine règle déjà avec Désiré : choisis quelqu'un d'autre.");
  await expect(sheet.getByRole('radio', { name: 'Capucine, invité' })).toHaveAttribute('aria-disabled', 'true');
  await expect(sheet.getByRole('radio', { name: 'Le groupe' })).toHaveAttribute('aria-checked', 'true');

  await elsewhere.getByRole('link', { name: /^Retour/ }).click();
  await elsewhere.getByRole('link', { name: 'Joséphine', exact: true }).click();
  await (await openChoice(elsewhere, 'Joséphine')).getByRole('radio', { name: 'Isidore' }).click();
  await expect(elsewhere.getByRole('dialog')).toBeHidden();

  await sheet.getByRole('radio', { name: 'Gaspard', exact: true }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Joséphine règle déjà avec Isidore : Isidore reste avec le groupe.');
  await sheet.getByRole('button', { name: 'Fermer' }).click();
  await expect(page.getByRole('region', { name: 'Règle avec' }).getByText('Joséphine règle avec Isidore')).toBeVisible();
  await other.close();
});
