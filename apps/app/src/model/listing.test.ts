import { memberIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { isToComplete, liveOperations, splitOperations } from './group.ts';
import { byDay, byRole, myPart } from './listing.ts';

const me = memberIdSchema.parse('m2');

const operation = (fields: Parameters<typeof change>[0]) => {
  const [live] = liveOperations([change(fields)]);
  if (live === undefined) {
    throw new Error('a live operation');
  }
  return live;
};

// 20,00 € of pizzas for m1, m2 and m3, a promo code of 15,00 € for `discounted`: 5,00 € paid by `payer`.
const pizzas = (id: string, payer: string, discounted: readonly string[]) =>
  operation({
    id,
    date: '2026-11-01',
    entry: {
      version: 2,
      kind: 'expense',
      payer,
      total: 2_000,
      lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 })),
      items: [{ amount: -1_500, members: discounted }],
    },
  });

describe('myPart', () => {
  it('says what an expense with a discount owes me when the discount outweighs my share, rather than not involved', () => {
    // Shares of 6,67 € or so each, less 15,00 € for me alone: -8,33 € for me.
    expect(myPart(pizzas('a', 'm1', ['m2']), me)).toStrictEqual({ kind: 'owed', amount: 833 });
    // Paid by me, the 5,00 € and my discount: I advanced both to the others.
    expect(myPart(pizzas('b', 'm2', ['m2']), me)).toStrictEqual({ kind: 'advanced', amount: 500 + 833 });
    // A discount for all three: my share of what was paid.
    expect(myPart(pizzas('c', 'm1', ['m1', 'm2', 'm3']), me)).toStrictEqual({ kind: 'owe', amount: 166 });
  });

  it('says what an expense puts on me: my share when another paid, what the others owe when I paid', () => {
    const lines = [
      ['m1', 1_000],
      ['m2', 2_000],
    ] as const;
    expect(myPart(operation({ id: 'a', date: '2026-11-01', payer: 'm1', lines }), me)).toStrictEqual({ kind: 'owe', amount: 2_000 });
    expect(myPart(operation({ id: 'b', date: '2026-11-01', payer: 'm2', lines }), me)).toStrictEqual({ kind: 'advanced', amount: 1_000 });
    // Paying for the others without a share is advancing all of it.
    expect(myPart(operation({ id: 'c', date: '2026-11-01', payer: 'm2', lines: [['m1', 700]] }), me)).toStrictEqual({
      kind: 'advanced',
      amount: 700,
    });
    expect(myPart(operation({ id: 'd', date: '2026-11-01', payer: 'm2', lines: [['m2', 450]] }), me)).toStrictEqual({ kind: 'own', amount: 450 });
    expect(myPart(operation({ id: 'e', date: '2026-11-01', payer: 'm1', lines: [['m3', 450]] }), me)).toStrictEqual({ kind: 'not_involved' });
  });

  it('says, when I paid with others, what I paid minus my share: advanced, still owed, or my share when the two are equal', () => {
    // Alice pays what my co-payment leaves of 100,00 shared by the three: 33,33 / 33,33 / 33,34 (e4).
    const together = (id: string, mine: number) =>
      operation({
        id,
        date: '2026-11-01',
        entry: {
          version: 2,
          kind: 'expense',
          payer: 'm1',
          coPayers: [{ member: 'm2', amount: mine }],
          total: 10_000,
          lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 })),
        },
      });
    expect(myPart(together('e4', 4_000), me)).toStrictEqual({ kind: 'advanced', amount: 667 });
    expect(myPart(together('e4', 2_000), me)).toStrictEqual({ kind: 'owe', amount: 1_333 });
    expect(myPart(together('e4', 3_333), me)).toStrictEqual({ kind: 'own', amount: 3_333 });
    // Alice, who pays the rest, reads the same way: 66,67 paid for a share of 33,33.
    expect(myPart(together('e4', 3_333), memberIdSchema.parse('m1'))).toStrictEqual({ kind: 'advanced', amount: 3_334 });
  });

  it('says what a reimbursement does for me: received, sent, or nothing', () => {
    const reimbursement = (payer: string, lines: readonly (readonly [string, number])[]) =>
      operation({ id: 'r', date: '2026-11-01', kind: 'reimbursement', payer, lines });
    expect(myPart(reimbursement('m1', [['m2', 500]]), me)).toStrictEqual({ kind: 'received', amount: 500 });
    // To several members, I received my line only.
    expect(
      myPart(
        reimbursement('m1', [
          ['m2', 300],
          ['m3', 200],
        ]),
        me,
      ),
    ).toStrictEqual({ kind: 'received', amount: 300 });
    expect(myPart(reimbursement('m2', [['m1', 500]]), me)).toStrictEqual({ kind: 'sent', amount: 500 });
    expect(myPart(reimbursement('m1', [['m3', 500]]), me)).toStrictEqual({ kind: 'not_involved' });
  });

  it('says what an income does for me: my share due, what I received beyond my share, or nothing', () => {
    const income = (payer: string, lines: readonly (readonly [string, number])[]) =>
      operation({ id: 'i', date: '2026-11-01', kind: 'income', payer, lines });
    const shared = [
      ['m1', 1_000],
      ['m2', 1_000],
      ['m3', 2_000],
    ] as const;
    expect(myPart(income('m1', shared), me)).toStrictEqual({ kind: 'owed', amount: 1_000 });
    expect(myPart(income('m2', shared), me)).toStrictEqual({ kind: 'owe', amount: 3_000 });
    expect(myPart(income('m2', [['m1', 700]]), me)).toStrictEqual({ kind: 'owe', amount: 700 });
    expect(myPart(income('m2', [['m2', 700]]), me)).toStrictEqual({ kind: 'own', amount: 700 });
    expect(myPart(income('m1', [['m3', 700]]), me)).toStrictEqual({ kind: 'not_involved' });
  });

  it('says what I owe on the income of an expense whose discount outweighed my share, and what is due to me when I received less than my share', () => {
    const entry = {
      version: 2,
      kind: 'income',
      payer: 'm1',
      total: 1_333,
      lines: [
        { member: 'm1', amount: 667 },
        { member: 'm3', amount: 666 },
      ],
      items: [{ amount: -833, members: ['m2'] }],
    };
    expect(myPart(operation({ id: 'i', date: '2026-11-01', entry }), me)).toStrictEqual({ kind: 'owe', amount: 833 });
    const together = { version: 2, kind: 'income', payer: 'm1', coPayers: [{ member: 'm2', amount: 100 }], total: 900 };
    const lines = ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 }));
    expect(myPart(operation({ id: 'i', date: '2026-11-01', entry: { ...together, lines } }), me)).toStrictEqual({ kind: 'owed', amount: 200 });
  });
});

describe('byDay', () => {
  it('cuts the list into runs of the same day, keeping its order', () => {
    const days = byDay([
      { id: 'a', operation: { date: '2026-11-03' } },
      { id: 'b', operation: { date: '2026-11-03' } },
      { id: 'c', operation: { date: '2026-11-01' } },
    ]);
    expect(days.map(({ day, operations }) => [day, operations.map((one) => one.id)])).toStrictEqual([
      ['2026-11-03', ['a', 'b']],
      ['2026-11-01', ['c']],
    ]);
    expect(byDay([])).toStrictEqual([]);
  });
});

describe('byRole', () => {
  it('puts the expenses that expect me apart from those that wait for others, me among them or not, each in order', () => {
    const toComplete = (id: string, date: string, participants: string[], lines: object[]) =>
      change({ id, date, entry: { version: 3, kind: 'expense', payer: 'm1', total: 900, participants, lines } });
    const { waiting } = splitOperations([
      toComplete('left', '2026-11-04', ['m1', 'm2'], [{ member: 'm1', amount: 100 }]),
      toComplete('others', '2026-11-03', ['m2', 'm3'], [{ member: 'm2', amount: 100 }]),
      toComplete('without-me', '2026-11-02', ['m1', 'm3'], []),
      toComplete('mine', '2026-11-01', ['m2'], []),
    ]);
    const { mine, others } = byRole(waiting.filter(isToComplete), me);
    expect(mine.map(({ id }) => id)).toStrictEqual(['left', 'mine']);
    expect(others.map(({ id }) => id)).toStrictEqual(['others', 'without-me']);
  });
});
