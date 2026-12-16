import { memberIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { apartFigures, spendingFigures } from './figures.ts';
import { liveOperations } from './group.ts';

const alice = memberIdSchema.parse('m1');
const bruno = memberIdSchema.parse('m2');
const chloe = memberIdSchema.parse('m3');

const operations = liveOperations([
  // Alice paid for the three, 10,01 + 20,02 + 15,03: a cent off any round figure.
  change({
    id: 'shopping',
    date: '2026-11-05',
    title: 'Courses',
    payer: 'm1',
    lines: [
      ['m1', 1_001],
      ['m2', 2_002],
      ['m3', 1_503],
    ],
  }),
  // Bruno paid for Chloé alone: an advance without a share of his.
  change({ id: 'cinema', date: '2026-11-04', title: 'Cinéma', payer: 'm2', lines: [['m3', 1_199]] }),
  // Bruno paid his own coffee.
  change({ id: 'coffee', date: '2026-11-03', title: 'Café', payer: 'm2', lines: [['m2', 251]] }),
  // Chloé paid Bruno back: no figure of spending counts it.
  change({ id: 'back', date: '2026-11-01', title: 'Remboursement', kind: 'reimbursement', payer: 'm3', lines: [['m2', 1_199]] }),
]);

describe('spendingFigures', () => {
  it('adds the expenses, the share of a member, what they paid and advanced for the others, to the cent, the reimbursement left out', () => {
    expect(spendingFigures(operations, bruno)).toStrictEqual({
      count: 3,
      total: 4_506 + 1_199 + 251,
      share: 2_002 + 251,
      paidCount: 2,
      paid: 1_199 + 251,
      paidForOthers: 1_199,
    });
    expect(spendingFigures(operations, alice)).toStrictEqual({
      count: 3,
      total: 5_956,
      share: 1_001,
      paidCount: 1,
      paid: 4_506,
      paidForOthers: 2_002 + 1_503,
    });
  });

  it('keeps what a member paid equal to their share of it plus what they advanced', () => {
    for (const member of [alice, bruno, chloe]) {
      const figures = spendingFigures(operations, member);
      const paidByThem = operations.filter(
        (operation) => operation.effect.countsAsSpending && operation.effect.payments.some((payment) => payment.member === member),
      );
      expect(figures.paid - figures.paidForOthers).toBe(spendingFigures(paidByThem, member).share);
    }
  });

  it('counts nothing for a member who paid nothing, and nothing at all without an expense', () => {
    expect(spendingFigures(operations, chloe)).toStrictEqual({
      count: 3,
      total: 5_956,
      share: 1_503 + 1_199,
      paidCount: 0,
      paid: 0,
      paidForOthers: 0,
    });
    const none = { count: 0, total: 0, share: 0, paidCount: 0, paid: 0, paidForOthers: 0 };
    expect(spendingFigures([], bruno)).toStrictEqual(none);
    expect(spendingFigures(operations.slice(3), bruno)).toStrictEqual(none);
  });
});

describe('spendingFigures of an expense with several payers', () => {
  // Alice paid 60,00 and Bruno 40,00 of 100,00 shared by Alice, Bruno and Chloé: 33,33 / 33,33 / 33,34 (e4); then Chloé paid 5,00 and Bruno
  // 1,00 of 6,00 for Bruno alone.
  const shared = liveOperations([
    change({
      id: 'e4',
      date: '2026-11-05',
      entry: {
        version: 2,
        kind: 'expense',
        payer: 'm1',
        coPayers: [{ member: 'm2', amount: 4_000 }],
        total: 10_000,
        lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 })),
      },
    }),
    change({
      id: 'taxi',
      date: '2026-11-04',
      entry: {
        version: 2,
        kind: 'expense',
        payer: 'm3',
        coPayers: [{ member: 'm2', amount: 100 }],
        total: 600,
        lines: [{ member: 'm2', amount: 600 }],
      },
    }),
  ]);

  it('counts what each payer paid, and as advanced only what went beyond their share, operation by operation', () => {
    expect(spendingFigures(shared, alice)).toMatchObject({ paidCount: 1, paid: 6_000, paidForOthers: 6_000 - 3_333 });
    // Bruno advanced 6,67 on the first and nothing on the second, where he paid 1,00 of his 6,00.
    expect(spendingFigures(shared, bruno)).toMatchObject({ share: 3_333 + 600, paidCount: 2, paid: 4_100, paidForOthers: 4_000 - 3_333 });
    expect(spendingFigures(shared, chloe)).toMatchObject({ share: 3_334, paidCount: 1, paid: 500, paidForOthers: 500 });
  });
});

describe('spendingFigures of an expense with a discount', () => {
  // 20,00 € of pizzas for the three paid by Alice, a promo code of 15,00 € for Alice alone: 5,00 € paid, her share -8,33 €.
  const [pizzas] = liveOperations([
    change({
      id: 'pizzas',
      date: '2026-11-01',
      entry: {
        version: 2,
        kind: 'expense',
        payer: 'm1',
        total: 2_000,
        lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 })),
        items: [{ amount: -1_500, members: ['m1'] }],
      },
    }),
  ]);

  it('counts what was paid, and the discount as advanced for the others, beyond what the payer paid', () => {
    const figures = spendingFigures(pizzas === undefined ? [] : [pizzas], alice);
    expect(figures).toStrictEqual({ count: 1, total: 500, share: -833, paidCount: 1, paid: 500, paidForOthers: 1_333 });
    expect(spendingFigures(pizzas === undefined ? [] : [pizzas], bruno)).toMatchObject({ total: 500, paid: 0, paidForOthers: 0 });
  });
});

describe('an income', () => {
  const income = liveOperations([
    change({
      id: 'deposit',
      date: '2026-11-06',
      kind: 'income',
      payer: 'm2',
      lines: [
        ['m1', 1_000],
        ['m2', 1_001],
      ],
    }),
    change({ id: 'refund', date: '2026-11-07', kind: 'income', payer: 'm1', lines: [['m1', 50]] }),
  ]);

  it('changes no figure of spending, whoever received it', () => {
    for (const member of [alice, bruno, chloe]) {
      expect(spendingFigures([...income, ...operations], member)).toStrictEqual(spendingFigures(operations, member));
    }
  });

  it('is counted apart from the reimbursements, never added to them', () => {
    expect(apartFigures([...income, ...operations])).toStrictEqual({
      reimbursements: { count: 1, total: 1_199 },
      incomes: { count: 2, total: 2_001 + 50 },
    });
    expect(apartFigures(operations)).toStrictEqual({ reimbursements: { count: 1, total: 1_199 }, incomes: { count: 0, total: 0 } });
    expect(apartFigures([])).toStrictEqual({ reimbursements: { count: 0, total: 0 }, incomes: { count: 0, total: 0 } });
  });
});
