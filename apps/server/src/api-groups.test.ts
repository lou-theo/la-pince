import { apiErrorSchema, DEFAULT_TAG_TYPE, operationBatchResponseSchema } from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';

// The creation of a group from the app, without secret, in workerd with a local D1 migrated from the committed migrations. Requests sent together
// here may still run one after the other: `groups.test.ts` plays the race itself, by a group written before the call.
const ADMIN_TOKEN = 'admin-token-of-the-tests-0123456789';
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

type Fetched = Awaited<ReturnType<typeof server.fetch>>;

// Each test works under its own tokens, so that tests share the database without seeing each other.
let tokens = 0;
const newToken = () => {
  tokens += 1;
  return `create${String(tokens)}-${'x'.repeat(32)}`;
};

const create = (token: string, body: unknown) =>
  server.fetch(`/api/groups/${token}`, { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) });
const admin = (id: string, body: unknown) =>
  server.fetch(`/api/admin/groups/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${ADMIN_TOKEN}` }, body: JSON.stringify(body) });

const errorOf = async (response: Fetched) => [response.status, apiErrorSchema.parse(await response.json()).error];
// The raw JSON, as the app's schema would drop a field the server should not send.
const groupOf = async (response: Fetched) => [response.status, await response.json()];
const read = async (token: string) => (await server.fetch(`/api/groups/${token}`)).json();

const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
const db = async () => (await server.getWorker<Env>().getEnv()).DB;
const groupRows = async (token: string) =>
  (
    await (
      await db()
    )
      .prepare('SELECT id, token_hash AS tokenHash FROM groups WHERE token_hash = ?')
      .bind(await sha256(token))
      .all()
  ).results;
const groupIdOf = async (token: string) => {
  const [row] = await groupRows(token);
  return (row as { id: string }).id;
};

const body = {
  title: ' Week-end at the sea ',
  icon: '🏖️',
  members: [
    { id: 'chloe', name: 'Chloé' },
    { id: 'paul', name: ' Paul' },
  ],
};
// What every group receives: the type “Catégorie”, without tags, and the threshold of the relaunch of the refunds.
const groupDefaults = { tagTypes: [DEFAULT_TAG_TYPE], tags: [], refundThreshold: 5000 };
const created = {
  title: 'Week-end at the sea',
  icon: '🏖️',
  members: [
    { id: 'chloe', name: 'Chloé' },
    { id: 'paul', name: 'Paul' },
  ],
  photos: true,
  ...groupDefaults,
};
const many = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `m${String(index)}`, name: `Member ${String(index)}` }));

describe('PUT /api/groups/:token', () => {
  it('creates the group with its members in their order, the one who creates it first, and answers with the whole group', async () => {
    const token = newToken();
    expect(await groupOf(await create(token, body))).toStrictEqual([201, created]);
    expect(await read(token)).toStrictEqual(created);
  });

  it('creates a group without icon', async () => {
    const token = newToken();
    const { title, members } = body;
    expect(await groupOf(await create(token, { title, members }))).toStrictEqual([
      201,
      { title: created.title, members: created.members, photos: true, ...groupDefaults },
    ]);
  });

  it('keeps only the hash of the token, under an id that is not the token, and the positions in the order sent', async () => {
    const token = newToken();
    await create(token, { title: 'Trip', members: many(3) });
    const [row] = await groupRows(token);
    expect(row).toStrictEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string, tokenHash: await sha256(token) });
    const positions = await (
      await db()
    )
      .prepare('SELECT id, position FROM members WHERE group_id = ? ORDER BY position')
      .bind(await groupIdOf(token))
      .all();
    expect(positions.results).toStrictEqual([
      { id: 'm0', position: 0 },
      { id: 'm1', position: 1 },
      { id: 'm2', position: 2 },
    ]);
  });

  describe('sent again after a lost answer', () => {
    it('answers with the group already created, members not doubled', async () => {
      const token = newToken();
      await create(token, body);
      expect(await groupOf(await create(token, body))).toStrictEqual([200, created]);
      expect(await groupRows(token)).toHaveLength(1);
    });

    it('answers with the group as it is now, renamed since', async () => {
      const token = newToken();
      await create(token, body);
      await server.fetch(`/api/groups/${token}`, { method: 'PATCH', body: JSON.stringify({ title: 'Renamed' }) });
      expect(await groupOf(await create(token, body))).toStrictEqual([200, { ...created, title: 'Renamed' }]);
    });

    it('writes nothing of another content sent by the same creator', async () => {
      const token = newToken();
      await create(token, body);
      const other = { title: 'Other', members: [{ id: 'chloe', name: 'Chloe' }, ...many(2)] };
      expect(await groupOf(await create(token, other))).toStrictEqual([200, created]);
    });

    it('answers 201 once and 200 once to two identical requests sent together, with one group', async () => {
      const token = newToken();
      const statuses = (await Promise.all([create(token, body), create(token, body)])).map((response) => response.status);
      expect(statuses.toSorted()).toStrictEqual([200, 201]);
      expect(await groupRows(token)).toHaveLength(1);
      expect(await read(token)).toStrictEqual(created);
    });
  });

  describe('token_in_use', () => {
    it('refuses the token of a group imported by the admin route, and changes nothing', async () => {
      const token = newToken();
      const imported = { title: 'Imported', token, members: [{ id: 'alice', name: 'Alice' }] };
      expect((await admin(`imported${String(tokens)}`, imported)).status).toBe(200);
      expect(await errorOf(await create(token, body))).toStrictEqual([409, 'token_in_use']);
      expect(await read(token)).toStrictEqual({ title: 'Imported', members: [{ id: 'alice', name: 'Alice' }], photos: true, ...groupDefaults });
    });

    it('refuses the token of a group created by another creator, and changes nothing', async () => {
      const token = newToken();
      await create(token, body);
      const other = { title: 'Other', members: [{ id: 'zoe', name: 'Zoé' }] };
      expect(await errorOf(await create(token, other))).toStrictEqual([409, 'token_in_use']);
      expect(await read(token)).toStrictEqual(created);
    });

    it('is the answer of the admin route to the token of a created group, under another id', async () => {
      const token = newToken();
      await create(token, body);
      const response = await admin('another-id', { title: 'Imported', token, members: [{ id: 'alice', name: 'Alice' }] });
      expect(await errorOf(response)).toStrictEqual([409, 'token_in_use']);
      expect(await read(token)).toStrictEqual(created);
    });
  });

  it.each([
    ['a body that is not JSON', 'not json'],
    ['an empty title', { ...body, title: ' ' }],
    ['a title over 100 characters', { ...body, title: 'a'.repeat(101) }],
    ['a line break inside the title', { ...body, title: 'Week\nend' }],
    ['no member', { ...body, members: [] }],
    ['101 members', { ...body, members: many(101) }],
    ['a name over 50 characters', { ...body, members: [{ id: 'chloe', name: 'a'.repeat(51) }] }],
    ['an empty name', { ...body, members: [{ id: 'chloe', name: '  ' }] }],
    ['an id given twice', { ...body, members: [...body.members, { id: 'paul', name: 'Paula' }] }],
    ['a name given twice, by case, accents and spaces', { ...body, members: [...body.members, { id: 'chloe2', name: 'CHLOE ' }] }],
    ['an emoji of the group as the icon', { ...body, icon: { group: 'chalet' } }],
    ['an icon that is not an emoji', { ...body, icon: 'Sea' }],
    ['the token in the body', { ...body, token: 'y'.repeat(32) }],
    ['photos in the body', { ...body, photos: true }],
  ])('refuses %s', async (_, request) => {
    const token = newToken();
    expect(await errorOf(await create(token, request))).toStrictEqual([400, 'invalid_request']);
    expect(await groupRows(token)).toStrictEqual([]);
  });

  it.each([
    ['too short', 'x'.repeat(31)],
    ['with a character out of the alphabet of links', `${'x'.repeat(32)}.`],
  ])('refuses a token %s', async (_, token) => {
    expect(await errorOf(await create(token, body))).toStrictEqual([400, 'invalid_request']);
    expect(await groupRows(token)).toStrictEqual([]);
  });

  // Spaces the title loses once trimmed: only the size of the body refuses it.
  it('refuses a body over 64 KiB, and takes the heaviest group with every character out of ASCII escaped', async () => {
    expect(await errorOf(await create(newToken(), { ...body, title: `Trip${' '.repeat(64 * 1024)}` }))).toStrictEqual([400, 'invalid_request']);
    const heaviest = {
      title: 'a'.repeat(100),
      members: Array.from({ length: 100 }, (_, index) => ({
        id: `${'i'.repeat(61)}${String(index).padStart(3, '0')}`,
        name: `${'é'.repeat(47)}${String(index).padStart(3, '0')}`,
      })),
    };
    // Each accent written as an escape, six bytes, as another client may send it.
    const escaped = JSON.stringify(heaviest).replaceAll('é', '\\u00e9');
    expect((await create(newToken(), escaped)).status).toBe(201);
  });

  describe('on a group created from the app', () => {
    it('accepts an operation naming a member created with the group', async () => {
      const token = newToken();
      await create(token, body);
      const operation = {
        id: 'groceries',
        revisionId: 'groceries-r1',
        title: 'Groceries',
        date: '2026-12-05',
        entry: { version: 1, kind: 'expense', payer: 'paul', lines: [{ member: 'chloe', amount: 1000 }] },
      };
      const response = await server.fetch(`/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations: [operation] }) });
      expect(operationBatchResponseSchema.parse(await response.json()).results.map((result) => result.status)).toStrictEqual(['written']);
    });

    it('adds a member at the end of the list', async () => {
      const token = newToken();
      await create(token, body);
      const response = await server.fetch(`/api/groups/${token}/members`, { method: 'POST', body: JSON.stringify({ id: 'zoe', name: 'Zoé' }) });
      expect(await groupOf(response)).toStrictEqual([201, { ...created, members: [...created.members, { id: 'zoe', name: 'Zoé' }] }]);
    });

    it('refuses a 101st member to a group created with 100', async () => {
      const token = newToken();
      expect((await create(token, { title: 'Full', members: many(100) })).status).toBe(201);
      const response = await server.fetch(`/api/groups/${token}/members`, {
        method: 'POST',
        body: JSON.stringify({ id: 'one-more', name: 'One more' }),
      });
      expect(await errorOf(response)).toStrictEqual([409, 'too_many_members']);
    });
  });
});
