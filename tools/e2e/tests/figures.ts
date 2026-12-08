import type { Page } from '@playwright/test';

import type { ReferenceHeading } from '../src/reference.ts';
import { cents } from './app.ts';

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
export async function readHeading(page: Page): Promise<ReferenceHeading | undefined> {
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

/** What `readStats` reads of the statistics tab, amounts in cents. */
export interface StatsRead {
  readonly labels: readonly string[];
  readonly figures: {
    readonly total: number;
    readonly count: number;
    readonly share: number;
    readonly percent: number | 'under1';
    readonly paid: number;
    readonly paidCount: number;
  };
  readonly span: string;
  readonly months: readonly (readonly (string | number)[])[];
  readonly members: readonly (readonly (string | number)[])[];
  readonly partnersTitle: string | undefined;
  readonly partnersNote: string | undefined;
  readonly partners: readonly (readonly (string | number)[])[];
  readonly sizes: readonly (readonly (number | 'under1')[])[];
  readonly median: number;
  readonly mean: number;
}

/**
 * The statistics tab read back in one snapshot, separate reads of the screen possibly mixing two renders while `toPass` retries: the key
 * figures and their labels, the hidden table of each block, the title and the line under it of the partners and of the sizes; amounts in cents.
 */
export async function readStats(page: Page): Promise<StatsRead> {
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

/** Rows of the hidden table of the block « Par étiquette » for `type`: name, number of expenses, amount in cents, percent. */
export async function readTags(page: Page, type: string): Promise<(readonly [string, number, number, number | 'under1'])[]> {
  const rows = await page.evaluate((caption) => {
    const table = [...document.querySelectorAll<HTMLTableElement>('main table')].find((each) => each.caption?.textContent === caption);
    return table === undefined
      ? undefined
      : [...(table.tBodies[0]?.rows ?? [])].map((row) => [...row.cells].map((cell) => cell.textContent.replace(/\s/g, ' ')));
  }, `Par étiquette, ${type}`);
  if (rows === undefined) {
    throw new Error(`no block « Par étiquette » for ${type}`);
  }
  return rows.map(([name = '', count = '', spent = '', part = '']) => [
    name,
    Number(count),
    cents(spent),
    part.startsWith('moins de 1') ? 'under1' : Number(part.replace(/\D/g, '')),
  ]);
}
