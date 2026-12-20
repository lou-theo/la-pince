import { type Balance, balancesOn, type BalanceStep, type MemberId } from '@la-pince/core';

import { addDays, DEFAULT_PERIOD, monthName, type Period, periodBounds } from './dates.ts';
import { isActive, type ListFilter, withoutDeleted } from './listFilter.ts';
import { monthLabels } from './stats.ts';

/** The days the cards of the balances show, both included, `YYYY-MM-DD`: never past today. */
export interface BalanceAxis {
  readonly from: string;
  readonly to: string;
}

const earlier = (a: string, b: string) => (a < b ? a : b);
const later = (a: string, b: string) => (a > b ? a : b);

/**
 * The days the cards of the balances show under `period`, from the history of the operations that count: until today, or the end of days from the
 * calendar already past; from the first operation under « Tout », and under « 12 mois » when it comes later, so that a young group sees no empty
 * months, never after today, where an operation dated ahead is read. None for a group without an operation that counts, or days that start ahead.
 */
export function balanceAxis(period: Period, today: string, history: readonly BalanceStep[]): BalanceAxis | undefined {
  const first = history[0]?.day;
  if (first === undefined) {
    return undefined;
  }
  const { from: start, to: end } = periodBounds(period, today);
  const to = end === undefined || end > today ? today : end;
  const from =
    period.kind === 'all' || period.kind === DEFAULT_PERIOD.kind ? earlier(start === undefined ? first : later(start, first), today) : start;
  return from === undefined || from > to ? undefined : { from, to };
}

const NO_BALANCES: ReadonlyMap<MemberId, Balance> = new Map();

/**
 * The balances a card shows on `day`: from today on, those after the last operation, dated ahead included, so that today's equal the screen of the
 * balances; on a day before, those at its end, strictly.
 */
export function shownBalances(history: readonly BalanceStep[], day: string, today: string): ReadonlyMap<MemberId, Balance> {
  return day < today ? balancesOn(history, day) : (history.at(-1)?.balances ?? NO_BALANCES);
}

/** The days where a curve of the balances turns: the first of `axis`, each day of an operation within it, and its last. */
export function curveDays(history: readonly BalanceStep[], { from, to }: BalanceAxis): string[] {
  if (from === to) {
    return [from];
  }
  return [from, ...history.map((step) => step.day).filter((day) => day > from && day < to), to];
}

/**
 * Whether the cards of the balances say that the filters do not change them: only when a filter other than the period is set, the setting of the
 * deleted operations, which no statistic reads, aside.
 */
export function showsBalancesNote(filter: ListFilter): boolean {
  return isActive({ ...withoutDeleted(filter), period: DEFAULT_PERIOD });
}

/** Days from `from` to `day`, counted from midnight UTC. */
export function daysBetween(from: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A mark of the axis of the days of a curve: where its line falls and where its label centers, in days from the first of the axis. */
export interface CurveMark {
  readonly at: number;
  readonly labelAt: number;
  readonly text: string;
  /** Under the label, on the first mark and where the year changes, when some day of the axis is not in today's year. */
  readonly year?: string;
}

// Up to these many days, a mark each Monday; up to these many months, a mark each month; years beyond.
const WEEKS_UNTIL = 62;
const MONTHS_UNTIL = 24;

/**
 * The marks of the axis of the days of a curve: each Monday on about two months or fewer (« 2 nov. », then « 9 », the month again when it changes);
 * each first of a month up to 24 months, its letter centered on the month as « Mois par mois » writes it (`monthLabels`); each first of January beyond.
 */
export function curveMarks({ from, to }: BalanceAxis, today: string): CurveMark[] {
  const span = daysBetween(from, to);
  const days = Array.from({ length: span + 1 }, (_, index) => addDays(from, index));
  if (span <= WEEKS_UNTIL) {
    const years = from.slice(0, 4) !== today.slice(0, 4) || to.slice(0, 4) !== today.slice(0, 4);
    let shown: string | undefined;
    return days.flatMap((day, at) => {
      if (new Date(`${day}T00:00:00Z`).getUTCDay() !== 1) {
        return [];
      }
      const month = day.slice(0, 7);
      const number = String(Number(day.slice(8, 10)));
      const text = month === shown ? number : `${number} ${monthName(month, 'short')}`;
      const year = years && shown?.slice(0, 4) !== day.slice(0, 4) ? day.slice(0, 4) : undefined;
      shown = month;
      return [{ at, labelAt: at, text, ...(year === undefined ? {} : { year }) }];
    });
  }
  const monthIndex = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  const byMonth = monthIndex(to) - monthIndex(from) + 1 <= MONTHS_UNTIL;
  const firsts = days.flatMap((day, at) => (day.endsWith(byMonth ? '-01' : '-01-01') ? [{ day, at }] : []));
  // A label centers between its mark and the next one, or the end of the axis.
  const marks = firsts.map(({ day, at }, index) => ({ at, labelAt: (at + (firsts[index + 1]?.at ?? span)) / 2, text: day.slice(0, 4) }));
  if (!byMonth) {
    return marks;
  }
  const labels = monthLabels(
    firsts.map(({ day }) => day.slice(0, 7)),
    today,
  );
  // As many labels as marks: each takes the text and the year of the label at its place.
  return marks.map((mark, index) => Object.assign(mark, labels[index]));
}
