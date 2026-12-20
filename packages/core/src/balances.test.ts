// Cases marked “Spliit” are adapted from Spliit (https://github.com/spliit-app/spliit, src/lib/balances.test.ts at commit f293974),
// MIT License, Copyright (c) 2023 Sebastien Castiel.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { balanceHistory, balancesOn, computeBalances } from './balances.ts';
import { computeEffect, type Effect } from './effect.ts';
import { fullEntrySchema } from './entry.ts';
import { memberIdSchema, operationIdSchema } from './ids.ts';

const evenly = (operationId: string, payer: string, total: number, members: string[], kind = 'expense'): Effect =>
  computeEffect(
    operationIdSchema.parse(operationId),
    fullEntrySchema.parse({ version: 1, kind, payer, total, lines: members.map((member) => ({ member, weight: 1 })) }),
  );

describe('computeBalances', () => {
  it('splits an expense evenly between the members involved (Spliit)', () => {
    expect(computeBalances([evenly('e1', 'alice', 3000, ['alice', 'bob'])])).toStrictEqual(
      new Map([
        ['alice', 1500],
        ['bob', -1500],
      ]),
    );
  });

  it('counts a reimbursement like any other operation (Spliit)', () => {
    const balances = computeBalances([evenly('e1', 'alice', 3000, ['alice', 'bob']), evenly('r1', 'bob', 1500, ['alice'], 'reimbursement')]);
    expect([...balances.values()]).toStrictEqual([0, 0]);
  });

  it('counts an income the other way round: who received it owes the others their share', () => {
    const balances = computeBalances([evenly('i1', 'alice', 3000, ['alice', 'bob', 'carol'], 'income')]);
    expect(balances).toStrictEqual(
      new Map([
        ['alice', -2000],
        ['bob', 1000],
        ['carol', 1000],
      ]),
    );
  });

  it('sums to zero for an expense split seven ways (Spliit)', () => {
    const balances = computeBalances([evenly('e1', 'alice', 10000, ['alice', 'bob', 'carol', 'dave', 'eve', 'frank', 'grace'])]);
    expect([...balances.values()].reduce((sum, balance) => sum + balance, 0)).toBe(0);
  });

  it('has no balance without operations', () => {
    expect(computeBalances([])).toStrictEqual(new Map());
  });

  const members = ['alice', 'bob', 'carol', 'dave', 'eve', 'frank'];
  const effects = fc.array(
    fc.record({
      operationId: fc.uuid(),
      payer: fc.constantFrom(...members),
      total: fc.integer({ min: 1, max: 10_000_000 }),
      involved: fc.uniqueArray(fc.constantFrom(...members), { minLength: 1 }),
      kind: fc.constantFrom('expense', 'reimbursement'),
    }),
    { maxLength: 50 },
  );

  it('always sums to zero, each balance of expenses and reimbursements being what the member paid minus their shares', () => {
    fc.assert(
      fc.property(effects, (generated) => {
        const computed = generated.map(({ operationId, payer, total, involved, kind }) => evenly(operationId, payer, total, involved, kind));
        const balances = computeBalances(computed);
        expect([...balances.values()].reduce((sum, balance) => sum + balance, 0)).toBe(0);
        for (const [member, balance] of balances) {
          const paid = computed
            .flatMap((effect) => effect.payments.filter((payment) => payment.member === member))
            .reduce((sum, payment) => sum + payment.amount, 0);
          const owed = computed
            .flatMap((effect) => effect.shares.filter((share) => share.member === member))
            .reduce((sum, share) => sum + share.amount, 0);
          expect(balance).toBe(paid - owed);
        }
      }),
    );
  });
});

describe('balanceHistory and balancesOn', () => {
  // Alice pays 30.00 for her and Bob on the 3rd, Bob 12.00 for the three of them on the 10th; Carol joins on the 10th.
  const dinner = { date: '2026-03-03', effect: evenly('e1', 'alice', 3000, ['alice', 'bob']) };
  const taxi = { date: '2026-03-10', effect: evenly('e2', 'bob', 1200, ['alice', 'bob', 'carol']) };
  const history = balanceHistory([taxi, dinner]);
  const carol = memberIdSchema.parse('carol');

  it('steps once per day that has operations, oldest first, whatever the order given', () => {
    expect(history).toStrictEqual([
      {
        day: '2026-03-03',
        balances: new Map([
          ['alice', 1500],
          ['bob', -1500],
        ]),
      },
      {
        day: '2026-03-10',
        balances: new Map([
          ['alice', 1100],
          ['bob', -700],
          ['carol', -400],
        ]),
      },
    ]);
  });

  it('counts every operation up to the day, those before a window included, and nothing after', () => {
    expect(balancesOn(history, '2026-03-02')).toStrictEqual(new Map());
    expect(balancesOn(history, '2026-03-03')).toStrictEqual(
      new Map([
        ['alice', 1500],
        ['bob', -1500],
      ]),
    );
    // A day without operations keeps the balances of the day before; a window opening on the 5th starts from them, not from zero.
    expect(balancesOn(history, '2026-03-05')).toStrictEqual(
      new Map([
        ['alice', 1500],
        ['bob', -1500],
      ]),
    );
    expect(balancesOn(history, '2026-03-10').get(carol)).toBe(-400);
    expect(balancesOn(history, '2027-01-01')).toStrictEqual(history[1]?.balances);
  });

  it('leaves a member who joined late out of the days before their first operation', () => {
    expect(balancesOn(history, '2026-03-09').has(carol)).toBe(false);
  });

  it('sums the operations of a same day into a single step, reimbursements and incomes as the balances do', () => {
    const day = '2026-04-01';
    const sameDay = [
      { date: day, effect: evenly('e1', 'alice', 3000, ['alice', 'bob']) },
      { date: day, effect: evenly('r1', 'bob', 1500, ['alice'], 'reimbursement') },
      { date: day, effect: evenly('i1', 'carol', 900, ['alice', 'bob', 'carol'], 'income') },
    ];
    const steps = balanceHistory(sameDay);
    expect(steps).toStrictEqual([
      {
        day,
        balances: new Map([
          ['alice', 300],
          ['bob', 300],
          ['carol', -600],
        ]),
      },
    ]);
    expect(steps[0]?.balances).toStrictEqual(computeBalances(sameDay.map(({ effect }) => effect)));
  });

  it('has no step without operations', () => {
    expect(balanceHistory([])).toStrictEqual([]);
    expect(balancesOn([], '2026-03-03')).toStrictEqual(new Map());
  });

  const members = ['alice', 'bob', 'carol', 'dave'];
  const dayOf = fc.integer({ min: 1, max: 28 }).map((day) => `2026-02-${String(day).padStart(2, '0')}`);
  const dated = fc.array(
    fc.record({
      operationId: fc.uuid(),
      date: dayOf,
      payer: fc.constantFrom(...members),
      total: fc.integer({ min: 1, max: 10_000_000 }),
      involved: fc.uniqueArray(fc.constantFrom(...members), { minLength: 1 }),
      kind: fc.constantFrom('expense', 'reimbursement', 'income'),
    }),
    { maxLength: 30 },
  );

  it('gives on any day the balances of the operations dated up to it, the last step those of every operation', () => {
    fc.assert(
      fc.property(dated, dayOf, (generated, day) => {
        const operations = generated.map(({ operationId, date, payer, total, involved, kind }) => ({
          date,
          effect: evenly(operationId, payer, total, involved, kind),
        }));
        const steps = balanceHistory(operations);
        expect(steps.map((step) => step.day)).toStrictEqual([...new Set(generated.map(({ date }) => date))].toSorted());
        const upTo = (last: string) => computeBalances(operations.filter((operation) => operation.date <= last).map(({ effect }) => effect));
        expect(balancesOn(steps, day)).toStrictEqual(upTo(day));
        expect(steps.at(-1)?.balances ?? new Map()).toStrictEqual(upTo('9999-12-31'));
      }),
    );
  });
});
