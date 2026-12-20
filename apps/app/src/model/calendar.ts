import { DEFAULT_PERIOD, type Period } from './dates.ts';

// Months are `YYYY-MM`, days `YYYY-MM-DD`: both compare as strings.

/** The month of a day, `YYYY-MM`. */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

/** The month `count` months after `month`, before it when negative. */
export function addMonths(month: string, count: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** The days of a month, in weeks that start on Monday: `before` is the number of days of the first week before the 1st. */
export function monthGrid(month: string): { readonly before: number; readonly days: readonly string[] } {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  // Sunday is 0 in JavaScript, the last day of a French week.
  const before = (new Date(Date.UTC(year, index, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  return { before, days: Array.from({ length }, (_, day) => `${month}-${String(day + 1).padStart(2, '0')}`) };
}

const titles = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The title of a month: `Novembre 2026`. */
export function monthTitle(month: string): string {
  const text = titles.format(new Date(`${month}-01T00:00:00Z`));
  return text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1);
}

/** The months the calendar goes through: from that of the group's oldest operation, or of a day already chosen, to the latest one or this month. */
export function calendarMonths(days: readonly string[], today: string): { readonly first: string; readonly last: string } {
  let first = monthOf(today);
  let last = first;
  for (const day of days) {
    const month = monthOf(day);
    first = month < first ? month : first;
    last = month > last ? month : last;
  }
  return { first, last };
}

/** The days picked in the calendar before they are applied, and the bound the next touch sets. */
export interface DaysDraft {
  readonly from?: string;
  readonly to?: string;
  readonly editing: 'from' | 'to';
}

export const NO_DAYS: DaysDraft = { editing: 'from' };

/** The draft a calendar opens on: the days of the period when they come from the calendar, none otherwise. */
export function draftOf(period: Period): DaysDraft {
  if (period.kind !== 'days') {
    return NO_DAYS;
  }
  return period.to === undefined ? { from: period.from, editing: 'from' } : { from: period.from, to: period.to, editing: 'from' };
}

/** The period a draft applies: the days picked, or back to « 12 mois » once cleared. */
export function periodOf(draft: DaysDraft): Period {
  if (draft.from === undefined) {
    return DEFAULT_PERIOD;
  }
  return draft.to === undefined ? { kind: 'days', from: draft.from } : { kind: 'days', from: draft.from, to: draft.to };
}

/**
 * A touch on a day. Setting the first day keeps the last one when it still comes after, then asks for the last; setting the last one takes a day
 * before the first as the new first, so that no range runs backwards, and the same day twice is that day alone.
 */
export function pickDay(draft: DaysDraft, day: string): DaysDraft {
  if (draft.editing === 'to' && draft.from !== undefined && day >= draft.from) {
    return { from: draft.from, to: day, editing: 'from' };
  }
  if (draft.to !== undefined && day <= draft.to) {
    return { from: day, to: draft.to, editing: 'to' };
  }
  return { from: day, editing: 'to' };
}

/** How a day shows in the calendar: a bound, a day between the bounds, or neither. */
export function dayPlace(draft: DaysDraft, day: string): 'bound' | 'between' | 'out' {
  if (day === draft.from || day === draft.to) {
    return 'bound';
  }
  return draft.from !== undefined && draft.to !== undefined && day > draft.from && day < draft.to ? 'between' : 'out';
}
