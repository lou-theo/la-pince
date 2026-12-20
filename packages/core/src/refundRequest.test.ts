import { describe, expect, it } from 'vitest';

import corpus from '../fixtures/tricount-demo.json' with { type: 'json' };
import type { CurrentVersion } from './counted.ts';
import { computeEffect } from './effect.ts';
import { entrySchema } from './entry.ts';
import type { SettlingMember } from './guests.ts';
import { type MemberId, memberIdSchema, operationIdSchema } from './ids.ts';
import {
  refundRequestedResponseSchema,
  refundRequestSchema,
  refundRequestsQuerySchema,
  refundRequestsResponseSchema,
  requestedRefunds,
} from './refundRequest.ts';
import { convertTricount } from './tricount.ts';

const member = (id: string): MemberId => memberIdSchema.parse(id);
// An expense paid by `payer`, shared evenly by `members`.
const shared = (operation: string, payer: string, total: number, members: readonly string[]): CurrentVersion => ({
  id: operationIdSchema.parse(operation),
  entry: entrySchema.parse({ version: 1, kind: 'expense', payer, total, lines: members.map((id) => ({ member: id, weight: 1 })) }),
});
const owedAs = (owed: ReadonlyMap<MemberId, number>) => Object.fromEntries(owed);

describe('requestedRefunds', () => {
  // Charles pays 100.00 € shared by Charles, Rose, Gilles and Daphné, Gilles a guest settling with Rose: each owes 25.00 €, Rose carrying Gilles's.
  const members: SettlingMember[] = [
    { id: member('charles') },
    { id: member('rose') },
    { id: member('gilles'), settlesWith: member('rose') },
    { id: member('daphne') },
  ];
  const operations = [shared('dinner', 'charles', 10000, ['charles', 'rose', 'gilles', 'daphne'])];

  it('asks each debtor the amount of their suggested transfer to the creditor, to the cent, guests settling with their member', () => {
    expect(owedAs(requestedRefunds({ members, operations }, member('charles')))).toStrictEqual({ rose: 5000, daphne: 2500 });
    expect(owedAs(requestedRefunds({ members, operations }, member('rose')))).toStrictEqual({ gilles: 2500 });
  });

  it('asks nothing of anyone for a member who owes, nor for one the group owes nothing', () => {
    expect(requestedRefunds({ members, operations }, member('gilles')).size).toBe(0);
    expect(requestedRefunds({ members, operations }, member('daphne')).size).toBe(0);
    expect(requestedRefunds({ members, operations: [] }, member('charles')).size).toBe(0);
  });

  it('asks a guest of the group itself when their member is no member to settle with', () => {
    const chained = [...members.slice(0, 2), { id: member('gilles'), settlesWith: member('nobody') }, members[3] ?? { id: member('daphne') }];
    expect(owedAs(requestedRefunds({ members: chained, operations }, member('charles')))).toStrictEqual({ rose: 2500, gilles: 2500, daphne: 2500 });
  });

  it('asks each share of an odd amount, the cent left over included', () => {
    const dinner = shared('odd', 'charles', 10001, ['charles', 'rose', 'daphne']);
    const shares = new Map(
      (dinner.entry === undefined ? undefined : computeEffect(dinner.id, dinner.entry))?.shares.map(({ member: id, amount }) => [id, amount]),
    );
    expect([...shares.values()].toSorted()).toStrictEqual([3333, 3334, 3334]);
    expect(owedAs(requestedRefunds({ members: members.filter(({ id }) => id !== 'gilles'), operations: [dinner] }, member('charles')))).toStrictEqual(
      {
        rose: shares.get(member('rose')),
        daphne: shares.get(member('daphne')),
      },
    );
  });

  it('counts what the balances count: neither a deleted expense, nor one to complete, nor an income on a deleted expense', () => {
    const counted = requestedRefunds({ members, operations }, member('charles'));
    const others: CurrentVersion[] = [
      { id: operationIdSchema.parse('gone') },
      {
        id: operationIdSchema.parse('waiting'),
        entry: entrySchema.parse({ version: 3, kind: 'expense', payer: 'charles', total: 9000, participants: ['charles', 'daphne'], lines: [] }),
      },
      {
        id: operationIdSchema.parse('back'),
        refundOf: operationIdSchema.parse('gone'),
        entry: entrySchema.parse({ version: 1, kind: 'income', payer: 'daphne', total: 4000, lines: [{ member: 'charles', weight: 1 }] }),
      },
    ];
    expect(requestedRefunds({ members, operations: [...operations, ...others] }, member('charles'))).toStrictEqual(counted);
  });

  describe('on the demo corpus', () => {
    const group = convertTricount(corpus);
    const ids = new Map(group.members.map(({ id, name }) => [name, id]));
    const idOf = (name: string): MemberId => ids.get(name) ?? member(name);
    const named = (owed: ReadonlyMap<MemberId, number>) =>
      [...owed].map(([id, amount]) => [group.members.find((one) => one.id === id)?.name, amount]);

    // The transfers to Gaspard and Eulalie in transfers.test.ts, without guests then with Isidore settling with Agathe.
    it('asks the debtors of their suggested transfers', () => {
      expect(named(requestedRefunds(group, idOf('Gaspard')))).toStrictEqual([
        ['Agathe', 9131],
        ['Capucine', 4792],
      ]);
      expect(named(requestedRefunds(group, idOf('Eulalie')))).toStrictEqual([
        ['Désiré', 1809],
        ['Léandre', 4092],
        ['Agathe', 779],
      ]);
      const withGuest = group.members.map(({ id }) => (id === idOf('Isidore') ? { id, settlesWith: idOf('Agathe') } : { id }));
      expect(named(requestedRefunds({ members: withGuest, operations: group.operations }, idOf('Eulalie')))).toStrictEqual([
        ['Désiré', 1425],
        ['Léandre', 4092],
        ['Agathe', 1163],
      ]);
      expect(named(requestedRefunds({ members: withGuest, operations: group.operations }, idOf('Agathe')))).toStrictEqual([['Isidore', 384]]);
    });
  });
});

describe('the refund requests contract', () => {
  it('refuses a request to oneself', () => {
    expect(refundRequestSchema.safeParse({ creditor: 'rose', debtor: 'charles' }).success).toBe(true);
    expect(refundRequestSchema.safeParse({ creditor: 'rose', debtor: 'rose' }).error?.issues[0]?.message).toBe('debtor_is_creditor');
    expect(refundRequestSchema.safeParse({ creditor: 'rose' }).success).toBe(false);
  });

  it('reads the creditor of the read and the answers, a date of the last request optional', () => {
    expect(refundRequestsQuerySchema.parse({ member: 'rose' })).toStrictEqual({ member: 'rose' });
    const line = { debtor: 'gilles', amount: 2500, reachable: true, requestedToday: false };
    expect(refundRequestsResponseSchema.parse({ debtors: [line, { ...line, lastRequestedAt: '2026-12-20T17:46:30.000Z' }] }).debtors).toHaveLength(2);
    expect(refundRequestedResponseSchema.safeParse({ ...line, sent: true }).success).toBe(true);
    expect(refundRequestedResponseSchema.safeParse({ ...line, amount: 0, sent: true }).success).toBe(false);
    expect(refundRequestsResponseSchema.safeParse({ debtors: [{ ...line, lastRequestedAt: '20/12/2026' }] }).success).toBe(false);
  });
});
