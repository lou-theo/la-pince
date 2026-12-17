import { convertTricount } from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, fillTitle, openAs, openTab, synced, wake } from './app.ts';

/**
 * Pizzas of 42,20 € Basile paid for the three, written through the API since no screen enters an expense to complete: his own, two left to take, and
 * the delivery common to all.
 */
async function writePizzas(token: string, id: string): Promise<void> {
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => {
    const member = members.find((candidate) => candidate.name === name);
    if (member === undefined) {
      throw new Error(`${name} is in the demo group`);
    }
    return member.id;
  };
  const all = ['Agathe', 'Basile', 'Capucine'].map(idOf);
  const items = [
    { id: 'i1', label: 'Reine', amount: 1_300, members: [idOf('Basile')] },
    { id: 'i2', label: 'Margherita', amount: 1_100, members: [] },
    { id: 'i3', label: 'Quatre fromages', amount: 1_400, members: [] },
    { id: 'i4', label: 'Livraison', amount: 420, members: all, common: true },
  ];
  const entry = { version: 3, kind: 'expense', payer: idOf('Basile'), total: 4_220, participants: all, lines: [], items };
  const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operations: [{ id, revisionId: `${id}-1`, title: 'Pizzas du port', date: '2026-12-08', author: idOf('Basile'), entry }] }),
  });
  expect(await response.json()).toMatchObject({ results: [{ status: 'written' }] });
}

async function openPizzas(page: Page, token: string, member: string): Promise<void> {
  await openAs(page, token, member);
  await synced(page);
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: /^Pizzas du port/ }).click();
  await expect(page.getByRole('link', { name: 'Compléter' })).toBeVisible();
}

/** Gives a dish to who I am from « Compléter », and saves: the detail follows. */
async function take(page: Page, dish: string, me: string): Promise<void> {
  await page.getByRole('link', { name: 'Compléter' }).click();
  await page.getByRole('button', { name: new RegExp(`^${dish}`) }).click();
  const sheet = page.getByRole('dialog', { name: 'Montant à part' });
  await sheet.getByRole('button', { name: `${me} (moi)` }).click();
  await sheet.getByRole('button', { name: 'OK' }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('link', { name: 'Modifier' })).toBeVisible();
}

/** The balances of the group with the pizzas: Agathe the Margherita, Capucine the Quatre fromages, 1,40 € of delivery each. */
function withPizzas(token: string, added: Readonly<Record<string, number>>): Map<string, number> {
  return new Map([...balancesByName(demoGroup(token))].map(([name, cents]) => [name, cents + (added[name] ?? 0)]));
}

test('an expense completed from two browsers, one without network, counts to the cent on both', async ({ page, browser }, info) => {
  const token = tokenFor(info.project.name, 'complete');
  await writePizzas(token, `e2e-complete-${info.project.name}`);
  const context = await browser.newContext();
  const other = await context.newPage();
  await openPizzas(page, token, 'Agathe');
  await openPizzas(other, token, 'Capucine');

  // Two changes without network, the second starting from the first.
  await context.setOffline(true);
  await take(other, 'Quatre fromages', 'Capucine');
  await other.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(other, 'Pizzas du vieux port');
  await other.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(other.getByRole('heading', { name: 'Pizzas du vieux port' })).toBeVisible();
  await expect(other.getByText('Il reste 11,00 € à attribuer. Il manque Agathe.')).toBeVisible();

  await take(page, 'Margherita', 'Agathe');
  await expect(page.getByText('Il reste 14,00 € à attribuer. Il manque Capucine.')).toBeVisible();
  await synced(page);
  expect(await balances(page)).toStrictEqual(withPizzas(token, {}));

  await context.setOffline(false);
  await wake(other);
  const counted = withPizzas(token, { Agathe: -1_240, Basile: 2_780, Capucine: -1_540 });
  for (const on of [other, page]) {
    await expect
      .poll(async () => {
        await wake(on);
        return balances(on);
      })
      .toStrictEqual(counted);
    await openTab(on, 'Dépenses');
    await on.getByRole('link', { name: /^Pizzas du vieux port/ }).click();
    await expect(on.getByRole('link', { name: 'Modifier' })).toBeVisible();
    await expect(on.getByRole('link', { name: 'Compléter' })).toHaveCount(0);
    await expect(on.getByRole('alert')).toHaveCount(0);
  }
  await context.close();
});

test('the same dish taken on two phones: the second is told, on the expense as it is now, and takes another', async ({ page, browser }, info) => {
  const token = tokenFor(info.project.name, 'refused-answer');
  await writePizzas(token, `e2e-refused-${info.project.name}`);
  const context = await browser.newContext();
  const other = await context.newPage();
  await openPizzas(page, token, 'Agathe');
  await openPizzas(other, token, 'Capucine');

  await take(page, 'Quatre fromages', 'Agathe');
  await expect(page.getByText(/Il manque Capucine/)).toBeVisible();
  await synced(page);

  await take(other, 'Quatre fromages', 'Capucine');
  const refusal = other.getByRole('alert');
  await expect(refusal).toHaveText(/^Mes choix ne sont pas enregistrés\. Agathe a pris « Quatre fromages » entre-temps\.$/);
  await expect(other.getByText('Il reste 11,00 € à attribuer. Il ne manque que moi.')).toBeVisible();
  await expect(other.getByRole('listitem').filter({ hasText: 'Quatre fromages' })).toContainText('pour Agathe');

  await take(other, 'Margherita', 'Capucine');
  await expect(refusal).toHaveCount(0);
  const counted = withPizzas(token, { Agathe: -1_540, Basile: 2_780, Capucine: -1_240 });
  for (const on of [other, page]) {
    await expect
      .poll(async () => {
        await wake(on);
        return balances(on);
      })
      .toStrictEqual(counted);
  }
  await context.close();
});
