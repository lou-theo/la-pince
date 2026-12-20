import { convertTricount } from '@la-pince/core';
import { expect, type Page } from '@playwright/test';

import { demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { balanceOf, balanceOn, reference, type ReferenceOperation } from '../src/reference.ts';
import { appUrl, balances, cents, openAs, openTab, test } from './app.ts';

// The corpus ends on 25 November 2026: a fixed clock keeps « 12 mois » from 30 November 2025, after the first operation of the corpus, which the
// first day of the curve counts all the same.
const TODAY = '2026-11-29';

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/** `2026-09-14` as « 14 septembre 2026 ». */
const longDay = (day: string) => `${String(Number(day.slice(8, 10)))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ''} ${day.slice(0, 4)}`;

/** The rows of the hidden table of the card, as a screen reader reads them: the day, then the balance of each curve in cents. */
async function readCurve(page: Page): Promise<(readonly [string, number])[]> {
  const rows = await page
    .getByRole('table', { name: 'Les soldes dans le temps' })
    .evaluate((table: HTMLTableElement) => [...(table.tBodies[0]?.rows ?? [])].map((row) => [...row.cells].map((cell) => cell.textContent)));
  return rows.map(([day = '', amount = '']) => [day, cents(amount)] as const);
}

/**
 * What the table should say of `member` from `from` to today: a row on the first day, on each day of an operation after it, and today, each the
 * balance of the reference at the end of that day, today's counting the operations dated ahead.
 */
function expectedCurve(member: string, from: string, added: readonly ReferenceOperation[] = []): (readonly [string, number])[] {
  const days = [...new Set([...reference.operations, ...added].map((operation) => operation.day))].filter((day) => day > from && day < TODAY).sort();
  return [from, ...days, TODAY].map((day) => [longDay(day), day === TODAY ? balanceOf(member, added) : balanceOn(member, day, added)] as const);
}

async function checkCurve(page: Page, expected: (readonly [string, number])[]): Promise<void> {
  // Not a curve without a turn checked against a reference without one.
  expect(expected.length).toBeGreaterThan(2);
  await expect(async () => {
    expect(await readCurve(page)).toStrictEqual(expected);
  }).toPass({ timeout: 10_000 });
}

test('the curve of my balance adds up the demo group to the cent on each day, its last day that of the screen of the balances', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(`${TODAY}T12:00:00`);
  await openAs(page, tokenFor(info.project.name, 'stats'), 'Agathe');
  await openTab(page, 'Stats');
  const card = page.getByRole('region', { name: 'Les soldes dans le temps' });
  await expect(card.getByText("Aujourd'hui :", { exact: true })).toBeVisible();

  // « 12 mois »: from 30 November 2025. My balance is still 0 on that day, so « 30 jours » below is the check that the days before the period count.
  const expected = expectedCurve('Agathe', '2025-11-30');
  await checkCurve(page, expected);
  const last = expected.at(-1)?.[1];
  // My pill says what I owe today in words, the curve's last point.
  expect(-cents(((await card.getByText(/^Moi, doit, /).textContent()) ?? '').replace('Moi, doit, ', ''))).toBe(last);

  // « 30 jours »: from 31 October, the operations before it in its first point.
  await page.getByRole('button', { name: 'Filtres' }).click();
  const sheet = page.getByRole('dialog', { name: 'Filtres' });
  await sheet.getByRole('region', { name: 'Période' }).getByRole('button', { name: '30 jours' }).click();
  await sheet.getByRole('button', { name: /^Voir / }).click();
  await checkCurve(page, expectedCurve('Agathe', '2026-10-31'));

  expect((await balances(page)).get('Agathe')).toBe(last);
});

/** Sends revisions to a group through the API, as a phone does; one the server does not write fails. */
async function send(token: string, operations: readonly object[]): Promise<void> {
  const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations }) });
  const { results } = (await response.json()) as { results: { status: string }[] };
  expect(results.map((result) => result.status)).toStrictEqual(operations.map(() => 'written'));
}

test('an expense dated ahead counts in the balance of today on the curve, as on the screen of the balances, and not on the days before', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(`${TODAY}T12:00:00`);
  const token = tokenFor(info.project.name, 'balances-future');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id ?? '';
  // Gaspard pays 120,00 € of skiing for Agathe, in January.
  const ski: ReferenceOperation = {
    title: 'Ski',
    day: '2027-01-15',
    spending: true,
    total: 12_000,
    payer: 'Gaspard',
    shares: new Map([['Agathe', 12_000]]),
  };
  await send(token, [
    {
      id: crypto.randomUUID(),
      revisionId: crypto.randomUUID(),
      title: ski.title,
      date: ski.day,
      entry: { version: 1, kind: 'expense', payer: idOf('Gaspard'), lines: [{ member: idOf('Agathe'), amount: ski.total }] },
    },
  ]);
  await openAs(page, token, 'Agathe');
  await openTab(page, 'Stats');

  const expected = expectedCurve('Agathe', '2025-11-30', [ski]);
  await checkCurve(page, expected);
  // The last day of an operation before today, the 25th, as without the skiing; today with it.
  expect(expected.slice(-2)).toStrictEqual([
    [longDay('2026-11-25'), balanceOf('Agathe')],
    [longDay(TODAY), balanceOf('Agathe') - 12_000],
  ]);
  expect((await balances(page)).get('Agathe')).toBe(balanceOf('Agathe') - 12_000);
});
