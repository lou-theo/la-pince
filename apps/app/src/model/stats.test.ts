import { changeSchema, convertTricount, memberIdSchema, tagTypeIdSchema } from '@la-pince/core';
import corpus from '@la-pince/core/fixtures/tricount-demo.json' with { type: 'json' };
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { tag, tagType } from '../testing/group.ts';
import { spendingFigures } from './figures.ts';
import { liveOperations, type OperationView } from './group.ts';
import { filterOperations, NO_FILTER } from './listFilter.ts';
import {
  advances,
  blockFigures,
  chartShare,
  chartTicks,
  countPercents,
  firstRows,
  monthLabels,
  monthlySpending,
  sharePercent,
  signedTicks,
  SIZE_BOUNDS,
  statsSpan,
  tagSpending,
} from './stats.ts';

const alice = memberIdSchema.parse('m1');
const bruno = memberIdSchema.parse('m2');
const chloe = memberIdSchema.parse('m3');
const denis = memberIdSchema.parse('m4');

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

// 20,00 € of pizzas for Alice, Bruno, Chloé and Denis paid by Alice, a promo code of 15,00 € for Denis alone: 5,00 € paid, shares of 5,00 € and
// -10,00 € for Denis, whom the expense owes 10,00 € (docs/decisions/import-de-ticket.md, point 14).
const pizzas = (date = '2026-11-01') =>
  change({
    id: `pizzas-${date}`,
    date,
    entry: {
      version: 2,
      kind: 'expense',
      payer: 'm1',
      total: 2_000,
      lines: ['m1', 'm2', 'm3', 'm4'].map((member) => ({ member, weightHundredths: 100 })),
      items: [{ label: 'Code promo', amount: -1_500, members: ['m4'] }],
    },
  });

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
    // Days ending past today stop on today, unless an expense is dated later.
    const year = { kind: 'days', from: '2026-01-01', to: '2026-12-31' } as const;
    expect(statsSpan(small, year, '2026-03-01')).toStrictEqual({ from: '2026-01-01', to: '2026-03-15' });
    expect(statsSpan(small, year, '2026-11-29')).toStrictEqual({ from: '2026-01-01', to: '2026-11-29' });
    // « 12 mois » has no end, and starts on the first expense when it comes later.
    expect(statsSpan(small, { kind: 'last12' }, '2026-11-29')).toStrictEqual({ from: '2025-12-31' });
    expect(statsSpan(small, { kind: 'last12' }, '2027-01-05')).toStrictEqual({ from: '2026-01-06' });
    // In any order.
    expect(statsSpan(small.toReversed(), year, '2026-03-01')).toStrictEqual({ from: '2026-01-01', to: '2026-03-15' });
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

describe('the bar of a month', () => {
  it('gives the share its part of the bar from 0 to the whole bar, a discount taking it below zero or over the total', () => {
    const operations = liveOperations([pizzas()]);
    const owed = monthlySpending(operations, denis, { from: '2026-11-01' });
    const paid = monthlySpending(operations, alice, { from: '2026-11-01' });
    expect(owed).toStrictEqual([{ month: '2026-11', total: 500, share: -1_000 }]);
    expect(paid).toStrictEqual([{ month: '2026-11', total: 500, share: 500 }]);
    expect([...owed, ...paid].map(chartShare)).toStrictEqual([0, 500]);
    expect(chartShare({ month: '2026-11', total: 500, share: 1_500 })).toBe(500);
    expect(sharePercent(-1_000, 500)).toBe(0);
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
    // The others' discounts take my share past what was paid: 5,00 € of 0,01 €.
    expect(sharePercent(500, 1)).toBe(100);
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

describe('signedTicks', () => {
  it('draws zero among lines a round step apart, the ends rounded out to it, eight steps at most', () => {
    // My balance over the 12 months of the demo group: from −330,57 € to +314,66 €.
    expect(signedTicks(-33_057, 31_466)).toStrictEqual([-40_000, -30_000, -20_000, -10_000, 0, 10_000, 20_000, 30_000, 40_000]);
    expect(signedTicks(-99, 150)).toStrictEqual([-100, 0, 100, 200]);
    expect(signedTicks(-1, 0)).toStrictEqual([-100, 0]);
    expect(signedTicks(-123_400, -2_000)).toStrictEqual([-140_000, -120_000, -100_000, -80_000, -60_000, -40_000, -20_000, 0]);
  });

  it('keeps zero for balances all of one side, and one step on each side when every balance is zero', () => {
    expect(signedTicks(1_394, 1_394)).toStrictEqual([0, 200, 400, 600, 800, 1_000, 1_200, 1_400]);
    expect(signedTicks(0, 0)).toStrictEqual([-100, 0, 100]);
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
    // A first December before a January says its year too, the chart setting it apart from the next.
    expect(monthLabels(['2025-12', '2026-01', '2026-02'], '2026-11-29')).toStrictEqual([
      { text: 'déc.', year: '2025' },
      { text: 'janv.', year: '2026' },
      { text: 'févr.' },
    ]);
    expect(monthLabels(['2026-02', '2026-03'], '2026-11-29')).toStrictEqual([{ text: 'févr.' }, { text: 'mars' }]);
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

  const order = convertTricount(corpus).members.map((member) => member.id);
  const named = (rows: readonly { readonly member: string }[]) =>
    rows.map(({ member, ...figures }) => [
      convertTricount(corpus).members.find((candidate) => candidate.id === member)?.name,
      ...Object.values(figures),
    ]);

  it('gives the blocks of Agathe and of Gaspard over the whole group, crossed with their key figures', () => {
    const forAgathe = blockFigures(operations, agathe, order);
    expect(named(forAgathe.members)).toStrictEqual([
      ['Agathe', 294_501, 216_491],
      ['Gaspard', 144_649, 147_243],
      ['Isidore', 136_295, 157_301],
      ['Basile', 102_344, 95_174],
      ['Firmin', 99_517, 80_725],
      ['Eulalie', 85_771, 96_456],
      ['Honorine', 75_568, 112_567],
      ['Léandre', 31_948, 36_040],
      ['Capucine', 28_084, 42_871],
      ['Joséphine', 13_460, 9_912],
      ['Désiré', 10_140, 23_592],
      ['Mélusine', 412, 413],
      ['Octave', 0, 2_594],
      ['Philibert', 0, 1_310],
    ]);
    expect(forAgathe.involved).toBe(162);
    // Expenses in common, what Agathe paid for each, what each paid for her; Philibert, with nothing in common nor between them, has no row.
    expect(named(forAgathe.partners)).toStrictEqual([
      ['Isidore', 103, 46_611, 25_852],
      ['Gaspard', 74, 71_636, 49_058],
      ['Firmin', 68, 28_488, 23_968],
      ['Eulalie', 61, 17_808, 12_925],
      ['Basile', 60, 14_774, 21_455],
      ['Honorine', 50, 31_243, 4_738],
      ['Capucine', 39, 8_946, 3_171],
      ['Joséphine', 7, 4_360, 5_427],
      ['Léandre', 6, 1_050, 1_762],
      ['Désiré', 5, 1_509, 0],
      ['Mélusine', 2, 0, 59],
      ['Octave', 2, 0, 0],
    ]);
    expect(forAgathe.sizes).toStrictEqual([41, 68, 64, 63, 14]);
    expect(countPercents(forAgathe.sizes)).toStrictEqual([16, 27, 26, 25, 6]);
    expect([forAgathe.median, forAgathe.mean]).toStrictEqual([3_000, 4_091]);

    const forGaspard = blockFigures(operations, gaspard, order);
    expect(forGaspard.members).toStrictEqual(forAgathe.members);
    expect(forGaspard.involved).toBe(96);
    expect(named(forGaspard.partners).slice(0, 5)).toStrictEqual([
      ['Agathe', 74, 49_058, 71_636],
      ['Isidore', 67, 20_772, 11_200],
      ['Honorine', 52, 13_293, 10_602],
      ['Eulalie', 48, 15_324, 11_480],
      ['Capucine', 46, 8_179, 6_718],
    ]);

    for (const [person, figures] of [
      [agathe, forAgathe],
      [gaspard, forGaspard],
    ] as const) {
      const key = spendingFigures(operations, person);
      expect(sum(figures.members.map((member) => member.paid))).toBe(key.total);
      expect(sum(figures.members.map((member) => member.share))).toBe(key.total);
      expect(sum(figures.sizes)).toBe(key.count);
      expect(sum(figures.partners.map((partner) => partner.paidFor))).toBe(key.paidForOthers);
      expect(sum(figures.partners.map((partner) => partner.paidBy))).toBe(key.share - key.paid + key.paidForOthers);
      for (const member of figures.members) {
        expect([member.paid, member.share]).toStrictEqual([
          spendingFigures(operations, member.member).paid,
          spendingFigures(operations, member.member).share,
        ]);
      }
    }
    expect(spendingFigures(operations, agathe).paidForOthers).toBe(226_425);
    expect(spendingFigures(operations, gaspard).paidForOthers).toBe(124_961);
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

describe('advances', () => {
  const effectOf = (fields: Parameters<typeof change>[0]) => liveOperations([change(fields)])[0]?.effect;

  it('counts a discount that outweighs a share as an advance of its member to the others', () => {
    const [operation] = liveOperations([pizzas()]);
    expect(operation === undefined ? [] : advances(operation.effect)).toStrictEqual([
      { from: denis, to: bruno, amount: 500 },
      { from: denis, to: chloe, amount: 500 },
    ]);
  });

  it('has a single payer advance the share of each other member, and nothing to themselves', () => {
    const effect = effectOf({
      id: 'one',
      date: '2026-11-01',
      payer: 'm1',
      lines: [
        ['m1', 500],
        ['m2', 300],
        ['m3', 200],
      ],
    });
    expect(effect === undefined ? [] : advances(effect)).toStrictEqual([
      { from: alice, to: bruno, amount: 300 },
      { from: alice, to: chloe, amount: 200 },
    ]);
  });

  it('splits what each co-payer paid beyond their share between those who paid less, in proportion, each lender adding up to the cent', () => {
    // Alice pays 70,01 € and Bruno 29,99 € of 100 €, shares of 25, 25, 20 and 30 €: Alice lends 45,01 €, Bruno 4,99 €, Chloé lacks 20, Denis 30.
    const effect = effectOf({
      id: 'co',
      date: '2026-11-01',
      entry: {
        version: 2,
        kind: 'expense',
        payer: 'm1',
        coPayers: [{ member: 'm2', amount: 2_999 }],
        total: 10_000,
        lines: [
          { member: 'm1', amount: 2_500 },
          { member: 'm2', amount: 2_500 },
          { member: 'm3', amount: 2_000 },
          { member: 'm4', amount: 3_000 },
        ],
      },
    });
    // 4 501 × 2/5 = 1 800,4 and × 3/5 = 2 700,6: the cent left to the larger remainder; 499 × 2/5 = 199,6 and × 3/5 = 299,4.
    expect(effect === undefined ? [] : advances(effect)).toStrictEqual([
      { from: alice, to: chloe, amount: 1_800 },
      { from: alice, to: denis, amount: 2_701 },
      { from: bruno, to: chloe, amount: 200 },
      { from: bruno, to: denis, amount: 299 },
    ]);
    // A co-payer who paid less than their share is a debtor; a remainder tied goes to the first debtor.
    const tied = effectOf({
      id: 'tied',
      date: '2026-11-01',
      entry: {
        version: 2,
        kind: 'expense',
        payer: 'm1',
        coPayers: [
          { member: 'm2', amount: 1 },
          { member: 'm3', amount: 1 },
        ],
        total: 4,
        lines: ['m2', 'm3', 'm4'].map((member) => ({ member, amount: member === 'm4' ? 2 : 1 })),
      },
    });
    expect(tied === undefined ? [] : advances(tied)).toStrictEqual([{ from: alice, to: denis, amount: 2 }]);
    // Two lenders of 3 cents for two debtors of 3: 1,5 cent each, the cent of a tie going to Chloé for Alice, then to Denis for Bruno.
    const halves = effectOf({
      id: 'halves',
      date: '2026-11-01',
      entry: {
        version: 2,
        kind: 'expense',
        payer: 'm1',
        coPayers: [{ member: 'm2', amount: 3 }],
        total: 6,
        lines: ['m3', 'm4'].map((member) => ({ member, amount: 3 })),
      },
    });
    expect(halves === undefined ? [] : advances(halves)).toStrictEqual([
      { from: alice, to: chloe, amount: 2 },
      { from: alice, to: denis, amount: 1 },
      { from: bruno, to: chloe, amount: 1 },
      { from: bruno, to: denis, amount: 2 },
    ]);
    // Three lenders of a cent, Denis lacking one and Eve two: each lender shares out over what is still lacking, so that Eve gets her two cents
    // and Denis his one, not three and none.
    const thirds = effectOf({
      id: 'thirds',
      date: '2026-11-01',
      entry: {
        version: 2,
        kind: 'expense',
        payer: 'm1',
        coPayers: [
          { member: 'm2', amount: 2 },
          { member: 'm3', amount: 2 },
        ],
        total: 6,
        lines: ['m1', 'm2', 'm3', 'm4', 'm5'].map((member) => ({ member, amount: member === 'm5' ? 2 : 1 })),
      },
    });
    const eve = memberIdSchema.parse('m5');
    expect(thirds === undefined ? [] : advances(thirds)).toStrictEqual([
      { from: alice, to: eve, amount: 1 },
      { from: bruno, to: eve, amount: 1 },
      { from: chloe, to: denis, amount: 1 },
    ]);
  });

  it('adds up to the cent for every lender and every debtor, over expenses of many payers', () => {
    // A fixed series of pseudo-random expenses: two to five payers among six members, fixed shares.
    let seed = 7;
    const next = (bound: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % bound;
    };
    const members = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];
    for (let round = 0; round < 300; round += 1) {
      const lines = members.map((member) => ({ member, amount: next(4) === 0 ? 0 : 1 + next(5_000) })).filter((line) => line.amount > 0);
      const total = lines.reduce((all, line) => all + line.amount, 0);
      const payers = members.filter(() => next(2) === 0).slice(0, 5);
      if (lines.length === 0 || payers.length < 2) {
        continue;
      }
      const [payer = 'm1', ...others] = payers;
      const coPayers = others.map((member) => ({ member, amount: 1 + next(Math.max(1, Math.floor(total / payers.length))) }));
      if (coPayers.reduce((all, coPayer) => all + coPayer.amount, 0) >= total) {
        continue;
      }
      const effect = effectOf({ id: `r${String(round)}`, date: '2026-11-01', entry: { version: 2, kind: 'expense', payer, coPayers, total, lines } });
      if (effect === undefined) {
        throw new Error('no effect');
      }
      const given = advances(effect);
      for (const member of members) {
        const id = memberIdSchema.parse(member);
        const net =
          (effect.payments.find((payment) => payment.member === id)?.amount ?? 0) - (effect.shares.find((share) => share.member === id)?.amount ?? 0);
        const lent = sum(given.filter((advance) => advance.from === id).map((advance) => advance.amount));
        const received = sum(given.filter((advance) => advance.to === id).map((advance) => advance.amount));
        expect([lent, received]).toStrictEqual([Math.max(0, net), Math.max(0, -net)]);
      }
      expect(given.every((advance) => advance.amount > 0)).toBe(true);
    }
  });
});

describe('blockFigures', () => {
  // Every size bound hit once: 10,00 € paid by Alice for herself and Bruno; 9,99 € Bruno paid for Alice; 25,00 € Alice paid for Bruno and Chloé
  // without a share; 100,00 € Chloé paid for herself and Alice; a reimbursement; Denis, out of the group's list, sharing a coffee with Bruno.
  const operations = liveOperations([
    change({
      id: 'ten',
      date: '2026-11-01',
      payer: 'm1',
      lines: [
        ['m1', 500],
        ['m2', 500],
      ],
    }),
    change({ id: 'under', date: '2026-11-02', payer: 'm2', lines: [['m1', 999]] }),
    change({
      id: 'quarter',
      date: '2026-11-03',
      payer: 'm1',
      lines: [
        ['m2', 1_500],
        ['m3', 1_000],
      ],
    }),
    change({
      id: 'hundred',
      date: '2026-11-04',
      payer: 'm3',
      lines: [
        ['m3', 5_000],
        ['m1', 5_000],
      ],
    }),
    change({ id: 'back', date: '2026-11-05', kind: 'reimbursement', payer: 'm2', lines: [['m1', 2_000]] }),
    change({
      id: 'coffee',
      date: '2026-11-06',
      payer: 'm4',
      lines: [
        ['m2', 150],
        ['m4', 150],
      ],
    }),
  ]);
  const order = [alice, bruno, chloe];

  it('adds up what each member paid and their share, to the cent, and pairs the person shown with the others', () => {
    const figures = blockFigures(operations, alice, order);
    expect(figures.members).toStrictEqual([
      { member: chloe, paid: 10_000, share: 6_000 },
      { member: alice, paid: 3_500, share: 6_499 },
      { member: bruno, paid: 999, share: 2_150 },
      { member: denis, paid: 300, share: 150 },
    ]);
    expect(figures.involved).toBe(3);
    // Chloé shares the 100 € with Alice, Bruno the 10 €; the 25 € Alice paid for them without a share counts no expense in common. One each:
    // Chloé first, 60,00 € between them against 29,99 €.
    expect(figures.partners).toStrictEqual([
      { member: chloe, common: 1, paidFor: 1_000, paidBy: 5_000 },
      { member: bruno, common: 1, paidFor: 2_000, paidBy: 999 },
    ]);
    expect(figures.sizes).toStrictEqual([2, 1, 1, 0, 1]);
    // Sorted totals 300, 999, 1 000, 2 500, 10 000: the middle one; the mean 14 799 / 5 = 2 959,8, half a cent up.
    expect([figures.median, figures.mean]).toStrictEqual([1_000, 2_960]);

    // The controls: payments and shares each add up to the total, sizes to the count, and the pairs to what `spendingFigures` says.
    const all = spendingFigures(operations, alice);
    expect(sum(figures.members.map((member) => member.paid))).toBe(all.total);
    expect(sum(figures.members.map((member) => member.share))).toBe(all.total);
    expect(sum(figures.sizes)).toBe(all.count);
    expect(sum(figures.partners.map((partner) => partner.paidFor))).toBe(all.paidForOthers);
    expect(sum(figures.partners.map((partner) => partner.paidBy))).toBe(all.share - all.paid + all.paidForOthers);
  });

  it('keeps the person shown without a payment or a share, orders ties by the group, and says nothing of an empty set', () => {
    const coffee = operations.filter((operation) => operation.id === 'coffee');
    const figures = blockFigures(coffee, chloe, order);
    expect(figures.members).toStrictEqual([
      { member: denis, paid: 300, share: 150 },
      { member: bruno, paid: 0, share: 150 },
      { member: chloe, paid: 0, share: 0 },
    ]);
    expect([figures.involved, figures.partners]).toStrictEqual([0, []]);
    // Bruno pays a cent of a gift Alice pays the rest of, for Chloé, Denis and Eve: Alice's 3,00 € cover Chloé and Denis and all but a cent of Eve,
    // Bruno's cent goes to Eve alone, and neither Chloé nor Denis gets a row of zeros beside him.
    const gift = liveOperations([
      change({
        id: 'gift',
        date: '2026-11-01',
        entry: {
          version: 2,
          kind: 'expense',
          payer: 'm1',
          coPayers: [{ member: 'm2', amount: 1 }],
          total: 301,
          lines: ['m3', 'm4', 'm5'].map((member) => ({ member, amount: member === 'm5' ? 101 : 100 })),
        },
      }),
    ]);
    expect(blockFigures(gift, bruno, order).partners).toStrictEqual([{ member: memberIdSchema.parse('m5'), common: 0, paidFor: 1, paidBy: 0 }]);
    // Two expenses of the same size, both shared with Alice: Bruno first, the group's order breaking the tie.
    const twins = liveOperations([
      change({
        id: 'a',
        date: '2026-11-01',
        payer: 'm3',
        lines: [
          ['m1', 100],
          ['m3', 100],
        ],
      }),
      change({
        id: 'b',
        date: '2026-11-02',
        payer: 'm2',
        lines: [
          ['m1', 100],
          ['m2', 100],
        ],
      }),
    ]);
    expect(blockFigures(twins, alice, order).partners.map((partner) => partner.member)).toStrictEqual([bruno, chloe]);
    expect(blockFigures(twins, alice, order).members.map((member) => member.member)).toStrictEqual([bruno, chloe, alice]);
    // Alice paying for Denis, out of the group's list, and for Chloé without a share, then Bruno for Alice alone: none in common, yet three rows.
    const apart = liveOperations([
      change({
        id: 'e',
        date: '2026-11-01',
        payer: 'm1',
        lines: [
          ['m4', 100],
          ['m3', 100],
        ],
      }),
      change({ id: 'f', date: '2026-11-02', payer: 'm2', lines: [['m1', 50]] }),
    ]);
    const forAlice = blockFigures(apart, alice, order);
    expect(forAlice.members.map((member) => member.member)).toStrictEqual([alice, bruno, chloe, denis]);
    expect(forAlice.partners).toStrictEqual([
      { member: chloe, common: 0, paidFor: 100, paidBy: 0 },
      { member: denis, common: 0, paidFor: 100, paidBy: 0 },
      { member: bruno, common: 0, paidFor: 0, paidBy: 50 },
    ]);
    // Even, the mean of the two in the middle, half a cent up.
    expect(blockFigures([...twins, ...liveOperations([change({ id: 'c', date: '2026-11-03', lines: [['m1', 301]] })])], alice, order).median).toBe(
      200,
    );
    expect(
      blockFigures(liveOperations([change({ id: 'd', date: '2026-11-03', lines: [['m1', 301]] })]).concat(twins.slice(0, 1)), alice, order).median,
    ).toBe(251);
    const none = blockFigures([], alice, order);
    expect(none).toStrictEqual({
      members: [{ member: alice, paid: 0, share: 0 }],
      involved: 0,
      partners: [],
      sizes: [0, 0, 0, 0, 0],
      median: 0,
      mean: 0,
    });
  });

  it('puts an expense on a bound in the size it starts', () => {
    const totals = [999, 1_000, 2_499, 2_500, 4_999, 5_000, 9_999, 10_000];
    const sized = liveOperations(totals.map((total) => change({ id: `t${String(total)}`, date: '2026-11-01', lines: [['m1', total]] })));
    expect(blockFigures(sized, alice, order).sizes).toStrictEqual([1, 2, 2, 2, 1]);
    expect(SIZE_BOUNDS).toStrictEqual([1_000, 2_500, 5_000, 10_000]);
  });
});

describe('blockFigures of an expense with a discount', () => {
  it('counts a share below zero as a share of the expense, and the discount as what its member advanced for the others', () => {
    const figures = blockFigures(liveOperations([pizzas()]), denis, [alice, bruno, chloe, denis]);
    expect(figures.involved).toBe(1);
    expect(figures.members.find((row) => row.member === denis)).toStrictEqual({ member: denis, paid: 0, share: -1_000 });
    expect(figures.partners).toStrictEqual([
      { member: bruno, common: 1, paidFor: 500, paidBy: 0 },
      { member: chloe, common: 1, paidFor: 500, paidBy: 0 },
      { member: alice, common: 1, paidFor: 0, paidBy: 0 },
    ]);
    expect([figures.median, figures.mean]).toStrictEqual([500, 500]);
  });
});

describe('countPercents', () => {
  it('adds up to 100 by largest remainder, writes a count under half a percent as less than one, and zero without a count', () => {
    expect(countPercents([41, 68, 64, 63, 14])).toStrictEqual([16, 27, 26, 25, 6]);
    // 33,3 each: the percent left to the first.
    expect(countPercents([1, 1, 1])).toStrictEqual([34, 33, 33]);
    expect(countPercents([1, 0, 299])).toStrictEqual(['under1', 0, 100]);
    expect(countPercents([0, 0])).toStrictEqual([0, 0]);
  });
});

describe('firstRows', () => {
  it('cuts a list, the person shown kept in place of the last row when further', () => {
    const rows = ['a', 'b', 'c', 'd', 'e'];
    expect(firstRows(rows, 3, (row) => row === 'b')).toStrictEqual(['a', 'b', 'c']);
    expect(firstRows(rows, 3, (row) => row === 'e')).toStrictEqual(['a', 'b', 'e']);
    expect(firstRows(rows, 3, (row) => row === 'z')).toStrictEqual(['a', 'b', 'c']);
    expect(firstRows(rows, 8, (row) => row === 'e')).toStrictEqual(rows);
  });
});

describe('tagSpending', () => {
  // « Catégorie », « Lieu », and a type whose id is that of a field every object inherits.
  const groupTags = {
    tagTypes: [tagType('category', 'Catégorie'), tagType('place', 'Lieu'), tagType('constructor', 'Ambiance')],
    tags: [
      tag('t-groceries', 'category', 'Courses'),
      tag('t-restaurant', 'category', 'Restaurant'),
      tag('t-cinema', 'category', 'Cinéma', { archived: true }),
      tag('t-bar', 'category', 'Bar'),
      tag('t-mountain', 'place', 'Montagne'),
      tag('t-calm', 'constructor', 'Calme'),
    ],
  };
  const category = tagTypeIdSchema.parse('category');
  const place = tagTypeIdSchema.parse('place');
  const mood = tagTypeIdSchema.parse('constructor');
  const operations = [
    ...liveOperations(
      [
        change({ id: 'market', date: '2026-11-01', lines: [['m1', 3_000]], tags: { category: 't-groceries', place: 't-mountain' } }),
        change({ id: 'dinner', date: '2026-11-02', lines: [['m2', 1_250]], tags: { category: 't-restaurant', constructor: 't-calm' } }),
        change({ id: 'film', date: '2026-11-03', lines: [['m3', 1_250]], tags: { category: 't-cinema' } }),
        // As much as the film and the dinner, in two expenses.
        change({ id: 'drink', date: '2026-11-03', lines: [['m3', 600]], tags: { category: 't-bar' } }),
        change({ id: 'drinks', date: '2026-11-04', lines: [['m2', 650]], tags: { category: 't-bar' } }),
        // 5,00 € paid of 20,00, the promo code counted as the shares are, never twice.
        changeSchema.parse({ ...pizzas(), tags: { category: 't-groceries' } }),
        // Two payers, nothing about it in the tags.
        change({
          id: 'hotel',
          date: '2026-11-05',
          entry: {
            version: 2,
            kind: 'expense',
            payer: 'm1',
            coPayers: [{ member: 'm2', amount: 4_000 }],
            total: 10_000,
            lines: [{ member: 'm1', amount: 10_000 }],
          },
        }),
        // A tag the group deleted, and a tag of « Lieu » filed under « Catégorie »: neither is read.
        change({ id: 'gone', date: '2026-11-06', lines: [['m1', 700]], tags: { category: 't-gone' } }),
        change({ id: 'misfiled', date: '2026-11-07', lines: [['m1', 300]], tags: { category: 't-mountain' } }),
      ],
      new Set(),
      groupTags,
    ),
  ];
  // A reimbursement never carries a tag; one that would is still left out.
  const back = liveOperations([change({ id: 'back', date: '2026-11-08', kind: 'reimbursement', lines: [['m2', 900]] })])[0];
  const all = back === undefined ? operations : [...operations, { ...back, tags: { [category]: groupTags.tags[0]?.id } } as OperationView];

  it('splits the expenses by the tag of a type to the cent, by amount, then count, then name, the others in « Sans »', () => {
    const spending = tagSpending(all, category, groupTags.tags);
    expect(spending.rows.map(({ tag: { name }, total, count }) => [name, total, count])).toStrictEqual([
      ['Courses', 3_500, 2],
      ['Bar', 1_250, 2],
      ['Cinéma', 1_250, 1],
      ['Restaurant', 1_250, 1],
    ]);
    // The hotel, the deleted tag and the misfiled one.
    expect(spending.without).toStrictEqual({ total: 11_000, count: 3 });
    expect(spending.total).toBe(18_250);
    expect(spending.count).toBe(9);
    expect(spendingFigures(all, alice)).toMatchObject({ total: spending.total, count: spending.count });
  });

  it('reads each type apart, an expense in the ring of each, and an id of an inherited field as any other', () => {
    expect(tagSpending(all, place, groupTags.tags)).toMatchObject({
      rows: [{ total: 3_000, count: 1 }],
      without: { total: 15_250, count: 8 },
    });
    expect(tagSpending(all, mood, groupTags.tags)).toMatchObject({
      rows: [{ tag: { name: 'Calme' }, total: 1_250, count: 1 }],
      without: { total: 17_000, count: 8 },
    });
  });

  it('has a single row for a type every expense carries, and none, all in « Sans », for a type none carries or without a tag', () => {
    const market = operations.filter((operation) => operation.id === 'market');
    expect(tagSpending(market, place, groupTags.tags)).toMatchObject({ rows: [{ total: 3_000 }], without: { total: 0, count: 0 } });
    expect(tagSpending(market, mood, groupTags.tags)).toStrictEqual({ total: 3_000, count: 1, rows: [], without: { total: 3_000, count: 1 } });
    expect(tagSpending([], category, groupTags.tags)).toStrictEqual({ total: 0, count: 0, rows: [], without: { total: 0, count: 0 } });
  });

  it('adds up to the key figures for every type, its percents to 100, over expenses tagged at random', () => {
    const tagIds = [...groupTags.tags.map((each) => each.id), 't-gone'];
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            amount: fc.integer({ min: 1, max: 5_000_000 }),
            reimbursement: fc.boolean(),
            tags: fc.dictionary(fc.constantFrom('category', 'place', 'constructor', 'deleted-type'), fc.constantFrom(...tagIds)),
          }),
          { maxLength: 30 },
        ),
        (drawn) => {
          const views = liveOperations(
            drawn.map(({ amount, reimbursement, tags }, index) =>
              change({
                id: `op-${String(index)}`,
                date: '2026-11-01',
                lines: [['m2', amount]],
                kind: reimbursement ? 'reimbursement' : 'expense',
                ...(Object.keys(tags).length === 0 ? {} : { tags }),
              }),
            ),
            new Set(),
            groupTags,
          );
          const figures = spendingFigures(views, alice);
          for (const type of groupTags.tagTypes) {
            const spending = tagSpending(views, type.id, groupTags.tags);
            expect(sum([...spending.rows.map((row) => row.total), spending.without.total])).toBe(figures.total);
            expect(sum([...spending.rows.map((row) => row.count), spending.without.count])).toBe(figures.count);
            expect(spending).toMatchObject({ total: figures.total, count: figures.count });
            const percents = countPercents([...spending.rows.map((row) => row.total), spending.without.total]);
            // No percent at all without an expense.
            expect(sum(percents.map((percent) => (percent === 'under1' ? 0 : percent)))).toBe(figures.count === 0 ? 0 : 100);
          }
        },
      ),
    );
  });

  it('gives the sums of the expenses of the demo group tagged by their titles', () => {
    const titles = { pizza: 't-restaurant', courses: 't-groceries' } as const;
    const tagged = liveOperations(
      convertTricount(corpus).operations.map((operation) => {
        const rule = Object.entries(titles).find(([word]) => operation.title.toLowerCase().includes(word));
        return changeSchema.parse({
          ...operation,
          revisionId: 'r',
          seq: 1,
          createdSeq: 1,
          ...(rule === undefined ? {} : { tags: { category: rule[1] } }),
        });
      }),
      new Set(),
      groupTags,
    );
    const spentOn = (word: string) =>
      spendingFigures(
        tagged.filter((operation) => operation.title.toLowerCase().includes(word)),
        alice,
      );
    const spending = tagSpending(tagged, category, groupTags.tags);
    const rowOf = (name: string) => spending.rows.find((row) => row.tag.name === name);
    expect(rowOf('Restaurant')).toMatchObject({ total: spentOn('pizza').total, count: spentOn('pizza').count });
    expect(rowOf('Courses')).toMatchObject({ total: spentOn('courses').total, count: spentOn('courses').count });
    expect(spending.rows.length).toBe(2);
    expect(spending.total).toBe(spendingFigures(tagged, alice).total);
  });
});
