import { convertTricount } from '@la-pince/core';
import { expect, type Page } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, expectVersions, fillField, fillTitle, openAs, openTab, shownId, startExpense, synced, test, wake } from './app.ts';
import { readStats, type StatsRead } from './figures.ts';

/**
 * Pizzas of 42,20 € Basile paid for the three, written through the API: his own, two left to take unless `taken` says by whom, and the delivery
 * common to all.
 */
async function writePizzas(token: string, id: string, taken?: { readonly margherita: string; readonly fromages: string }): Promise<void> {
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
    { id: 'i2', label: 'Margherita', amount: 1_100, members: taken ? [idOf(taken.margherita)] : [] },
    { id: 'i3', label: 'Quatre fromages', amount: 1_400, members: taken ? [idOf(taken.fromages)] : [] },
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

/** What each member paid and their share, in the statistics of the group. */
const membersOf = ({ members }: StatsRead) =>
  new Map(members.map(([name, paid, share]) => [String(name), { paid: Number(paid), share: Number(share) }]));

/** The statistics tab once it reads: a render on its way may not have the form of its texts yet. */
async function statsOf(page: Page): Promise<StatsRead> {
  await openTab(page, 'Stats');
  let read: StatsRead | undefined;
  await expect(async () => {
    read = await readStats(page);
  }).toPass({ timeout: 10_000 });
  if (read === undefined) {
    throw new Error('the statistics were read');
  }
  return read;
}

/** Wakes a phone until its balances are those expected. */
async function expectBalances(page: Page, expected: ReadonlyMap<string, number>): Promise<void> {
  await expect
    .poll(async () => {
      await wake(page);
      return balances(page);
    })
    .toStrictEqual(expected);
}

/** Opens an expense from the list. */
async function openDetail(page: Page, title: string): Promise<void> {
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: new RegExp(`^${title}`) }).click();
}

test('pizzas added to complete, completed by two other phones, the answer entered first without network arriving last: no balance nor statistic moves before, then all by the same cents', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(150_000);
  const token = tokenFor(info.project.name, 'complete');
  const agatheContext = await browser.newContext();
  const capucineContext = await browser.newContext();
  const agathe = await agatheContext.newPage();
  const capucine = await capucineContext.newPage();
  const phones = [
    { on: page, me: 'Basile' },
    { on: agathe, me: 'Agathe' },
    { on: capucine, me: 'Capucine' },
  ] as const;
  const before = new Map<Page, StatsRead>();
  for (const { on, me } of phones) {
    await openAs(on, token, me);
    await synced(on);
    before.set(on, await statsOf(on));
  }
  const expectNothingCounted = async () => {
    for (const { on } of phones) {
      expect(await balances(on)).toStrictEqual(balancesWith(token, {}));
      expect(await statsOf(on)).toStrictEqual(before.get(on));
    }
  };

  // Basile knows his own and the delivery, and leaves two pizzas to nobody.
  await startExpense(page, 'Pizzas du port');
  await page.getByLabel('Montant', { exact: true }).fill('42,20');
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of ['Agathe', 'Basile (moi)', 'Capucine']) {
    await page.getByRole('button', { name: member, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Préciser la répartition' }).click();
  const sheet = page.getByRole('dialog', { name: 'Montant à part' });
  for (const [label, amount, members] of [
    ['Reine', '13', ['Basile (moi)']],
    ['Margherita', '11', []],
    ['Quatre fromages', '14', []],
    ['Livraison', '4,20', ['Agathe', 'Basile (moi)', 'Capucine']],
  ] as const) {
    await page.getByRole('button', { name: 'Montant à part ou remise' }).click();
    await sheet.getByLabel('Quoi (facultatif)', { exact: true }).fill(label);
    await sheet.getByLabel('Montant', { exact: true }).fill(amount);
    for (const member of members) {
      await sheet.getByRole('button', { name: member, exact: true }).click();
    }
    await sheet.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(sheet).toBeHidden();
  }
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await page.getByRole('dialog', { name: 'Il reste 2 plats à attribuer' }).getByRole('button', { name: 'Enregistrer à compléter' }).click();
  await expect(page.getByText(/^Il reste 25,00\s€ à attribuer$/)).toBeVisible();
  const id = shownId(page);
  await expectVersions(token, id, 1);
  for (const on of [agathe, capucine]) {
    await wake(on);
    await openDetail(on, 'Pizzas du port');
    await expect(on.getByText(/^Il reste 25,00\s€ à attribuer$/)).toBeVisible();
  }
  await expectNothingCounted();

  // Capucine's two changes wait without network, the second starting from the first.
  await openDetail(capucine, 'Pizzas du port');
  await capucineContext.setOffline(true);
  await take(capucine, 'Quatre fromages', 'Capucine');
  await capucine.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(capucine, 'Pizzas du vieux port');
  await capucine.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(capucine.getByRole('heading', { name: 'Pizzas du vieux port' })).toBeVisible();
  await expect(capucine.getByText(/^Il reste 11,00\s€ à attribuer$/)).toBeVisible();
  await expectNothingCounted();

  // Agathe's, entered after, reaches the server first, without what Capucine took.
  await openDetail(agathe, 'Pizzas du port');
  await take(agathe, 'Margherita', 'Agathe');
  await expectVersions(token, id, 2);
  await wake(page);
  for (const on of [agathe, page]) {
    await openDetail(on, 'Pizzas du port');
    await expect(on.getByText(/^Il reste 14,00\s€ à attribuer$/)).toBeVisible();
  }
  await expectNothingCounted();

  await capucineContext.setOffline(false);
  // A pizza each, and 1,40 € of delivery.
  const shares = { Agathe: 1_240, Basile: 1_440, Capucine: 1_540 };
  const counted = balancesWith(token, { Agathe: -shares.Agathe, Basile: 4_220 - shares.Basile, Capucine: -shares.Capucine });
  for (const { on, me } of phones.toReversed()) {
    await expectBalances(on, counted);
    const was = before.get(on);
    const is = await statsOf(on);
    if (was === undefined) {
      throw new Error('the statistics were read before');
    }
    const paidByMe = me === 'Basile';
    expect(is.figures).toMatchObject({
      total: was.figures.total + 4_220,
      count: was.figures.count + 1,
      share: was.figures.share + shares[me],
      paid: was.figures.paid + (paidByMe ? 4_220 : 0),
      paidCount: was.figures.paidCount + (paidByMe ? 1 : 0),
    });
    const members = membersOf(was);
    for (const [name, share] of Object.entries(shares)) {
      const shown = name === me ? 'Moi' : name;
      const line = members.get(shown);
      if (line === undefined) {
        throw new Error(`${shown} is in the statistics`);
      }
      members.set(shown, { paid: line.paid + (name === 'Basile' ? 4_220 : 0), share: line.share + share });
    }
    // By name: the lines are ordered by amount, which the expense may change.
    expect(Object.fromEntries(membersOf(is))).toStrictEqual(Object.fromEntries(members));
    await openDetail(on, 'Pizzas du vieux port');
    await expect(on.getByRole('link', { name: 'Modifier' })).toBeVisible();
    await expect(on.getByRole('link', { name: 'Compléter' })).toHaveCount(0);
    await expect(on.getByRole('alert')).toHaveCount(0);
  }
  await agatheContext.close();
  await capucineContext.close();
});

test('a complete expense opened again by a dish taken from its member leaves the balances with the money given back on it, and both come back to the cent', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'reopened');
  const id = `e2e-reopened-${info.project.name}`;
  // By its address: the income given back has its title.
  const detail = `${appUrl()}/g/${token}/operations/${id}`;
  await writePizzas(token, id, { margherita: 'Agathe', fromages: 'Capucine' });
  const context = await browser.newContext();
  const other = await context.newPage();
  await openAs(page, token, 'Basile');
  await synced(page);
  await openAs(other, token, 'Agathe');

  // Half of it given back to Basile, who owes each half of their share: 7,20 €, 6,20 € and 7,70 €.
  await page.goto(detail);
  await page.getByRole('button', { name: 'Annulée ou remboursée ?' }).click();
  const refund = page.getByRole('dialog', { name: 'Pizzas du port : combien a été rendu ?' });
  await refund.getByRole('button', { name: 'Une partie' }).click();
  await fillField(refund.getByLabel('Montant rendu'), '21,10');
  await refund.getByRole('button', { name: /^Ajouter un revenu de 21,10\s€$/ }).click();
  await expect(refund).toBeHidden();
  await synced(page);
  const counted = balancesWith(token, { Agathe: -620, Basile: 1_390, Capucine: -770 });
  await expectBalances(page, counted);
  await expectBalances(other, counted);

  await page.goto(detail);
  await page.getByRole('link', { name: 'Modifier' }).click();
  await page.getByRole('button', { name: 'Modifier la répartition' }).click();
  await page.getByRole('button', { name: /^Margherita/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Montant à part' });
  await sheet.getByRole('button', { name: 'Agathe', exact: true }).click();
  await sheet.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await page.getByRole('dialog', { name: 'Il reste 1 plat à attribuer' }).getByRole('button', { name: 'Enregistrer à compléter' }).click();
  // The delivery she shares is nothing of her own.
  await expect(page.getByText(/^Il reste 11,00\s€ à attribuer\. Il manque Agathe\.$/)).toBeVisible();
  await synced(page);
  for (const on of [page, other]) {
    await expectBalances(on, balancesWith(token, {}));
    await openTab(on, 'Dépenses');
    await expect(on.getByRole('link', { name: /En attente de « Pizzas du port »$/ })).toBeVisible();
  }

  await other.goto(detail);
  await take(other, 'Margherita', 'Agathe');
  await expectBalances(other, counted);
  await expectBalances(page, counted);
  await context.close();
});

test('an expense to complete deleted while an answer waits without network: the answer brings nothing back, and once restored it is completed to the cent', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'deleted-to-complete');
  const id = `e2e-deleted-${info.project.name}`;
  await writePizzas(token, id);
  const context = await browser.newContext();
  const other = await context.newPage();
  await openPizzas(page, token, 'Basile');
  const detail = page.url();
  await openPizzas(other, token, 'Capucine');
  await context.setOffline(true);
  await take(other, 'Quatre fromages', 'Capucine');

  await page.getByRole('button', { name: 'Supprimer la dépense' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${token}/`);
  await expectVersions(token, id, 2);
  expect(await balances(page)).toStrictEqual(balancesWith(token, {}));

  await context.setOffline(false);
  await expect
    .poll(async () => {
      await wake(other);
      return other.getByRole('heading', { level: 1, name: 'Dépense supprimée' }).count();
    })
    .toBe(1);
  await expectVersions(token, id, 2);
  expect(await balances(other)).toStrictEqual(balancesWith(token, {}));

  await page.goto(detail);
  await page.getByRole('button', { name: 'Restaurer', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Restaurer « Pizzas du port » ?' });
  await sheet.getByRole('button', { name: 'Restaurer', exact: true }).click();
  await expect(page.getByText(/^Il reste 25,00\s€ à attribuer\. Il manque Agathe et Capucine\.$/)).toBeVisible();
  await expectVersions(token, id, 3);
  expect(await balances(page)).toStrictEqual(balancesWith(token, {}));

  await wake(other);
  await openDetail(other, 'Pizzas du port');
  await take(other, 'Quatre fromages', 'Capucine');
  await expectVersions(token, id, 4);
  expect(await balances(other)).toStrictEqual(balancesWith(token, {}));
  // Basile answers for Agathe, from the version that holds Capucine's answer.
  await wake(page);
  await openDetail(page, 'Pizzas du port');
  await expect(page.getByText(/^Il reste 11,00\s€ à attribuer\. Il manque Agathe\.$/)).toBeVisible();
  await page.getByRole('link', { name: 'Compléter' }).click();
  await page.getByRole('button', { name: /^Margherita/ }).click();
  const dish = page.getByRole('dialog', { name: 'Montant à part' });
  await dish.getByRole('button', { name: 'Agathe', exact: true }).click();
  await dish.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('link', { name: 'Compléter' })).toHaveCount(0);
  const counted = balancesWith(token, { Agathe: -1_240, Basile: 2_780, Capucine: -1_540 });
  await expectBalances(page, counted);
  await expectBalances(other, counted);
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
  const capucine = other.getByLabel('Montant de Capucine (moi)', { exact: true });
  await capucine.fill('25,05');
  // Twice in CI (WebKit), the field stayed empty after the fill, nothing else on the page changed: told here rather than by the balances, with where
  // the focus was, which says whether the text went elsewhere.
  const focus = await other.evaluate(() => ({ active: document.activeElement?.outerHTML.slice(0, 200) ?? null, pageFocused: document.hasFocus() }));
  await expect(capucine, `focus just after the fill: ${JSON.stringify(focus)}`).toHaveValue('25,05');
  await other.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(other.getByRole('link', { name: 'Modifier' })).toBeVisible();
  const counted = balancesWith(token, { Agathe: 4_510, Basile: -2_005, Capucine: -2_505 });
  for (const on of [other, page]) {
    await expectBalances(on, counted);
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
  const id = `e2e-refused-${info.project.name}`;
  await writePizzas(token, id);
  const context = await browser.newContext();
  const other = await context.newPage();
  await openPizzas(page, token, 'Agathe');
  await openPizzas(other, token, 'Capucine');

  await take(page, 'Quatre fromages', 'Agathe');
  await expect(page.getByText(/Il manque Capucine/)).toBeVisible();
  await expectVersions(token, id, 2);

  await take(other, 'Quatre fromages', 'Capucine');
  const refusal = other.getByRole('alert');
  await expect(refusal).toHaveText(/^Mes choix ne sont pas enregistrés\. Agathe a pris « Quatre fromages » entre-temps\.$/);
  await expect(other.getByText('Il reste 11,00 € à attribuer. Il ne manque que moi.')).toBeVisible();
  await expect(other.getByRole('listitem').filter({ hasText: 'Quatre fromages' })).toContainText('pour Agathe');

  await take(other, 'Margherita', 'Capucine');
  await expect(refusal).toHaveCount(0);
  const counted = balancesWith(token, { Agathe: -1_540, Basile: 2_780, Capucine: -1_240 });
  for (const on of [other, page]) {
    await expectBalances(on, counted);
  }
  await context.close();
});

test('« Relancer » reminds who can be, once a day whoever asks, and goes once the expense is complete', async ({ page, browser }, info) => {
  const token = tokenFor(info.project.name, 'remind');
  const id = `e2e-remind-${info.project.name}`;
  await writePizzas(token, id);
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
  // The answer leaves Agathe's phone after the screen says it: woken before it reaches the server, Basile's would read again only 30 s later.
  await expectVersions(token, id, 3);
  await wake(page);
  await expect(page.getByRole('button', { name: /^Relanc/ })).toHaveCount(0);
  await context.close();
});
