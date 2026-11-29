import type { Effect, MemberId } from '@la-pince/core';

import { monthName, type Period, periodBounds } from './dates.ts';
import { myShare } from './group.ts';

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
 * Days covered by `operations`, those the filters keep: the bounds of the period where it has them, the first expense kept otherwise; an end past
 * `today` stops on it, or on the last expense kept past it. None without an expense.
 */
export function statsSpan(operations: readonly Dated[], period: Period, today: string): StatsSpan | undefined {
  const days = operations.filter(({ effect }) => effect.countsAsSpending).map(({ date }) => date);
  if (days.length === 0) {
    return undefined;
  }
  // ISO days compare as strings.
  const first = days.reduce((earliest, day) => (day < earliest ? day : earliest));
  const last = days.reduce((latest, day) => (day > latest ? day : latest));
  const { from = first, to } = periodBounds(period, today);
  if (to === undefined) {
    return { from };
  }
  if (to <= today) {
    return { from, to };
  }
  return { from, to: last > today ? last : today };
}

/** What a month adds up to, in whole cents: the expenses of the group, and the share of a member in them. */
export interface MonthFigures {
  /** `YYYY-MM`. */
  readonly month: string;
  readonly total: number;
  readonly share: number;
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
 * member who has a share never shows none.
 */
export function sharePercent(share: number, total: number): number | 'under1' {
  if (share <= 0 || total <= 0) {
    return 0;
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

/** What a chart writes under the bar of a month: its letter, or its short name for six months or fewer; and its year, under the first and each January. */
export interface MonthLabel {
  readonly text: string;
  readonly year?: string;
}

/**
 * Labels of the months of a chart, in order; the years left out when every month is in the year of `today`, and under a first December followed by
 * a January, whose year would run into the next.
 */
export function monthLabels(months: readonly string[], today: string): MonthLabel[] {
  const length = months.length <= 6 ? 'short' : 'letter';
  const years = months.some((month) => month.slice(0, 4) !== today.slice(0, 4));
  return months.map((month, index) => {
    const text = monthName(month, length);
    const first = index === 0 && !(months[1]?.endsWith('-01') ?? false);
    return years && (first || month.endsWith('-01')) ? { text, year: month.slice(0, 4) } : { text };
  });
}
