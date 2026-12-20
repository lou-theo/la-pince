import { type BalanceStep, memberIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { balanceAxis, curveDays, curveMarks, shownBalances, showsBalancesNote } from './balanceDays.ts';
import { NO_FILTER } from './listFilter.ts';

const alice = memberIdSchema.parse('m1');
const bruno = memberIdSchema.parse('m2');

const step = (day: string, a: number, b: number): BalanceStep => ({
  day,
  balances: new Map([
    [alice, a],
    [bruno, b],
  ]),
});

// Beers on 25 November 2025, before « 12 mois » seen from 29 November 2026; a dinner in June; and a ski trip dated ahead, in January.
const history = [step('2025-11-25', 1_394, -1_394), step('2026-06-27', -33_057, 33_057), step('2027-01-15', -45_057, 45_057)];
const TODAY = '2026-11-29';

describe('balanceAxis', () => {
  it('starts « 12 mois » on its first day, and « Tout » on the first operation, both until today', () => {
    expect(balanceAxis({ kind: 'last12' }, TODAY, history)).toStrictEqual({ from: '2025-11-30', to: TODAY });
    expect(balanceAxis({ kind: 'all' }, TODAY, history)).toStrictEqual({ from: '2025-11-25', to: TODAY });
  });

  it('starts « 12 mois » on the first operation of a young group, never after today', () => {
    expect(balanceAxis({ kind: 'last12' }, TODAY, history.slice(1))).toStrictEqual({ from: '2026-06-27', to: TODAY });
    // Only an operation dated ahead: today alone, which reads it.
    expect(balanceAxis({ kind: 'last12' }, TODAY, history.slice(2))).toStrictEqual({ from: TODAY, to: TODAY });
    expect(balanceAxis({ kind: 'all' }, TODAY, history.slice(2))).toStrictEqual({ from: TODAY, to: TODAY });
  });

  it('keeps « 30 jours » on its 30 days, before the first operation included', () => {
    expect(balanceAxis({ kind: 'last30' }, TODAY, history)).toStrictEqual({ from: '2026-10-31', to: TODAY });
    expect(balanceAxis({ kind: 'last30' }, TODAY, history.slice(2))).toStrictEqual({ from: '2026-10-31', to: TODAY });
  });

  it('keeps days from the calendar, ended past or not, never beyond today', () => {
    expect(balanceAxis({ kind: 'days', from: '2026-06-01', to: '2026-06-30' }, TODAY, history)).toStrictEqual({
      from: '2026-06-01',
      to: '2026-06-30',
    });
    expect(balanceAxis({ kind: 'days', from: '2026-11-01', to: '2026-12-31' }, TODAY, history)).toStrictEqual({ from: '2026-11-01', to: TODAY });
    expect(balanceAxis({ kind: 'days', from: '2026-11-01' }, TODAY, history)).toStrictEqual({ from: '2026-11-01', to: TODAY });
    expect(balanceAxis({ kind: 'days', from: TODAY, to: TODAY }, TODAY, history)).toStrictEqual({ from: TODAY, to: TODAY });
  });

  it('has no day for days that start ahead, nor for a group without an operation that counts', () => {
    expect(balanceAxis({ kind: 'days', from: '2026-11-30', to: '2026-12-31' }, TODAY, history)).toBeUndefined();
    expect(balanceAxis({ kind: 'days', from: '2026-12-01' }, TODAY, history)).toBeUndefined();
    expect(balanceAxis({ kind: 'all' }, TODAY, [])).toBeUndefined();
    expect(balanceAxis({ kind: 'last12' }, TODAY, [])).toBeUndefined();
  });
});

describe('shownBalances', () => {
  it('reads today and the days after it with the operations dated ahead, which the day before leaves out', () => {
    expect(shownBalances(history, TODAY, TODAY).get(alice)).toBe(-45_057);
    expect(shownBalances(history, '2027-03-01', TODAY).get(alice)).toBe(-45_057);
    expect(shownBalances(history, '2026-11-28', TODAY).get(alice)).toBe(-33_057);
  });

  it('reads a day before today strictly: the balances at its end, none before the first operation', () => {
    expect(shownBalances(history, '2026-06-26', TODAY).get(alice)).toBe(1_394);
    expect(shownBalances(history, '2026-06-27', TODAY).get(bruno)).toBe(33_057);
    expect(shownBalances(history, '2025-11-24', TODAY).size).toBe(0);
    expect(shownBalances([], TODAY, TODAY).size).toBe(0);
  });

  it('keeps the first point of « 12 mois » what came before it', () => {
    const axis = balanceAxis({ kind: 'last12' }, TODAY, history);
    expect(axis === undefined ? undefined : shownBalances(history, axis.from, TODAY).get(alice)).toBe(1_394);
  });
});

describe('curveDays', () => {
  it('turns on the first day, each day of an operation within the days, and the last', () => {
    expect(curveDays(history, { from: '2025-11-30', to: TODAY })).toStrictEqual(['2025-11-30', '2026-06-27', TODAY]);
    // An operation on the first or the last day is that day already.
    expect(curveDays(history, { from: '2025-11-25', to: '2026-06-27' })).toStrictEqual(['2025-11-25', '2026-06-27']);
    expect(curveDays(history, { from: '2026-07-01', to: '2026-07-31' })).toStrictEqual(['2026-07-01', '2026-07-31']);
  });

  it('is a single day for a single day', () => {
    expect(curveDays(history, { from: TODAY, to: TODAY })).toStrictEqual([TODAY]);
  });
});

describe('showsBalancesNote', () => {
  it('says nothing without a filter, nor under another period or the deleted operations shown, which the balances follow or ignore', () => {
    expect(showsBalancesNote(NO_FILTER)).toBe(false);
    expect(showsBalancesNote({ ...NO_FILTER, period: { kind: 'last30' } })).toBe(false);
    expect(showsBalancesNote({ ...NO_FILTER, period: { kind: 'days', from: '2026-06-01' }, deleted: 'with' })).toBe(false);
  });

  it('speaks as soon as one other filter is set', () => {
    expect(showsBalancesNote({ ...NO_FILTER, involvesMe: true })).toBe(true);
    expect(showsBalancesNote({ ...NO_FILTER, kind: 'reimbursement', period: { kind: 'all' } })).toBe(true);
    expect(showsBalancesNote({ ...NO_FILTER, search: 'pizza' })).toBe(true);
  });
});

describe('curveMarks', () => {
  it('marks each Monday of 30 days, the month said on the first and when it changes', () => {
    expect(curveMarks({ from: '2026-10-31', to: TODAY }, TODAY)).toStrictEqual([
      { at: 2, labelAt: 2, text: '2 nov.' },
      { at: 9, labelAt: 9, text: '9' },
      { at: 16, labelAt: 16, text: '16' },
      { at: 23, labelAt: 23, text: '23' },
    ]);
    expect(curveMarks({ from: '2026-09-20', to: '2026-10-20' }, TODAY).map((mark) => mark.text)).toStrictEqual([
      '21 sept.',
      '28',
      '5 oct.',
      '12',
      '19',
    ]);
  });

  it('writes the year under the first Monday and where it changes, when a day is not in today’s year', () => {
    expect(curveMarks({ from: '2025-12-20', to: '2026-01-15' }, TODAY)).toStrictEqual([
      { at: 2, labelAt: 2, text: '22 déc.', year: '2025' },
      { at: 9, labelAt: 9, text: '29' },
      { at: 16, labelAt: 16, text: '5 janv.', year: '2026' },
      { at: 23, labelAt: 23, text: '12' },
    ]);
  });

  it('marks each first of a month over 12 months, its letter centered on the month, the year under the first and January', () => {
    const marks = curveMarks({ from: '2025-11-30', to: TODAY }, TODAY);
    expect(marks.map((mark) => mark.text).join('')).toBe('DJFMAMJJASON');
    expect(marks.slice(0, 2)).toStrictEqual([
      { at: 1, labelAt: 16.5, text: 'D', year: '2025' },
      { at: 32, labelAt: 47.5, text: 'J', year: '2026' },
    ]);
    // November, cut on the 29th: centered on what shows of it.
    expect(marks.at(-1)).toStrictEqual({ at: 336, labelAt: 350, text: 'N' });
    expect(curveMarks({ from: '2026-05-01', to: '2026-10-15' }, TODAY).map((mark) => mark.text)).toStrictEqual([
      'mai',
      'juin',
      'juil.',
      'août',
      'sept.',
      'oct.',
    ]);
  });

  it('marks each first of January beyond 24 months, the year as its label', () => {
    // From 10 June 2024, more than half of 2024 shows: it is labeled, without a mark of its own.
    expect(curveMarks({ from: '2024-06-10', to: TODAY }, TODAY)).toStrictEqual([
      { at: 0, labelAt: 102.5, text: '2024' },
      { at: 205, labelAt: 387.5, text: '2025' },
      { at: 570, labelAt: 736, text: '2026' },
    ]);
    // From 1 October 2023, too little of 2023 shows; from a first of January, that year has its mark.
    expect(curveMarks({ from: '2023-10-01', to: TODAY }, TODAY).map((mark) => mark.text)).toStrictEqual(['2024', '2025', '2026']);
    expect(curveMarks({ from: '2024-01-01', to: TODAY }, TODAY).map((mark) => [mark.at, mark.text])).toStrictEqual([
      [0, '2024'],
      [366, '2025'],
      [731, '2026'],
    ]);
  });

  it('builds the marks of a date typed centuries back year by year', () => {
    const marks = curveMarks({ from: '0202-11-16', to: TODAY }, TODAY);
    expect(marks).toHaveLength(2026 - 203 + 1);
    expect(marks.at(-1)?.text).toBe('2026');
  });

  it('starts the months on the first of a month on the first day, or the first after it', () => {
    expect(curveMarks({ from: '2025-12-01', to: TODAY }, TODAY)[0]?.at).toBe(0);
    expect(curveMarks({ from: '2025-12-02', to: TODAY }, TODAY)[0]?.at).toBe(30);
  });
});
