import { changeSchema, convertTricount, memberIdSchema } from '@la-pince/core';
import corpus from '@la-pince/core/fixtures/tricount-demo.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { spendingFigures } from './figures.ts';
import { liveOperations, type OperationView } from './group.ts';
import { filterOperations, NO_FILTER } from './listFilter.ts';
import { chartTicks, monthLabels, monthlySpending, sharePercent, statsSpan } from './stats.ts';

const alice = memberIdSchema.parse('m1');
const bruno = memberIdSchema.parse('m2');

// Alice's shopping at the end of a year and her train on the first of the next, Bruno's coffee two months later, and a reimbursement in between.
const small = liveOperations([
  change({
    id: 'shopping',
    date: '2025-12-31',
    payer: 'm1',
    lines: [
      ['m1', 1_001],
      ['m2', 2_002],
    ],
  }),
  change({ id: 'train', date: '2026-01-01', payer: 'm1', lines: [['m1', 4_999]] }),
  change({ id: 'back', date: '2026-02-10', kind: 'reimbursement', payer: 'm2', lines: [['m1', 2_002]] }),
  change({ id: 'coffee', date: '2026-03-15', payer: 'm2', lines: [['m2', 251]] }),
]);

const sum = (amounts: readonly number[]) => amounts.reduce((total, amount) => total + amount, 0);

describe('statsSpan', () => {
  it('starts on the first expense kept without a period, a reimbursement before it left out, and says nothing without an expense', () => {
    expect(statsSpan(small, { kind: 'all' }, '2026-11-29')).toStrictEqual({ from: '2025-12-31' });
    expect(
      statsSpan(
        small.filter((operation) => operation.kind === 'reimbursement'),
        { kind: 'all' },
        '2026-11-29',
      ),
    ).toBeUndefined();
    expect(statsSpan([], { kind: 'all' }, '2026-11-29')).toBeUndefined();
  });

  it('takes the bounds of the period, an end past today stopping on today or on a later expense', () => {
    expect(statsSpan(small, { kind: 'days', from: '2025-12-01' }, '2026-11-29')).toStrictEqual({ from: '2025-12-01' });
    expect(statsSpan(small, { kind: 'days', from: '2025-12-01', to: '2026-01-31' }, '2026-11-29')).toStrictEqual({
      from: '2025-12-01',
      to: '2026-01-31',
    });
    expect(statsSpan(small, { kind: 'last30' }, '2026-01-15')).toStrictEqual({ from: '2025-12-17', to: '2026-01-15' });
    // « Cette année » ends on the 31st of December: today, unless an expense is dated later.
    expect(statsSpan(small, { kind: 'thisYear' }, '2026-03-01')).toStrictEqual({ from: '2026-01-01', to: '2026-03-15' });
    expect(statsSpan(small, { kind: 'thisYear' }, '2026-11-29')).toStrictEqual({ from: '2026-01-01', to: '2026-11-29' });
    // In any order.
    expect(statsSpan(small.toReversed(), { kind: 'thisYear' }, '2026-03-01')).toStrictEqual({ from: '2026-01-01', to: '2026-03-15' });
    expect(statsSpan(small.toReversed(), { kind: 'all' }, '2026-03-01')).toStrictEqual({ from: '2025-12-31' });
  });
});

describe('monthlySpending', () => {
  it('adds up the expenses and a member’s share month by month, to the cent, empty months at zero, across a year', () => {
    const months = monthlySpending(small, alice, { from: '2025-12-31' });
    expect(months).toStrictEqual([
      { month: '2025-12', total: 3_003, share: 1_001 },
      { month: '2026-01', total: 4_999, share: 4_999 },
      // The reimbursement of February counts for nothing.
      { month: '2026-02', total: 0, share: 0 },
      { month: '2026-03', total: 251, share: 0 },
    ]);
    const figures = spendingFigures(small, alice);
    expect(sum(months.map((month) => month.total))).toBe(figures.total);
    expect(sum(months.map((month) => month.share))).toBe(figures.share);
  });

  it('shows every month of the span, those before and after the expenses at zero, and widens it to an expense outside', () => {
    expect(monthlySpending(small, bruno, { from: '2025-11-20', to: '2026-04-02' }).map(({ month, share }) => [month, share])).toStrictEqual([
      ['2025-11', 0],
      ['2025-12', 2_002],
      ['2026-01', 0],
      ['2026-02', 0],
      ['2026-03', 251],
      ['2026-04', 0],
    ]);
    expect(monthlySpending(small, bruno, { from: '2026-01-01', to: '2026-01-31' }).map(({ month }) => month)).toStrictEqual([
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-03',
    ]);
    expect(monthlySpending([], bruno, { from: '2026-01-01' })).toStrictEqual([{ month: '2026-01', total: 0, share: 0 }]);
  });
});

describe('sharePercent', () => {
  it('rounds half a percent up in integers, a share under half a percent reading « moins de 1 % », none without a share or a total', () => {
    expect(sharePercent(216_491, 1_022_689)).toBe(21);
    expect(sharePercent(1, 2)).toBe(50);
    expect(sharePercent(5, 1_000)).toBe(1);
    expect(sharePercent(4, 1_000)).toBe('under1');
    expect(sharePercent(413, 1_022_689)).toBe('under1');
    expect(sharePercent(100, 100)).toBe(100);
    expect(sharePercent(0, 100)).toBe(0);
    expect(sharePercent(0, 0)).toBe(0);
  });
});

describe('chartTicks', () => {
  it('draws zero and one to three lines a round step apart, never above the peak', () => {
    expect(chartTicks(239_140)).toStrictEqual([0, 100_000, 200_000]);
    expect(chartTicks(300_000)).toStrictEqual([0, 100_000, 200_000, 300_000]);
    expect(chartTicks(1_990)).toStrictEqual([0, 1_000]);
    expect(chartTicks(60_000)).toStrictEqual([0, 20_000, 40_000, 60_000]);
    expect(chartTicks(150)).toStrictEqual([0, 100]);
    expect(chartTicks(0)).toStrictEqual([0]);
  });
});

describe('monthLabels', () => {
  it('writes letters with the year under the first month and each January, short names for six months or fewer', () => {
    expect(monthLabels(['2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05'], '2026-11-29')).toStrictEqual([
      { text: 'N', year: '2025' },
      { text: 'D' },
      { text: 'J', year: '2026' },
      { text: 'F' },
      { text: 'M' },
      { text: 'A' },
      { text: 'M' },
    ]);
    expect(monthLabels(['2026-09', '2026-10', '2026-11'], '2026-11-29')).toStrictEqual([{ text: 'sept.' }, { text: 'oct.' }, { text: 'nov.' }]);
    expect(monthLabels(['2025-09'], '2026-11-29')).toStrictEqual([{ text: 'sept.', year: '2025' }]);
    // A first December before a January: its year would run into the next.
    expect(monthLabels(['2025-12', '2026-01', '2026-02'], '2026-11-29')).toStrictEqual([
      { text: 'déc.' },
      { text: 'janv.', year: '2026' },
      { text: 'févr.' },
    ]);
  });
});

describe('the statistics of the demo group', () => {
  const operations = liveOperations(
    convertTricount(corpus).operations.map((operation) => changeSchema.parse({ ...operation, revisionId: 'r', seq: 1, createdSeq: 1 })),
  );
  const idOf = (name: string) => convertTricount(corpus).members.find((member) => member.name === name)?.id ?? memberIdSchema.parse('nobody');
  const agathe = idOf('Agathe');
  const gaspard = idOf('Gaspard');
  const cents = (months: readonly { readonly total: number; readonly share: number }[], field: 'total' | 'share') =>
    months.map((month) => month[field]);

  // Figures of an independent count over the corpus (the export's operations, their effects summed outside the app).
  it('gives the figures and the months of Agathe and of Gaspard over the whole group, the months adding up to them', () => {
    const span = statsSpan(operations, { kind: 'all' }, '2026-11-29');
    expect(span).toStrictEqual({ from: '2025-11-25' });
    const forAgathe = spendingFigures(operations, agathe);
    expect([forAgathe.count, forAgathe.total, forAgathe.share, forAgathe.paid, forAgathe.paidCount]).toStrictEqual([
      250, 1_022_689, 216_491, 294_501, 67,
    ]);
    expect(sharePercent(forAgathe.share, forAgathe.total)).toBe(21);
    const forGaspard = spendingFigures(operations, gaspard);
    expect([forGaspard.share, forGaspard.paid, forGaspard.paidCount]).toStrictEqual([147_243, 144_649, 31]);
    expect(sharePercent(forGaspard.share, forGaspard.total)).toBe(14);

    const agatheMonths = monthlySpending(operations, agathe, span ?? { from: '' });
    expect(agatheMonths.map(({ month }) => month)).toStrictEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
    ]);
    expect(cents(agatheMonths, 'total')).toStrictEqual([
      1_990, 31_604, 33_755, 29_122, 59_436, 81_369, 80_296, 109_502, 68_888, 71_174, 113_376, 103_037, 239_140,
    ]);
    expect(cents(agatheMonths, 'share')).toStrictEqual([
      0, 4_370, 5_947, 3_664, 13_308, 20_364, 14_007, 38_995, 3_779, 14_375, 20_835, 16_215, 60_632,
    ]);
    expect(sum(cents(agatheMonths, 'total'))).toBe(forAgathe.total);
    expect(sum(cents(agatheMonths, 'share'))).toBe(forAgathe.share);

    const gaspardMonths = monthlySpending(operations, gaspard, span ?? { from: '' });
    expect(cents(gaspardMonths, 'share')).toStrictEqual([
      0, 3_971, 4_419, 1_400, 5_608, 5_117, 13_873, 7_979, 32_352, 10_176, 23_288, 15_662, 23_398,
    ]);
    expect(sum(cents(gaspardMonths, 'share'))).toBe(forGaspard.share);
    expect(chartTicks(Math.max(...cents(agatheMonths, 'total')))).toStrictEqual([0, 100_000, 200_000]);
  });

  it('gives the figures of a period of three months, my filter kept whoever is shown', () => {
    const period = { kind: 'days', from: '2026-09-01', to: '2026-11-29' } as const;
    const kept = filterOperations(operations, { ...NO_FILTER, period }, agathe, '2026-11-29');
    const span = statsSpan(kept, period, '2026-11-29');
    expect(span).toStrictEqual({ from: '2026-09-01', to: '2026-11-29' });
    const forAgathe = spendingFigures(kept, agathe);
    expect([forAgathe.count, forAgathe.total, forAgathe.share, forAgathe.paid, forAgathe.paidCount]).toStrictEqual([
      119, 455_553, 97_682, 160_487, 35,
    ]);
    const forGaspard = spendingFigures(kept, gaspard);
    expect([forGaspard.share, forGaspard.paid, forGaspard.paidCount]).toStrictEqual([62_348, 59_903, 19]);
    const months = monthlySpending(kept, gaspard, span ?? { from: '' });
    expect(months).toStrictEqual([
      { month: '2026-09', total: 113_376, share: 23_288 },
      { month: '2026-10', total: 103_037, share: 15_662 },
      { month: '2026-11', total: 239_140, share: 23_398 },
    ]);
    expect(sum(cents(months, 'total'))).toBe(forGaspard.total);
    expect(sum(cents(months, 'share'))).toBe(forGaspard.share);
  });

  it('counts « Me concerne » as mine while Gaspard is shown: his share of the expenses I have a share of', () => {
    const kept: OperationView[] = filterOperations(operations, { ...NO_FILTER, involvesMe: true }, agathe, '2026-11-29');
    const forGaspard = spendingFigures(kept, gaspard);
    expect(forGaspard.count).toBe(162);
    expect(forGaspard.total).toBe(700_953);
    const months = monthlySpending(kept, gaspard, statsSpan(kept, NO_FILTER.period, '2026-11-29') ?? { from: '' });
    expect(sum(cents(months, 'share'))).toBe(forGaspard.share);
    expect(sum(cents(months, 'total'))).toBe(700_953);
  });
});
