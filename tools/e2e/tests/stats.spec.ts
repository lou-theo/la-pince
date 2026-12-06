import { convertTricount } from '@la-pince/core';
import { expect, type Page, test } from '@playwright/test';

import { demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { heading, type ReferenceFilter, type ReferenceHeading, stats } from '../src/reference.ts';
import { appUrl, cents, openAs } from './app.ts';

// The corpus ends on 25 November 2026: a fixed clock keeps « 30 jours » and « Cette année » on its last weeks.
const TODAY = '2026-11-29';

// A count or an amount as the app writes it, thousands apart by a space of any width (« 1 022 », « 1 022,89 € »): read only when its whole text has this form, so that a
// changed text fails rather than giving the same digits.
const NUMBER = String.raw`\d{1,3}(?:\s\d{3})*`;
const AMOUNT = String.raw`${NUMBER},\d{2}\s€`;

/** The parts of `text` that `pattern`, anchored at both ends, captures; throws on another text, which `toPass` retries. */
function parts(pattern: string, text: string): string[] {
  const match = new RegExp(`^${pattern}$`).exec(text);
  if (match === null) {
    throw new Error(`« ${text} » is not of the form ${pattern}`);
  }
  // A group that did not take part is undefined at run time, whatever its type says.
  return match.slice(1).map((part: string | undefined) => part ?? '');
}
const amount = (text: string, pattern = `(${AMOUNT})`) => cents(parts(pattern, text)[0] ?? '');
const number = (text: string, pattern = `(${NUMBER})`) => Number((parts(pattern, text)[0] ?? '').replace(/\D/g, ''));
/** « 16 % » as 16, « moins de 1 % » as `under1`, `after` following the sign. */
function percent(text: string, after = ''): number | 'under1' {
  if (text.startsWith('moins de 1')) {
    parts(String.raw`moins de 1\s%${after}`, text);
    return 'under1';
  }
  return number(text, String.raw`(\d+)\s%${after}`);
}

const DETAILS: Readonly<Record<string, string>> = {
  'Ma part': `(${AMOUNT}) au total`,
  "J'ai payé": `dont (${AMOUNT}) pour les autres`,
  Total: `ma part (${AMOUNT})`,
};

/**
 * The heading of the list read back in one snapshot: my balance from the name of its line (« Je dois 99,10 € au groupe, voir les soldes »), or the
 * figures of a filtered list, the large amount, the count of expenses and the detail the label calls for, in cents.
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
    if (read.balance === 'Je suis à jour avec tout le monde, voir les soldes') {
      return { kind: 'balance', balance: 0 };
    }
    const [owe = '', ahead = ''] = parts(`Je (?:dois (${AMOUNT}) au groupe|suis en positif de (${AMOUNT})), voir les soldes`, read.balance);
    return { kind: 'balance', balance: owe === '' ? cents(ahead) : -cents(owe) };
  }
  if (read.figures === undefined) {
    return undefined;
  }
  const [label = '', large = '', count = '', detail = ''] = read.figures;
  const details = DETAILS[label.replace(/, hors supprimées$/, '')] ?? 'no detail';
  return { label, amount: amount(large), count: number(count, `(${NUMBER}) dépenses?`), detail: amount(detail, details) };
}

/**
 * The statistics tab read back in one snapshot, separate reads of the screen possibly mixing two renders while `toPass` retries: the key
 * figures and their labels, the hidden table of each block, the title and the line under it of the partners and of the sizes; amounts in cents.
 */
async function readStats(page: Page) {
  const read = await page.evaluate(() => {
    const main = document.querySelector('main');
    const text = (element: Element | null | undefined) => element?.textContent ?? '';
    const key = main?.querySelectorAll('section[aria-label="Chiffres clés"] :is(dt, dd)') ?? [];
    return {
      key: [...key].map(text),
      tables: [...(main?.querySelectorAll('table') ?? [])].map((table) => ({
        caption: text(table.caption),
        rows: [...(table.tBodies[0]?.rows ?? [])].map((row) => [...row.cells].map(text)),
      })),
      notes: [...(main?.querySelectorAll('section') ?? [])].map((section) => ({
        title: text(section.querySelector('h2')),
        note: section.querySelector(':scope > p')?.textContent ?? undefined,
      })),
    };
  });
  const [spentLabel = '', total = '', span = '', shareLabel = '', share = '', sharePercent = '', paidLabel = '', paid = '', paidCount = ''] =
    read.key;
  const rows = (caption: string) => read.tables.find((table) => table.caption === caption)?.rows ?? [];
  const partners = read.notes.find((section) => section.title.startsWith('Avec qui '));
  const sizesNote = read.notes.find((section) => section.title === 'La taille des dépenses')?.note ?? '';
  const [median = '', mean = ''] = parts(`La dépense du milieu fait (${AMOUNT}), la moyenne (${AMOUNT})\\.`, sizesNote);
  return {
    labels: [spentLabel, shareLabel, paidLabel],
    figures: {
      total: amount(total),
      count: number(span, `(${NUMBER}) dépenses? .*`),
      share: amount(share),
      percent: percent(sharePercent, ' du total'),
      paid: amount(paid),
      paidCount: number(paidCount, `(${NUMBER}) dépenses?`),
    },
    span,
    months: rows('Mois par mois').map(([month = '', spent = '', part = '']) => [month, amount(spent), amount(part)]),
    members: rows('Qui a payé, pour quelle part').map(([name = '', paidBy = '', part = '']) => [name, amount(paidBy), amount(part)]),
    partnersTitle: partners?.title,
    partnersNote: partners?.note,
    partners: rows(partners?.title ?? '').map(([name = '', common = '', paidFor = '', paidBy = '']) => [
      name,
      number(common, String.raw`(\d+)`),
      amount(paidFor),
      amount(paidBy),
    ]),
    sizes: rows('La taille des dépenses').map(([, expenses = '', part = '']) => [number(expenses, String.raw`(\d+)`), percent(part)]),
    median: cents(median),
    mean: cents(mean),
  };
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/** `2026-09-14` as « 14 septembre 2026 », or without its year. */
const longDay = (day: string, withYear = true) =>
  `${String(Number(day.slice(8, 10)))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ''}${withYear ? ` ${day.slice(0, 4)}` : ''}`;

/**
 * What the tab should show of `person` while `me` has set `filter`: the figures of the reference, and the texts that name them, in the first person
 * for me and the third for another (docs/decisions/statistiques.md, point 16).
 */
function expectedStats(filter: ReferenceFilter, me: string, person: string) {
  const { span: days, involved, ...figures } = stats(filter, me, person, TODAY);
  const isMe = person === me;
  const expenses = (count: number) => `${String(count)} dépense${count > 1 ? 's' : ''}`;
  const span =
    days.to === undefined
      ? `${expenses(figures.figures.count)} depuis le ${longDay(days.from)}`
      : days.to === days.from
        ? `${expenses(figures.figures.count)} le ${longDay(days.from)}`
        : `${expenses(figures.figures.count)} du ${longDay(days.from, days.from.slice(0, 4) !== days.to.slice(0, 4))} au ${longDay(days.to)}`;
  const mine = isMe ? 'mes' : 'ses';
  const partnersNote =
    figures.partners.length === 0
      ? 'Aucune dépense partagée dans ces filtres.'
      : involved === 0
        ? undefined
        : `Nombre de dépenses en commun, sur ${involved === 1 ? `${isMe ? 'ma' : 'sa'} seule dépense` : `${mine} ${String(involved)}`}. Hors remboursements.`;
  return {
    labels: ['Dépensé par le groupe', isMe ? 'Ma part' : 'Sa part', isMe ? "J'ai payé" : `${person} a payé`],
    ...figures,
    span,
    partnersTitle: isMe ? 'Avec qui je partage le plus' : `Avec qui ${person} partage le plus`,
    partnersNote,
  };
}

/** Every figure and text of the tab equal to the reference, waited for since a change of filter or person renders again. */
async function checkStats(page: Page, filter: ReferenceFilter, me: string, person: string): Promise<void> {
  const expected = expectedStats(filter, me, person);
  // Not an empty table checked against an empty reference.
  expect(expected.figures.count).toBeGreaterThan(0);
  // `toPass` rather than `expect.poll`, which stops on a read that throws: a render on its way may not have the form of the texts yet.
  await expect(async () => {
    expect(await readStats(page)).toStrictEqual(expected);
  }).toPass({ timeout: 10_000 });
}

async function checkHeading(page: Page, filter: ReferenceFilter, me: string): Promise<void> {
  await expect(async () => {
    expect(await readHeading(page)).toStrictEqual(heading(filter, me));
  }).toPass({ timeout: 10_000 });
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
  await checkStats(page, {}, 'Agathe', 'Agathe');
  await expect(page.getByText('250 dépenses depuis le 25 novembre 2025', { exact: true })).toBeVisible();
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
  await checkStats(page, days, 'Agathe', 'Agathe');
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
  // A member with a share under 1 % of the total, in a single expense.
  await choosePerson(page, 'Agathe', 'Philibert');
  await checkStats(page, {}, 'Gaspard', 'Philibert');
  await choosePerson(page, 'Philibert', 'Agathe');

  // « 30 jours » from the tab: today and the 29 days before, the total first back in the list.
  await page.getByRole('button', { name: 'Filtres' }).click();
  await sheet.getByRole('region', { name: 'Période' }).getByRole('button', { name: '30 jours' }).click();
  await sheet.getByRole('button', { name: /^Voir / }).click();
  const last30 = { from: '2026-10-31', to: TODAY };
  await checkStats(page, last30, 'Gaspard', 'Agathe');
  // A member without any expense in these days: zeros, a row kept among who paid, and no partner.
  await choosePerson(page, 'Agathe', 'Mélusine');
  await checkStats(page, last30, 'Gaspard', 'Mélusine');
  await choosePerson(page, 'Mélusine', 'Agathe');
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

/** Sends revisions to a group through the API, as a phone does; one the server does not write fails. */
async function send(token: string, operations: readonly object[]): Promise<void> {
  const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations }) });
  const { results } = (await response.json()) as { results: { status: string }[] };
  expect(results.map((result) => result.status)).toStrictEqual(operations.map(() => 'written'));
}

test('deleted expenses shown in the list leave the heading and the statistics of the demo group as they are, to the cent', async ({ page }, info) => {
  await page.clock.setFixedTime(`${TODAY}T12:00:00`);
  const token = tokenFor(info.project.name, 'deleted-list');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id ?? '';
  // Added then deleted, so that the live expenses stay the corpus: a raclette on Agathe that Basile deleted, a bill on her the import deleted.
  const raclette = { id: crypto.randomUUID(), title: 'Raclette effacée', date: '2026-11-20' };
  const bill = { id: crypto.randomUUID(), title: 'Facture effacée', date: '2026-11-19' };
  const entry = { version: 1, kind: 'expense', payer: idOf('Basile'), lines: [{ member: idOf('Agathe'), amount: 4_200 }] };
  await send(token, [
    { ...raclette, revisionId: crypto.randomUUID(), author: idOf('Basile'), entry },
    { ...raclette, revisionId: crypto.randomUUID(), author: idOf('Basile'), recordedAt: '2026-11-21T09:00:00Z', deleted: true },
    { ...bill, revisionId: crypto.randomUUID(), entry },
    { ...bill, revisionId: crypto.randomUUID(), deleted: true },
  ]);
  await openAs(page, token, 'Agathe');
  const sheet = page.getByRole('dialog', { name: 'Filtres' });
  const setting = (name: 'Cachées' | 'Avec' | 'Seules') =>
    sheet.getByRole('group', { name: 'Supprimées' }).getByRole('button', { name, exact: true });
  const deletedLine = page.getByRole('link', { name: /^Raclette effacée/ });

  // « Avec »: the raclette struck among the others, the bill of the import never; the total of the live expenses, named as leaving it out.
  await page.getByRole('button', { name: 'Filtres' }).click();
  await setting('Avec').click();
  await expect(deletedLine).toBeVisible();
  await expect(deletedLine).toContainText('Supprimée par Basile');
  await expect(page.getByRole('link', { name: /^Facture effacée/ })).toHaveCount(0);
  await sheet.getByRole('button', { name: /^Voir / }).click();
  await checkHeading(page, { deletedShown: true }, 'Agathe');
  await expect(page.getByRole('button', { name: 'Modifier les filtres : Avec les supprimées', exact: true })).toBeVisible();

  // The statistics ignore the setting, which they do not show: the whole group, as without it.
  await tab(page, 'Stats');
  await expect(page.getByRole('button', { name: 'Filtres', exact: true })).toBeVisible();
  await checkStats(page, {}, 'Agathe', 'Agathe');

  // Back on the list, the setting kept; « Seules », then « Cachées » again.
  await tab(page, 'Dépenses');
  await expect(deletedLine).toBeVisible();
  await page.getByRole('button', { name: 'Modifier les filtres : Avec les supprimées', exact: true }).click();
  await setting('Seules').click();
  // The raclette alone: no live expense, no figure.
  await expect(page.locator('main a[href*="/operations/"]')).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Chiffres de la liste' })).toHaveCount(0);
  await setting('Cachées').click();
  await expect(deletedLine).toHaveCount(0);
  await sheet.getByRole('button', { name: /^Voir / }).click();
  await checkHeading(page, {}, 'Agathe');
});
