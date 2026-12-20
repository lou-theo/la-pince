import { m } from '../i18n/paraglide/messages.js';

// Days are formatted in UTC: `YYYY-MM-DD` is read as midnight UTC, and any other zone could show the day before.
const longDays = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const headingDays = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

const midnight = (day: string) => new Date(`${day}T00:00:00Z`);

/** A calendar day (`YYYY-MM-DD`) in full, French style: `jeudi 5 novembre 2026`. */
export function formatDay(day: string): string {
  return longDays.format(midnight(day));
}

/** Heading of a day in the list: `Jeudi 5 novembre`, with the year only when it is not the year of `today` (`YYYY-MM-DD`). */
export function dayHeading(day: string, today: string): string {
  const text = (day.slice(0, 4) === today.slice(0, 4) ? headingDays : longDays).format(midnight(day));
  return text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1);
}

const relativeDays = new Intl.RelativeTimeFormat('fr-FR', { numeric: 'auto' });
const shortDaysOfYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const shortDaysWithYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** A day (`YYYY-MM-DD`) in a few letters, for a narrow box of a form: `aujourd’hui`, `hier`, `17 nov.`, with the year when not that of `today`. */
export function shortDay(day: string, today: string): string {
  const days = (midnight(day).getTime() - midnight(today).getTime()) / 86_400_000;
  if (days === 0 || days === -1) {
    return relativeDays.format(days, 'day');
  }
  return compactDay(day, today);
}

/** A day (`YYYY-MM-DD`) in a few letters, never relative, for a label that follows « le »: `17 nov.`, with the year when not that of `today`. */
export function compactDay(day: string, today: string): string {
  return (day.slice(0, 4) === today.slice(0, 4) ? shortDaysOfYear : shortDaysWithYear).format(midnight(day));
}

const longDaysOfYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const longDaysWithYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A day (`YYYY-MM-DD`) without its weekday: `17 novembre`, with the year when not that of `today`. */
export function monthDay(day: string, today: string): string {
  return (day.slice(0, 4) === today.slice(0, 4) ? longDaysOfYear : longDaysWithYear).format(midnight(day));
}

const shortWeekdays = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A calendar day (`YYYY-MM-DD`) under the title of an operation, its weekday short: `sam. 21 novembre 2026`. */
export function formatDayShort(day: string): string {
  return shortWeekdays.format(midnight(day));
}

/** A day (`YYYY-MM-DD`) without its weekday, always with its year: `25 novembre 2025`. */
export function fullDay(day: string): string {
  return longDaysWithYear.format(midnight(day));
}

const monthLetters = new Intl.DateTimeFormat('fr-FR', { month: 'narrow', timeZone: 'UTC' });
const monthsShort = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
const monthsWithYear = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A month (`YYYY-MM`) under a bar of a chart: its letter, `N`, or its short name, `sept.`; or in full with its year, `novembre 2025`. */
export function monthName(month: string, length: 'letter' | 'short' | 'withYear'): string {
  return (length === 'letter' ? monthLetters : length === 'short' ? monthsShort : monthsWithYear).format(midnight(`${month}-01`));
}

/** Days from `from` to `day`, below zero when `day` comes first, counted from midnight UTC so that no change of hour moves them. */
export function daysBetween(from: string, day: string): number {
  return Math.round((midnight(day).getTime() - midnight(from).getTime()) / 86_400_000);
}

/** The day `count` days after `day`, before it when negative, counted from midnight UTC so that no change of hour moves it. */
export function addDays(day: string, count: number): string {
  return new Date(midnight(day).getTime() + count * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The days a filter keeps, said by what was chosen rather than by fixed days, so that « 30 jours » and « 12 mois » keep their meaning past
 * midnight: every day; the last 30 days, today included; the last 12 months, from the day after the same day a year before, on the phone's
 * calendar; or days from the calendar, the last one left out for « since ».
 */
export type Period =
  | { readonly kind: 'all' }
  | { readonly kind: 'last30' }
  | { readonly kind: 'last12' }
  | { readonly kind: 'days'; readonly from: string; readonly to?: string };

/** The period the list and the statistics start from, « 12 mois », which is not a filter set. */
export const DEFAULT_PERIOD: Period = { kind: 'last12' };

// The same day a year before; 29 February, which that year lacks, becomes the 28th, so that the 12 months start on 1 March.
function yearBefore(day: string): string {
  const rest = day.slice(5);
  return `${String(Number(day.slice(0, 4)) - 1).padStart(4, '0')}-${rest === '02-29' ? '02-28' : rest}`;
}

/** First and last days of a period, both included, `YYYY-MM-DD`, on the phone whose day is `today`; none for a side without a bound. */
export function periodBounds(period: Period, today: string): { readonly from?: string; readonly to?: string } {
  switch (period.kind) {
    case 'all':
      return {};
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'last12':
      // No end: an expense dated ahead stays in the list it starts from.
      return { from: addDays(yearBefore(today), 1) };
    case 'days':
      return period.to === undefined ? { from: period.from } : { from: period.from, to: period.to };
  }
}

/** Days from the calendar in words, short (`Du 3 au 16 nov.`) or long (`Du 3 au 16 novembre`), the first day's month said once when shared. */
export function daysText(from: string, to: string | undefined, today: string, length: 'short' | 'long'): string {
  const format = (day: string) => (length === 'short' ? compactDay(day, today) : monthDay(day, today));
  if (to === undefined) {
    return m.period_since({ day: format(from) });
  }
  if (to === from) {
    return m.period_on({ day: format(from) });
  }
  return m.period_between({ from: sameMonth(from, to) ? dayOfMonth(from) : format(from), to: format(to) });
}

/** Days from the calendar on the choice of the sheet, in as few letters as can be: `3 → 16 nov.`. */
export function daysChoice(from: string, to: string | undefined, today: string): string {
  if (to === undefined) {
    return m.period_since({ day: compactDay(from, today) });
  }
  if (to === from) {
    return compactDay(from, today);
  }
  return m.period_arrow({ from: sameMonth(from, to) ? dayOfMonth(from) : compactDay(from, today), to: compactDay(to, today) });
}

/** What the summary of the filters says of a period: `Tout l’historique`, `30 jours`, `Du 1 sept. au 29 nov.`; nothing for « 12 mois », not a filter set. */
export function periodTag(period: Period, today: string): string | undefined {
  switch (period.kind) {
    case 'all':
      return m.filters_period_all_tag();
    case 'last30':
      return m.filters_period_last30();
    case 'last12':
      return undefined;
    case 'days':
      return daysText(period.from, period.to, today, 'short');
  }
}

const sameMonth = (from: string, to: string) => from.slice(0, 7) === to.slice(0, 7);
const dayOfMonth = (day: string) => String(Number(day.slice(8, 10)));

/** The day of `now` on this phone's calendar, `YYYY-MM-DD`: the day a person sees when entering an expense, not the UTC one. */
export function localDay(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * `moment` on this phone's clock, in ISO 8601 with its offset (`2026-12-04T20:41:00+01:00`), whose first ten characters give the local day; or
 * `undefined` outside the years 1000 to 9999, which ISO writes otherwise (a file whose date the browser does not know).
 */
export function localInstant(moment: Date): string | undefined {
  const year = moment.getFullYear();
  if (!(year >= 1000 && year <= 9999)) {
    return undefined;
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  const offset = -moment.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const time = `${pad(moment.getHours())}:${pad(moment.getMinutes())}:${pad(moment.getSeconds())}`;
  return `${localDay(moment)}T${time}${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

const times = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const shortDays = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });

const recordedDays = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const recordedDaysWithYear = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** When a revision was recorded (ISO), on this phone's clock: `dim. 22 nov. à 18:30`, with the year when it is not that of `today` (`YYYY-MM-DD`). */
export function formatRecorded(at: string, today: string): string {
  const moment = new Date(at);
  return m.recorded_at({ day: formatRecordedDay(at, today), time: times.format(moment) });
}

/** The day alone of `formatRecorded`, on a line of the list: `dim. 22 nov.`, with the year when it is not that of `today`. */
export function formatRecordedDay(at: string, today: string): string {
  const moment = new Date(at);
  return (localDay(moment).slice(0, 4) === today.slice(0, 4) ? recordedDays : recordedDaysWithYear).format(moment);
}

/** `formatRecorded` where room is short, under the number of a version: `22 nov. 18:30`, with the year when it is not that of `today`. */
export function formatRecordedShort(at: string, today: string): string {
  const moment = new Date(at);
  return m.recorded_at_short({ day: compactDay(localDay(moment), today), time: times.format(moment) });
}

/** When something happened, on this phone's clock: the time, `14:05`, and the day, `18 nov.`, only when it is not the day of `now`. */
export function momentOf(at: number, now: Date): { readonly time: string; readonly day: string | undefined } {
  const moment = new Date(at);
  return { time: times.format(moment), day: localDay(moment) === localDay(now) ? undefined : shortDays.format(moment) };
}
