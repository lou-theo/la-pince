import { convertTricount } from '@la-pince/core';
import { expect, type Page } from '@playwright/test';

import { demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { balanceOf, balanceOn, heading, reference, type ReferenceOperation } from '../src/reference.ts';
import { appUrl, balances, cents, openAs, openTab, test } from './app.ts';
import { readHeading } from './figures.ts';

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

test('a day touched on the curves reads the balances of that day to the cent, Gaspard added, and opens the operations of that day', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(`${TODAY}T12:00:00`);
  await openAs(page, tokenFor(info.project.name, 'stats'), 'Agathe');
  await openTab(page, 'Stats');
  const card = page.getByRole('region', { name: 'Les soldes dans le temps' });
  const day = '2026-06-27';
  // The low point of my curve, Gaspard's high, as the reference computes them from the export.
  expect([balanceOn('Agathe', day), balanceOn('Gaspard', day)]).toStrictEqual([-33_057, 28_496]);

  await card.getByRole('button', { name: 'Ajouter des courbes' }).click();
  const grid = page.getByRole('dialog', { name: 'Quelles courbes ajouter ?' });
  await grid.getByRole('button', { name: 'Gaspard', exact: true }).click();
  await grid.getByRole('button', { name: 'OK' }).click();

  // From today, a day back with each arrow.
  const slider = card.getByRole('slider', { name: 'Jour lu sur les courbes' });
  await slider.focus();
  await page.keyboard.press('End');
  for (let back = 0; back < 155; back += 1) {
    await page.keyboard.press('ArrowLeft');
  }
  await expect(slider).toHaveAttribute('aria-valuetext', longDay(day));
  await expect(card.getByText(`Au ${longDay(day)}, le jour touché :`, { exact: true })).toBeVisible();
  await expect(async () => {
    // The pills in words, the sign said by « doit » or « en positif ».
    const said = await card.getByText(/^(Moi|Gaspard), (doit|en positif), /).allTextContents();
    expect(said.map((text) => (text.includes(', doit, ') ? -1 : 1) * cents(text.replace(/^.*, /, '')))).toStrictEqual([-33_057, 28_496]);
  }).toPass({ timeout: 10_000 });

  // Every operation of the day, in place of « 12 mois »: the heading counts its expenses.
  await card.getByRole('link', { name: 'Voir ce jour' }).click();
  await expect(page.getByRole('button', { name: 'Modifier les filtres : Le 27 juin', exact: true })).toBeVisible();
  await expect(async () => {
    expect(await readHeading(page)).toStrictEqual(heading({ from: day, to: day }, 'Agathe'));
  }).toPass({ timeout: 10_000 });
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

test('the curves stay in place while the finger slides, over days with operations and without, and from before the first touch', async ({
  page,
}, info) => {
  // A narrow phone: « Voir ce jour » beside the longest days of the corpus, those of November, would not fit on the line.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.clock.setFixedTime(`${TODAY}T12:00:00`);
  await openAs(page, tokenFor(info.project.name, 'stats'), 'Agathe');
  await openTab(page, 'Stats');
  const card = page.getByRole('region', { name: 'Les soldes dans le temps' });
  const slider = card.getByRole('slider', { name: 'Jour lu sur les courbes' });
  await expect(card.getByText("Aujourd'hui :", { exact: true })).toBeVisible();
  // From the top of the card: focusing the slider scrolls the page.
  const top = async () => ((await slider.boundingBox())?.y ?? 0) - ((await card.boundingBox())?.y ?? 0);
  const before = await top();

  // Back day by day until both a day with its link and a day without it have been read.
  await slider.focus();
  await page.keyboard.press('End');
  const seen = new Set<boolean>();
  for (let back = 0; back < 60 && seen.size < 2; back += 1) {
    await page.keyboard.press('ArrowLeft');
    const linked = await card.getByRole('link', { name: 'Voir ce jour' }).isVisible();
    seen.add(linked);
    expect({ linked, top: await top() }).toStrictEqual({ linked, top: before });
  }
  expect(seen).toStrictEqual(new Set([true, false]));
});
