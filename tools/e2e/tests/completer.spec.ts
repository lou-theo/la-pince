import { convertTricount } from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, fillTitle, openAs, openTab, startExpense, synced, wake } from './app.ts';

/**
 * Pizzas of 42,20 € Basile paid for the three, written through the API: his own, two left to take, and the delivery common to all.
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

/** Subscribes a phone as a member. Its key is no point of P-256: the Worker stops at the encryption, and no request ever leaves for the push service. */
async function subscribe(token: string, name: string): Promise<void> {
  const member = convertTricount(demoGroup(token)).members.find((candidate) => candidate.name === name)?.id;
  const subscription = {
    endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${token}`,
    keys: { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) },
  };
  const response = await fetch(`${appUrl()}/api/groups/${token}/subscription`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ member, subscription }),
  });
  expect(response.ok).toBe(true);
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

/** The balances of the group, what an expense changes in some of them added. */
function balancesWith(token: string, added: Readonly<Record<string, number>>): Map<string, number> {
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
  expect(await balances(page)).toStrictEqual(balancesWith(token, {}));

  await context.setOffline(false);
  await wake(other);
  // Agathe the Margherita, Capucine the Quatre fromages, 1,40 € of delivery each.
  const counted = balancesWith(token, { Agathe: -1_240, Basile: 2_780, Capucine: -1_540 });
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

test('an expense added to complete without network, then found by its banner and completed from another browser, counts to the cent on both', async ({
  page,
  browser,
  context: phone,
}, info) => {
  const token = tokenFor(info.project.name, 'left-to-complete');
  await openAs(page, token, 'Agathe');
  await synced(page);
  await phone.setOffline(true);
  await startExpense(page, 'Bar du vieux port');
  await page.getByLabel('Montant', { exact: true }).fill('60');
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of ['Agathe (moi)', 'Basile', 'Capucine']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Préciser la répartition' }).click();
  const mine = page.getByLabel('Montant de Agathe (moi)', { exact: true });
  await mine.fill('14,90');
  const basile = page.getByLabel('Montant de Basile', { exact: true });
  await basile.fill('20,05');

  // Closed, the question leaves the form as it was; the second time, its answer saves.
  const add = page.getByRole('button', { name: 'Ajouter', exact: true });
  const question = page.getByRole('dialog', { name: "Capucine n'a pas de montant", includeHidden: true });
  // A double touch opens it and leaves it open.
  await add.dblclick();
  await expect(question).toContainText(/Il reste 25,05\s€ pour Capucine\./);
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(mine).toHaveValue('14,90');
  await expect(basile).toHaveValue('20,05');
  await add.click();
  await question.getByRole('button', { name: 'Enregistrer à compléter' }).click();
  await expect(page.getByRole('link', { name: 'Compléter' })).toBeVisible();
  await expect(page.getByText(/^Il reste 25,05\s€ à attribuer\. Il manque Capucine\.$/)).toBeVisible();
  await expect(page.getByText("En attente d'envoi")).toBeVisible();
  await phone.setOffline(false);
  // Woken until it is sent: a first request that fails as the network comes back would wait for the 30 s wake.
  await expect
    .poll(async () => {
      await wake(page);
      return page.getByText("En attente d'envoi").count();
    })
    .toBe(0);
  await synced(page);
  expect(await balances(page)).toStrictEqual(balancesWith(token, {}));
  // It expects Capucine alone: counted by the pill, without a banner for who entered it.
  const pill = (on: Page) => on.getByRole('button', { name: /^À compléter/ });
  const banner = (on: Page) => on.getByRole('button', { name: /^Je dois compléter/ });
  await openTab(page, 'Dépenses');
  await expect(pill(page)).toHaveAccessibleName('À compléter, 1 dépense');
  await expect(banner(page)).toHaveCount(0);

  const context = await browser.newContext();
  const other = await context.newPage();
  await openAs(other, token, 'Capucine');
  await synced(other);
  expect(await balances(other)).toStrictEqual(balancesWith(token, {}));
  await openTab(other, 'Dépenses');
  await expect(pill(other)).toHaveAccessibleName('À compléter, 1 dépense');
  await expect(banner(other)).toHaveAccessibleName(/^Je dois compléter 1 dépense\s*Bar du vieux port$/);
  await banner(other).click();
  await other.getByRole('link', { name: /^Bar du vieux port/ }).click();
  await other.getByRole('link', { name: 'Compléter' }).click();
  await other.getByLabel('Montant de Capucine (moi)', { exact: true }).fill('25,05');
  await other.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(other.getByRole('link', { name: 'Modifier' })).toBeVisible();
  const counted = balancesWith(token, { Agathe: 4_510, Basile: -2_005, Capucine: -2_505 });
  for (const on of [other, page]) {
    await expect
      .poll(async () => {
        await wake(on);
        return balances(on);
      })
      .toStrictEqual(counted);
  }
  // Nothing left to complete: the filters the banner pressed say so, and once both are released the whole list is back.
  await openTab(other, 'Dépenses');
  await expect(other.getByText('Aucune dépense à compléter.')).toBeVisible();
  await pill(other).click();
  await other.getByRole('button', { name: 'Me concerne' }).click();
  await expect(other.getByRole('button', { name: 'Me concerne' })).toHaveAttribute('aria-pressed', 'false');
  await openTab(page, 'Dépenses');
  for (const on of [other, page]) {
    await expect(on.getByRole('link', { name: /^Bar du vieux port/ })).toBeVisible();
    await expect(banner(on)).toHaveCount(0);
    await expect(pill(on)).toHaveText('À compléter');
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
  const counted = balancesWith(token, { Agathe: -1_540, Basile: 2_780, Capucine: -1_240 });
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

test('« Relancer » reminds who can be, once a day whoever asks, and goes once the expense is complete', async ({ page, browser }, info) => {
  const token = tokenFor(info.project.name, 'remind');
  await writePizzas(token, `e2e-remind-${info.project.name}`);
  await subscribe(token, 'Capucine');
  const context = await browser.newContext();
  const other = await context.newPage();
  await openPizzas(page, token, 'Basile');

  await expect(page.getByText('Il manque Agathe et Capucine.')).toBeVisible();
  await expect(page.getByText("1 n'a pas activé les notifications")).toBeVisible();
  await page.getByRole('button', { name: 'Relancer' }).click();
  await expect(page.getByText("1 rappel envoyé aujourd'hui, 1 sans notifications")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Relancé' })).toHaveAttribute('aria-disabled', 'true');

  // Agathe, who misses something too: only Capucine is left to remind, and already was.
  await openPizzas(other, token, 'Agathe');
  await expect(other.getByText("Rappel déjà envoyé aujourd'hui")).toBeVisible();
  await other.getByRole('button', { name: 'Relancer' }).click();
  await expect(other.getByRole('button', { name: 'Relancé' })).toBeVisible();

  await take(other, 'Margherita', 'Agathe');
  // Agathe answers for Capucine: nobody is left to remind, on the phone that had not read it either.
  await other.getByRole('link', { name: 'Compléter' }).click();
  await other.getByRole('button', { name: /^Quatre fromages/ }).click();
  const sheet = other.getByRole('dialog', { name: 'Montant à part' });
  await sheet.getByRole('button', { name: 'Capucine' }).click();
  await sheet.getByRole('button', { name: 'OK' }).click();
  await other.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(other.getByRole('link', { name: 'Compléter' })).toHaveCount(0);
  await expect(other.getByRole('button', { name: /^Relanc/ })).toHaveCount(0);
  await wake(page);
  await expect(page.getByRole('button', { name: /^Relanc/ })).toHaveCount(0);
  await context.close();
});
