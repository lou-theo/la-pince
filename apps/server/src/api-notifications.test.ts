import {
  apiErrorSchema,
  pushKeyResponseSchema,
  refundRequestedResponseSchema,
  refundRequestsResponseSchema,
  remindedResponseSchema,
  remindersResponseSchema,
} from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, unstable_readConfig } from 'wrangler';

import type { Env } from './index.ts';
import { generateVapidKeys, toBase64Url } from './vapid.ts';

// The Worker runs in workerd with push keys and its local queue, producer and consumer, as on an instance that has set notifications up.
const ADMIN_TOKEN = 'admin-token-of-the-tests-0123456789';
const vapid = await generateVapidKeys();
const server = createTestHarness({
  workers: [{ configPath: './wrangler.jsonc', secrets: { ADMIN_TOKEN, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey } }],
});

beforeAll(async () => {
  await server.listen();
  await server.getWorker().applyD1Migrations('DB');
});

afterAll(async () => {
  await server.close();
});

let groups = 0;
const newGroup = async (members = ['alice', 'bob', 'carol']) => {
  groups += 1;
  const id = `push${String(groups)}`;
  const token = `${id}-token-${'x'.repeat(32)}`;
  const response = await server.fetch(`/api/admin/groups/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    body: JSON.stringify({ title: 'Trip', token, members: members.map((member) => ({ id: member, name: member.toUpperCase() })) }),
  });
  expect(response.status).toBe(200);
  return { id, token };
};

const keys = { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) };
const subscription = (name: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys });
const call = (token: string, path: string, method: string, body: unknown) =>
  server.fetch(`/api/groups/${token}/subscription${path}`, { method, body: JSON.stringify(body) });
const errorOf = async (response: Awaited<ReturnType<typeof server.fetch>>) => [response.status, apiErrorSchema.parse(await response.json()).error];

const storedSubscriptions = async (groupId: string) => {
  const { DB } = await server.getWorker<Env>().getEnv();
  return (await DB.prepare('SELECT endpoint, member_id AS member FROM subscriptions WHERE group_id = ? ORDER BY endpoint').bind(groupId).all())
    .results;
};

// An expense of 30.00 € at 10.00 € a dish, where each of `missing` has nothing.
const toComplete = (id: string, missing: readonly string[], revision = 1) => ({
  id,
  revisionId: `${id}-r${String(revision)}`,
  title: `Secret ${id}`,
  date: '2026-12-14',
  author: 'alice',
  entry: {
    version: 3,
    kind: 'expense',
    payer: 'alice',
    total: 3000,
    participants: ['alice', 'bob', 'carol'],
    lines: [],
    items: ['alice', 'bob', 'carol'].map((member) => ({
      id: `dish-${member}`,
      label: 'Dish',
      amount: 1000,
      members: missing.includes(member) ? [] : [member],
    })),
  },
});
const send = (token: string, operation: object) =>
  server.fetch(`/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations: [operation] }) });

describe('GET /api/notifications/key', () => {
  it('gives the public key the phones subscribe with', async () => {
    const response = await server.fetch('/api/notifications/key');
    expect(response.status).toBe(200);
    expect(pushKeyResponseSchema.parse(await response.json())).toStrictEqual({ publicKey: vapid.publicKey });
  });
});

describe('PUT and DELETE /api/groups/:token/subscription', () => {
  it('saves a phone as a member, moves it when the member changes, and stops it', async () => {
    const { id, token } = await newGroup();
    const first = await call(token, '', 'PUT', { member: 'alice', subscription: subscription('a1') });
    expect([first.status, await first.json()]).toStrictEqual([200, { groupId: id }]);
    expect((await call(token, '', 'PUT', { member: 'bob', subscription: subscription('a1') })).status).toBe(200);
    expect(await storedSubscriptions(id)).toStrictEqual([{ endpoint: subscription('a1').endpoint, member: 'bob' }]);
    expect((await call(token, '', 'DELETE', { endpoint: subscription('a1').endpoint })).status).toBe(204);
    expect(await storedSubscriptions(id)).toStrictEqual([]);
  });

  it('keeps the preferences a phone gives, and those it had when it sends none, as a phone from before the settings does', async () => {
    const { id, token } = await newGroup();
    const preferences = { others: 'added', toComplete: false };
    expect((await call(token, '', 'PUT', { member: 'alice', subscription: subscription('p1'), preferences })).status).toBe(200);
    expect((await call(token, '', 'PUT', { member: 'bob', subscription: subscription('p1') })).status).toBe(200);
    const { DB } = await server.getWorker<Env>().getEnv();
    const row = await DB.prepare('SELECT member_id AS member, preferences FROM subscriptions WHERE group_id = ?').bind(id).first();
    expect(row).toStrictEqual({ member: 'bob', preferences: JSON.stringify(preferences) });
    const unknown = { member: 'bob', subscription: subscription('p1'), preferences: { others: 'all' } };
    expect(await errorOf(await call(token, '', 'PUT', unknown))).toStrictEqual([400, 'invalid_request']);
  });

  it('refuses a body it cannot read, a member the group does not have, a push service it does not know, and an unknown link', async () => {
    const { id, token } = await newGroup();
    expect(await errorOf(await call(token, '', 'PUT', { member: 'alice' }))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await call(token, '', 'PUT', { member: 'zoe', subscription: subscription('z1') }))).toStrictEqual([400, 'invalid_request']);
    const elsewhere = { ...subscription('x'), endpoint: 'https://example.com/push' };
    expect(await errorOf(await call(token, '', 'PUT', { member: 'alice', subscription: elsewhere }))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await call('z'.repeat(32), '', 'PUT', { member: 'alice', subscription: subscription('u1') }))).toStrictEqual([
      404,
      'group_not_found',
    ]);
    expect(await errorOf(await call(token, '', 'DELETE', {}))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await call('z'.repeat(32), '', 'DELETE', { endpoint: subscription('u1').endpoint }))).toStrictEqual([
      404,
      'group_not_found',
    ]);
    expect(await storedSubscriptions(id)).toStrictEqual([]);
  });

  it('answers too_many_subscriptions once the group holds the most', async () => {
    const { id, token } = await newGroup();
    const { DB } = await server.getWorker<Env>().getEnv();
    await DB.batch(
      Array.from({ length: 200 }, (_, index) =>
        DB.prepare("INSERT INTO subscriptions (group_id, endpoint, member_id, p256dh, auth) VALUES (?, ?, 'alice', ?, ?)").bind(
          id,
          subscription(`full${String(index)}`).endpoint,
          keys.p256dh,
          keys.auth,
        ),
      ),
    );
    expect(await errorOf(await call(token, '', 'PUT', { member: 'bob', subscription: subscription('one-more') }))).toStrictEqual([
      409,
      'too_many_subscriptions',
    ]);
  });
});

describe('POST /api/groups/:token/subscription/test', () => {
  it('queues a test to a phone of the group, and answers subscription_not_found for another', async () => {
    const { token } = await newGroup();
    await call(token, '', 'PUT', { member: 'alice', subscription: subscription('t1') });
    expect((await call(token, '/test', 'POST', { endpoint: subscription('t1').endpoint })).status).toBe(202);
    expect(await errorOf(await call(token, '/test', 'POST', { endpoint: subscription('t2').endpoint }))).toStrictEqual([
      404,
      'subscription_not_found',
    ]);
    expect(await errorOf(await call(token, '/test', 'POST', {}))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await call('z'.repeat(32), '/test', 'POST', { endpoint: subscription('t1').endpoint }))).toStrictEqual([
      404,
      'group_not_found',
    ]);
  });
});

// Consumer lines of this group in the logs of workerd, once `count` of them are there.
const consumerLines = async (groupId: string, count: number) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    const lines = server
      .getLogs()
      .flatMap((log) => {
        try {
          return [JSON.parse(log.message) as Record<string, unknown>];
        } catch {
          return [];
        }
      })
      .filter((line) => line.group === groupId);
    if (lines.length >= count) {
      return lines;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return [];
};

describe('notifications of written revisions', () => {
  it('goes from the write through the queue to the consumer, for each phone of the members concerned but the author', async () => {
    const { id, token } = await newGroup();
    // Phones with a real key, whose push service refuses the connection, which the local runtime answers with a 500: the consumer encrypts,
    // sends to each once, then retries later, which the test does not wait for.
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const phoneKeys = {
      p256dh: toBase64Url(new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)),
      auth: toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    };
    const { DB } = await server.getWorker<Env>().getEnv();
    await DB.batch(
      ['alice', 'bob', 'bob', 'carol'].map((member, index) =>
        DB.prepare('INSERT INTO subscriptions (group_id, endpoint, member_id, p256dh, auth) VALUES (?, ?, ?, ?, ?)').bind(
          id,
          `https://127.0.0.1:1/${member}${String(index)}`,
          member,
          phoneKeys.p256dh,
          phoneKeys.auth,
        ),
      ),
    );
    const pizza = {
      id: 'p1',
      revisionId: 'p1-r1',
      title: 'Pizza',
      date: '2026-11-19',
      author: 'alice',
      entry: {
        version: 1,
        kind: 'expense',
        payer: 'alice',
        total: 2500,
        lines: [
          { member: 'alice', weight: 1 },
          { member: 'bob', weight: 1 },
        ],
      },
    };
    const response = await server.fetch(`/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations: [pizza] }) });
    expect(response.status).toBe(200);
    const lines = await consumerLines(id, 2);
    expect(lines.map((line) => [line.notification, line.member, line.status])).toStrictEqual([
      ['retry', 'bob', 500],
      ['retry', 'bob', 500],
    ]);
  });
});

describe('GET and POST /api/groups/:token/operations/:id/reminders', () => {
  const read = (token: string, operation: string, query = '?member=alice') =>
    server.fetch(`/api/groups/${token}/operations/${operation}/reminders${query}`);
  const ask = (token: string, operation: string, body: unknown = { member: 'alice' }) =>
    server.fetch(`/api/groups/${token}/operations/${operation}/reminders`, { method: 'POST', body: JSON.stringify(body) });

  it('tells in numbers where those who miss something stand, reminds them once, and names nobody', async () => {
    const { token } = await newGroup();
    await send(token, toComplete('ask1', ['alice', 'bob', 'carol']));
    await call(token, '', 'PUT', { member: 'bob', subscription: subscription('ask1-bob') });
    const before = await read(token, 'ask1');
    expect(before.headers.get('Cache-Control')).toBe('no-store');
    expect(remindersResponseSchema.parse(await before.json())).toStrictEqual({ reachable: 1, remindedToday: 0, withoutNotifications: 1 });
    const first = await ask(token, 'ask1');
    expect(first.status).toBe(200);
    expect(remindedResponseSchema.parse(await first.json())).toStrictEqual({ reachable: 1, remindedToday: 1, withoutNotifications: 1, sent: 1 });
    const again = await (await ask(token, 'ask1', { member: 'carol' })).text();
    expect(remindedResponseSchema.parse(JSON.parse(again))).toMatchObject({ remindedToday: 1, sent: 0 });
    expect(again).not.toMatch(/alice|bob|carol|secret/i);
    expect(await (await read(token, 'ask1')).json()).toStrictEqual({ reachable: 1, remindedToday: 1, withoutNotifications: 1 });
  });

  it('answers operation_not_waiting once the expense is complete, and for one the group does not have', async () => {
    const { token } = await newGroup();
    await send(token, toComplete('ask2', ['bob']));
    await send(token, toComplete('ask2', [], 2));
    for (const operation of ['ask2', 'unknown']) {
      expect(await errorOf(await read(token, operation))).toStrictEqual([409, 'operation_not_waiting']);
      expect(await errorOf(await ask(token, operation))).toStrictEqual([409, 'operation_not_waiting']);
    }
  });

  it('refuses a request it cannot read, a member the group does not have, and an unknown link', async () => {
    const { token } = await newGroup();
    await send(token, toComplete('ask3', ['bob']));
    for (const refused of [
      await read(token, 'ask3', ''),
      await read(token, 'ask3', '?member=zoe'),
      await read(token, 'not an id'),
      await ask(token, 'ask3', {}),
      await ask(token, 'ask3', { member: 'alice', to: 'bob' }),
      await ask(token, 'ask3', { member: 'zoe' }),
    ]) {
      expect(await errorOf(refused)).toStrictEqual([400, 'invalid_request']);
    }
    expect(await errorOf(await ask('z'.repeat(32), 'ask3'))).toStrictEqual([404, 'group_not_found']);
  });
});

describe('GET and POST /api/groups/:token/refund-requests', () => {
  const read = (token: string, query = '?member=alice') => server.fetch(`/api/groups/${token}/refund-requests${query}`);
  const ask = (token: string, body: unknown) => server.fetch(`/api/groups/${token}/refund-requests`, { method: 'POST', body: JSON.stringify(body) });
  // Alice pays 90.01 € shared by the three of them: Bob and Carol owe her their shares, 30.00 € each, the cent left over falling to her by the id.
  const dinner = {
    id: 'dinner',
    revisionId: 'dinner-r1',
    title: 'Dinner',
    date: '2026-12-14',
    author: 'alice',
    entry: { version: 1, kind: 'expense', payer: 'alice', total: 9001, lines: ['alice', 'bob', 'carol'].map((member) => ({ member, weight: 1 })) },
  };

  it('tells the debtors of a member with their amounts, asks one once a day, and says it was asked today', async () => {
    const { token } = await newGroup();
    await send(token, dinner);
    await call(token, '', 'PUT', { member: 'bob', subscription: subscription('refund-bob') });
    const before = await read(token);
    expect(before.headers.get('Cache-Control')).toBe('no-store');
    const { debtors } = refundRequestsResponseSchema.parse(await before.json());
    expect(debtors.map(({ debtor, reachable, requestedToday }) => [debtor, reachable, requestedToday])).toStrictEqual([
      ['carol', false, false],
      ['bob', true, false],
    ]);
    expect(debtors.map(({ amount }) => amount)).toStrictEqual([3000, 3000]);
    const first = await ask(token, { creditor: 'alice', debtor: 'bob' });
    expect(first.status).toBe(200);
    expect(refundRequestedResponseSchema.parse(await first.json())).toMatchObject({ debtor: 'bob', requestedToday: true, sent: true });
    expect(refundRequestedResponseSchema.parse(await (await ask(token, { creditor: 'alice', debtor: 'bob' })).json())).toMatchObject({ sent: false });
    expect(refundRequestedResponseSchema.parse(await (await ask(token, { creditor: 'alice', debtor: 'carol' })).json())).toMatchObject({
      reachable: false,
      sent: false,
    });
    const after = refundRequestsResponseSchema.parse(await (await read(token)).json());
    expect(after.debtors.map(({ debtor, requestedToday, lastRequestedAt }) => [debtor, requestedToday, lastRequestedAt !== undefined])).toStrictEqual(
      [
        ['carol', false, false],
        ['bob', true, true],
      ],
    );
  });

  it('answers refund_not_owed for a member who owes the creditor nothing', async () => {
    const { token } = await newGroup();
    await send(token, dinner);
    expect(await errorOf(await ask(token, { creditor: 'bob', debtor: 'carol' }))).toStrictEqual([409, 'refund_not_owed']);
    expect(await errorOf(await ask(token, { creditor: 'bob', debtor: 'alice' }))).toStrictEqual([409, 'refund_not_owed']);
  });

  it('refuses a request it cannot read, to oneself, a member the group does not have, and an unknown link', async () => {
    const { token } = await newGroup();
    await send(token, dinner);
    for (const refused of [
      await read(token, ''),
      await read(token, '?member=zoe'),
      await ask(token, {}),
      await ask(token, { creditor: 'alice', debtor: 'alice' }),
      await ask(token, { creditor: 'alice', debtor: 'bob', amount: 1 }),
      await ask(token, { creditor: 'alice', debtor: 'zoe' }),
      await ask(token, { creditor: 'zoe', debtor: 'bob' }),
    ]) {
      expect(await errorOf(refused)).toStrictEqual([400, 'invalid_request']);
    }
    expect(await errorOf(await read('z'.repeat(32)))).toStrictEqual([404, 'group_not_found']);
    expect(await errorOf(await ask('z'.repeat(32), { creditor: 'alice', debtor: 'bob' }))).toStrictEqual([404, 'group_not_found']);
  });
});

describe('the planned task', () => {
  const cronsOf = (config: string) => (unstable_readConfig({ config }) as { triggers: { crons: string[] } }).triggers.crons;

  it('is planned once a day, the same in the template of an instance', () => {
    expect(cronsOf('./wrangler.jsonc')).toStrictEqual(['0 17 * * *']);
    expect(cronsOf('./wrangler.production.example.jsonc')).toStrictEqual(cronsOf('./wrangler.jsonc'));
  });

  it('reminds from the subscription alone, at the instance address the phone subscribed at', async () => {
    const { id, token } = await newGroup();
    await send(token, toComplete('task', ['bob']));
    await call(token, '', 'PUT', { member: 'bob', subscription: subscription('task-bob') });
    const { DB } = await server.getWorker<Env>().getEnv();
    const { origin } = (await DB.prepare('SELECT origin FROM subscriptions WHERE group_id = ?').bind(id).first<{ origin: string }>()) ?? {};
    expect(origin).toMatch(/^https?:\/\/[^/]+$/);
    const day = Math.floor(Date.now() / 86_400_000) + 2;
    await server.getWorker().scheduled({ cron: cronsOf('./wrangler.jsonc')[0] ?? '', scheduledTime: new Date(day * 86_400_000 + 61_200_000) });
    const { results } = await DB.prepare('SELECT member_id AS member, day, operations FROM reminders WHERE group_id = ?').bind(id).all();
    expect(results).toStrictEqual([{ member: 'bob', day, operations: '["task"]' }]);
  });

  it('queues the pass of the refunds over a group with a phone, which the consumer computes without sending anything for now', async () => {
    const { id, token } = await newGroup();
    // Alice pays 150.03 € for the three of them: Bob and Carol owe her 50.01 € each, more than the threshold.
    await send(token, {
      id: 'relaunch',
      revisionId: 'relaunch-r1',
      title: 'Dinner',
      date: '2026-12-14',
      author: 'alice',
      entry: { version: 1, kind: 'expense', payer: 'alice', total: 15003, lines: ['alice', 'bob', 'carol'].map((member) => ({ member, weight: 1 })) },
    });
    await call(token, '', 'PUT', { member: 'bob', subscription: subscription('relaunch-bob') });
    await server.getWorker().scheduled({ cron: cronsOf('./wrangler.jsonc')[0] ?? '', scheduledTime: new Date() });
    const [line] = (await consumerLines(id, 1)).filter((logged) => logged.refundReminders !== undefined);
    expect(line).toStrictEqual({
      refundReminders: 'passed',
      group: id,
      sending: false,
      operations: 1,
      above: 2,
      crossed: 1,
      weekly: 0,
      cleared: 0,
      messages: 0,
    });
    const { DB } = await server.getWorker<Env>().getEnv();
    expect(await DB.prepare('SELECT COUNT(*) AS count FROM refund_reminders').first('count')).toBe(0);
  });
});
