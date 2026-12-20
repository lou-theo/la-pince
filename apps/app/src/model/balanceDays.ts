import { type Balance, balancesOn, type BalanceStep, type MemberId } from '@la-pince/core';

import { addDays, daysBetween, DEFAULT_PERIOD, monthName, type Period, periodBounds } from './dates.ts';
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
 * The days the cards of the balances show under `period`, from the history of the operations that count. They end today, or on the last of days
 * from the calendar already past. They start with the period, but on the first operation under « Tout », and under « 12 mois » when it comes later,
 * so that a young group sees no empty months; never after today, which reads an operation dated ahead. None for a group without an operation that
 * counts, or for days that start ahead.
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
const HALF_YEAR = 182;

/**
 * The marks of the axis of the days of a curve: each Monday on about two months or fewer (« 2 nov. », then « 9 », the month again when it changes);
 * each first of a month up to 24 months, its letter centered on the month as « Mois par mois » writes it (`monthLabels`); each first of January beyond.
 */
export function curveMarks({ from, to }: BalanceAxis, today: string): CurveMark[] {
  const span = daysBetween(from, to);
  if (span <= WEEKS_UNTIL) {
    const days = Array.from({ length: span + 1 }, (_, index) => addDays(from, index));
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
  // Month by month (or year by year), never day by day: a date typed centuries back would otherwise build a day for each of them.
  const step = byMonth ? 1 : 12;
  const firsts: { day: string; at: number }[] = [];
  // Months counted from January of year 0: the first mark is the first of a month (of a January) on `from` or after it.
  const year = Number(from.slice(0, 4));
  const start = byMonth ? year * 12 + Number(from.slice(5, 7)) - (from.endsWith('-01') ? 1 : 0) : (year + (from.endsWith('-01-01') ? 0 : 1)) * 12;
  for (let index = start; ; index += step) {
    const day = `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}-01`;
    if (day > to) {
      break;
    }
    firsts.push({ day, at: daysBetween(from, day) });
  }
  // A label centers between its mark and the next one, or the end of the axis.
  const marks = firsts.map(({ day, at }, index) => ({ at, labelAt: (at + (firsts[index + 1]?.at ?? span)) / 2, text: day.slice(0, 4) }));
  if (!byMonth) {
    // The first year, cut, keeps its label when at least half of it shows, so that the axis says when the curve starts.
    // Beyond 24 months, a first of January always shows: the first mark is that of the January after `from`.
    const lead = from.endsWith('-01-01') ? 0 : daysBetween(from, `${String(year + 1).padStart(4, '0')}-01-01`);
    return lead >= HALF_YEAR ? [{ at: 0, labelAt: lead / 2, text: from.slice(0, 4) }, ...marks] : marks;
  }
  const labels = monthLabels(
    firsts.map(({ day }) => day.slice(0, 7)),
    today,
  );
  // As many labels as marks: each takes the text and the year of the label at its place.
  return marks.map((mark, index) => ({ ...mark, ...labels[index] }));
}
