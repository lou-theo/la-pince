import type { Effect, MemberId, RevisionTags, Tag, TagId, TagTypeId } from '@la-pince/core';

import { DEFAULT_PERIOD, monthName, type Period, periodBounds } from './dates.ts';
import { myShare } from './group.ts';
import { byName } from './tags.ts';

/** An operation as the statistics read it: its day, `YYYY-MM-DD`, and its effect. */
interface Dated {
  readonly date: string;
  readonly effect: Effect;
}

/** The days the statistics say they cover, under the total: from a day to another, or since a day when the end is open. */
export interface StatsSpan {
  readonly from: string;
  readonly to?: string;
}

/**
 * Days covered by `operations`, those the filters keep: the bounds of the period where it has them, the first expense kept otherwise, or under
 * « 12 mois », not chosen, when it comes later, so that a young group sees no empty months; an end past `today` stops on it, or on the last expense
 * kept past it. None without an expense.
 */
export function statsSpan(operations: readonly Dated[], period: Period, today: string): StatsSpan | undefined {
  const days = operations.filter(({ effect }) => effect.countsAsSpending).map(({ date }) => date);
  if (days.length === 0) {
    return undefined;
  }
  // ISO days compare as strings.
  const first = days.reduce((earliest, day) => (day < earliest ? day : earliest));
  const last = days.reduce((latest, day) => (day > latest ? day : latest));
  const bounds = periodBounds(period, today);
  const from = bounds.from === undefined || (period.kind === DEFAULT_PERIOD.kind && first > bounds.from) ? first : bounds.from;
  const { to } = bounds;
  if (to === undefined) {
    return { from };
  }
  if (to <= today) {
    return { from, to };
  }
  return { from, to: last > today ? last : today };
}

/** What a month adds up to, in whole cents: the expenses of the group, what was paid of them, and the share of a member in them. */
export interface MonthFigures {
  /** `YYYY-MM`. */
  readonly month: string;
  readonly total: number;
  /** Below zero when discounts outweigh the member's shares, above the total when they outweigh other members'. */
  readonly share: number;
}

/** The part of a month's bar that is the member's share: from 0 to the whole bar, a share outside them having no bar of its own. */
export function chartShare(month: MonthFigures): number {
  return Math.min(Math.max(month.share, 0), month.total);
}

/**
 * The expenses of `operations` month by month, with the share of `member`: every month of `span`, the end of an open one being the last expense,
 * those without an expense at zero; an expense outside `span` widens it, so that the months always add up to the figures.
 */
export function monthlySpending(operations: readonly Dated[], member: MemberId, span: StatsSpan): MonthFigures[] {
  let first = span.from.slice(0, 7);
  let last = (span.to ?? span.from).slice(0, 7);
  const byMonth = new Map<string, { total: number; share: number }>();
  for (const { date, effect } of operations) {
    if (!effect.countsAsSpending) {
      continue;
    }
    const month = date.slice(0, 7);
    first = month < first ? month : first;
    last = month > last ? month : last;
    const sum = byMonth.get(month) ?? { total: 0, share: 0 };
    byMonth.set(month, { total: sum.total + effect.total, share: sum.share + myShare(effect, member) });
  }
  const months: MonthFigures[] = [];
  for (let month = first; month <= last; month = nextMonth(month)) {
    months.push({ month, ...(byMonth.get(month) ?? { total: 0, share: 0 }) });
  }
  return months;
}

function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5, 7));
  return number === 12 ? `${String(year + 1).padStart(4, '0')}-01` : `${month.slice(0, 4)}-${String(number + 1).padStart(2, '0')}`;
}

/**
 * A share of a total in whole percents, half a percent up, computed in integers; `under1` for a share above zero that would read « 0 % », so that a
 * member who has a share never shows none; held from 0 to 100, as the bar of a month, when discounts take a share below zero or past the total.
 */
export function sharePercent(share: number, total: number): number | 'under1' {
  if (share <= 0 || total <= 0) {
    return 0;
  }
  if (share >= total) {
    return 100;
  }
  const numerator = share * 200 + total;
  const denominator = total * 2;
  const percent = (numerator - (numerator % denominator)) / denominator;
  return percent === 0 ? 'under1' : percent;
}

/** Lines of the scale of a chart whose highest bar is `peak` cents: zero, then a step of 1, 2 or 5 times a power of ten euros, three lines at most. */
export function chartTicks(peak: number): number[] {
  // 1 €, 2 €, 5 €, 10 €, 20 €…
  let step = 100;
  for (let factor = 0; step * 3 < peak; factor = (factor + 1) % 3) {
    step = factor === 1 ? (step * 5) / 2 : step * 2;
  }
  const ticks = [0];
  while (ticks.length * step <= peak) {
    ticks.push(ticks.length * step);
  }
  return ticks;
}

// Steps between the lowest and the highest line of a chart of balances, at most.
const SIGNED_STEPS = 8;

/**
 * Lines of the scale of a chart of balances from `lowest` to `highest` cents: zero always among them, a step of 1, 2 or 5 times a power of ten
 * euros, the smallest that keeps eight steps at most, the ends rounded out to it; one step on each side of zero when every balance is zero.
 */
export function signedTicks(lowest: number, highest: number): number[] {
  // Zero among the lines: the steps are counted from it.
  const bottom = Math.min(lowest, 0);
  const top = Math.max(highest, 0);
  let step = 100;
  for (let factor = 0; Math.ceil(top / step) - Math.floor(bottom / step) > SIGNED_STEPS; factor = (factor + 1) % 3) {
    step = factor === 1 ? (step * 5) / 2 : step * 2;
  }
  const first = Math.floor(bottom / step);
  const last = Math.ceil(top / step);
  const [low, high] = first === last ? [-1, 1] : [first, last];
  return Array.from({ length: high - low + 1 }, (_, index) => (low + index) * step);
}

/** What a chart writes under the bar of a month: its letter, or its short name for six months or fewer; and its year, under the first and each January. */
export interface MonthLabel {
  readonly text: string;
  readonly year?: string;
}

/**
 * Labels of the months of a chart, in order; the years under the first month and each January, none when every month is in the year of `today`.
 */
export function monthLabels(months: readonly string[], today: string): MonthLabel[] {
  const length = months.length <= 6 ? 'short' : 'letter';
  const years = months.some((month) => month.slice(0, 4) !== today.slice(0, 4));
  return months.map((month, index) => {
    const text = monthName(month, length);
    return years && (index === 0 || month.endsWith('-01')) ? { text, year: month.slice(0, 4) } : { text };
  });
}

/** What a member paid of the expenses and their share of them, in whole cents. */
export interface MemberSpending {
  readonly member: MemberId;
  readonly paid: number;
  readonly share: number;
}

/** Another member beside the person shown. */
export interface Partner {
  readonly member: MemberId;
  /** Expenses both have a share of. */
  readonly common: number;
  /** In whole cents, what the person shown advanced for this member, and what this member advanced for the person shown (`advances`). */
  readonly paidFor: number;
  readonly paidBy: number;
}

/** Lower bounds of the sizes of the expenses after the first, in cents: under 10 €, 10 to 25, 25 to 50, 50 to 100, 100 € and more. */
export const SIZE_BOUNDS = [1_000, 2_500, 5_000, 10_000] as const;

/** The figures of the blocks under the months, over the expenses of `operations`, for the person shown. */
export interface BlockFigures {
  /** Every member who paid or has a share, and the person shown even without: by what they paid, then their share, then the group's order. */
  readonly members: readonly MemberSpending[];
  /** Expenses the person shown has a share of, below zero included. */
  readonly involved: number;
  /** The others with an expense in common or an amount between them: by expenses in common, then the sum of both amounts, then the group's order. */
  readonly partners: readonly Partner[];
  /** Expenses per size, a lower bound in a size and the upper one out of it: one count more than `SIZE_BOUNDS`. */
  readonly sizes: readonly number[];
  /** Totals of the expenses, in whole cents: the middle one (the mean of the two in the middle for an even count) and the mean, half a cent up. */
  readonly median: number;
  readonly mean: number;
}

interface Advance {
  readonly from: MemberId;
  readonly to: MemberId;
  readonly amount: number;
}

/**
 * `amount` shared out between `items` in proportion to their weight, whole units by largest remainder, in BigInt so that no product passes the
 * safe integers; equal remainders go first to the item at `first`, then to the next ones in turn. Zero for each item when the weights add up to zero.
 */
function largestRemainder<T>(amount: number, items: readonly T[], weightOf: (item: T) => number, first = 0): { item: T; share: number }[] {
  const total = BigInt(items.reduce((sum, item) => sum + weightOf(item), 0));
  if (total === 0n) {
    return items.map((item) => ({ item, share: 0 }));
  }
  const parts = items.map((item, index) => {
    const exact = BigInt(amount) * BigInt(weightOf(item));
    const floor = exact / total;
    return { index, item, floor: Number(floor), remainder: exact - floor * total, turn: (index - first + items.length) % items.length };
  });
  const extra = new Set(
    parts
      .toSorted((a, b) => (a.remainder === b.remainder ? a.turn - b.turn : a.remainder > b.remainder ? -1 : 1))
      .slice(0, amount - parts.reduce((sum, part) => sum + part.floor, 0))
      .map((part) => part.index),
  );
  return parts.map(({ index, item, floor }) => ({ item, share: floor + (extra.has(index) ? 1 : 0) }));
}

/**
 * Who advanced what for whom in an expense: each member who paid more than their share (a lender) advanced the difference to those who paid less
 * than theirs (the debtors). Lender after lender, each shares out what they lent in proportion to what each debtor still lacks (`largestRemainder`,
 * ties starting one debtor further at each lender), so that what a lender advanced adds up to the cent, as what a debtor received, the last lender
 * settling what is left. With a single payer, they advanced each other member's share.
 */
export function advances(effect: Effect): Advance[] {
  const net = new Map<MemberId, number>();
  for (const { member, amount } of effect.payments) {
    net.set(member, (net.get(member) ?? 0) + amount);
  }
  for (const { member, amount } of effect.shares) {
    net.set(member, (net.get(member) ?? 0) - amount);
  }
  const lenders = [...net].filter(([, amount]) => amount > 0);
  const debtors = [...net].filter(([, amount]) => amount < 0).map(([member, amount]) => ({ member, lacks: -amount }));
  return lenders.flatMap(([from, lent], lender) => {
    // What a lender lent never passes what is still lacking, all lenders together lending what all debtors lack: no debtor gets more than they lack.
    const given = largestRemainder(lent, debtors, (debtor) => debtor.lacks, lender % debtors.length);
    return given.flatMap(({ item: debtor, share }) => {
      debtor.lacks -= share;
      return share === 0 ? [] : [{ from, to: debtor.member, amount: share }];
    });
  });
}

/** The figures of the blocks in a single pass over `operations`, for `person`; `order` is the group's order of its members, a member out of it last. */
export function blockFigures(operations: readonly { readonly effect: Effect }[], person: MemberId, order: readonly MemberId[]): BlockFigures {
  const spending = new Map<MemberId, { paid: number; share: number }>([[person, { paid: 0, share: 0 }]]);
  const partners = new Map<MemberId, { common: number; paidFor: number; paidBy: number }>();
  const spendingOf = (member: MemberId) => entry(spending, member, () => ({ paid: 0, share: 0 }));
  const partnerOf = (member: MemberId) => entry(partners, member, () => ({ common: 0, paidFor: 0, paidBy: 0 }));
  const totals: number[] = [];
  let involved = 0;
  for (const { effect } of operations) {
    if (!effect.countsAsSpending) {
      continue;
    }
    totals.push(effect.total);
    for (const { member, amount } of effect.payments) {
      spendingOf(member).paid += amount;
    }
    for (const { member, amount } of effect.shares) {
      spendingOf(member).share += amount;
    }
    if (myShare(effect, person) !== 0) {
      involved += 1;
      for (const { member } of effect.shares) {
        if (member !== person) {
          partnerOf(member).common += 1;
        }
      }
    }
    for (const { from, to, amount } of advances(effect)) {
      if (from === person) {
        partnerOf(to).paidFor += amount;
      } else if (to === person) {
        partnerOf(from).paidBy += amount;
      }
    }
  }
  const place = (member: MemberId) => {
    const index = order.indexOf(member);
    return index === -1 ? order.length : index;
  };
  // An effect's payments, shares and advances are never zero: a member only gets an entry with something to show.
  return {
    members: [...spending]
      .map(([member, figures]) => ({ member, ...figures }))
      .toSorted((a, b) => (a.paid !== b.paid ? b.paid - a.paid : a.share !== b.share ? b.share - a.share : place(a.member) - place(b.member))),
    involved,
    partners: [...partners]
      .map(([member, figures]) => ({ member, ...figures }))
      .toSorted((a, b) => {
        const between = (partner: Partner) => partner.paidFor + partner.paidBy;
        return a.common !== b.common ? b.common - a.common : between(a) !== between(b) ? between(b) - between(a) : place(a.member) - place(b.member);
      }),
    sizes: [0, ...SIZE_BOUNDS].map((_, size) => totals.filter((total) => SIZE_BOUNDS.filter((bound) => total >= bound).length === size).length),
    ...middleAndMean(totals),
  };
}

function entry<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const found = map.get(key);
  if (found !== undefined) {
    return found;
  }
  const created = create();
  map.set(key, created);
  return created;
}

/** The middle total (the mean of the two in the middle for an even count) and the mean, half a cent up; zero without a total. */
function middleAndMean(totals: readonly number[]): { median: number; mean: number } {
  const sorted = totals.toSorted((a, b) => a - b);
  const [low = 0, high = low] = sorted.slice((sorted.length - 1) >> 1, (sorted.length >> 1) + 1);
  const sum = sorted.reduce((all, total) => all + total, 0);
  return {
    median: Math.trunc((low + high + 1) / 2),
    mean: sorted.length === 0 ? 0 : Math.trunc((2 * sum + sorted.length) / (2 * sorted.length)),
  };
}

/**
 * Whole percents of `counts` that add up to 100, by largest remainder (ties to the first), `under1` for a count above zero that would read « 0 % »;
 * zeros without a count.
 */
export function countPercents(counts: readonly number[]): (number | 'under1')[] {
  return largestRemainder(100, counts, (count) => count).map(({ item: count, share }) => (share === 0 && count > 0 ? 'under1' : share));
}

/** Rows of a list cut to `limit`, the row of the person shown kept in sight: in place of the last one when it comes further. */
export function firstRows<T>(rows: readonly T[], limit: number, isPerson: (row: T) => boolean): T[] {
  const first = rows.slice(0, limit);
  if (rows.length <= limit || first.some(isPerson)) {
    return first;
  }
  const person = rows.find(isPerson);
  return person === undefined ? first : [...first.slice(0, limit - 1), person];
}

/** What expenses add up to, in whole cents, and how many they are. */
export interface Spent {
  readonly total: number;
  readonly count: number;
}

/** The expenses carrying a tag. */
export interface TagRow extends Spent {
  readonly tag: Tag;
}

/**
 * The expenses split by the tags of a type (decision `docs/decisions/etiquettes.md`, point 16), in amounts of the group, never a member's share: a
 * tag per type and per expense makes the rows and `without` add up to the total of the key figures, to the cent.
 */
export interface TagSpending extends Spent {
  /** The tags carried, by amount, then count, then name. */
  readonly rows: readonly TagRow[];
  /** « Sans <type> »: the expenses without a tag of the type. */
  readonly without: Spent;
}

/** The expenses of `operations` by their tag of `type` among `tags`, archived ones included; reimbursements and incomes left out, as everywhere in the tab. */
export function tagSpending(
  operations: readonly { readonly effect: Effect; readonly tags: RevisionTags }[],
  type: TagTypeId,
  tags: readonly Tag[],
): TagSpending {
  const named = new Map(byName(tags.filter((tag) => tag.type === type)).map((tag, place) => [tag.id, { tag, place }]));
  const sums = new Map<TagId, { tag: Tag; place: number; total: number; count: number }>();
  const without = { total: 0, count: 0 };
  for (const { effect, tags: carried } of operations) {
    if (!effect.countsAsSpending) {
      continue;
    }
    // Own fields only: on an expense without the type, a type whose id is `constructor` would read the prototype's.
    const id = Object.hasOwn(carried, type) ? carried[type] : undefined;
    const tag = id === undefined ? undefined : named.get(id);
    const sum = tag === undefined ? without : entry(sums, tag.tag.id, () => ({ ...tag, total: 0, count: 0 }));
    sum.total += effect.total;
    sum.count += 1;
  }
  const rows = [...sums.values()]
    .toSorted((a, b) => (a.total !== b.total ? b.total - a.total : a.count !== b.count ? b.count - a.count : a.place - b.place))
    .map(({ tag, total, count }) => ({ tag, total, count }));
  return {
    total: rows.reduce((all, row) => all + row.total, without.total),
    count: rows.reduce((all, row) => all + row.count, without.count),
    rows,
    without,
  };
}
