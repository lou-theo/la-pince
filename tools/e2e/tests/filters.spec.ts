import { computeEffect, convertTricount, type Effect } from '@la-pince/core';
import corpus from '@la-pince/core/fixtures/tricount-demo.json' with { type: 'json' };
import { expect, type Page } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, openAs, openTab, test } from './app.ts';
import { readHeading } from './figures.ts';

const group = convertTricount(corpus);
const idOf = (name: string) => group.members.find((member) => member.name === name)?.id;
const me = idOf('Agathe');
const effects = group.operations.map((operation) => ({ effect: computeEffect(operation.id, operation.entry), day: operation.date }));
// Concerned: a share other than 0, below zero when a discount outweighs it.
const involvesMe = (effect: Effect) => effect.shares.some((share) => share.member === me && share.amount !== 0);
const shareOf = (effect: Effect) => effect.shares.find((share) => share.member === me)?.amount ?? 0;
const paidBy = (effect: Effect, member = me) => effect.payments.some((payment) => payment.member === member && payment.amount > 0);
const sum = (amounts: readonly number[]) => amounts.reduce((total, amount) => total + amount, 0);

/**
 * What the list should keep as Agathe under `keep`, given each effect and its day, computed by the core outside the app: the lines, and the
 * heading over them, the expenses added up and her share of them.
 */
function expected(keep: (effect: Effect, day: string) => boolean) {
  const kept = effects.filter(({ effect, day }) => keep(effect, day)).map(({ effect }) => effect);
  const spending = kept.filter((effect) => effect.countsAsSpending);
  return {
    lines: kept.length,
    heading: {
      total: sum(spending.map((effect) => effect.total)),
      count: spending.length,
      share: sum(spending.map(shareOf)),
      deletedAside: false,
    },
  };
}

const lines = (page: Page) => page.getByRole('main').locator('a[href*="/operations/"]');

test('the filters narrow the demo group to the cent, from the pills then the sheet, and stay while an expense is open', async ({ page }, info) => {
  const token = tokenFor(info.project.name, 'filters');
  await openAs(page, token, 'Agathe');

  // Without a filter, my balance, the one of the balances tab, leading to it.
  const balance = await readHeading(page);
  expect({ kind: 'balance', balance: (await balances(page)).get('Agathe') }).toStrictEqual(balance);
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: /, voir les soldes$/ }).click();
  await expect(page).toHaveURL(new RegExp(`${appUrl()}/g/${token}/soldes$`));
  await openTab(page, 'Dépenses');

  // The total and my share, whoever the filters name.
  await page.getByRole('button', { name: 'Me concerne' }).click();
  const mine = expected(involvesMe);
  await expect(lines(page)).toHaveCount(mine.lines);
  expect(await readHeading(page)).toStrictEqual(mine.heading);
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
  expect(await readHeading(page)).toStrictEqual(both.heading);

  await page.getByRole('button', { name: 'Retirer les filtres' }).click();
  await page.getByRole('button', { name: 'Filtres' }).click();
  await sheet.getByRole('button', { name: 'Ajouter un payeur' }).click();
  await grid.getByRole('button', { name: 'Agathe (moi)', exact: true }).click();
  await grid.getByRole('button', { name: 'Valider · 1 personne' }).click();
  await sheet.getByRole('button', { name: /^Voir / }).click();
  await expect(sheet).toBeHidden();
  const paid = expected((effect) => paidBy(effect));
  await expect(lines(page)).toHaveCount(paid.lines);
  expect(await readHeading(page)).toStrictEqual(paid.heading);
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
  expect(await readHeading(page)).toStrictEqual(narrowed.heading);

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
  // What the pill shows and what it counts make every filter set, nothing out of the pill, and no tag shown at the expense of the first one.
  const pill = await page.getByRole('button', { name: /^Modifier les filtres :/ }).evaluate((button) => {
    const tags = [...button.querySelectorAll('[data-tag]')];
    const right = button.getBoundingClientRect().right;
    const first = tags[0]?.firstElementChild;
    return {
      set: tags.length,
      shown: tags.filter((tag) => tag.getClientRects().length > 0).length,
      more: Number(/\+(\d)$/.exec(button.textContent)?.[1]),
      whole: first !== null && first !== undefined && first.scrollWidth <= first.clientWidth,
      inside: [...button.querySelectorAll('*')].every((part) => part.getBoundingClientRect().right <= right),
    };
  });
  expect(pill.inside).toBe(true);
  expect(pill.whole).toBe(true);
  expect(pill.shown + pill.more).toBe(pill.set);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByText(/^\+\d$/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Retirer les filtres' }).click();
  await expect(page.getByRole('group', { name: 'Chiffres de la liste' })).toHaveCount(0);
  expect(await readHeading(page)).toStrictEqual(balance);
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

  // Today and the 29 days before.
  await period.getByRole('button', { name: '30 jours' }).click();
  const last30 = expected((_, day) => day >= '2026-10-31' && day <= '2026-11-29');
  expect(last30.lines).toBeGreaterThan(0);
  await expect(lines(page)).toHaveCount(last30.lines);
  expect(await readHeading(page)).toStrictEqual(last30.heading);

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
  expect(await readHeading(page)).toStrictEqual(range.heading);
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
  const heading = await readHeading(page);
  expect({ kind: 'balance', balance: (await balances(page)).get('Agathe') }).toStrictEqual(heading);
  await openTab(page, 'Dépenses');
  const end = page.getByRole('button', { name: /plus ancienne/ });
  await expect(end).toHaveText(`${String(older.lines)} dépense${older.lines > 1 ? 's plus anciennes' : ' plus ancienne'}Afficher`);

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
