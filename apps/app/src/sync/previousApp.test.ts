import { type Change, groupResponseSchema, memberSchema, operationSchema } from '@la-pince/core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { groupTotals } from '../model/group.ts';
import { change, fakeServer, json } from '../testing/fake-server.ts';
import { createApiClient, type Fetch } from './client.ts';
import { createGroupStore, type GroupState } from './groupStore.ts';

// What the app read of a page of changes before the incomes, then before the expenses to complete, copied and never to change: an entry is strict and
// knows its kinds and versions alone, while a revision leaves out a field of its root it does not know.
const id = z.string().min(1).max(64);
const amount = z.int();
const entryOf = (kinds: { readonly v1: readonly string[]; readonly v2: readonly string[] }) =>
  z.discriminatedUnion('version', [
    z.strictObject({
      version: z.literal(1),
      kind: z.enum(kinds.v1),
      payer: id,
      total: amount.optional(),
      lines: z.array(z.union([z.strictObject({ member: id, amount }), z.strictObject({ member: id, weight: z.int() })])),
    }),
    z.strictObject({
      version: z.literal(2),
      kind: z.enum(kinds.v2),
      payer: id,
      coPayers: z.array(z.strictObject({ member: id, amount })).optional(),
      total: amount,
      lines: z.array(z.union([z.strictObject({ member: id, amount }), z.strictObject({ member: id, weightHundredths: z.int() })])),
      items: z.array(z.strictObject({ label: z.string().optional(), description: z.string().optional(), amount, members: z.array(id) })).optional(),
    }),
  ]);
const root = { id, revisionId: id, title: z.string(), date: z.iso.date(), author: id.optional(), seq: z.int(), createdSeq: z.int() };
const pageOf = (entry: ReturnType<typeof entryOf>) =>
  z.strictObject({
    changes: z.array(z.union([z.object({ ...root, entry }), z.object({ ...root, deleted: z.literal(true) })])),
    cursor: z.int(),
    hasMore: z.boolean(),
  });
const beforeIncomes = pageOf(entryOf({ v1: ['expense', 'reimbursement'], v2: ['expense'] }));
const beforeExpensesToComplete = pageOf(entryOf({ v1: ['expense', 'reimbursement', 'income'], v2: ['expense', 'income'] }));

const token = 'demo-token-of-the-previous-app-0123456789';
const members = ['Alice', 'Bruno'].map((name, index) => memberSchema.parse({ id: `m${String(index + 1)}`, name }));
const group = groupResponseSchema.parse({ title: 'Week-end', members });
const both = [
  ['m1', 2_000],
  ['m2', 2_000],
] as const;

/** A phone on the group, its reads going through the schema of a previous app, or of this one without any; phones of the same token share the copy kept. */
function phone(changes: Change[], previousPage?: ReturnType<typeof pageOf>) {
  const server = fakeServer({ token, group, changes });
  const fetchFn: Fetch = async (url, init) => {
    const answer = await server.fetch(url, init);
    const read = url.includes('/changes') ? previousPage?.safeParse(await answer.clone().json()) : undefined;
    // The client answers `unexpected` to a body outside its schema, as the previous one did of this page.
    return read?.success === false ? json('outside the schema of the previous app') : answer;
  };
  return createGroupStore(createApiClient(fetchFn), token);
}

const shown = (state: GroupState) => {
  if (state.status !== 'ready') {
    return state;
  }
  const { balances, operations } = groupTotals(members, state.changes, state.outbox);
  return {
    operations: operations.map((operation) => operation.id),
    balances: Object.fromEntries(balances.map((line) => [line.member.id, line.balance])),
    outbox: state.outbox.map((operation) => operation.id),
    readError: state.readError,
  };
};

describe('the app before the incomes', () => {
  it('refuses a page with an income whole, keeps its copy and what it entered, and reads everything once updated', async () => {
    const changes = [change({ id: 'chalet', date: '2026-12-08', payer: 'm1', lines: both })];
    const before = phone(changes, beforeIncomes);
    await before.load();
    const copy = { operations: ['chalet'], balances: { m1: 2_000, m2: -2_000 } };
    expect(shown(before.getSnapshot())).toStrictEqual({ ...copy, outbox: [], readError: undefined });

    changes.push(
      change({ id: 'bread', date: '2026-12-09', payer: 'm2', lines: [['m1', 300]] }),
      change({
        id: 'refund',
        date: '2026-12-09',
        kind: 'income',
        payer: 'm1',
        refundOf: 'chalet',
        lines: [
          ['m1', 500],
          ['m2', 500],
        ],
      }),
    );
    await before.load();
    // Nothing of the page, the expense beside the income included.
    expect(shown(before.getSnapshot())).toStrictEqual({ ...copy, outbox: [], readError: 'unexpected' });

    const entry = { version: 1, kind: 'expense', payer: 'm2', lines: [{ member: 'm1', amount: 100 }] };
    await before.enqueue(operationSchema.parse({ id: 'coffee', revisionId: 'coffee-1', title: 'Café', date: '2026-12-10', entry }));
    await before.sync();
    const waiting = { operations: ['coffee', 'chalet'], balances: { m1: 1_900, m2: -1_900 }, outbox: ['coffee'], readError: 'unexpected' };
    expect(shown(before.getSnapshot())).toStrictEqual(waiting);

    const after = phone(changes);
    await after.load();
    await after.sync();
    await vi.waitFor(() => {
      expect(shown(after.getSnapshot())).toStrictEqual({
        operations: ['coffee', 'refund', 'bread', 'chalet'],
        // 20,00 - 1,00 - 3,00 for Alice, less the 5,00 of Bruno in what she got back.
        balances: { m1: 1_100, m2: -1_100 },
        outbox: [],
        readError: undefined,
      });
    });
  });

  it('refuses the kind of an income, and leaves out the link, which it does not know', () => {
    const { entry, ...fields } = { ...change({ id: 'a', date: '2026-12-08' }), refundOf: 'chalet' } as Record<string, unknown>;
    const page = (revision: object) => beforeIncomes.safeParse({ changes: [revision], cursor: fields.seq, hasMore: false });
    expect(page({ ...fields, entry }).data?.changes[0]).not.toHaveProperty('refundOf');
    expect(page({ ...fields, entry: { ...(entry as object), kind: 'income' } }).success).toBe(false);
  });
});

describe('the app before the expenses to complete', () => {
  // 30,00 € paid by Alice, Bruno having taken 12,00 € and nobody the rest yet.
  const toComplete = { version: 3, kind: 'expense', payer: 'm1', total: 3_000, participants: ['m1', 'm2'], lines: [{ member: 'm2', amount: 1_200 }] };

  it('refuses a page with an expense to complete whole, keeps its copy, still sends what it entered, and reads everything once updated', async () => {
    const changes = [change({ id: 'chalet', date: '2026-12-08', payer: 'm1', lines: both })];
    const before = phone(changes, beforeExpensesToComplete);
    await before.load();
    const copy = { operations: ['chalet'], balances: { m1: 2_000, m2: -2_000 } };
    expect(shown(before.getSnapshot())).toStrictEqual({ ...copy, outbox: [], readError: undefined });

    changes.push(
      change({ id: 'bread', date: '2026-12-09', payer: 'm2', lines: [['m1', 300]] }),
      change({ id: 'bar', date: '2026-12-09', entry: toComplete }),
    );
    await before.load();
    expect(shown(before.getSnapshot())).toStrictEqual({ ...copy, outbox: [], readError: 'unexpected' });

    const entry = { version: 1, kind: 'expense', payer: 'm2', lines: [{ member: 'm1', amount: 100 }] };
    await before.enqueue(operationSchema.parse({ id: 'coffee', revisionId: 'coffee-1', title: 'Café', date: '2026-12-10', entry }));
    await before.sync();
    // The server took it: another phone reads it, this one still showing it from its outbox.
    expect(changes.map((revision) => revision.id)).toContain('coffee');
    expect(shown(before.getSnapshot())).toMatchObject({
      operations: ['coffee', 'chalet'],
      balances: { m1: 1_900, m2: -1_900 },
      readError: 'unexpected',
    });

    const after = phone(changes);
    await after.load();
    await after.sync();
    await vi.waitFor(() => {
      // 20,00 - 1,00 - 3,00 for Alice, the bar counting for nothing yet.
      expect(shown(after.getSnapshot())).toStrictEqual({
        operations: ['coffee', 'bread', 'chalet'],
        balances: { m1: 1_600, m2: -1_600 },
        outbox: [],
        readError: undefined,
      });
    });
  });

  it('refuses a version 2 as soon as one of its separate amounts has an identifier or the mark of common costs, and reads it without', () => {
    const item = { label: 'Livraison', amount: 400, members: ['m1', 'm2'] };
    const reads = (fields: object) => {
      const entry = { version: 2, kind: 'expense', payer: 'm1', total: 400, lines: [], items: [{ ...item, ...fields }] };
      const revision = change({ id: 'a', date: '2026-12-08', entry });
      return beforeExpensesToComplete.safeParse({ changes: [revision], cursor: revision.seq, hasMore: false }).success;
    };
    expect(reads({})).toBe(true);
    expect(reads({ id: 'line-1' })).toBe(false);
    expect(reads({ common: true })).toBe(false);
  });
});
