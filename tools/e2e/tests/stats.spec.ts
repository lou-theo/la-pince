import { computeEffect, convertTricount, type Effect } from '@la-pince/core';
import corpus from '@la-pince/core/fixtures/tricount-demo.json' with { type: 'json' };
import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { cents, openAs } from './app.ts';

const group = convertTricount(corpus);
const idOf = (name: string) => group.members.find((member) => member.name === name)?.id;
const operations = group.operations.map((operation) => ({ effect: computeEffect(operation.id, operation.entry), day: operation.date }));
const shareOf = (effect: Effect, member: string | undefined) => effect.shares.find((share) => share.member === member)?.amount ?? 0;
const paymentOf = (effect: Effect, member: string | undefined) => effect.payments.find((payment) => payment.member === member)?.amount ?? 0;
const sum = (amounts: readonly number[]) => amounts.reduce((total, amount) => total + amount, 0);

/**
 * What the statistics should show of `person` over the expenses `keep` keeps, computed by the core outside the app: the total, the share and the
 * payments of the person, and every month from the first expense to the last, those without one at zero.
 */
function expected(person: string, keep: (effect: Effect) => boolean) {
  const id = idOf(person);
  const kept = operations.filter(({ effect }) => effect.countsAsSpending && keep(effect));
  const paid = kept.filter(({ effect }) => paymentOf(effect, id) > 0);
  const byMonth = new Map<string, { total: number; share: number }>();
  const days = kept.map(({ day }) => day).toSorted();
  const [first = '', last = ''] = [days[0], days.at(-1)];
  for (let month = first.slice(0, 7); month <= last.slice(0, 7);) {
    byMonth.set(month, { total: 0, share: 0 });
    const [year = 0, number = 0] = month.split('-').map(Number);
    month = number === 12 ? `${String(year + 1)}-01` : `${String(year)}-${String(number + 1).padStart(2, '0')}`;
  }
  for (const { effect, day } of kept) {
    const month = byMonth.get(day.slice(0, 7));
    if (month !== undefined) {
      month.total += effect.total;
      month.share += shareOf(effect, id);
    }
  }
  const total = sum(kept.map(({ effect }) => effect.total));
  const share = sum(kept.map(({ effect }) => shareOf(effect, id)));
  return {
    figures: {
      total,
      count: kept.length,
      share,
      percent: Math.round((share * 100) / total),
      paid: sum(paid.map(({ effect }) => paymentOf(effect, id))),
      paidCount: paid.length,
    },
    months: [...byMonth.values()],
    first,
  };
}

/** The key figures read back from the screen: what the group spent and how many expenses, the share and its percent, what the person paid. */
async function figures(page: Page) {
  const texts = await page.getByRole('region', { name: 'Chiffres clés' }).locator('dd').allTextContents();
  const [total = '', count = '', share = '', percent = '', paid = '', paidCount = ''] = texts;
  const number = (text: string) => Number(text.replace(/\D/g, ''));
  return {
    total: cents(total),
    count: number(count.split(' dépense')[0] ?? ''),
    share: cents(share),
    percent: number(percent),
    paid: cents(paid),
    paidCount: number(paidCount),
  };
}

/** The table of the months, read as a screen reader would, its amounts in cents. */
async function months(page: Page) {
  const rows = page.getByRole('table', { name: 'Mois par mois' }).locator('tbody tr');
  return (await rows.all()).map(async (row) => {
    const [, total = '', share = ''] = await row.locator('th, td').allTextContents();
    return { total: cents(total), share: cents(share) };
  });
}

const read = async (page: Page) => ({ figures: await figures(page), months: await Promise.all(await months(page)) });

test('the statistics add up the demo group to the cent for Agathe and for Gaspard, with and without « Me concerne » set in the list', async ({
  page,
}, info) => {
  // The corpus ends on 25 November 2026.
  await page.clock.setFixedTime('2026-11-29T12:00:00');
  await openAs(page, tokenFor(info.project.name, 'stats'), 'Agathe');
  await page.getByRole('link', { name: 'Stats', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Stats', exact: true })).toHaveAttribute('aria-current', 'page');

  const all = expected('Agathe', () => true);
  expect(all.months).toHaveLength(13);
  expect(await read(page)).toStrictEqual({ figures: all.figures, months: all.months });
  await expect(page.getByText(`${String(all.figures.count)} dépenses depuis le 25 novembre 2025`)).toBeVisible();

  await page.getByRole('button', { name: 'Statistiques de moi, changer de personne' }).click();
  await page.getByRole('dialog', { name: 'Les statistiques de qui ?' }).getByRole('button', { name: 'Gaspard', exact: true }).click();
  const gaspard = expected('Gaspard', () => true);
  await expect(page.getByText('Gaspard a payé')).toBeVisible();
  expect(await read(page)).toStrictEqual({ figures: gaspard.figures, months: gaspard.months });

  // « Me concerne » set in the list stays mine while Gaspard is shown: his share of the expenses I have a share of.
  await page.getByRole('link', { name: 'Dépenses', exact: true }).click();
  await page.getByRole('button', { name: 'Me concerne' }).click();
  await page.getByRole('link', { name: 'Stats', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Modifier les filtres : Me concerne' })).toBeVisible();
  const involvesAgathe = (effect: Effect) => shareOf(effect, idOf('Agathe')) > 0;
  const gaspardForMe = expected('Gaspard', involvesAgathe);
  expect(await read(page)).toStrictEqual({ figures: gaspardForMe.figures, months: gaspardForMe.months });

  await page.getByRole('button', { name: 'Statistiques de Gaspard, changer de personne' }).click();
  await page.getByRole('dialog', { name: 'Les statistiques de qui ?' }).getByRole('button', { name: 'Agathe (moi)', exact: true }).click();
  const mine = expected('Agathe', involvesAgathe);
  await expect(page.getByText('Ma part', { exact: true }).first()).toBeVisible();
  expect(await read(page)).toStrictEqual({ figures: mine.figures, months: mine.months });
  // The months start on the first expense kept.
  await expect(page.getByText(new RegExp(`^${String(mine.figures.count)} dépenses depuis le `))).toBeVisible();
  expect(mine.first > all.first).toBe(true);
});
