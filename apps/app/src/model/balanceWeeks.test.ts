import { memberIdSchema, type SignedCents } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { balanceWeeks, heatLevel, weekRows } from './balanceWeeks.ts';
import { liveOperations } from './group.ts';

const TODAY = '2026-11-29';

describe('balanceWeeks', () => {
  it('cuts the axis into weeks from Monday to Sunday, the first and the last to the days of the axis, the week of today read on today', () => {
    // « 12 mois » seen from Sunday 29 November 2026: 53 weeks, the first a single Sunday.
    const year = balanceWeeks({ from: '2025-11-30', to: TODAY }, TODAY);
    expect(year).toHaveLength(53);
    expect(year[0]).toStrictEqual({ monday: '2025-11-24', from: '2025-11-30', to: '2025-11-30', current: false });
    expect(year[1]).toStrictEqual({ monday: '2025-12-01', from: '2025-12-01', to: '2025-12-07', current: false });
    expect(year.at(-1)).toStrictEqual({ monday: '2026-11-23', from: '2026-11-23', to: TODAY, current: true });
  });

  it('keeps every week « 30 jours » touches, 5 or 6 of them', () => {
    expect(balanceWeeks({ from: '2026-10-31', to: TODAY }, TODAY).map((week) => [week.from, week.to])).toStrictEqual([
      ['2026-10-31', '2026-11-01'],
      ['2026-11-02', '2026-11-08'],
      ['2026-11-09', '2026-11-15'],
      ['2026-11-16', '2026-11-22'],
      ['2026-11-23', TODAY],
    ]);
    // Seen from Monday 30 November: from Sunday 1 November, two weeks of a single day at both ends.
    const monday = balanceWeeks({ from: '2026-11-01', to: '2026-11-30' }, '2026-11-30');
    expect(monday).toHaveLength(6);
    expect(monday.at(-1)).toStrictEqual({ monday: '2026-11-30', from: '2026-11-30', to: '2026-11-30', current: true });
  });

  it('ends days from the calendar already past within a week, none of them under way', () => {
    const june = balanceWeeks({ from: '2026-06-01', to: '2026-06-24' }, TODAY);
    expect(june.at(-1)).toStrictEqual({ monday: '2026-06-22', from: '2026-06-22', to: '2026-06-24', current: false });
    expect(june.some((week) => week.current)).toBe(false);
  });
});

const alice = memberIdSchema.parse('m1');
const me = memberIdSchema.parse('m2');
const chloe = memberIdSchema.parse('m3');
const dan = memberIdSchema.parse('m4');
const eve = memberIdSchema.parse('m5');

describe('weekRows', () => {
  it('puts the person shown first, then the others by the total of the expenses they have a share of, ties in the order of the group', () => {
    const operations = liveOperations([
      // 60,00 € shared by Chloé and Dan, 30,00 € by Alice alone: Chloé and Dan 60, Alice 30, Eve nothing.
      change({
        id: 'dinner',
        date: '2026-11-02',
        payer: 'm1',
        lines: [
          ['m3', 3_000],
          ['m4', 3_000],
        ],
      }),
      change({ id: 'train', date: '2026-11-03', payer: 'm2', lines: [['m1', 3_000]] }),
      // A reimbursement weighs nothing, however large.
      change({ id: 'back', date: '2026-11-04', kind: 'reimbursement', payer: 'm5', lines: [['m1', 90_000]] }),
    ]);
    expect(weekRows(operations, [alice, me, chloe, dan, eve], me)).toStrictEqual([me, chloe, dan, alice, eve]);
    expect(weekRows(operations, [alice, me, chloe, dan, eve], dan)).toStrictEqual([dan, chloe, alice, me, eve]);
  });

  it('leaves out a share a discount brings to zero', () => {
    const [gift] = liveOperations([
      change({
        id: 'gift',
        date: '2026-11-02',
        payer: 'm1',
        lines: [
          ['m3', 500],
          ['m4', 1_000],
        ],
      }),
    ]);
    if (gift === undefined) {
      throw new Error('no operation');
    }
    // The entries of the tests have no discount: Chloé's share set to zero as one would leave it.
    const shares = gift.effect.shares.map((share) => (share.member === chloe ? { ...share, amount: 0 as SignedCents } : share));
    expect(weekRows([{ effect: { ...gift.effect, shares } }], [alice, me, chloe, dan], me)).toStrictEqual([me, dan, alice, chloe]);
  });
});

describe('heatLevel', () => {
  it('stays grey under 5 €, then darkens from 5, 50, 100, 150 and 200 €, red owing and blue ahead', () => {
    expect([0, 1, -499, 499].map(heatLevel)).toStrictEqual(['zero', 'zero', 'zero', 'zero']);
    expect([-500, -4_999, -5_000, -10_000, -15_000, -19_999, -20_000, -1_000_000].map(heatLevel)).toStrictEqual([
      'owes1',
      'owes1',
      'owes2',
      'owes3',
      'owes4',
      'owes4',
      'owes5',
      'owes5',
    ]);
    expect([500, 5_000, 10_000, 15_000, 20_000].map(heatLevel)).toStrictEqual(['ahead1', 'ahead2', 'ahead3', 'ahead4', 'ahead5']);
  });
});
