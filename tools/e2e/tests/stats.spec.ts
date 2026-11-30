import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { heading, type ReferenceFilter, type ReferenceHeading, stats } from '../src/reference.ts';
import { cents, openAs } from './app.ts';

// The corpus ends on 25 November 2026: a fixed clock keeps « 30 jours » and « Cette année » on its last weeks.
const TODAY = '2026-11-29';

/** Digits of a text as a number: « 1 022 dépenses » gives 1022. */
const count = (text: string) => Number(text.replace(/\D/g, ''));
/** « 16 % » as 16, « moins de 1 % » as `under1`. */
const percent = (text: string) => (text.startsWith('moins de 1') ? 'under1' : count(text));

/**
 * The heading of the list read back in one go: my balance from the name of its line (« Je dois 99,10 € au groupe, voir les soldes »), or the
 * figures of a filtered list, the large amount and the detail in cents.
 */
async function readHeading(page: Page): Promise<ReferenceHeading | undefined> {
  const read = await page.evaluate(() => {
    const line = document.querySelector('a[aria-label$=", voir les soldes"]');
    const figures = document.querySelector('[role="group"][aria-label="Chiffres de la liste"]');
    return {
      balance: line?.getAttribute('aria-label') ?? undefined,
      figures: figures === null ? undefined : [...figures.querySelectorAll('span')].map((span) => span.textContent),
    };
  });
  if (read.balance !== undefined) {
    const [, owe, ahead] =
      /^Je (?:dois (.+) au groupe|suis en positif de (.+)|suis à jour avec tout le monde), voir les soldes$/.exec(read.balance) ?? [];
    return { kind: 'balance', balance: owe === undefined ? (ahead === undefined ? 0 : cents(ahead)) : -cents(owe) };
  }
  if (read.figures === undefined) {
    return undefined;
  }
  const [label = '', amount = '', number = '', detail = ''] = read.figures;
  return { label, amount: cents(amount), count: count(number), detail: cents(detail) };
}

/**
 * The statistics tab read back in one go, as a screen reader would: the key figures, the hidden table of each block, the line under the title of
 * the partners (how many expenses the person has a share of) and of the sizes (the middle expense and the mean); amounts in cents.
 */
async function readStats(page: Page) {
  const read = await page.evaluate(() => {
    const main = document.querySelector('main');
    const text = (element: Element | null | undefined) => element?.textContent ?? '';
    return {
      key: [...(main?.querySelectorAll('section[aria-label="Chiffres clés"] dd') ?? [])].map(text),
      tables: [...(main?.querySelectorAll('table') ?? [])].map((table) => ({
        caption: text(table.caption),
        rows: [...(table.tBodies[0]?.rows ?? [])].map((row) => [...row.cells].map(text)),
      })),
      notes: [...(main?.querySelectorAll('section') ?? [])].map((section) => ({
        title: text(section.querySelector('h2')),
        note: section.querySelector(':scope > p')?.textContent,
      })),
    };
  });
  const [total = '', spanText = '', share = '', sharePercent = '', paid = '', paidCount = ''] = read.key;
  const rows = (caption: RegExp) => read.tables.find((table) => caption.test(table.caption))?.rows ?? [];
  const note = (title: RegExp) => read.notes.find((section) => title.test(section.title))?.note ?? '';
  const partnersNote = note(/^Avec qui /);
  const [, involved] = /sur (?:mes|ses) (\d+)\./.exec(partnersNote) ?? [];
  const [, median = '', mean = ''] = /^La dépense du milieu fait (.+), la moyenne (.+)\.$/.exec(note(/^La taille des dépenses$/)) ?? [];
  return {
    figures: {
      total: cents(total),
      count: count(spanText.split(' dépense')[0] ?? ''),
      share: cents(share),
      percent: percent(sharePercent),
      paid: cents(paid),
      paidCount: count(paidCount),
    },
    span: spanText,
    months: rows(/^Mois par mois$/).map(([month = '', spent = '', part = '']) => [month, cents(spent), cents(part)]),
    members: rows(/^Qui a payé, pour quelle part$/).map(([name = '', paidBy = '', part = '']) => [name, cents(paidBy), cents(part)]),
    partners: rows(/^Avec qui /).map(([name = '', common = '', paidFor = '', paidBy = '']) => [name, count(common), cents(paidFor), cents(paidBy)]),
    // « sur ma seule dépense » for one, nothing without a share.
    involved: involved === undefined ? (/sur (?:ma|sa) seule dépense/.test(partnersNote) ? 1 : 0) : Number(involved),
    sizes: rows(/^La taille des dépenses$/).map(([, expenses = '', part = '']) => [count(expenses), percent(part)]),
    median: cents(median),
    mean: cents(mean),
  };
}

/** What the tab should show, the partners' line saying nothing without a partner. */
function expectedStats(filter: ReferenceFilter, me: string, person: string) {
  const reference = stats(filter, me, person, TODAY);
  return { ...reference, involved: reference.partners.length === 0 ? 0 : reference.involved };
}

/** Every figure of the tab equal to the reference, waited for since a change of filter or person renders again; the span text returned. */
async function checkStats(page: Page, filter: ReferenceFilter, me: string, person: string): Promise<string> {
  const expected = expectedStats(filter, me, person);
  // Not an empty table checked against an empty reference.
  expect(expected.figures.count).toBeGreaterThan(0);
  await expect.poll(async () => ({ ...(await readStats(page)), span: '' })).toStrictEqual({ ...expected, span: '' });
  return (await readStats(page)).span;
}

async function checkHeading(page: Page, filter: ReferenceFilter, me: string): Promise<void> {
  await expect.poll(() => readHeading(page)).toStrictEqual(heading(filter, me));
}

const tab = (page: Page, name: 'Dépenses' | 'Stats') => page.getByRole('link', { name, exact: true }).click();

async function choosePerson(page: Page, current: string, next: string) {
  await page.getByRole('button', { name: `Statistiques de ${current}, changer de personne` }).click();
  await page.getByRole('dialog', { name: 'Les statistiques de qui ?' }).getByRole('button', { name: next, exact: true }).click();
}

test('the list heading and the statistics of Agathe add up the demo group to the cent, filter kept from the list to the tab and back', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(`${TODAY}T12:00:00`);
  await openAs(page, tokenFor(info.project.name, 'stats'), 'Agathe');
  const sheet = page.getByRole('dialog', { name: 'Filtres' });
  const summary = (text: string) => page.getByRole('button', { name: `Modifier les filtres : ${text}`, exact: true });

  // Without a filter: my balance over the list, every expense in the tab, for me then for Gaspard.
  await checkHeading(page, {}, 'Agathe');
  await tab(page, 'Stats');
  expect(await checkStats(page, {}, 'Agathe', 'Agathe')).toBe('250 dépenses depuis le 25 novembre 2025');
  await choosePerson(page, 'moi', 'Gaspard');
  await checkStats(page, {}, 'Agathe', 'Gaspard');

  // « Me concerne » set in the list: my share first, then the tab under the same filter, still mine while Gaspard is shown.
  await tab(page, 'Dépenses');
  await page.getByRole('button', { name: 'Me concerne' }).click();
  await checkHeading(page, { involvesMe: true }, 'Agathe');
  await tab(page, 'Stats');
  await expect(summary('Me concerne')).toBeVisible();
  await checkStats(page, { involvesMe: true }, 'Agathe', 'Gaspard');
  await choosePerson(page, 'Gaspard', 'Agathe (moi)');
  await checkStats(page, { involvesMe: true }, 'Agathe', 'Agathe');

  // Back on the list, the pill still pressed; « Payé par moi » alone, then both pills.
  await tab(page, 'Dépenses');
  await expect(page.getByRole('button', { name: 'Me concerne' })).toHaveAttribute('aria-pressed', 'true');
  await checkHeading(page, { involvesMe: true }, 'Agathe');
  await page.getByRole('button', { name: 'Me concerne' }).click();
  await page.getByRole('button', { name: 'Payé par moi' }).click();
  await checkHeading(page, { paidByMe: true }, 'Agathe');
  await tab(page, 'Stats');
  await checkStats(page, { paidByMe: true }, 'Agathe', 'Agathe');
  await tab(page, 'Dépenses');
  await page.getByRole('button', { name: 'Me concerne' }).click();
  await checkHeading(page, { involvesMe: true, paidByMe: true }, 'Agathe');
  await tab(page, 'Stats');
  await checkStats(page, { involvesMe: true, paidByMe: true }, 'Agathe', 'Agathe');

  // A search, from the sheet of the list: the total first.
  await tab(page, 'Dépenses');
  await page.getByRole('button', { name: 'Me concerne' }).click();
  await page.getByRole('button', { name: 'Payé par moi' }).click();
  await page.getByRole('button', { name: 'Filtres' }).click();
  await sheet.getByRole('searchbox').fill('courses');
  await sheet.getByRole('button', { name: /^Voir / }).click();
  await checkHeading(page, { search: 'courses' }, 'Agathe');
  await tab(page, 'Stats');
  await expect(summary('« courses »')).toBeVisible();
  await checkStats(page, { search: 'courses' }, 'Agathe', 'Agathe');

  // Days of the calendar over two months, set from the tab instead of the search: they follow back in the list.
  await summary('« courses »').click();
  await sheet.getByRole('searchbox').fill('');
  await sheet.getByRole('region', { name: 'Période' }).getByRole('button', { name: 'Dates' }).click();
  const calendar = page.getByRole('dialog', { name: 'Choisir les dates' });
  await calendar.getByRole('button', { name: 'Mois précédent' }).click();
  await calendar.getByRole('button', { name: 'Mois précédent' }).click();
  await calendar.getByRole('button', { name: 'lundi 14 septembre 2026' }).click();
  await calendar.getByRole('button', { name: 'Mois suivant' }).click();
  await calendar.getByRole('button', { name: 'mardi 20 octobre 2026' }).click();
  await calendar.getByRole('button', { name: 'Du 14 septembre au 20 octobre' }).click();
  await sheet.getByRole('button', { name: /^Voir / }).click();
  const days = { from: '2026-09-14', to: '2026-10-20' };
  await expect(summary('Du 14 sept. au 20 oct.')).toBeVisible();
  expect(await checkStats(page, days, 'Agathe', 'Agathe')).toMatch(/^\d+ dépenses du 14 septembre au 20 octobre 2026$/);
  await choosePerson(page, 'moi', 'Gaspard');
  await checkStats(page, days, 'Agathe', 'Gaspard');
  await tab(page, 'Dépenses');
  await expect(summary('Du 14 sept. au 20 oct.')).toBeVisible();
  await checkHeading(page, days, 'Agathe');

  // All together: « Me concerne », this year and a search; my share first, the period and the search only narrowing it.
  await page.getByRole('button', { name: 'Retirer les filtres' }).click();
  await page.getByRole('button', { name: 'Me concerne' }).click();
  await page.getByRole('button', { name: 'Filtres' }).click();
  await sheet.getByRole('searchbox').fill('Pizza');
  await sheet.getByRole('region', { name: 'Période' }).getByRole('button', { name: 'Cette année' }).click();
  await sheet.getByRole('button', { name: /^Voir / }).click();
  const together = { involvesMe: true, search: 'Pizza', from: '2026-01-01', to: '2026-12-31' };
  await checkHeading(page, together, 'Agathe');
  await tab(page, 'Stats');
  await expect(summary('Me concerne, « Pizza », Cette année')).toBeVisible();
  await checkStats(page, together, 'Agathe', 'Gaspard');
  await choosePerson(page, 'Gaspard', 'Agathe (moi)');
  await checkStats(page, together, 'Agathe', 'Agathe');
  await tab(page, 'Dépenses');
  await checkHeading(page, together, 'Agathe');
});

test('the list heading and the statistics of Gaspard add up the demo group to the cent, a period set from the tab', async ({ page }, info) => {
  await page.clock.setFixedTime(`${TODAY}T12:00:00`);
  await openAs(page, tokenFor(info.project.name, 'stats'), 'Gaspard');
  const sheet = page.getByRole('dialog', { name: 'Filtres' });

  await checkHeading(page, {}, 'Gaspard');
  await tab(page, 'Stats');
  await checkStats(page, {}, 'Gaspard', 'Gaspard');
  await choosePerson(page, 'moi', 'Agathe');
  await checkStats(page, {}, 'Gaspard', 'Agathe');

  // « 30 jours » from the tab: today and the 29 days before, the total first back in the list.
  await page.getByRole('button', { name: 'Filtres' }).click();
  await sheet.getByRole('region', { name: 'Période' }).getByRole('button', { name: '30 jours' }).click();
  await sheet.getByRole('button', { name: /^Voir / }).click();
  const last30 = { from: '2026-10-31', to: TODAY };
  await checkStats(page, last30, 'Gaspard', 'Agathe');
  await tab(page, 'Dépenses');
  await expect(page.getByRole('button', { name: 'Modifier les filtres : 30 jours', exact: true })).toBeVisible();
  await checkHeading(page, last30, 'Gaspard');

  // « Payé par moi » stays Gaspard's while Agathe is shown.
  await page.getByRole('button', { name: 'Retirer les filtres' }).click();
  await page.getByRole('button', { name: 'Payé par moi' }).click();
  await checkHeading(page, { paidByMe: true }, 'Gaspard');
  await tab(page, 'Stats');
  await checkStats(page, { paidByMe: true }, 'Gaspard', 'Agathe');
  await choosePerson(page, 'Agathe', 'Gaspard (moi)');
  await checkStats(page, { paidByMe: true }, 'Gaspard', 'Gaspard');
});
