import { describe, expect, it } from 'vitest';

import {
  addMonths,
  calendarMonths,
  dayPlace,
  type DaysDraft,
  draftOf,
  monthGrid,
  monthOf,
  monthTitle,
  NO_DAYS,
  periodOf,
  pickDay,
} from './calendar.ts';

describe('the months of the calendar', () => {
  it('moves from month to month across the years', () => {
    expect(monthOf('2026-11-29')).toBe('2026-11');
    expect(addMonths('2026-11', 1)).toBe('2026-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-11', -23)).toBe('2024-12');
  });

  it('lays a month out in weeks from Monday', () => {
    // The 1st of November 2026 is a Sunday: six days before it.
    const november = monthGrid('2026-11');
    expect(november.before).toBe(6);
    expect(november.days).toHaveLength(30);
    expect(november.days[0]).toBe('2026-11-01');
    expect(november.days.at(-1)).toBe('2026-11-30');
    // The 1st of June 2026 is a Monday.
    expect(monthGrid('2026-06').before).toBe(0);
    expect(monthGrid('2028-02').days).toHaveLength(29);
    expect(monthGrid('2027-02').days).toHaveLength(28);
  });

  it('titles a month with a capital', () => {
    expect(monthTitle('2026-11')).toBe('Novembre 2026');
  });

  it('goes from the month of the oldest day to this month, or to a later day', () => {
    expect(calendarMonths([], '2026-11-29')).toStrictEqual({ first: '2026-11', last: '2026-11' });
    expect(calendarMonths(['2026-11-16', '2025-11-25', '2026-03-02'], '2026-11-29')).toStrictEqual({ first: '2025-11', last: '2026-11' });
    expect(calendarMonths(['2027-01-02'], '2026-11-29')).toStrictEqual({ first: '2026-11', last: '2027-01' });
  });
});

describe('picking days', () => {
  const pick = (...days: string[]) => days.reduce<DaysDraft>(pickDay, NO_DAYS);

  it('sets the first day, then the last', () => {
    expect(pick('2026-11-03')).toStrictEqual({ from: '2026-11-03', editing: 'to' });
    expect(pick('2026-11-03', '2026-12-16')).toStrictEqual({ from: '2026-11-03', to: '2026-12-16', editing: 'from' });
  });

  it('takes the same day twice as that day alone', () => {
    expect(pick('2026-11-03', '2026-11-03')).toStrictEqual({ from: '2026-11-03', to: '2026-11-03', editing: 'from' });
  });

  it('takes a day before the first, while the last is being set, as the new first', () => {
    expect(pick('2026-11-10', '2026-11-03')).toStrictEqual({ from: '2026-11-03', editing: 'to' });
    // « Au » touched to change the last day of a range.
    const range = { from: '2026-11-10', to: '2026-11-16', editing: 'to' } as const;
    expect(pickDay(range, '2026-11-03')).toStrictEqual({ from: '2026-11-03', to: '2026-11-16', editing: 'to' });
    expect(pickDay(range, '2026-11-20')).toStrictEqual({ from: '2026-11-10', to: '2026-11-20', editing: 'from' });
  });

  it('moves the first day of a range and keeps its last when it still comes after, starting again otherwise', () => {
    const range = pick('2026-11-03', '2026-11-16');
    expect(pickDay(range, '2026-11-01')).toStrictEqual({ from: '2026-11-01', to: '2026-11-16', editing: 'to' });
    expect(pickDay(range, '2026-11-16')).toStrictEqual({ from: '2026-11-16', to: '2026-11-16', editing: 'to' });
    expect(pickDay(range, '2026-11-20')).toStrictEqual({ from: '2026-11-20', editing: 'to' });
  });

  it('marks the bounds and the days between them', () => {
    const range = pick('2026-11-03', '2026-11-16');
    expect(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-16', '2026-11-17'].map((day) => dayPlace(range, day))).toStrictEqual([
      'out',
      'bound',
      'between',
      'bound',
      'out',
    ]);
    expect(dayPlace(pick('2026-11-03'), '2026-11-04')).toBe('out');
    expect(dayPlace(NO_DAYS, '2026-11-04')).toBe('out');
  });

  it('opens on the days of the period, and applies the days picked or « 12 mois » once cleared', () => {
    expect(draftOf({ kind: 'last30' })).toBe(NO_DAYS);
    expect(draftOf({ kind: 'days', from: '2026-11-03' })).toStrictEqual({ from: '2026-11-03', editing: 'from' });
    expect(draftOf({ kind: 'days', from: '2026-11-03', to: '2026-11-16' })).toStrictEqual({ from: '2026-11-03', to: '2026-11-16', editing: 'from' });
    expect(periodOf(NO_DAYS)).toStrictEqual({ kind: 'last12' });
    expect(periodOf(pick('2026-11-03'))).toStrictEqual({ kind: 'days', from: '2026-11-03' });
    expect(periodOf(pick('2026-11-03', '2026-11-16'))).toStrictEqual({ kind: 'days', from: '2026-11-03', to: '2026-11-16' });
  });
});
