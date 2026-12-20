import { expect, type Locator, type Page } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { balanceOf, balanceOn, heading, reference } from '../src/reference.ts';
import { balances, cents, openAs, openTab, test } from './app.ts';
import { readHeading } from './figures.ts';

// The corpus ends on 25 November 2026: a fixed clock keeps « 12 mois » from Sunday 30 November 2025, a week cut to that day, until Sunday 29 November.
const TODAY = '2026-11-29';
const ME = 'Agathe';

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const longDay = (day: string) => `${String(Number(day.slice(8, 10)))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ''} ${day.slice(0, 4)}`;
const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);

/** The weeks from Monday to Sunday that `from` to today touch, each cut to those days: « Semaine du 22 au 28 juin 2026 », or « Le 30 novembre 2025 ». */
function weeks(from: string): { readonly label: string; readonly to: string }[] {
  const shown: { label: string; to: string }[] = [];
  // 24 November 2025 is a Monday; the corpus starts the day after.
  for (let monday = '2025-11-24'; monday <= TODAY; monday = addDays(monday, 7)) {
    const first = monday < from ? from : monday;
    const sunday = addDays(monday, 6);
    const to = sunday < TODAY ? sunday : TODAY;
    if (to < from) {
      continue;
    }
    const start =
      first.slice(0, 7) === to.slice(0, 7)
        ? String(Number(first.slice(8, 10)))
        : first.slice(0, 4) === to.slice(0, 4)
          ? longDay(first).slice(0, -5)
          : longDay(first);
    shown.push({ label: first === to ? `Le ${longDay(to)}` : `Semaine du ${start} au ${longDay(to)}`, to });
  }
  return shown;
}

/** The hidden table of the card, as a screen reader reads it: the head, then a row a week, its balances in cents. */
async function readTable(card: Locator): Promise<{ readonly head: string[]; readonly rows: (readonly [string, ...number[]])[] }> {
  const cells = await card.getByRole('table').evaluate((table: HTMLTableElement) => ({
    head: [...(table.tHead?.rows[0]?.cells ?? [])].map((cell) => cell.textContent),
    rows: [...(table.tBodies[0]?.rows ?? [])].map((row) => [...row.cells].map((cell) => cell.textContent)),
  }));
  return { head: cells.head, rows: cells.rows.map(([label = '', ...amounts]) => [label, ...amounts.map(cents)] as const) };
}

/** The balances at the end of the rows shown, by name, in cents, read from what a screen reader says (« Moi, doit, 330,57 € »). */
async function readAmounts(card: Locator): Promise<(readonly [string, number])[]> {
  const texts = await card.evaluate((element) =>
    [...element.querySelectorAll('span')].filter((span) => span.children.length === 0).map((span) => span.textContent),
  );
  return texts.flatMap((text) => {
    const match = /^([^,]+), (?:(en positif|doit), (.*)|à jour)$/.exec(text);
    if (match === null) {
      return [];
    }
    const [, name = '', standing, amount = '0'] = match;
    return [[name, (standing === 'doit' ? -1 : 1) * cents(amount)] as const];
  });
}

const named = (name: string) => (name === 'Moi' ? ME : name);

async function choosePeriod(page: Page, choice: string): Promise<void> {
  await page.getByRole('button', { name: /^(Filtres|Modifier les filtres)/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Filtres' });
  await sheet.getByRole('region', { name: 'Période' }).getByRole('button', { name: choice }).click();
  await sheet.getByRole('button', { name: /^Voir / }).click();
}

test('the balances week by week add up the demo group to the cent, the last week that of the screen of the balances, and open a week', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(`${TODAY}T12:00:00`);
  await openAs(page, tokenFor(info.project.name, 'stats'), ME);
  await openTab(page, 'Stats');
  const card = page.getByRole('region', { name: 'Les soldes, semaine par semaine' });

  // Me, then the four who have a share of the most expenses over the 12 months; every member in the table.
  const expectedWeeks = weeks('2025-11-30');
  expect(expectedWeeks).toHaveLength(53);
  await expect(async () => {
    const { head, rows } = await readTable(card);
    expect(head.slice(0, 6)).toStrictEqual(['Semaine', 'Moi', 'Isidore', 'Gaspard', 'Honorine', 'Eulalie']);
    expect(head.slice(1).map(named).toSorted()).toStrictEqual(reference.members.toSorted());
    expect(rows).toStrictEqual(
      expectedWeeks.map(({ label, to }) => [
        label,
        ...head.slice(1).map((name) => (to === TODAY ? balanceOf(named(name)) : balanceOn(named(name), to))),
      ]),
    );
  }).toPass({ timeout: 10_000 });

  const last = await readAmounts(card);
  expect(last.map(([name]) => name)).toStrictEqual(['Moi', 'Isidore', 'Gaspard', 'Honorine', 'Eulalie']);
  const screen = await balances(page);
  expect(last).toStrictEqual(last.map(([name]) => [name, screen.get(named(name))]));

  // The cursor on the week of Sunday 28 June 2026, the 31st of the 53.
  await openTab(page, 'Stats');
  await card.getByRole('slider', { name: 'Semaine lue' }).fill('30');
  await expect(card.getByRole('slider', { name: 'Semaine lue' })).toHaveAttribute('aria-valuetext', 'Semaine du 22 au 28 juin 2026');
  await expect(async () => {
    expect(await readAmounts(card)).toStrictEqual([
      ['Moi', -33_057],
      ['Isidore', -2_675],
      ['Gaspard', 28_496],
      ['Honorine', 6_731],
      ['Eulalie', -1_407],
    ]);
  }).toPass({ timeout: 10_000 });
  expect((await readAmounts(card)).map(([name, amount]) => amount - balanceOn(named(name), '2026-06-28'))).toStrictEqual([0, 0, 0, 0, 0]);

  // Every operation of the week, the period alone.
  await card.getByRole('link', { name: 'Voir cette semaine' }).click();
  await expect(page.getByRole('button', { name: 'Modifier les filtres : Du 22 au 28 juin', exact: true })).toBeVisible();
  const week = { from: '2026-06-22', to: '2026-06-28' };
  await expect(async () => {
    expect(await readHeading(page)).toStrictEqual(heading(week, ME));
  }).toPass({ timeout: 10_000 });

  // « 30 jours »: the four who share the most of its expenses.
  await choosePeriod(page, '30 jours');
  await openTab(page, 'Stats');
  await expect(async () => {
    expect((await readAmounts(card)).map(([name]) => name)).toStrictEqual(['Moi', 'Firmin', 'Basile', 'Honorine', 'Isidore']);
    expect((await readTable(card)).rows.map(([label]) => label)).toStrictEqual(weeks('2026-10-31').map(({ label }) => label));
  }).toPass({ timeout: 10_000 });
});

test('the ringed week of the cursor scrolls under the band of the screen, not over it', async ({ page }, info) => {
  await page.clock.setFixedTime(`${TODAY}T12:00:00`);
  await openAs(page, tokenFor(info.project.name, 'stats'), ME);
  await openTab(page, 'Stats');
  const card = page.getByRole('region', { name: 'Les soldes, semaine par semaine' });
  await expect(card.getByRole('slider', { name: 'Semaine lue' })).toBeVisible();

  // The page scrolled until the first ringed cell, the latest week's, sits halfway down the band: what the finger sees there is the band.
  const seen = await card.evaluate((element) => {
    const band = document.querySelector('header');
    const cell = element.querySelector('[aria-hidden="true"] > div + div > i:last-child');
    if (band === null || cell === null) {
      return 'missing';
    }
    // Only a cell raised over its neighbours could cover the band: without that, the test would pass whatever the band.
    if (getComputedStyle(cell).zIndex !== '1') {
      return 'not the cursor';
    }
    const middle = band.getBoundingClientRect().top + band.getBoundingClientRect().height / 2;
    window.scrollBy({ top: cell.getBoundingClientRect().top - middle, behavior: 'instant' });
    const { left, width, top, height } = cell.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return hit === null ? 'nothing' : band.contains(hit) ? 'band' : hit === cell ? 'cell' : hit.tagName;
  });
  expect(seen).toBe('band');
});
