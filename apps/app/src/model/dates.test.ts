import { describe, expect, it, vi } from 'vitest';

import {
  addDays,
  compactDay,
  dayHeading,
  daysBetween,
  daysChoice,
  daysText,
  formatDay,
  formatDayShort,
  formatRecorded,
  formatRecordedDay,
  formatRecordedShort,
  fullDay,
  localDay,
  localInstant,
  momentOf,
  monthDay,
  monthName,
  periodBounds,
  periodTag,
  shortDay,
} from './dates.ts';

describe('formatDay', () => {
  it('writes the calendar day in full as entered, never the day before', () => {
    expect(formatDay('2026-12-31')).toBe('jeudi 31 décembre 2026');
    expect(formatDay('2026-01-01')).toBe('jeudi 1 janvier 2026');
  });
});

describe('dayHeading', () => {
  it('capitalizes the day, never the day before, and gives the year only for another year than today', () => {
    expect(dayHeading('2026-11-17', '2026-11-23')).toBe('Mardi 17 novembre');
    expect(dayHeading('2025-12-31', '2026-11-23')).toBe('Mercredi 31 décembre 2025');
  });
});

describe('shortDay', () => {
  it('says today and yesterday in words, another day short, with the year only for another year than today', () => {
    expect(shortDay('2026-11-24', '2026-11-24')).toBe('aujourd’hui');
    expect(shortDay('2026-11-23', '2026-11-24')).toBe('hier');
    expect(shortDay('2026-11-25', '2026-11-24')).toBe('25 nov.');
    expect(shortDay('2026-03-01', '2026-11-24')).toBe('1 mars');
    expect(shortDay('2025-12-30', '2026-01-01')).toBe('30 déc. 2025');
  });
});

describe('compactDay', () => {
  it('writes even today and yesterday as a date, with the year only for another year than today', () => {
    expect(compactDay('2026-11-24', '2026-11-24')).toBe('24 nov.');
    expect(compactDay('2025-12-30', '2026-01-01')).toBe('30 déc. 2025');
  });
});

describe('localDay', () => {
  it("gives the day of the phone's calendar, not the UTC one", () => {
    // Tests run at UTC-10: 05:00 UTC on 6 November is still 5 November here.
    expect(localDay(new Date('2026-11-06T05:00:00Z'))).toBe('2026-11-05');
    expect(localDay(new Date(2026, 0, 9))).toBe('2026-01-09');
  });
});

describe('localInstant', () => {
  it("writes the moment on the phone's clock with its offset, never in UTC", () => {
    // Tests run at UTC-10.
    expect(localInstant(new Date('2026-12-05T07:41:09Z'))).toBe('2026-12-04T21:41:09-10:00');
  });

  it('writes an offset east of Greenwich with its minutes', () => {
    const india = vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-330);
    expect(localInstant(new Date(2026, 11, 4, 20, 41))).toBe('2026-12-04T20:41:00+05:30');
    india.mockRestore();
  });

  it('gives nothing for a year ISO cannot write in four digits, or an invalid date', () => {
    expect(localInstant(new Date(-62_198_755_200_000))).toBeUndefined();
    expect(localInstant(new Date(Number.NaN))).toBeUndefined();
  });
});

describe('formatDayShort', () => {
  it('writes the day under the title of an operation, its weekday short', () => {
    expect(formatDayShort('2026-11-21')).toBe('sam. 21 novembre 2026');
  });
});

describe('formatRecorded', () => {
  it("writes when a revision was recorded on the phone's clock, with the year only for another year than now", () => {
    // Tests run at UTC-10: 04:30 UTC on the 23rd is the evening of the 22nd.
    expect(formatRecorded('2026-11-23T04:30:00Z', '2026-12-05')).toBe('dim. 22 nov. à 18:30');
    expect(formatRecorded('2025-11-23T04:30:00Z', '2026-12-05')).toBe('sam. 22 nov. 2025 à 18:30');
    // The 1st of January in UTC is still the 31st of December on this phone's clock.
    expect(formatRecorded('2027-01-01T04:30:00Z', '2026-12-31')).toBe('jeu. 31 déc. à 18:30');
  });
});

describe('formatRecordedDay', () => {
  it("writes the day alone on the phone's clock, with the year only for another year than now", () => {
    expect(formatRecordedDay('2026-11-23T04:30:00Z', '2026-12-05')).toBe('dim. 22 nov.');
    expect(formatRecordedDay('2025-11-23T04:30:00Z', '2026-12-05')).toBe('sam. 22 nov. 2025');
  });
});

describe('formatRecordedShort', () => {
  it('writes the same moment without the day of the week, with the year only for another year than now', () => {
    expect(formatRecordedShort('2026-11-23T04:30:00Z', '2026-12-05')).toBe('22 nov. 18:30');
    expect(formatRecordedShort('2025-11-23T04:30:00Z', '2026-12-05')).toBe('22 nov. 2025 18:30');
  });
});

describe('momentOf', () => {
  it("gives the time on the phone's clock, with the day when it is not today", () => {
    // Tests run at UTC-10.
    const now = new Date('2026-11-19T20:00:00Z');
    expect(momentOf(Date.parse('2026-11-19T19:05:00Z'), now)).toStrictEqual({ time: '09:05', day: undefined });
    expect(momentOf(Date.parse('2026-11-19T05:00:00Z'), now)).toStrictEqual({ time: '19:00', day: '18 nov.' });
  });
});

describe('monthDay', () => {
  it('writes the day and the month in full, with the year only for another year than today', () => {
    expect(monthDay('2026-11-03', '2026-11-29')).toBe('3 novembre');
    expect(monthDay('2025-12-28', '2026-11-29')).toBe('28 décembre 2025');
  });
});

describe('fullDay', () => {
  it('writes the day and the month in full, always with the year, never the day before', () => {
    expect(fullDay('2025-11-25')).toBe('25 novembre 2025');
    expect(fullDay('2026-09-01')).toBe('1 septembre 2026');
  });
});

describe('monthName', () => {
  it('writes a month by its letter, short, or in full with its year, never the month before', () => {
    expect(['2026-01', '2026-09', '2026-12'].map((month) => monthName(month, 'letter'))).toStrictEqual(['J', 'S', 'D']);
    expect(['2026-06', '2026-07', '2026-09'].map((month) => monthName(month, 'short'))).toStrictEqual(['juin', 'juil.', 'sept.']);
    expect(monthName('2025-11', 'withYear')).toBe('novembre 2025');
  });
});

describe('addDays', () => {
  it('moves across months, years and the 29th of February, whatever the change of hour', () => {
    expect(addDays('2026-11-29', -29)).toBe('2026-10-31');
    expect(addDays('2026-01-15', -29)).toBe('2025-12-17');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    // Over the change to summer time in France.
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
  });
});

describe('periodBounds', () => {
  it('gives no bound for all the days', () => {
    expect(periodBounds({ kind: 'all' }, '2026-11-29')).toStrictEqual({});
  });

  it('counts « 30 jours » as today and the 29 days before, across a month, a year and the 29th of February', () => {
    expect(periodBounds({ kind: 'last30' }, '2026-11-29')).toStrictEqual({ from: '2026-10-31', to: '2026-11-29' });
    expect(periodBounds({ kind: 'last30' }, '2027-01-10')).toStrictEqual({ from: '2026-12-12', to: '2027-01-10' });
    expect(periodBounds({ kind: 'last30' }, '2028-03-29')).toStrictEqual({ from: '2028-02-29', to: '2028-03-29' });
  });

  it('counts « 12 mois » from the day after the same day a year before, without an end, across a year and the 29th of February', () => {
    expect(periodBounds({ kind: 'last12' }, '2026-11-25')).toStrictEqual({ from: '2025-11-26' });
    expect(periodBounds({ kind: 'last12' }, '2027-01-01')).toStrictEqual({ from: '2026-01-02' });
    expect(periodBounds({ kind: 'last12' }, '2026-12-31')).toStrictEqual({ from: '2026-01-01' });
    // The year before has no 29th of February: the 12 months start on the 1st of March.
    expect(periodBounds({ kind: 'last12' }, '2028-02-29')).toStrictEqual({ from: '2027-03-01' });
    expect(periodBounds({ kind: 'last12' }, '2028-02-28')).toStrictEqual({ from: '2027-03-01' });
    expect(periodBounds({ kind: 'last12' }, '2029-03-01')).toStrictEqual({ from: '2028-03-02' });
    expect(periodBounds({ kind: 'last12' }, '2029-02-28')).toStrictEqual({ from: '2028-02-29' });
  });

  it('gives the days of the calendar, a first one alone meaning since then', () => {
    expect(periodBounds({ kind: 'days', from: '2026-11-03', to: '2026-11-16' }, '2026-11-29')).toStrictEqual({
      from: '2026-11-03',
      to: '2026-11-16',
    });
    expect(periodBounds({ kind: 'days', from: '2026-11-03' }, '2026-11-29')).toStrictEqual({ from: '2026-11-03' });
  });
});

describe('the words of a period', () => {
  const today = '2026-11-29';

  it('says days from the calendar short or long, the month once when shared, the year only for another year', () => {
    expect(daysText('2026-11-03', '2026-11-16', today, 'short')).toBe('Du 3 au 16 nov.');
    expect(daysText('2026-11-03', '2026-11-16', today, 'long')).toBe('Du 3 au 16 novembre');
    expect(daysText('2026-09-01', '2026-11-29', today, 'short')).toBe('Du 1 sept. au 29 nov.');
    expect(daysText('2025-12-28', '2026-01-03', today, 'long')).toBe('Du 28 décembre 2025 au 3 janvier');
    expect(daysText('2026-11-03', undefined, today, 'short')).toBe('Depuis le 3 nov.');
    expect(daysText('2026-11-03', '2026-11-03', today, 'long')).toBe('Le 3 novembre');
  });

  it('puts days on the choice of the sheet with an arrow', () => {
    expect(daysChoice('2026-11-03', '2026-11-16', today)).toBe('3 → 16 nov.');
    expect(daysChoice('2025-12-28', '2026-01-03', today)).toBe('28 déc. 2025 → 3 janv.');
    expect(daysChoice('2026-11-03', undefined, today)).toBe('Depuis le 3 nov.');
    expect(daysChoice('2026-11-03', '2026-11-03', today)).toBe('3 nov.');
  });

  it('tags a period in the summary of the filters, nothing for « 12 mois », which is not a filter set', () => {
    expect(periodTag({ kind: 'last12' }, today)).toBeUndefined();
    expect(periodTag({ kind: 'all' }, today)).toBe("Tout l'historique");
    expect(periodTag({ kind: 'last30' }, today)).toBe('30 jours');
    expect(periodTag({ kind: 'days', from: '2026-09-01', to: '2026-11-29' }, today)).toBe('Du 1 sept. au 29 nov.');
  });
});

describe('daysBetween', () => {
  it('counts days across a change of hour and a leap day', () => {
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetween('2026-11-29', '2026-11-29')).toBe(0);
  });
});
