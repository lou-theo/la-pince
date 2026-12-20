import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';

import corpus from '../fixtures/tricount-demo.json' with { type: 'json' };
import catalogData from '../generated/emoji-catalog.json' with { type: 'json' };
import { balanceHistory, balancesOn, computeBalances } from './balances.ts';
import { computeEffect } from './effect.ts';
import { emojiCatalogSchema } from './emojiSuggestion.ts';
import { groupResponseSchema } from './group.ts';
import type { MemberId } from './ids.ts';
import { operationSchema, unknownMembers } from './operation.ts';
import { suggestTransfers } from './transfers.ts';
import { convertTricount, importedEmoji } from './tricount.ts';

const member = (uuid: string) => ({ RegistryMembershipNonUser: { uuid } });
const euros = (value: string) => ({ currency: 'EUR', value });
const share = (uuid: string, value: string) => ({ membership: member(uuid), amount: euros(value) });

const exportOf = (operations: Record<string, unknown>[], { members = ['alice', 'bob'], pagination = {} } = {}) => ({
  Response: [
    {
      Registry: {
        uuid: 'trip',
        title: 'Trip',
        memberships: members.map((uuid) => ({ RegistryMembershipNonUser: { uuid, alias: { display_name: uuid.toUpperCase() } } })),
        all_registry_entry: operations.map((operation, index) => ({
          RegistryEntry: {
            uuid: `op${String(index)}`,
            status: 'ACTIVE',
            description: `Operation ${String(index)}`,
            type_transaction: 'NORMAL',
            amount: euros('-10.00'),
            membership_owned: member('alice'),
            allocations: [share('alice', '-5.00'), share('bob', '-5.00')],
            date: '2026-11-16 15:56:50.945000',
            ...operation,
          },
        })),
      },
    },
  ],
  Pagination: { future_url: null, newer_url: null, older_url: null, ...pagination },
});

describe('convertTricount', () => {
  it("takes the tricount's emoji for the icon, and leaves out one La Pince cannot store", () => {
    const withEmoji = (emoji: unknown) => {
      const data = exportOf([]);
      Object.assign(data.Response[0]?.Registry ?? {}, { emoji });
      return convertTricount(data);
    };
    expect(withEmoji('🏖️').icon).toBe('🏖️');
    expect(withEmoji('abc')).not.toHaveProperty('icon');
    expect(withEmoji(42)).not.toHaveProperty('icon');
    expect(convertTricount(exportOf([]))).not.toHaveProperty('icon');
  });

  it('converts an expense into exact amounts paid by its owner, leaving out zero shares', () => {
    const group = convertTricount(
      exportOf([{ amount: euros('-10.01'), allocations: [share('alice', '-3.33'), share('bob', '-6.68'), share('carol', '0.00')] }], {
        members: ['alice', 'bob', 'carol'],
      }),
    );
    expect(group).toStrictEqual({
      id: 'trip',
      title: 'Trip',
      members: [
        { id: 'alice', name: 'ALICE' },
        { id: 'bob', name: 'BOB' },
        { id: 'carol', name: 'CAROL' },
      ],
      operations: [
        {
          id: 'op0',
          title: 'Operation 0',
          date: '2026-11-16',
          entry: {
            version: 1,
            kind: 'expense',
            payer: 'alice',
            total: 1001,
            lines: [
              { member: 'alice', amount: 333 },
              { member: 'bob', amount: 668 },
            ],
          },
        },
      ],
    });
  });

  it('converts a balance entry into a reimbursement to the member allocated the amount', () => {
    const [operation] = convertTricount(
      exportOf([{ type_transaction: 'BALANCE', amount: euros('-20.00'), allocations: [share('bob', '-20.00'), share('alice', '-0.00')] }]),
    ).operations;
    expect(operation?.entry).toStrictEqual({
      version: 1,
      kind: 'reimbursement',
      payer: 'alice',
      total: 2000,
      lines: [{ member: 'bob', amount: 2000 }],
    });
  });

  it('gives each operation the time it was entered in Tricount, UTC to the millisecond, a change made afterwards keeping it', () => {
    const group = convertTricount(
      exportOf([{ created: '2026-11-21 22:12:05.123456', updated: '2026-11-30 08:00:00.000000' }, { created: '2026-11-21 22:12:05.000000' }, {}]),
    );
    expect(group.operations.map((operation) => operation.recordedAt)).toStrictEqual([
      '2026-11-21T22:12:05.123Z',
      '2026-11-21T22:12:05.000Z',
      undefined,
    ]);
    expect(group.operations[2]).not.toHaveProperty('recordedAt');
    // Accepted by the sync contract as the time a phone gives.
    const [entered] = group.operations;
    expect(operationSchema.parse({ ...entered, revisionId: 'r1' })).toMatchObject({ recordedAt: '2026-11-21T22:12:05.123Z' });
  });

  it.each([
    ['an income', [{ amount: euros('10.00'), allocations: [share('alice', '5.00'), share('bob', '5.00')] }], 'income_not_supported'],
    ['a positive share in an expense', [{ allocations: [share('alice', '-15.00'), share('bob', '5.00')] }], 'income_not_supported'],
    ['an amount without two decimals', [{ amount: euros('-10.0') }], 'invalid_amount'],
    ['an amount above the cap', [{ amount: euros('-100000000.00') }], 'invalid_amount'],
    ['another currency', [{ amount: { currency: 'USD', value: '-10.00' } }], '"currency"'],
    ['shares that do not add up to the amount', [{ amount: euros('-10.01') }], 'total_mismatch'],
    ['an operation without any non-zero share', [{ amount: euros('0.00'), allocations: [share('bob', '0.00')] }], 'too_small'],
    ['a member allocated twice', [{ allocations: [share('alice', '-10.00'), share('alice', '0.00')] }], 'duplicate_allocation'],
    [
      'a reimbursement to two members',
      [{ type_transaction: 'BALANCE', allocations: [share('alice', '-5.00'), share('bob', '-5.00')] }],
      'unsupported_reimbursement',
    ],
    ['a reimbursement to its payer', [{ type_transaction: 'BALANCE', allocations: [share('alice', '-10.00')] }], 'unsupported_reimbursement'],
    ['a member missing from the group', [{ membership_owned: member('mallory') }], 'unknown_member'],
    [
      'a member missing from the group with a zero share',
      [{ allocations: [share('alice', '-5.00'), share('bob', '-5.00'), share('mallory', '0.00')] }],
      'unknown_member',
    ],
    ['an amount with an unexpected field', [{ amount: { currency: 'EUR', value: '-10.00', rate: '1' } }], 'unrecognized_keys'],
    ['two operations with the same identifier', [{ uuid: 'op' }, { uuid: 'op' }], 'duplicate_operation'],
    ['a membership wrapped with two kinds', [{ membership_owned: { A: { uuid: 'alice' }, B: { uuid: 'bob' } } }], 'invalid_membership'],
    ['a membership wrapped with no kind', [{ membership_owned: {} }], 'invalid_membership'],
    ['an unknown kind of operation', [{ type_transaction: 'INCOME' }], '"type_transaction"'],
    ['a deleted operation', [{ status: 'DELETED' }], '"status"'],
    ['a day that does not exist', [{ date: '2026-02-30 12:00:00.000000' }], 'invalid_date'],
    ['a date without a time', [{ date: '2026-11-16' }], 'invalid_date'],
    ['an entry time without its microseconds', [{ created: '2026-11-16 15:56:50.945' }], 'invalid_created'],
    ['an entry time with an offset', [{ created: '2026-11-16T15:56:50.945000+01:00' }], 'invalid_created'],
    ['an entry time that does not exist', [{ created: '2026-11-16 25:56:50.945000' }], 'invalid_created'],
    ['an entry time that is not text', [{ created: 1763308610 }], '"created"'],
    // Bounds of the sync contract, so that an import never fails halfway through its batches.
    ['an empty description', [{ description: '' }], '"description"'],
    ['a description over 100 characters', [{ description: 'a'.repeat(101) }], '"description"'],
  ])('rejects %s', (_, operations, issue) => {
    const convert = () => convertTricount(exportOf(operations));
    expect(convert).toThrow(ZodError);
    expect(convert).toThrow(issue);
  });

  it('rejects a member name or a group title the sync contract would reject', () => {
    expect(() => convertTricount(exportOf([], { members: ['alice', 'b'.repeat(51)] }))).toThrow('"display_name"');
    const untitled: unknown = JSON.parse(JSON.stringify(exportOf([])).replace('"title":"Trip"', '"title":""'));
    expect(() => convertTricount(untitled)).toThrow('"title"');
  });

  it('rejects a member listed twice', () => {
    expect(() => convertTricount(exportOf([], { members: ['alice', 'alice'] }))).toThrow('duplicate_member');
  });

  it('rejects an export that announces another page', () => {
    expect(() => convertTricount(exportOf([], { pagination: { older_url: '/older' } }))).toThrow('partial_export');
  });

  it.each([
    ['shares that do not add up', { amount: euros('-10.01') }, 'all_registry_entry.1.RegistryEntry.entry.total'],
    ['a repeated identifier', { uuid: 'op0' }, 'all_registry_entry.1'],
    ['a member missing from the group', { membership_owned: member('mallory') }, 'all_registry_entry.1'],
  ])('locates %s in the faulty operation', (_, operation, path) => {
    const result = (() => {
      try {
        return convertTricount(exportOf([{}, operation]));
      } catch (error) {
        return error;
      }
    })();
    expect(result).toBeInstanceOf(ZodError);
    expect((result as ZodError).issues.map((issue) => issue.path.join('.'))).toStrictEqual([`Response.0.Registry.${path}`]);
  });
});

// Anonymised export of the group's tricount on 25/11/2026: members renamed, titles invented, identifiers replaced; dates, amounts and splits kept.
describe('demo corpus', () => {
  const group = convertTricount(corpus);
  const effects = group.operations.map((operation) => computeEffect(operation.id, operation.entry));
  const balances = computeBalances(effects);
  const names = new Map(group.members.map(({ id, name }) => [id, name]));

  it('keeps every member and operation', () => {
    expect([group.members.length, group.operations.length]).toStrictEqual([14, 266]);
  });

  it('gives a group and operations the sync contract accepts', () => {
    expect(groupResponseSchema.safeParse({ title: group.title, members: group.members }).success).toBe(true);
    const members = new Set(group.members.map((groupMember) => groupMember.id));
    for (const operation of group.operations) {
      const sent = operationSchema.parse({ ...operation, revisionId: `${operation.id}-1` });
      expect(unknownMembers(sent, members)).toStrictEqual([]);
    }
  });

  it('finds 10 226,89 € spent and 1 131,19 € reimbursed', () => {
    const total = (countsAsSpending: boolean) =>
      effects.filter((effect) => effect.countsAsSpending === countsAsSpending).reduce((sum, effect) => sum + effect.total, 0);
    expect([total(true), total(false)]).toStrictEqual([1_022_689, 113_119]);
  });

  it('gives every operation the payer and the shares of the export, to the cent', () => {
    // Read from the raw corpus, without the conversion: payer, then non-zero shares in cents, ordered by member.
    const expected = corpus.Response[0]?.Registry.all_registry_entry.map(({ RegistryEntry: operation }) => ({
      payers: [operation.membership_owned.RegistryMembershipNonUser.uuid],
      shares: operation.allocations
        .map((allocation) => ({
          member: allocation.membership.RegistryMembershipNonUser.uuid,
          cents: -Number(allocation.amount.value.replace('.', '')),
        }))
        .filter((line) => line.cents !== 0)
        .toSorted((a, b) => (a.member < b.member ? -1 : 1)),
    }));
    const actual = effects.map((effect) => ({
      payers: effect.payments.map((payment) => payment.member),
      shares: effect.shares.map((line) => ({ member: line.member, cents: line.amount })),
    }));
    expect(actual).toStrictEqual(expected);
  });

  const byName = (computed: ReadonlyMap<MemberId, number>) =>
    Object.fromEntries([...computed].map(([id, balance]) => [names.get(id) ?? id, balance]));
  // From a Python script over the same corpus, without this code: the owner of each operation credited its amount, each allocated member debited
  // their allocation.
  const expectedBalances = {
    Agathe: -9910,
    Basile: 4576,
    Capucine: -5541,
    Désiré: -4690,
    Eulalie: 6680,
    Firmin: -300,
    Gaspard: 13923,
    Honorine: -2499,
    Isidore: -384,
    Joséphine: 3548,
    Léandre: -4092,
    Mélusine: -1,
    Octave: 0,
    Philibert: -1310,
  };

  it('finds the balances computed from the export outside this code', () => {
    expect(byName(balances)).toStrictEqual(expectedBalances);
  });

  it('ends the history of the balances, each operation at its date, on those same balances', () => {
    const dated = group.operations.map((operation) => ({ date: operation.date, effect: computeEffect(operation.id, operation.entry) }));
    const history = balanceHistory(dated);
    expect(history.at(-1)?.day).toBe('2026-11-25');
    expect(byName(balancesOn(history, '2026-11-25'))).toStrictEqual(expectedBalances);
    // A window of the last 30 days starts from what the months before left, not from zero.
    const before = computeBalances(dated.filter(({ date }) => date <= '2026-10-26').map(({ effect }) => effect));
    expect(balancesOn(history, '2026-10-26')).toStrictEqual(before);
    expect([...before.values()].some((balance) => balance !== 0)).toBe(true);
  });

  it('suggests transfers that settle every balance', () => {
    const settled = new Map(balances);
    for (const transfer of suggestTransfers(balances)) {
      settled.set(transfer.from, (settled.get(transfer.from) ?? 0) + transfer.amount);
      settled.set(transfer.to, (settled.get(transfer.to) ?? 0) - transfer.amount);
    }
    expect([...settled.values()].every((balance) => balance === 0)).toBe(true);
  });
});

describe('importedEmoji', () => {
  const catalog = emojiCatalogSchema.parse(catalogData);
  const [expense, reimbursement] = convertTricount(
    exportOf([{ description: 'Raclette' }, { type_transaction: 'BALANCE', description: 'Raclette', allocations: [share('bob', '-10.00')] }]),
  ).operations;

  it('writes 🤝 on a reimbursement and the first emoji its title suggests on an expense', () => {
    expect(expense === undefined ? undefined : importedEmoji(expense, catalog)).toBe('🧀');
    expect(reimbursement === undefined ? undefined : importedEmoji(reimbursement, catalog)).toBe('🤝');
  });

  it('gives an emoji to every operation of the demo corpus, whose invented titles the house words cover', () => {
    const { operations } = convertTricount(corpus);
    expect(operations.filter((operation) => importedEmoji(operation, catalog) === undefined)).toStrictEqual([]);
  });

  it('compares the last word of the title whole, the title being written in full', () => {
    const [operation] = convertTricount(exportOf([{ description: 'Piz' }])).operations;
    expect(operation === undefined ? 'none' : importedEmoji(operation, catalog)).toBeUndefined();
  });
});
