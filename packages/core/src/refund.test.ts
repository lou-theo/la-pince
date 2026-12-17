import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type Cents, MAX_CENTS, type SignedCents } from './amount.ts';
import { computeBalances } from './balances.ts';
import { computeEffect, type Effect, type Share } from './effect.ts';
import { type FullEntry, fullEntrySchema, paidOf } from './entry.ts';
import { compareIds, memberIdSchema, type OperationId, operationIdSchema } from './ids.ts';
import { followsRefund, incomeEntry, type RefundedExpense, refundMembers, refundReceiver, refundShares } from './refund.ts';

// Members named from the demo corpus's list of invented first names.
const pool = ['agathe', 'basile', 'capucine', 'gaspard', 'isidore', 'leonie'].map((name) => memberIdSchema.parse(name));
const [agathe, basile, capucine, gaspard, isidore] = pool as [
  (typeof pool)[0],
  (typeof pool)[0],
  (typeof pool)[0],
  (typeof pool)[0],
  (typeof pool)[0],
];
const id = (value: string): OperationId => operationIdSchema.parse(value);
const cents = (amount: number) => amount as Cents;
const shares = (amounts: Record<string, number>): Share[] =>
  Object.entries(amounts).map(([member, amount]) => ({ member: memberIdSchema.parse(member), amount: amount as SignedCents }));
const amountsOf = (list: readonly Share[]) => Object.fromEntries(list.map(({ member, amount }) => [member, amount]));
const sum = (list: readonly Share[]) => list.reduce((total, share) => total + share.amount, 0);

const evenly = (total: number, members: readonly string[], payer = 'basile'): FullEntry =>
  fullEntrySchema.parse({ version: 1, kind: 'expense', payer, total, lines: members.map((member) => ({ member, weight: 1 })) });
const chalet = computeEffect(id('chalet'), evenly(12_000, ['agathe', 'basile', 'gaspard', 'isidore']));
// 20,00 of pizzas for three, 5,00 paid with a code of 15,00 for Agathe, whose share goes below zero.
const pizzas = computeEffect(
  id('pizzas'),
  fullEntrySchema.parse({
    version: 2,
    kind: 'expense',
    payer: 'basile',
    total: 2000,
    lines: ['agathe', 'basile', 'gaspard'].map((member) => ({ member, weightHundredths: 100 })),
    items: [{ amount: -1500, members: ['agathe'] }],
  }),
);

const incomeEffect = (income: OperationId, list: readonly Share[]): Effect => {
  const entry = incomeEntry(basile, [], list);
  if (entry === undefined) {
    throw new Error('no valid entry');
  }
  return computeEffect(income, entry);
};
const balancesOf = (effects: readonly Effect[]) => [...computeBalances(effects).values()];

// Expenses with fixed amounts, weights, separate amounts and discounts; a small cap makes ties, and so the rotation, frequent.
const expenses = (cap: number) =>
  fc
    .record({
      members: fc.uniqueArray(
        fc.record({
          member: fc.constantFrom(...pool),
          share: fc.oneof(fc.record({ amount: fc.integer({ min: 1, max: cap }) }), fc.record({ weightHundredths: fc.integer({ min: 1, max: 400 }) })),
        }),
        { minLength: 1, selector: (line) => line.member },
      ),
      items: fc.array(
        fc.record({
          amount: fc.integer({ min: -cap, max: cap }).filter((amount) => amount !== 0),
          members: fc.uniqueArray(fc.constantFrom(...pool), { minLength: 1 }),
        }),
        { maxLength: 3 },
      ),
      extra: fc.integer({ min: 1, max: 2 * cap }),
      operation: fc.stringMatching(/^[a-z0-9]{1,12}$/),
    })
    .map(({ members, items, extra, operation }) => {
      const lines = members.map(({ member, share }) => ({ member, ...share }));
      const taken =
        lines.reduce((total, line) => total + ('amount' in line ? line.amount : 0), 0) +
        items.reduce((total, item) => total + Math.max(item.amount, 0), 0);
      const total = taken + (lines.some((line) => 'weightHundredths' in line) ? extra : 0);
      const entry = { version: 2, kind: 'expense', payer: 'basile', total, lines, ...(items.length > 0 && { items }) };
      return paidOf({ total, items }) > 0 ? computeEffect(id(operation), fullEntrySchema.parse(entry)) : undefined;
    })
    .filter((effect) => effect !== undefined);
// An income either follows the rule or is shared out by hand, between anyone.
const incomes = (cap: number) =>
  fc.array(
    fc.record({
      operation: fc.stringMatching(/^[a-z0-9]{1,12}$/).map(id),
      amount: fc.integer({ min: 1, max: cap }).map(cents),
      byHand: fc.option(fc.uniqueArray(fc.constantFrom(...pool), { minLength: 1 })),
    }),
    { maxLength: 4 },
  );

describe('refundShares', () => {
  it('gives back each share when the whole amount comes back', () => {
    expect(amountsOf(refundShares(id('income'), cents(12_000), { effect: chalet, refunds: [] }))).toStrictEqual(amountsOf(chalet.shares));
  });

  it('brings the balances back to zero under another id, where the same equal split computed again leaves a cent', () => {
    const members = ['agathe', 'basile', 'gaspard'];
    const expense = computeEffect(id('e1'), evenly(10_000, members));
    for (const income of ['a', 'b', 'c', 'd', 'e', 'f'].map(id)) {
      const back = incomeEffect(income, refundShares(income, cents(10_000), { effect: expense, refunds: [] }));
      expect(balancesOf([expense, back])).toStrictEqual([0, 0, 0]);
    }
    const again = ['a', 'b', 'c', 'd', 'e', 'f'].map((income) => computeEffect(id(income), { ...evenly(10_000, members), kind: 'income' }));
    expect(again.some((back) => balancesOf([expense, back]).some((balance) => balance !== 0))).toBe(true);
  });

  it('shares a part in proportion, then the rest to what each is still owed', () => {
    const first = refundShares(id('first'), cents(4000), { effect: chalet, refunds: [] });
    expect(amountsOf(first)).toStrictEqual({ agathe: 1000, basile: 1000, gaspard: 1000, isidore: 1000 });
    const rest = refundShares(id('rest'), cents(8000), { effect: chalet, refunds: [first] });
    expect(amountsOf(rest)).toStrictEqual({ agathe: 2000, basile: 2000, gaspard: 2000, isidore: 2000 });
  });

  it('leaves out who already got their whole share back', () => {
    const toIsidore = shares({ isidore: 3000 });
    expect(amountsOf(refundShares(id('next'), cents(4500), { effect: chalet, refunds: [toIsidore] }))).toStrictEqual({
      agathe: 1500,
      basile: 1500,
      gaspard: 1500,
    });
  });

  it('takes back a discount from the member it went to', () => {
    const back = refundShares(id('income'), cents(500), { effect: pizzas, refunds: [] });
    expect(amountsOf(back)).toStrictEqual(amountsOf(pizzas.shares));
    expect(amountsOf(back)).toMatchObject({ agathe: -833 });
    expect(balancesOf([pizzas, incomeEffect(id('income'), back)])).toStrictEqual([0, 0, 0]);
  });

  it('shares what goes beyond the rest in proportion to the expense', () => {
    expect(amountsOf(refundShares(id('income'), cents(15_000), { effect: chalet, refunds: [] }))).toStrictEqual({
      agathe: 3750,
      basile: 3750,
      gaspard: 3750,
      isidore: 3750,
    });
    expect(amountsOf(refundShares(id('income'), cents(11_000), { effect: chalet, refunds: [shares({ isidore: 3000 })] }))).toStrictEqual({
      agathe: 3500,
      basile: 3500,
      gaspard: 3500,
      isidore: 500,
    });
    // Nothing left to give back, or less than nothing.
    for (const given of [12_000, 15_000]) {
      const refunds = [refundShares(id('first'), cents(given), { effect: chalet, refunds: [] })];
      expect(amountsOf(refundShares(id('again'), cents(4000), { effect: chalet, refunds }))).toStrictEqual({
        agathe: 1000,
        basile: 1000,
        gaspard: 1000,
        isidore: 1000,
      });
    }
  });

  it('writes no share at zero and still knows the members concerned', () => {
    const expense = { effect: chalet, refunds: [] };
    const back = refundShares(id('income'), cents(2), expense);
    expect(back.map((share) => share.amount)).toStrictEqual([1, 1]);
    expect(refundMembers(expense)).toStrictEqual([agathe, basile, gaspard, isidore]);
    expect(refundMembers({ effect: chalet, refunds: [shares({ isidore: 3000 })] })).toStrictEqual([agathe, basile, gaspard]);
    expect(refundMembers({ effect: chalet, refunds: [shares({ isidore: 12_000 })] })).toStrictEqual([agathe, basile, gaspard, isidore]);
  });

  it('stays exact on the largest amounts', () => {
    const largest = computeEffect(id('largest'), evenly(MAX_CENTS, ['agathe', 'basile', 'gaspard']));
    const part = refundShares(id('income'), cents(MAX_CENTS - 1), { effect: largest, refunds: [] });
    expect(sum(part)).toBe(MAX_CENTS - 1);
    expect(part.every((share) => Math.abs(share.amount - MAX_CENTS / 3) <= 1)).toBe(true);
  });

  it('brings the balances back to before the expense once all that is left comes back, whatever came before', () => {
    fc.assert(
      fc.property(
        fc.oneof(expenses(12), expenses(1_000_000)).chain((expense) => fc.tuple(fc.constant(expense), incomes(expense.total))),
        ([expense, drawn]) => {
          const refunds: Share[][] = [];
          const effects: Effect[] = [expense];
          for (const { operation, amount, byHand } of drawn) {
            const list =
              byHand === null
                ? refundShares(operation, amount, { effect: expense, refunds })
                : [...computeEffect(operation, evenly(amount, byHand)).shares];
            refunds.push(list);
            effects.push(incomeEffect(operation, list));
          }
          const rest = expense.total - refunds.reduce((total, list) => total + sum(list), 0);
          fc.pre(rest > 0);
          const last = id('the-rest');
          effects.push(incomeEffect(last, refundShares(last, cents(rest), { effect: expense, refunds })));
          expect(balancesOf(effects).every((balance) => balance === 0)).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('sums to the amount, each share less than a cent from the exact one, whatever the order given', () => {
    fc.assert(
      fc.property(
        expenses(1000).chain((expense) => fc.tuple(fc.constant(expense), fc.integer({ min: 1, max: 2 * expense.total }))),
        ([expense, amount]) => {
          const back = refundShares(id('income'), cents(amount), { effect: expense, refunds: [] });
          expect(sum(back)).toBe(amount);
          expect(back.map((share) => share.member)).toStrictEqual(back.map((share) => share.member).toSorted(compareIds));
          const got = amountsOf(back);
          for (const { member, amount: share } of expense.shares) {
            expect(Math.abs((got[member] ?? 0) - (share * amount) / expense.total)).toBeLessThan(1);
          }
          const turned = { effect: { ...expense, shares: expense.shares.toReversed() }, refunds: [] };
          expect(refundShares(id('income'), cents(amount), turned)).toStrictEqual(back);
        },
      ),
    );
  });
});

describe('followsRefund', () => {
  const expense: RefundedExpense = { effect: chalet, refunds: [] };

  it('accepts the shares of the rule, a cent apart included', () => {
    expect(followsRefund(shares({ agathe: 1000, basile: 1000, gaspard: 1000, isidore: 1000 }), id('income'), cents(4000), expense)).toBe(true);
    expect(followsRefund(shares({ agathe: 1001, basile: 999, gaspard: 1000, isidore: 1000 }), id('income'), cents(4000), expense)).toBe(true);
  });

  it('refuses a split of its own', () => {
    expect(followsRefund(shares({ agathe: 1002, basile: 998, gaspard: 1000, isidore: 1000 }), id('income'), cents(4000), expense)).toBe(false);
    expect(followsRefund(shares({ isidore: 4000 }), id('income'), cents(4000), expense)).toBe(false);
    expect(followsRefund(shares({ capucine: 4000 }), id('income'), cents(4000), expense)).toBe(false);
  });

  it('still recognises the first of two incomes once the second one is noted', () => {
    fc.assert(
      fc.property(
        expenses(1000)
          .filter((effect) => effect.total > 2)
          .chain((effect) => fc.tuple(fc.constant(effect), fc.integer({ min: 1, max: effect.total - 2 })))
          .chain(([effect, first]) => fc.tuple(fc.constant(effect), fc.constant(first), fc.integer({ min: 1, max: effect.total - first - 1 }))),
        ([effect, first, second]) => {
          // Shares below zero left aside: in proportion to a small rest, they move by more than a cent.
          fc.pre(effect.shares.every((share) => share.amount > 0));
          const one = refundShares(id('one'), cents(first), { effect, refunds: [] });
          const two = refundShares(id('two'), cents(second), { effect, refunds: [one] });
          expect(followsRefund(one, id('one'), cents(first), { effect, refunds: [two] })).toBe(true);
        },
      ),
    );
  });
});

describe('incomeEntry', () => {
  it('writes fixed amounts in version 1 for one receiver and no share below zero', () => {
    expect(incomeEntry(basile, [], shares({ agathe: 1000, basile: 3000 }))).toStrictEqual({
      version: 1,
      kind: 'income',
      payer: 'basile',
      lines: [
        { member: 'agathe', amount: 1000 },
        { member: 'basile', amount: 3000 },
      ],
    });
  });

  it('writes a share below zero as a discount of its member, and several receivers, in version 2', () => {
    expect(incomeEntry(basile, [], pizzas.shares)).toMatchObject({
      version: 2,
      total: 1333,
      items: [{ amount: -833, members: ['agathe'] }],
    });
    const several = incomeEntry(basile, [{ member: agathe, amount: cents(1500) }], shares({ agathe: 1000, basile: 3000 }));
    expect(several).toMatchObject({ version: 2, total: 4000, coPayers: [{ member: 'agathe', amount: 1500 }] });
    expect(several).not.toHaveProperty('items');
  });

  it('gives back the shares it was written from, under any id', () => {
    fc.assert(
      fc.property(expenses(1000), (expense) => {
        expect(incomeEffect(id('any'), expense.shares)).toMatchObject({ direction: 'received', total: expense.total, shares: expense.shares });
      }),
    );
  });

  it('gives nothing for amounts no entry holds', () => {
    expect(incomeEntry(basile, [], [])).toBeUndefined();
    expect(incomeEntry(basile, [{ member: agathe, amount: cents(4000) }], shares({ agathe: 4000 }))).toBeUndefined();
  });
});

describe('refundReceiver', () => {
  const paidBy = (payer: string, coPayers: Record<string, number>, total = 12_000): FullEntry =>
    fullEntrySchema.parse({
      version: 2,
      kind: 'expense',
      payer,
      coPayers: Object.entries(coPayers).map(([member, amount]) => ({ member, amount })),
      total,
      lines: [{ member: 'gaspard', weightHundredths: 100 }],
    });
  const receiver = (entry: FullEntry, me = capucine) => refundReceiver(entry, computeEffect(id('e1'), entry), me);

  it('names who paid, alone or the most', () => {
    expect(receiver(evenly(12_000, ['agathe']))).toBe(basile);
    expect(receiver(paidBy('basile', { agathe: 5000 }))).toBe(basile);
    expect(
      receiver(fullEntrySchema.parse({ version: 2, kind: 'expense', payer: 'isidore', total: 500, lines: [{ member: 'agathe', amount: 500 }] })),
    ).toBe(isidore);
    expect(receiver(paidBy('basile', { agathe: 7000 }), basile)).toBe(agathe);
  });

  it('names me on a tie I am in, else the first payer entered', () => {
    expect(receiver(paidBy('basile', { agathe: 6000 }), agathe)).toBe(agathe);
    expect(receiver(paidBy('basile', { agathe: 6000 }))).toBe(basile);
    expect(receiver(paidBy('basile', { isidore: 5000, agathe: 5000 }))).toBe(isidore);
    const entry = paidBy('basile', { agathe: 6000 });
    expect(refundReceiver(entry, computeEffect(id('e1'), entry), undefined)).toBe(basile);
  });
});
