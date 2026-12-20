import { memberIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { liveOperations } from './group.ts';
import { filterOperations, type ListFilter, NO_FILTER } from './listFilter.ts';
import { linkCount, linkFilter } from './statsLinks.ts';

const m1 = memberIdSchema.parse('m1');
const me = memberIdSchema.parse('m2');
const m3 = memberIdSchema.parse('m3');

const today = '2026-11-29';

// Alice's shopping of a 30 November, a year before the day of these tests, then the pizzas Chloé paid in June and her reimbursement of me in June.
const operations = liveOperations([
  change({ id: 'pizza', date: '2026-06-12', payer: 'm3', lines: [['m1', 2_000]] }),
  change({ id: 'back', date: '2026-06-10', kind: 'reimbursement', payer: 'm3', lines: [['m2', 1_200]] }),
  change({ id: 'coffee', date: '2026-06-02', payer: 'm2', lines: [['m2', 250]] }),
  change({ id: 'shopping', date: '2025-11-30', payer: 'm1', lines: [['m2', 1_500]] }),
  change({ id: 'old', date: '2025-11-20', payer: 'm1', lines: [['m2', 900]] }),
]);

const ids = (filter: ListFilter) => filterOperations(operations, filter, me, today).map((operation) => operation.id);

describe('the filter of a link of the statistics', () => {
  it('opens a month as days from the calendar, expenses alone, the other criteria kept', () => {
    const filter = linkFilter({ ...NO_FILTER, period: { kind: 'all' }, involvesMe: true, search: 'a' }, { kind: 'month', month: '2026-06' }, today);
    expect(filter).toStrictEqual({
      ...NO_FILTER,
      involvesMe: true,
      search: 'a',
      kind: 'expense',
      period: { kind: 'days', from: '2026-06-01', to: '2026-06-30' },
    });
    // The reimbursement of June left out.
    expect(ids({ ...filter, involvesMe: false, search: '' })).toStrictEqual(['pizza', 'coffee']);
  });

  it('keeps of a month the days the period shares with it: the first of « 12 mois », the days chosen', () => {
    // « 12 mois » on 29 November 2026 starts on 30 November 2025: of that month, a single day.
    expect(linkFilter(NO_FILTER, { kind: 'month', month: '2025-11' }, today).period).toStrictEqual({
      kind: 'days',
      from: '2025-11-30',
      to: '2025-11-30',
    });
    expect(
      linkFilter({ ...NO_FILTER, period: { kind: 'days', from: '2026-06-05', to: '2026-07-10' } }, { kind: 'month', month: '2026-06' }, today).period,
    ).toStrictEqual({
      kind: 'days',
      from: '2026-06-05',
      to: '2026-06-30',
    });
    expect(linkFilter({ ...NO_FILTER, period: { kind: 'last30' } }, { kind: 'month', month: '2026-10' }, today).period).toStrictEqual({
      kind: 'days',
      from: '2026-10-31',
      to: '2026-10-31',
    });
    expect(
      linkFilter({ ...NO_FILTER, period: { kind: 'days', from: '2026-05-20', to: '2026-06-15' } }, { kind: 'month', month: '2026-06' }, today).period,
    ).toStrictEqual({ kind: 'days', from: '2026-06-01', to: '2026-06-15' });
    // The last day of a February, in a leap year.
    expect(linkFilter({ ...NO_FILTER, period: { kind: 'all' } }, { kind: 'month', month: '2028-02' }, today).period).toStrictEqual({
      kind: 'days',
      from: '2028-02-01',
      to: '2028-02-29',
    });
  });

  it('opens days within the period, and keeps the type set when asked', () => {
    expect(linkFilter(NO_FILTER, { kind: 'days', from: '2025-11-24', to: '2025-11-30' }, today)).toStrictEqual({
      ...NO_FILTER,
      kind: 'expense',
      period: { kind: 'days', from: '2025-11-30', to: '2025-11-30' },
    });
    expect(linkFilter({ ...NO_FILTER, kind: 'reimbursement' }, { kind: 'days', from: '2026-06-01', to: '2026-06-07' }, today, 'asSet').kind).toBe(
      'reimbursement',
    );
    expect(linkFilter(NO_FILTER, { kind: 'days', from: '2026-06-01', to: '2026-06-07' }, today, 'asSet').kind).toBe('all');
  });

  it('opens every operation of days of the balances alone, the other filters replaced, and without an end for the days up to today', () => {
    const set: ListFilter = {
      ...NO_FILTER,
      kind: 'expense',
      payers: [m1],
      involvesMe: true,
      search: 'pizza',
      deleted: 'only',
      period: { kind: 'last30' },
    };
    const week = linkFilter(set, { kind: 'balanceDays', from: '2026-06-08', to: '2026-06-14' }, today, 'asSet');
    expect(week).toStrictEqual({ ...NO_FILTER, period: { kind: 'days', from: '2026-06-08', to: '2026-06-14' } });
    // The pizzas and Chloé's reimbursement, which a filter on the expenses or on Alice as the payer would leave out.
    expect(linkCount(operations, week, me, today, 'asSet')).toBe(2);
    expect(linkFilter(set, { kind: 'balanceDays', from: '2026-11-23' }, today, 'asSet')).toStrictEqual({
      ...NO_FILTER,
      period: { kind: 'days', from: '2026-11-23' },
    });
  });

  it('opens a payer alone, in place of the payers set, which no filter can ask for together', () => {
    expect(linkFilter(NO_FILTER, { kind: 'payer', member: m3 }, today)).toStrictEqual({ ...NO_FILTER, kind: 'expense', payers: [m3] });
    // Among the payers set, a narrowing; out of them, what the list shows instead of nothing.
    expect(linkFilter({ ...NO_FILTER, payers: [m1, m3] }, { kind: 'payer', member: m3 }, today).payers).toStrictEqual([m3]);
    expect(linkFilter({ ...NO_FILTER, payers: [m1] }, { kind: 'payer', member: m3 }, today).payers).toStrictEqual([m3]);
  });

  it('hides the deleted operations again when the list shows them alone, and keeps them shown among the others', () => {
    expect(linkFilter({ ...NO_FILTER, deleted: 'only' }, { kind: 'payer', member: m1 }, today).deleted).toBe('hidden');
    expect(linkFilter({ ...NO_FILTER, deleted: 'with' }, { kind: 'payer', member: m1 }, today).deleted).toBe('with');
  });

  it('counts the expenses the list opened will count, reimbursements and deleted operations left out', () => {
    expect(linkCount(operations, linkFilter({ ...NO_FILTER, period: { kind: 'all' } }, { kind: 'month', month: '2026-06' }, today), me, today)).toBe(
      2,
    );
    expect(linkCount(operations, linkFilter({ ...NO_FILTER, deleted: 'with' }, { kind: 'payer', member: m3 }, today), me, today)).toBe(1);
    // Under « 12 mois », the shopping of its first day and not the older one; Alice in place of Chloé set as the payer.
    expect(linkCount(operations, linkFilter({ ...NO_FILTER, payers: [m3] }, { kind: 'payer', member: m1 }, today), me, today)).toBe(1);
    expect(linkCount(operations, linkFilter(NO_FILTER, { kind: 'month', month: '2026-01' }, today), me, today)).toBe(0);
    // Every kind: the reimbursement of June too.
    const june = linkFilter(NO_FILTER, { kind: 'month', month: '2026-06' }, today, 'asSet');
    expect(linkCount(operations, june, me, today, 'asSet')).toBe(3);
  });
});
