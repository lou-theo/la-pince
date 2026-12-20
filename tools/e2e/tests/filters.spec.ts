import { computeEffect, convertTricount, type Effect } from '@la-pince/core';
import corpus from '@la-pince/core/fixtures/tricount-demo.json' with { type: 'json' };
import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, cents, keepWholeCorpus, openAs, openTab } from './app.ts';

const group = convertTricount(corpus);
const idOf = (name: string) => group.members.find((member) => member.name === name)?.id;
const me = idOf('Agathe');
const effects = group.operations.map((operation) => ({ effect: computeEffect(operation.id, operation.entry), day: operation.date }));
// Concerned: a share other than 0, below zero when a discount outweighs it.
const involvesMe = (effect: Effect) => effect.shares.some((share) => share.member === me && share.amount !== 0);
const shareOf = (effect: Effect) => effect.shares.find((share) => share.member === me)?.amount ?? 0;
const paymentOf = (effect: Effect, member = me) => effect.payments.find((payment) => payment.member === member)?.amount ?? 0;
const paidBy = (effect: Effect, member = me) => paymentOf(effect, member) > 0;
const sum = (amounts: readonly number[]) => amounts.reduce((total, amount) => total + amount, 0);

/**
 * What the list should keep as Agathe under `keep`, given each effect and its day, computed by the core outside the app: the lines, and the
 * expenses among them added up, her share of them, what she paid of them and what she advanced for the others.
 */
function expected(keep: (effect: Effect, day: string) => boolean) {
  const kept = effects.filter(({ effect, day }) => keep(effect, day)).map(({ effect }) => effect);
  const spending = kept.filter((effect) => effect.countsAsSpending);
  const paid = spending.filter((effect) => paidBy(effect));
  return {
    lines: kept.length,
    count: spending.length,
    total: sum(spending.map((effect) => effect.total)),
    share: sum(spending.map(shareOf)),
    paidCount: paid.length,
    paid: sum(paid.map((effect) => paymentOf(effect))),
    forOthers: sum(paid.map((effect) => Math.max(0, paymentOf(effect) - shareOf(effect)))),
  };
}

/** The figures over a filtered list, read back: its label, the large amount and the count in cents, then the small amount (« dont 2 264,25 € pour les autres »). */
async function figures(page: Page) {
  const [label = '', amount = '', count = '', detail = ''] = await page
    .getByRole('group', { name: 'Chiffres de la liste' })
    .locator('span')
    .allTextContents();
  return { label, amount: cents(amount), count: Number(count.replace(/\D/g, '')), detail: cents(detail) };
}

/** My balance as the line over the list says it, in cents, read from its name (« Je dois 99,10 € au groupe, voir les soldes »). */
async function balanceLine(page: Page) {
  const label = (await page.getByRole('link', { name: /, voir les soldes$/ }).getAttribute('aria-label')) ?? '';
  const match = /^Je (dois (.+) au groupe|suis en positif de (.+)|suis à jour avec tout le monde), voir les soldes$/.exec(label);
  if (match === null) {
    throw new Error(`not the line of my balance: ${label}`);
  }
  const [, , owe, ahead] = match;
  return owe === undefined ? (ahead === undefined ? 0 : cents(ahead)) : -cents(owe);
}

const lines = (page: Page) => page.getByRole('main').locator('a[href*="/operations/"]');

test('the filters narrow the demo group to the cent, from the pills then the sheet, and stay while an expense is open', async ({ page }, info) => {
  const token = tokenFor(info.project.name, 'filters');
  await keepWholeCorpus(page);
  await openAs(page, token, 'Agathe');

  // Without a filter, my balance, the one of the balances tab, leading to it.
  const balance = await balanceLine(page);
  expect((await balances(page)).get('Agathe')).toBe(balance);
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: /, voir les soldes$/ }).click();
  await expect(page).toHaveURL(new RegExp(`${appUrl()}/g/${token}/soldes$`));
  await openTab(page, 'Dépenses');

  // The criteria on people choose the figure first: my share under « Me concerne », what I paid with me as the payer, the total under both.
  await page.getByRole('button', { name: 'Me concerne' }).click();
  const mine = expected(involvesMe);
  await expect(lines(page)).toHaveCount(mine.lines);
  expect(await figures(page)).toStrictEqual({ label: 'Ma part', amount: mine.share, count: mine.count, detail: mine.total });
  await page.getByRole('button', { name: 'Filtres' }).click();
  const sheet = page.getByRole('dialog', { name: 'Filtres' });
  await sheet.getByRole('button', { name: 'Ajouter un payeur' }).click();
  const grid = page.getByRole('dialog', { name: 'Payé par' });
  await grid.getByRole('button', { name: 'Agathe (moi)', exact: true }).click();
  await grid.getByRole('button', { name: 'Valider · 1 personne' }).click();
  await sheet.getByRole('button', { name: /^Voir / }).click();
  await expect(sheet).toBeHidden();
  const both = expected((effect) => involvesMe(effect) && paidBy(effect));
  await expect(lines(page)).toHaveCount(both.lines);
  expect(await figures(page)).toStrictEqual({ label: 'Total', amount: both.total, count: both.count, detail: both.share });

  await page.getByRole('button', { name: 'Retirer les filtres' }).click();
  await page.getByRole('button', { name: 'Filtres' }).click();
  await sheet.getByRole('button', { name: 'Ajouter un payeur' }).click();
  await grid.getByRole('button', { name: 'Agathe (moi)', exact: true }).click();
  await grid.getByRole('button', { name: 'Valider · 1 personne' }).click();
  await sheet.getByRole('button', { name: /^Voir / }).click();
  await expect(sheet).toBeHidden();
  const paid = expected((effect) => paidBy(effect));
  await expect(lines(page)).toHaveCount(paid.lines);
  expect(await figures(page)).toStrictEqual({ label: "J'ai payé", amount: paid.paid, count: paid.paidCount, detail: paid.forOthers });
  await page.getByRole('button', { name: 'Retirer les filtres' }).click();
  await page.getByRole('button', { name: 'Me concerne' }).click();
  await expect(lines(page)).toHaveCount(mine.lines);

  await page.getByRole('button', { name: 'Filtres' }).click();
  await sheet.getByRole('button', { name: 'Ajouter un payeur' }).click();
  await grid.getByRole('button', { name: 'Basile', exact: true }).click();
  await grid.getByRole('button', { name: 'Valider · 1 personne' }).click();
  await sheet.getByRole('textbox', { name: 'Montant au moins' }).fill('20');
  const narrowed = expected((effect) => involvesMe(effect) && paidBy(effect, idOf('Basile')) && effect.total >= 2_000);
  await sheet.getByRole('button', { name: new RegExp(`^Voir ${String(narrowed.lines)} (dépenses?|remboursements?|résultats)$`) }).click();
  await expect(sheet).toBeHidden();
  await expect(lines(page)).toHaveCount(narrowed.lines);
  // Other payers than me: the total first.
  expect(await figures(page)).toStrictEqual({ label: 'Total', amount: narrowed.total, count: narrowed.count, detail: narrowed.share });

  // Kept while an expense is open, and back on the list.
  await lines(page).first().click();
  await expect(page).toHaveURL(new RegExp(`${appUrl()}/g/${token}/operations/`));
  await openTab(page, 'Dépenses');
  await expect(lines(page)).toHaveCount(narrowed.lines);
  await expect(page.getByRole('button', { name: 'Modifier les filtres : Me concerne, De Basile, ≥ 20,00 €' })).toBeVisible();

  // On a narrow phone, the tags beyond the room are counted in « +N », which leaves once the screen is wide enough again; a bound that keeps
  // every line, so that the list stays as it is. Four tags take about 360 px with the system font of macOS, 390 with a wider one as on Linux:
  // more than the 290 px of a phone, well within the 570 of the wide column (a fifth tag overflowed it on Linux).
  await page.setViewportSize({ width: 360, height: 740 });
  await page.getByRole('button', { name: /^Modifier les filtres :/ }).click();
  await sheet.getByRole('textbox', { name: 'Montant au plus' }).fill('99999');
  await sheet.getByRole('button', { name: /^Voir / }).click();
  await expect(lines(page)).toHaveCount(narrowed.lines);
  await expect(page.getByText(/^\+\d$/)).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByText(/^\+\d$/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Retirer les filtres' }).click();
  await expect(page.getByRole('group', { name: 'Chiffres de la liste' })).toHaveCount(0);
  expect(await balanceLine(page)).toBe(balance);
  await expect(page.getByRole('button', { name: 'Me concerne' })).toHaveAttribute('aria-pressed', 'false');
  expect(await lines(page).count()).toBeGreaterThan(narrowed.lines);
});

test('the period narrows the demo group to the cent: « 30 jours », then days of the calendar over two months', async ({ page }, info) => {
  // The corpus ends on 25 November 2026: a fixed clock keeps « 30 jours » on its last weeks.
  await page.clock.setFixedTime('2026-11-29T12:00:00');
  await openAs(page, tokenFor(info.project.name, 'filters'), 'Agathe');
  await page.getByRole('button', { name: 'Filtres' }).click();
  const sheet = page.getByRole('dialog', { name: 'Filtres' });
  const period = sheet.getByRole('region', { name: 'Période' });

  // Today and the 29 days before; a period alone chooses no figure, the total first.
  await period.getByRole('button', { name: '30 jours' }).click();
  const last30 = expected((_, day) => day >= '2026-10-31' && day <= '2026-11-29');
  expect(last30.lines).toBeGreaterThan(0);
  await expect(lines(page)).toHaveCount(last30.lines);
  expect(await figures(page)).toStrictEqual({ label: 'Total', amount: last30.total, count: last30.count, detail: last30.share });

  await period.getByRole('button', { name: 'Dates' }).click();
  const calendar = page.getByRole('dialog', { name: 'Choisir les dates' });
  await calendar.getByRole('button', { name: 'Mois précédent' }).click();
  await calendar.getByRole('button', { name: 'jeudi 15 octobre 2026' }).click();
  await calendar.getByRole('button', { name: 'Mois suivant' }).click();
  await calendar.getByRole('button', { name: 'mardi 10 novembre 2026' }).click();
  await calendar.getByRole('button', { name: 'Du 15 octobre au 10 novembre' }).click();
  await expect(calendar).toBeHidden();
  const range = expected((_, day) => day >= '2026-10-15' && day <= '2026-11-10');
  await expect(lines(page)).toHaveCount(range.lines);
  expect(await figures(page)).toStrictEqual({ label: 'Total', amount: range.total, count: range.count, detail: range.share });
  await expect(period.getByRole('button', { name: 'Dates : 15 oct. → 10 nov.' })).toHaveText('15 oct. → 10 nov.');
  await sheet.getByRole('button', { name: /^Voir / }).click();
  await expect(page.getByRole('button', { name: 'Modifier les filtres : Du 15 oct. au 10 nov.' })).toBeVisible();
});

test('the list starts from the last 12 months of the demo group, the older expenses counted at its end and shown by « Tout », its cross back', async ({
  page,
}, info) => {
  // The 12 months start on 30 November 2025.
  await page.clock.setFixedTime('2026-11-29T12:00:00');
  await openAs(page, tokenFor(info.project.name, 'filters'), 'Agathe');
  const recent = expected((_, day) => day >= '2025-11-30');
  const older = expected((_, day) => day < '2025-11-30');
  expect(older.lines).toBeGreaterThan(0);
  await expect(lines(page)).toHaveCount(recent.lines);
  // Not a filter set: the pills and my balance stay.
  await expect(page.getByRole('button', { name: 'Me concerne' })).toHaveAttribute('aria-pressed', 'false');
  expect(await balanceLine(page)).toBe((await balances(page)).get('Agathe'));
  await openTab(page, 'Dépenses');
  const end = page.getByRole('button', { name: /plus ancienne/ });
  await expect(end).toHaveText(
    `${String(older.lines)} dépense${older.lines > 1 ? 's plus anciennes' : ' plus ancienne'}avant le 30 novembre 2025Afficher`,
  );

  await end.click();
  await expect(lines(page)).toHaveCount(recent.lines + older.lines);
  await expect(page.getByRole('button', { name: "Modifier les filtres : Tout l'historique", exact: true })).toBeVisible();
  await expect(end).toHaveCount(0);
  await page.getByRole('button', { name: 'Retirer les filtres' }).click();
  await expect(lines(page)).toHaveCount(recent.lines);
  await expect(end).toBeVisible();
});

test('a tag wider than the summary ends with an ellipsis', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openAs(page, tokenFor(info.project.name, 'filters'), 'Agathe');
  await page.getByRole('button', { name: 'Filtres' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('searchbox').fill('un titre bien trop long pour tenir sur la ligne du résumé');
  await sheet.getByRole('button', { name: 'Aucun résultat' }).click();
  const text = page.getByText('« un titre bien trop long pour tenir sur la ligne du résumé »');
  await expect(text).toBeVisible();
  expect(
    await text.evaluate((element) => ({ cut: element.scrollWidth > element.clientWidth, overflow: getComputedStyle(element).textOverflow })),
  ).toStrictEqual({
    cut: true,
    overflow: 'ellipsis',
  });
});
