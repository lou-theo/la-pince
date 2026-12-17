// Cases marked “Spliit” are adapted from Spliit (https://github.com/spliit-app/spliit, src/lib/balances.test.ts at commit f293974),
// MIT License, Copyright (c) 2023 Sebastien Castiel.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { computeBalances } from './balances.ts';
import { computeEffect, type Effect } from './effect.ts';
import { fullEntrySchema } from './entry.ts';
import { operationIdSchema } from './ids.ts';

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
