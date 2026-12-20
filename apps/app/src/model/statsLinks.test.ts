import { memberIdSchema, tagIdSchema, tagTypeIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { liveOperations } from './group.ts';
import { amountBound, filterOperations, type ListFilter, NO_FILTER } from './listFilter.ts';
import { linkCount, linkFilter, sizeTarget } from './statsLinks.ts';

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

  it('opens days within the period', () => {
    expect(linkFilter(NO_FILTER, { kind: 'days', from: '2025-11-24', to: '2025-11-30' }, today)).toStrictEqual({
      ...NO_FILTER,
      kind: 'expense',
      period: { kind: 'days', from: '2025-11-30', to: '2025-11-30' },
    });
  });

  it('opens every operation of days in place of every filter set, those that reach today without an end', () => {
    const set: ListFilter = { ...NO_FILTER, kind: 'reimbursement', payers: [m1], search: 'a', deleted: 'with', period: { kind: 'last30' } };
    expect(linkFilter(set, { kind: 'days', from: '2026-06-27', to: '2026-06-27' }, today, 'all')).toStrictEqual({
      ...NO_FILTER,
      period: { kind: 'days', from: '2026-06-27', to: '2026-06-27' },
    });
    // Today: what is dated ahead too, which today's balance counts.
    expect(linkFilter(set, { kind: 'days', from: today, to: today }, today, 'all')).toStrictEqual({
      ...NO_FILTER,
      period: { kind: 'days', from: today },
    });
    expect(linkFilter(set, { kind: 'payer', member: m3 }, today, 'all')).toStrictEqual({ ...NO_FILTER, payers: [m3] });
    // Nothing of the filter set joins the element's criterion.
    expect(linkFilter({ ...set, involved: [m1] }, { kind: 'involved', members: [m3] }, today, 'all')).toStrictEqual({
      ...NO_FILTER,
      involved: [m3],
      involvedMode: 'all',
    });
    expect(linkFilter(set, { kind: 'month', month: '2026-06' }, today, 'all')).toStrictEqual({
      ...NO_FILTER,
      period: { kind: 'days', from: '2026-06-01', to: '2026-06-30' },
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
    const june = linkFilter(NO_FILTER, { kind: 'days', from: '2026-06-01', to: '2026-06-30' }, today, 'all');
    expect(linkCount(operations, june, me, today, 'all')).toBe(3);
  });
});

describe('the filter of a link of the blocks under the months', () => {
  const category = tagTypeIdSchema.parse('category');
  const place = tagTypeIdSchema.parse('place');
  const groceries = tagIdSchema.parse('t-groceries');
  const cinema = tagIdSchema.parse('t-cinema');
  const mountain = tagIdSchema.parse('t-mountain');

  it('opens the expenses members all have a share of, joining those set when all of them are asked for', () => {
    expect(linkFilter(NO_FILTER, { kind: 'involved', members: [me, m3] }, today)).toStrictEqual({
      ...NO_FILTER,
      kind: 'expense',
      involved: [me, m3],
      involvedMode: 'all',
    });
    expect(linkFilter({ ...NO_FILTER, involved: [m1, me] }, { kind: 'involved', members: [me, m3] }, today).involved).toStrictEqual([m1, me, m3]);
    // A single member set « at least one » is the same as « all ».
    expect(linkFilter({ ...NO_FILTER, involved: [m1], involvedMode: 'any' }, { kind: 'involved', members: [me] }, today)).toMatchObject({
      involved: [m1, me],
      involvedMode: 'all',
    });
    // Two « at least one » and the person shown with another: no filter says both at once, the link's members alone.
    expect(linkFilter({ ...NO_FILTER, involved: [m1, m3], involvedMode: 'any' }, { kind: 'involved', members: [me, m3] }, today)).toMatchObject({
      involved: [me, m3],
      involvedMode: 'all',
    });
  });

  it('opens a size as amounts both included, the higher minimum and the lower maximum against those set', () => {
    expect(sizeTarget(0)).toStrictEqual({ kind: 'amounts', min: undefined, max: 999 });
    expect(sizeTarget(2)).toStrictEqual({ kind: 'amounts', min: 2_500, max: 4_999 });
    expect(sizeTarget(4)).toStrictEqual({ kind: 'amounts', min: 10_000, max: undefined });
    expect(linkFilter(NO_FILTER, sizeTarget(2), today)).toStrictEqual({ ...NO_FILTER, kind: 'expense', minAmount: '25,00', maxAmount: '49,99' });
    // A bound set that narrows more stays as typed; one that narrows less, or cannot be read, gives way.
    expect(linkFilter({ ...NO_FILTER, minAmount: '30 €', maxAmount: '60' }, sizeTarget(2), today)).toMatchObject({
      minAmount: '30 €',
      maxAmount: '49,99',
    });
    expect(linkFilter({ ...NO_FILTER, minAmount: '12,5', maxAmount: '40' }, sizeTarget(2), today)).toMatchObject({
      minAmount: '25,00',
      maxAmount: '40',
    });
    expect(linkFilter({ ...NO_FILTER, minAmount: 'abc', maxAmount: '5' }, sizeTarget(4), today)).toMatchObject({
      minAmount: '100,00',
      maxAmount: '5',
    });
    expect(linkFilter({ ...NO_FILTER, maxAmount: '8' }, sizeTarget(0), today)).toMatchObject({ minAmount: '', maxAmount: '8' });
  });

  it('reads the bounds of a size back to the cent: 49,99 € in « 25 à 50 € », 50,00 € out of it', () => {
    const edges = liveOperations([
      change({ id: 'below', date: '2026-06-03', payer: 'm1', lines: [['m2', 2_499]] }),
      change({ id: 'low', date: '2026-06-03', payer: 'm1', lines: [['m2', 2_500]] }),
      change({ id: 'high', date: '2026-06-02', payer: 'm1', lines: [['m2', 4_999]] }),
      change({ id: 'above', date: '2026-06-01', payer: 'm1', lines: [['m2', 5_000]] }),
    ]);
    expect(amountBound('49,99')).toBe(4_999);
    const filter = linkFilter(NO_FILTER, sizeTarget(2), today);
    expect(filterOperations(edges, filter, me, today).map((operation) => operation.id)).toStrictEqual(['low', 'high']);
    expect(linkCount(edges, filter, me, today)).toBe(2);
  });

  it('opens tags of a type in place of those chosen of it, « Sans <type> » included, the other types kept', () => {
    const chosen: ListFilter = {
      ...NO_FILTER,
      tags: [
        { type: category, tag: groceries },
        { type: place, tag: mountain },
      ],
    };
    expect(linkFilter(chosen, { kind: 'tags', type: category, tags: [cinema, null] }, today)).toStrictEqual({
      ...NO_FILTER,
      kind: 'expense',
      tags: [
        { type: place, tag: mountain },
        { type: category, tag: cinema },
        { type: category, tag: null },
      ],
    });
  });
});
