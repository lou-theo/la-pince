import {
  apiErrorSchema,
  APP_VERSION_HEADER,
  changesQuerySchema,
  type ChangesResponse,
  changesResponseSchema,
  DEFAULT_TAG_TYPE,
  operationBatchResponseSchema,
  pageFollowsQuery,
  type RevisionResult,
} from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';

// The Worker runs in workerd, the runtime of Cloudflare, with a local D1 migrated from the committed migrations.
const ADMIN_TOKEN = 'admin-token-of-the-tests-0123456789';
// Paths resolve from the package directory, where the tests run.
const server = createTestHarness({
  workers: [{ configPath: './wrangler.jsonc', secrets: { ADMIN_TOKEN } }],
});

beforeAll(async () => {
  await server.listen();
  await server.getWorker().applyD1Migrations('DB');
});

afterAll(async () => {
  await server.close();
});

// Each test works in its own groups, so that tests share the database without seeing each other.
let groups = 0;
const newGroup = async (members = ['alice', 'bob']) => {
  groups += 1;
  const id = `group${String(groups)}`;
  const token = `${id}-token-${'x'.repeat(32)}`;
  const response = await admin(id, {
    title: `Trip ${String(groups)}`,
    token,
    members: members.map((member) => ({ id: member, name: member.toUpperCase() })),
  });
  expect(response.status).toBe(200);
  return { id, token };
};

const admin = (id: string, body: unknown, token = ADMIN_TOKEN) =>
  server.fetch(`/api/admin/groups/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

const expense = (id: string, revisionId: string, { total = 1000, payer = 'alice' } = {}) => ({
  id,
  revisionId,
  title: 'Groceries',
  date: '2026-11-16',
  entry: { version: 1, kind: 'expense', payer, lines: [{ member: 'bob', amount: total }] },
});

const send = async (token: string, operations: unknown[]) => {
  const response = await server.fetch(`/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations }) });
  expect(response.status).toBe(200);
  return operationBatchResponseSchema.parse(await response.json()).results;
};

// Fields a change may carry: `changesResponseSchema` leaves out an unknown one, which would hide a column leaking into the response.
const CHANGE_FIELDS = new Set([
  'id',
  'revisionId',
  'title',
  'date',
  'author',
  'recordedAt',
  'emoji',
  'restoredFrom',
  'refundOf',
  'tags',
  'entry',
  'deleted',
  'seq',
  'createdSeq',
]);

const read = async (token: string, query: Record<string, string> = {}) => {
  const response = await server.fetch(`/api/groups/${token}/changes?${new URLSearchParams(query).toString()}`);
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  const page = changesResponseSchema.parse(body);
  const raw = body as { changes: object[] };
  expect(raw.changes.flatMap((change) => Object.keys(change).filter((field) => !CHANGE_FIELDS.has(field)))).toStrictEqual([]);
  expect(pageFollowsQuery(changesQuerySchema.parse(query), page)).toBe(true);
  return page;
};

// Query of the next read after a page, as a phone sends it: the cursor and the revision received at it.
const after = (page: ChangesResponse, limit?: string) => ({
  since: String(page.cursor),
  revision: page.changes.at(-1)?.revisionId ?? '',
  ...(limit === undefined ? {} : { limit }),
});

const errorOf = async (response: Awaited<ReturnType<typeof server.fetch>>) => [response.status, apiErrorSchema.parse(await response.json()).error];

describe('PUT /api/admin/groups/:id', () => {
  it('refuses a missing or wrong admin token', async () => {
    const body = { title: 'Trip', token: 'y'.repeat(32), members: [{ id: 'alice', name: 'Alice' }] };
    expect(await errorOf(await admin('g', body, 'wrong'))).toStrictEqual([401, 'unauthorized']);
    expect(await errorOf(await server.fetch('/api/admin/groups/g', { method: 'PUT', body: JSON.stringify(body) }))).toStrictEqual([
      401,
      'unauthorized',
    ]);
  });

  it('refuses a body or an id it cannot read', async () => {
    expect(await errorOf(await admin('g', { title: 'Trip' }))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await admin('g!', { title: 'Trip', token: 'y'.repeat(32), members: [{ id: 'a', name: 'A' }] }))).toStrictEqual([
      400,
      'invalid_request',
    ]);
  });

  it('creates the group, then renames it and its members, adds new members at the end and keeps those left out', async () => {
    const { id, token } = await newGroup(['alice', 'bob']);
    const response = await admin(id, {
      title: 'Renamed',
      token,
      members: [
        { id: 'carol', name: 'Carol' },
        { id: 'alice', name: 'Alicia' },
      ],
    });
    expect(await response.json()).toStrictEqual({
      title: 'Renamed',
      members: [
        { id: 'alice', name: 'Alicia' },
        { id: 'bob', name: 'BOB' },
        { id: 'carol', name: 'Carol' },
      ],
      photos: true,
      tagTypes: [DEFAULT_TAG_TYPE],
      tags: [],
      refundThreshold: 5000,
    });
  });

  it('refuses the link token of another group', async () => {
    const { token } = await newGroup();
    const { id } = await newGroup();
    expect(await errorOf(await admin(id, { title: 'Trip', token, members: [{ id: 'alice', name: 'Alice' }] }))).toStrictEqual([409, 'token_in_use']);
  });

  it('keeps only a hash of the link token', async () => {
    const { id, token } = await newGroup();
    const env = await server.getWorker<Env>().getEnv();
    const row = await env.DB.prepare('SELECT token_hash FROM groups WHERE id = ?').bind(id).first<{ token_hash: string }>();
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.token_hash).not.toContain(token);
  });
});

describe('GET /g/:token', () => {
  it('answers 404 where no assets are bound, as in local runs where Vite serves the app', async () => {
    expect((await server.fetch(`/g/${'t'.repeat(40)}`)).status).toBe(404);
  });
});

describe('GET /api/groups/:token', () => {
  it('gives the title and the members of the group behind the link', async () => {
    const { token } = await newGroup(['alice', 'bob']);
    const response = await server.fetch(`/api/groups/${token}`);
    // The raw JSON, as the app's schema would drop a field the server should not send.
    expect(await response.json()).toStrictEqual({
      title: expect.stringMatching(/^Trip /) as unknown,
      members: [
        { id: 'alice', name: 'ALICE' },
        { id: 'bob', name: 'BOB' },
      ],
      photos: true,
      tagTypes: [DEFAULT_TAG_TYPE],
      tags: [],
      refundThreshold: 5000,
    });
  });

  it('answers group_not_found for an unknown link', async () => {
    expect(await errorOf(await server.fetch(`/api/groups/${'z'.repeat(32)}`))).toStrictEqual([404, 'group_not_found']);
  });

  it('names no version of the app when the Worker was published without one, as in development', async () => {
    const { token } = await newGroup();
    expect((await server.fetch(`/api/groups/${token}`)).headers.get(APP_VERSION_HEADER)).toBeNull();
  });
});

describe('POST /api/groups/:token/operations', () => {
  it('writes the revisions in the order sent and serves them as changes, each with its seq and the seq of its creation', async () => {
    const { token } = await newGroup();
    const results = await send(token, [expense('a1', 'a1-r1'), expense('a2', 'a2-r1')]);
    expect(results.map((result) => result.status)).toStrictEqual(['written', 'written']);
    const page = await read(token);
    expect(page.changes.map((change) => [change.id, change.seq, change.createdSeq])).toStrictEqual(
      results.map((result, index) => [
        `a${String(index + 1)}`,
        result.status === 'written' ? result.seq : 0,
        result.status === 'written' ? result.seq : 0,
      ]),
    );
    expect(page.changes[0]).toMatchObject(expense('a1', 'a1-r1'));
  });

  it('serves every revision of a modified operation by increasing seq, each with the seq of its creation', async () => {
    const { token } = await newGroup();
    const [created, other] = await send(token, [expense('b1', 'b1-r1'), expense('b2', 'b2-r1')]);
    const [modified] = await send(token, [expense('b1', 'b1-r2', { total: 2500 })]);
    const seqOf = (result: RevisionResult | undefined) => (result?.status === 'written' ? result.seq : 0);
    expect((await read(token)).changes.map((change) => [change.revisionId, change.seq, change.createdSeq])).toStrictEqual([
      ['b1-r1', seqOf(created), seqOf(created)],
      ['b2-r1', seqOf(other), seqOf(other)],
      ['b1-r2', seqOf(modified), seqOf(created)],
    ]);
  });

  it('serves the entry then the mark of a deleted operation, which a replay of an older revision does not bring back', async () => {
    const { token } = await newGroup();
    await send(token, [expense('c1', 'c1-r1'), { id: 'c1', revisionId: 'c1-r2', title: 'Groceries', date: '2026-11-16', deleted: true }]);
    const served = (await read(token)).changes;
    expect(served).toMatchObject([expense('c1', 'c1-r1'), { id: 'c1', revisionId: 'c1-r2', deleted: true }]);
    expect(await send(token, [expense('c1', 'c1-r1')])).toStrictEqual([{ revisionId: 'c1-r1', status: 'duplicate' }]);
    expect((await read(token)).changes).toStrictEqual(served);
  });

  it('writes the instant a revision was recorded and the revision it restores, and serves them back as sent', async () => {
    const { token } = await newGroup();
    const recordedAt = '2026-12-05T18:42:07.123Z';
    const sent = [
      { ...expense('t1', 't1-r1'), recordedAt },
      { ...expense('t1', 't1-r2', { total: 2000 }), recordedAt },
      { ...expense('t1', 't1-r3'), recordedAt, restoredFrom: 't1-r1' },
      { id: 't1', revisionId: 't1-r4', title: 'Groceries', date: '2026-11-16', deleted: true, recordedAt },
    ];
    expect((await send(token, sent)).map((result) => result.status)).toStrictEqual(['written', 'written', 'written', 'written']);
    expect((await read(token)).changes).toMatchObject(sent);
    expect(
      await send(token, [{ id: 't1', revisionId: 't1-r5', title: 'Groceries', date: '2026-11-16', deleted: true, restoredFrom: 't1-r1' }]),
    ).toStrictEqual([{ revisionId: 't1-r5', status: 'rejected', reason: 'invalid_operation' }]);
  });

  it('answers a resend as a duplicate, without a new revision, even after a newer one arrived', async () => {
    const { token } = await newGroup();
    await send(token, [expense('d1', 'd1-r1')]);
    await send(token, [expense('d1', 'd1-r2', { total: 3000 })]);
    const before = await read(token);
    expect(await send(token, [expense('d1', 'd1-r1')])).toStrictEqual([{ revisionId: 'd1-r1', status: 'duplicate' }]);
    expect(await read(token)).toStrictEqual(before);
  });

  it('writes a revision once when two requests send it at the same time', async () => {
    const { id, token } = await newGroup();
    const results = await Promise.all([send(token, [expense('k1', 'k1-r1')]), send(token, [expense('k1', 'k1-r1')])]);
    expect(
      results
        .flat()
        .map((result) => result.status)
        .toSorted(),
    ).toStrictEqual(['duplicate', 'written']);
    const env = await server.getWorker<Env>().getEnv();
    const row = await env.DB.prepare('SELECT count(*) AS count FROM revisions WHERE group_id = ?').bind(id).first<{ count: number }>();
    expect(row?.count).toBe(1);
  });

  it('refuses a revision id received with another content', async () => {
    const { token } = await newGroup();
    await send(token, [expense('e1', 'e1-r1')]);
    expect(await send(token, [expense('e1', 'e1-r1', { total: 1 })])).toStrictEqual([
      { revisionId: 'e1-r1', status: 'rejected', reason: 'revision_conflict' },
    ]);
    expect((await read(token)).changes).toMatchObject([{ entry: { lines: [{ amount: 1000 }] } }]);
  });

  it('rejects each faulty revision with its reason and applies the others', async () => {
    const { token } = await newGroup();
    const results = await send(token, [
      expense('f1', 'f1-r1'),
      expense('f2', 'f2-r1', { payer: 'mallory' }),
      { ...expense('f3', 'f3-r1'), entry: { version: 1, kind: 'expense', payer: 'alice', total: 5, lines: [{ member: 'bob', amount: 4 }] } },
      expense('f4', 'f4-r1'),
    ]);
    expect(results.map((result) => (result.status === 'rejected' ? result.reason : result.status))).toStrictEqual([
      'written',
      'unknown_member',
      'invalid_operation',
      'written',
    ]);
    expect((await read(token)).changes.map((change) => change.id)).toStrictEqual(['f1', 'f4']);
  });

  // A version 2: separate amounts and shares with decimals, an expense only.
  const expenseV2 = (id: string, revisionId: string, itemMembers = ['bob']) => ({
    id,
    revisionId,
    title: 'Dinner',
    date: '2026-11-16',
    entry: {
      version: 2,
      kind: 'expense',
      payer: 'alice',
      total: 1001,
      lines: [
        { member: 'alice', weightHundredths: 150 },
        { member: 'bob', weightHundredths: 100 },
      ],
      items: [{ label: 'Wine', amount: 300, members: itemMembers }],
    },
  });

  it('writes the emoji of an expense and serves it back, even an emoji of the group it does not know', async () => {
    const { token } = await newGroup();
    const sent = [
      { ...expense('emoji1', 'emoji1-r1'), emoji: '🍕' },
      { ...expense('emoji2', 'emoji2-r1'), emoji: { group: 'unknown' } },
    ];
    expect(await send(token, sent)).toMatchObject([{ status: 'written' }, { status: 'written' }]);
    expect((await read(token)).changes).toMatchObject(sent);
  });

  it('writes the tags of an expense and serves them back, even tags and types the group does not have', async () => {
    const { token } = await newGroup();
    const sent = [{ ...expense('tags1', 'tags1-r1'), tags: { category: 'groceries', unknown: 'gone' } }];
    expect(await send(token, sent)).toStrictEqual([{ revisionId: 'tags1-r1', status: 'written', seq: expect.any(Number) as number }]);
    expect((await read(token)).changes).toMatchObject(sent);
  });

  it('answers the same tags sent again in another order of keys as a duplicate', async () => {
    const { token } = await newGroup();
    const revision = expense('tags2', 'tags2-r1');
    await send(token, [{ ...revision, tags: { category: 'groceries', trip: 'brittany' } }]);
    expect(await send(token, [{ ...revision, tags: { trip: 'brittany', category: 'groceries' } }])).toStrictEqual([
      { revisionId: 'tags2-r1', status: 'duplicate' },
    ]);
  });

  it('rejects as invalid_operation no tag, too many, a type that is not an id, and tags on a reimbursement', async () => {
    const { token } = await newGroup();
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, index) => [`type${String(index)}`, 'tag']));
    const reimbursement = {
      ...expense('tags3', 'tags3-r4'),
      entry: { version: 1, kind: 'reimbursement', payer: 'alice', lines: [{ member: 'bob', amount: 500 }] },
    };
    const results = await send(token, [
      { ...expense('tags3', 'tags3-r1'), tags: {} },
      { ...expense('tags3', 'tags3-r2'), tags: many },
      { ...expense('tags3', 'tags3-r3'), tags: { 'a type': 'tag' } },
      { ...reimbursement, tags: { category: 'groceries' } },
    ]);
    expect(results.map((result) => (result.status === 'rejected' ? result.reason : result.status))).toStrictEqual([
      'invalid_operation',
      'invalid_operation',
      'invalid_operation',
      'invalid_operation',
    ]);
  });

  it('writes an income of either version and serves it back with the expense it gives money back on, even one the group does not have', async () => {
    const { token } = await newGroup();
    const { items, ...shared } = expenseV2('income2', 'income2-r1').entry;
    const sent = [
      {
        ...expense('income1', 'income1-r1'),
        entry: { version: 1, kind: 'income', payer: 'alice', lines: [{ member: 'bob', amount: 500 }] },
        refundOf: 'unknown',
      },
      { ...expense('income2', 'income2-r1'), entry: { ...shared, items, kind: 'income', coPayers: [{ member: 'bob', amount: 400 }] } },
    ];
    expect(await send(token, sent)).toMatchObject([{ status: 'written' }, { status: 'written' }]);
    const { changes } = await read(token);
    expect(changes).toMatchObject(sent);
    expect(changes[1]).not.toHaveProperty('refundOf');
  });

  it('rejects as invalid_operation the link on an expense or a reimbursement, to the income itself, and tags on an income', async () => {
    const { token } = await newGroup();
    const of = (revisionId: string, kind: string) => ({
      ...expense('income3', revisionId),
      entry: { version: 1, kind, payer: 'alice', lines: [{ member: 'bob', amount: 500 }] },
    });
    const results = await send(token, [
      { ...of('income3-r1', 'expense'), refundOf: 'chalet' },
      { ...of('income3-r2', 'reimbursement'), refundOf: 'chalet' },
      { ...of('income3-r3', 'income'), refundOf: 'income3' },
      { ...of('income3-r4', 'income'), tags: { category: 'groceries' } },
    ]);
    expect(results.map((result) => (result.status === 'rejected' ? result.reason : result.status))).toStrictEqual(
      Array.from({ length: 4 }, () => 'invalid_operation'),
    );
  });

  it('writes a version 2 and serves it back as sent', async () => {
    const { token } = await newGroup();
    expect(await send(token, [expenseV2('v1', 'v1-r1')])).toMatchObject([{ status: 'written' }]);
    expect((await read(token)).changes).toMatchObject([expenseV2('v1', 'v1-r1')]);
  });

  const toComplete = (id: string, revisionId: string, fields: object = {}) => ({
    id,
    revisionId,
    title: 'Bar',
    date: '2026-12-08',
    entry: {
      version: 3,
      kind: 'expense',
      payer: 'alice',
      coPayers: [{ member: 'bob', amount: 500 }],
      total: 3000,
      participants: ['alice', 'bob'],
      lines: [{ member: 'alice', amount: 1000 }],
      items: [{ id: 'calzone', label: 'Calzone', amount: 1250, members: [] }],
      ...fields,
    },
  });

  it('writes an expense to complete and serves it back as sent, knows it sent again, and writes it completed', async () => {
    const { token } = await newGroup();
    const opened = toComplete('bar', 'bar-r1');
    expect(await send(token, [opened])).toMatchObject([{ status: 'written' }]);
    expect(await send(token, [opened])).toMatchObject([{ status: 'duplicate' }]);
    const items = [
      { id: 'calzone', label: 'Calzone', amount: 1250, members: ['bob'] },
      { id: 'delivery', amount: 750, members: ['alice', 'bob'], common: true },
    ];
    const completed = toComplete('bar', 'bar-r2', { items });
    expect(await send(token, [completed])).toMatchObject([{ status: 'written' }]);
    expect((await read(token)).changes.map((revision) => ('entry' in revision ? revision.entry : undefined))).toStrictEqual([
      opened.entry,
      // In version 2, which says the same.
      { version: 2, kind: 'expense', payer: 'alice', coPayers: completed.entry.coPayers, total: 3000, lines: completed.entry.lines, items },
    ]);
    expect(await send(token, [completed])).toMatchObject([{ status: 'duplicate' }]);
  });

  it('adds an answer to the expense it starts from, and tells why it cannot add another', async () => {
    const { token } = await newGroup();
    const opened = toComplete('bar2', 'bar2-r1');
    const took = (revisionId: string, member: string) => ({
      ...toComplete('bar2', revisionId, { items: [{ id: 'calzone', label: 'Calzone', amount: 1250, members: [member] }] }),
      basedOn: { revision: 'bar2-r1', as: 'written' },
    });
    expect(await send(token, [opened, took('bar2-r2', 'bob'), took('bar2-r3', 'alice')])).toStrictEqual([
      { revisionId: 'bar2-r1', status: 'written', seq: expect.any(Number) as number },
      { revisionId: 'bar2-r2', status: 'written', seq: expect.any(Number) as number },
      {
        revisionId: 'bar2-r3',
        status: 'rejected',
        reason: 'not_added',
        conflict: { kind: 'item_taken', item: { id: 'calzone', label: 'Calzone', amount: 1250 }, members: ['bob'] },
      },
    ]);
    // `read` checks that nothing but the fields of a change is served, the start of the answer not being one.
    expect((await read(token)).changes.map((revision) => revision.revisionId)).toStrictEqual(['bar2-r1', 'bar2-r2']);
  });

  it('refuses an expense to complete that names a member outside the group, or gives out more than its total', async () => {
    const { token } = await newGroup();
    const results = await send(token, [
      toComplete('bar1', 'bar1-r1', { participants: ['alice', 'bob', 'mallory'] }),
      toComplete('bar2', 'bar2-r1', { total: 2000 }),
    ]);
    expect(results.map((result) => (result.status === 'rejected' ? result.reason : result.status))).toStrictEqual([
      'unknown_member',
      'invalid_operation',
    ]);
  });

  it('writes the identifier and the mark of common costs of a separate amount of a version 2, and serves them back', async () => {
    const { token } = await newGroup();
    const base = expenseV2('marked', 'marked-r1');
    const items = [{ id: 'delivery', label: 'Livraison', amount: 300, members: ['alice', 'bob'], common: true }];
    const sent = { ...base, entry: { ...base.entry, items } };
    expect(await send(token, [sent])).toMatchObject([{ status: 'written' }]);
    expect((await read(token)).changes).toMatchObject([sent]);
  });

  const withDescription = (id: string, description: string) => {
    const base = expenseV2(id, `${id}-r1`);
    return { ...base, entry: { ...base.entry, items: [{ label: 'Burger', description, amount: 300, members: ['bob'] }] } };
  };

  it('writes the description of a separate amount and serves it back, and rejects an empty one or one longer than 200', async () => {
    const { token } = await newGroup();
    const results = await send(token, [
      withDescription('desc1', 'Cheddar, Frites ×2'),
      withDescription('desc2', ''),
      withDescription('desc3', 'a'.repeat(201)),
    ]);
    expect(results.map((result) => (result.status === 'rejected' ? result.reason : result.status))).toStrictEqual([
      'written',
      'invalid_operation',
      'invalid_operation',
    ]);
    expect((await read(token)).changes).toMatchObject([withDescription('desc1', 'Cheddar, Frites ×2')]);
  });

  const withCoPayer = (id: string, member: string, amount = 400) => {
    const base = expenseV2(id, `${id}-r1`);
    return { ...base, entry: { ...base.entry, coPayers: [{ member, amount }] } };
  };

  it('writes a version 2 paid by several and serves it back as sent', async () => {
    const { token } = await newGroup();
    expect(await send(token, [withCoPayer('copaid', 'bob')])).toMatchObject([{ status: 'written' }]);
    expect((await read(token)).changes).toMatchObject([withCoPayer('copaid', 'bob')]);
  });

  it('rejects a version 2 naming a member outside the group in a separate amount or as a co-payer, a co-payer paying it all, and a version 2 reimbursement', async () => {
    const { token } = await newGroup();
    const reimbursement = {
      ...expense('v3', 'v3-r1'),
      entry: { version: 2, kind: 'reimbursement', payer: 'alice', total: 1000, lines: [{ member: 'bob', amount: 1000 }] },
    };
    const results = await send(token, [
      expenseV2('v2', 'v2-r1', ['bob', 'mallory']),
      withCoPayer('v4', 'mallory'),
      withCoPayer('v5', 'bob', 1001),
      reimbursement,
    ]);
    expect(results.map((result) => (result.status === 'rejected' ? result.reason : result.status))).toStrictEqual([
      'unknown_member',
      'unknown_member',
      'invalid_operation',
      'invalid_operation',
    ]);
    expect((await read(token)).changes).toStrictEqual([]);
  });

  it('refuses an operation id or a revision id already used by another group', async () => {
    const first = await newGroup();
    const second = await newGroup();
    await send(first.token, [expense('g1', 'g1-r1')]);
    expect(await send(second.token, [expense('g1', 'g1-r2'), expense('g2', 'g1-r1')])).toStrictEqual([
      { revisionId: 'g1-r2', status: 'rejected', reason: 'operation_in_other_group' },
      { revisionId: 'g1-r1', status: 'rejected', reason: 'revision_conflict' },
    ]);
    expect((await read(second.token)).changes).toStrictEqual([]);
  });

  it.each([
    ['a body that is not JSON', 'not json'],
    ['an empty batch', JSON.stringify({ operations: [] })],
    [
      'a batch over 50 revisions',
      JSON.stringify({ operations: Array.from({ length: 51 }, (_, index) => expense(`h${String(index)}`, `h${String(index)}-r1`)) }),
    ],
    ['a revision without a readable id', JSON.stringify({ operations: [{ id: 'h1' }] })],
  ])('refuses the whole batch for %s', async (_, body) => {
    const { token } = await newGroup();
    expect(await errorOf(await server.fetch(`/api/groups/${token}/operations`, { method: 'POST', body }))).toStrictEqual([400, 'invalid_request']);
  });

  it('answers group_not_found for an unknown link', async () => {
    const response = await server.fetch(`/api/groups/${'z'.repeat(32)}/operations`, {
      method: 'POST',
      body: JSON.stringify({ operations: [expense('i1', 'i1-r1')] }),
    });
    expect(await errorOf(response)).toStrictEqual([404, 'group_not_found']);
  });
});

describe('GET /api/groups/:token/changes', () => {
  it('pages the changes, the last page saying nothing more is waiting', async () => {
    const { token } = await newGroup();
    await send(
      token,
      Array.from({ length: 5 }, (_, index) => expense(`j${String(index)}`, `j${String(index)}-r1`)),
    );
    const first = await read(token, { limit: '2' });
    const second = await read(token, after(first, '2'));
    const third = await read(token, after(second, '2'));
    expect([first.hasMore, second.hasMore, third.hasMore]).toStrictEqual([true, true, false]);
    expect([...first.changes, ...second.changes, ...third.changes].map((change) => change.id)).toStrictEqual(['j0', 'j1', 'j2', 'j3', 'j4']);
    expect(await read(token, after(third))).toStrictEqual({ changes: [], cursor: third.cursor, hasMore: false });
  });

  it('pages through the revisions of one operation, the cursor and its revision following each one', async () => {
    const { token } = await newGroup();
    await send(token, [expense('p1', 'p1-r1')]);
    await send(token, [expense('p1', 'p1-r2', { total: 2000 })]);
    await send(token, [expense('p1', 'p1-r3', { total: 3000 })]);
    const pages = [await read(token, { limit: '1' })];
    for (let page = pages[0]; page?.hasMore === true; page = pages.at(-1)) {
      pages.push(await read(token, after(page, '1')));
    }
    expect(pages.map((page) => page.changes.map((change) => change.revisionId))).toStrictEqual([['p1-r1'], ['p1-r2'], ['p1-r3']]);
    expect(pages.map((page) => page.cursor)).toStrictEqual(pages.map((page) => page.changes[0]?.seq));
  });

  it('accepts a cursor on a revision that is no longer the current one of its operation', async () => {
    const { token } = await newGroup();
    await send(token, [expense('q1', 'q1-r1')]);
    const before = await read(token);
    await send(token, [expense('q1', 'q1-r2', { total: 2000 })]);
    expect((await read(token, after(before))).changes.map((change) => change.revisionId)).toStrictEqual(['q1-r2']);
  });

  it('serves only the revisions of the group read, whose seqs mingle with another group’s', async () => {
    const first = await newGroup();
    const second = await newGroup();
    await send(first.token, [expense('s1', 's1-r1')]);
    await send(second.token, [expense('s2', 's2-r1')]);
    await send(first.token, [expense('s1', 's1-r2', { total: 2000 })]);
    await send(second.token, [expense('s2', 's2-r2', { total: 2000 })]);
    expect((await read(first.token)).changes.map((change) => change.revisionId)).toStrictEqual(['s1-r1', 's1-r2']);
    expect((await read(second.token)).changes.map((change) => change.revisionId)).toStrictEqual(['s2-r1', 's2-r2']);
  });

  const changesAt = (token: string, since: number, revision: string) =>
    server.fetch(`/api/groups/${token}/changes?${new URLSearchParams({ since: String(since), revision }).toString()}`);

  it('answers unknown_cursor for a cursor past the last change, or whose revision is not the group’s at that seq', async () => {
    const { token } = await newGroup();
    const other = await newGroup();
    await send(token, [expense('m1', 'm1-r1')]);
    await send(other.token, [expense('m2', 'm2-r1')]);
    const page = await read(token);
    expect(await errorOf(await changesAt(token, page.cursor + 1_000, 'm1-r1'))).toStrictEqual([409, 'unknown_cursor']);
    expect(await errorOf(await changesAt(token, page.cursor, 'm2-r1'))).toStrictEqual([409, 'unknown_cursor']);
    const theOther = await read(other.token);
    // The right seq and revision, but read through the link of another group.
    expect(await errorOf(await changesAt(token, theOther.cursor, 'm2-r1'))).toStrictEqual([409, 'unknown_cursor']);
  });

  it('answers unknown_cursor once the database is restored before the cursor, its seq gone or given to another revision', async () => {
    const { token } = await newGroup();
    await send(token, [expense('n1', 'n1-r1')]);
    const before = await read(token);
    await send(token, [expense('n2', 'n2-r1')]);
    const seen = await read(token, after(before));
    expect(seen.changes.map((change) => change.id)).toStrictEqual(['n2']);
    // What a restore to the point before `n2` leaves: the revision and the operation gone, the counter back, as SQLite keeps it in the database.
    const { DB } = await server.getWorker<Env>().getEnv();
    await DB.batch([
      DB.prepare('DELETE FROM operations WHERE id = ?').bind('n2'),
      DB.prepare('DELETE FROM revisions WHERE seq = ?').bind(seen.cursor),
      DB.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = 'revisions'").bind(seen.cursor - 1),
    ]);
    expect(await errorOf(await changesAt(token, seen.cursor, 'n2-r1'))).toStrictEqual([409, 'unknown_cursor']);
    expect(await send(token, [expense('n3', 'n3-r1')])).toStrictEqual([{ revisionId: 'n3-r1', status: 'written', seq: seen.cursor }]);
    expect(await errorOf(await changesAt(token, seen.cursor, 'n2-r1'))).toStrictEqual([409, 'unknown_cursor']);
    // A phone that read `n3` after the restore goes on reading.
    expect(await read(token, after(await read(token, after(before))))).toStrictEqual({ changes: [], cursor: seen.cursor, hasMore: false });
  });

  it('refuses a query it cannot read, and an unknown link', async () => {
    const { token } = await newGroup();
    expect(await errorOf(await server.fetch(`/api/groups/${token}/changes?since=1e3`))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await server.fetch(`/api/groups/${token}/changes?since=1`))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await server.fetch(`/api/groups/${'z'.repeat(32)}/changes`))).toStrictEqual([404, 'group_not_found']);
  });
});

// This server has no push keys: an instance that has not set notifications up. The routes with keys are tested in `api-notifications.test.ts`.
describe('notifications on an instance without push keys', () => {
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/phone1', keys: { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) } };

  it('answers notifications_disabled to the key, a subscription, a test, a reminder and a refund request, and still writes the revisions', async () => {
    const { token } = await newGroup();
    expect(await errorOf(await server.fetch('/api/notifications/key'))).toStrictEqual([404, 'notifications_disabled']);
    const subscribe = await server.fetch(`/api/groups/${token}/subscription`, {
      method: 'PUT',
      body: JSON.stringify({ member: 'alice', subscription }),
    });
    expect(await errorOf(subscribe)).toStrictEqual([404, 'notifications_disabled']);
    const test = await server.fetch(`/api/groups/${token}/subscription/test`, {
      method: 'POST',
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
    expect(await errorOf(test)).toStrictEqual([404, 'notifications_disabled']);
    const reminder = await server.fetch(`/api/groups/${token}/operations/op1/reminders`, {
      method: 'POST',
      body: JSON.stringify({ member: 'alice' }),
    });
    expect(await errorOf(reminder)).toStrictEqual([404, 'notifications_disabled']);
    const refund = await server.fetch(`/api/groups/${token}/refund-requests`, {
      method: 'POST',
      body: JSON.stringify({ creditor: 'alice', debtor: 'bob' }),
    });
    expect(await errorOf(refund)).toStrictEqual([404, 'notifications_disabled']);
    expect(await errorOf(await server.fetch(`/api/groups/${token}/refund-requests?member=alice`))).toStrictEqual([404, 'notifications_disabled']);
    expect((await send(token, [{ ...expense('nokeys1', 'nokeys1-r1'), author: 'alice' }])).map((result) => result.status)).toStrictEqual(['written']);
  });

  it('still stops a subscription', async () => {
    const { token } = await newGroup();
    const response = await server.fetch(`/api/groups/${token}/subscription`, {
      method: 'DELETE',
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
    expect(response.status).toBe(204);
  });
});
