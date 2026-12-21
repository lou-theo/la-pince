import { type GroupId, groupIdSchema, memberIdSchema, revisionIdSchema } from '@la-pince/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';
import type { NotificationMessage, Notifier } from './notifications.ts';
import { refundRequestsOf, requestRefund } from './refundRequests.ts';
import { applyBatch } from './store.ts';

// The statements run against the local D1 of workerd, called from the tests; the queue is played by the tests.
const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc' }] });
let db: D1Database;

beforeAll(async () => {
  await server.listen();
  await server.getWorker().applyD1Migrations('DB');
  db = (await server.getWorker<Env>().getEnv()).DB;
});

afterAll(async () => {
  await server.close();
});

const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);
const logged = () => JSON.parse(String(logs.mock.lastCall?.[0])) as Record<string, unknown>;

beforeEach(async () => {
  logs.mockClear();
  await db.batch(
    ['refund_requests', 'subscriptions', 'operations', 'revisions', 'members', 'groups'].map((table) => db.prepare(`DELETE FROM ${table}`)),
  );
});

const ORIGIN = 'https://pince.example';
// Gilles is a guest who settles with Rose.
const MEMBERS: [string, string | null][] = [
  ['charles', null],
  ['rose', null],
  ['gilles', 'rose'],
  ['daphne', null],
];

// A group whose members have a phone each, or the phones `phones` names, each with its preferences.
const newGroup = async (phones: readonly (string | [string, object])[] = ['charles', 'rose', 'gilles', 'daphne'], origin: string | null = ORIGIN) => {
  const id = 'g';
  await db.batch([
    db.prepare("INSERT INTO groups (id, token_hash, title) VALUES (?1, ?1, 'Trip')").bind(id),
    ...MEMBERS.map(([member, settlesWith], position) =>
      db
        .prepare('INSERT INTO members (group_id, id, name, position, settles_with) VALUES (?, ?, ?, ?, ?)')
        .bind(id, member, member.toUpperCase(), position, settlesWith),
    ),
    ...phones.map((phone, index) => {
      const [member, preferences] = typeof phone === 'string' ? [phone, null] : [phone[0], JSON.stringify(phone[1])];
      return db
        .prepare("INSERT INTO subscriptions (group_id, endpoint, member_id, p256dh, auth, origin, preferences) VALUES (?, ?, ?, 'key', 'auth', ?, ?)")
        .bind(id, `https://fcm.googleapis.com/fcm/send/${member}-${String(index)}`, member, origin, preferences);
    }),
  ]);
  return groupIdSchema.parse(id);
};

let revisions = 0;
// Charles pays `total` shared evenly by everyone: 100.00 € makes Rose owe him 50.00 €, her share and Gilles's, and Daphné 25.00 €; Gilles owes Rose 25.00 €.
const pay = async (groupId: GroupId, total = 10000, members = MEMBERS.map(([member]) => member)) => {
  revisions += 1;
  const revisionId = revisionIdSchema.parse(`refund${String(revisions)}`);
  const raw = {
    id: `op${String(revisions)}`,
    revisionId,
    title: 'Dinner',
    date: '2026-12-14',
    author: 'charles',
    entry: { version: 1, kind: 'expense', payer: 'charles', total, lines: members.map((member) => ({ member, weight: 1 })) },
  };
  expect((await applyBatch(db, groupId, [{ revisionId, raw }])).written).toHaveLength(1);
};

// The queue, played by the test: `fails` says which of its batches it refuses.
const fakeQueue = (fails: (batch: number) => boolean = () => false, base = db) => {
  const sent: NotificationMessage[] = [];
  let batches = 0;
  const queue = {
    sendBatch: (messages: Iterable<MessageSendRequest<NotificationMessage>>) => {
      batches += 1;
      if (fails(batches)) {
        return Promise.reject(new Error('queue down'));
      }
      sent.push(...[...messages].map((message) => message.body));
      return Promise.resolve();
    },
  } as unknown as Queue<NotificationMessage>;
  return { sent, notifier: { db: base, queue, publicKey: 'key' } satisfies Notifier };
};

// Monday 14 December 2026, 19:00 UTC: 20:00 in Paris, and the next UTC day an hour later, still the Monday evening in Paris.
const MONDAY = Date.UTC(2026, 11, 14, 19);
const TUESDAY = Date.UTC(2026, 11, 15, 0, 30);
const dayOf = (milliseconds: number) => Math.floor(milliseconds / 86_400_000);

const asked = (groupId: GroupId, creditor = 'charles', now = MONDAY) => ({
  groupId,
  creditor: memberIdSchema.parse(creditor),
  origin: 'https://asked.example',
  now,
});
const askedOf = (groupId: GroupId, debtor: string, creditor = 'charles', now = MONDAY) => ({
  ...asked(groupId, creditor, now),
  debtor: memberIdSchema.parse(debtor),
});

const told = (sent: readonly NotificationMessage[]) =>
  sent.map(({ member, endpoint, message }) =>
    message.type === 'refund_request'
      ? `${member} ${endpoint.split('/').at(-1) ?? ''} ${message.creditor} ${message.creditorName} ${String(message.amount)}`
      : message.type,
  );

// A database whose reads answer once `opened` resolves: what a request reads is then older than what others wrote meanwhile.
const heldReads = (opened: Promise<unknown>, onRead: () => void = () => undefined) =>
  ({
    prepare: (query: string) => db.prepare(query),
    batch: async (statements: D1PreparedStatement[]) => {
      // Told once the read is done, not when it starts: D1 may run a write sent after a read before it.
      const results = await db.batch(statements);
      onRead();
      await opened;
      return results;
    },
  }) as unknown as D1Database;

const lines = async () =>
  (
    await db
      .prepare('SELECT creditor_id AS creditor, debtor_id AS debtor, day, requested_at AS requestedAt FROM refund_requests ORDER BY debtor_id')
      .all()
  ).results;

describe('refundRequestsOf', () => {
  it('lists the members who owe the creditor with the amount of their suggested transfer, whether they can be reached and asked today', async () => {
    const groupId = await newGroup(['rose', 'gilles']);
    await pay(groupId);
    const { notifier } = fakeQueue();
    expect(await refundRequestsOf(notifier, asked(groupId))).toStrictEqual({
      debtors: [
        { debtor: 'rose', amount: 5000, reachable: true, requestedToday: false },
        { debtor: 'daphne', amount: 2500, reachable: false, requestedToday: false },
      ],
    });
    expect(await refundRequestsOf(notifier, asked(groupId, 'rose'))).toStrictEqual({
      debtors: [{ debtor: 'gilles', amount: 2500, reachable: true, requestedToday: false }],
    });
    expect(await refundRequestsOf(notifier, asked(groupId, 'daphne'))).toStrictEqual({ debtors: [] });
    expect(await refundRequestsOf(notifier, asked(groupId, 'zoe'))).toBe('unknown_member');
  });

  it('gives the time of the last request, today or not', async () => {
    const groupId = await newGroup();
    await pay(groupId);
    const { notifier } = fakeQueue();
    await requestRefund(notifier, askedOf(groupId, 'rose'));
    const rose = { debtor: 'rose', amount: 5000, reachable: true, lastRequestedAt: '2026-12-14T19:00:00.000Z' };
    const first = async (now: number) => {
      const answer = await refundRequestsOf(notifier, asked(groupId, 'charles', now));
      return answer === 'unknown_member' ? undefined : answer.debtors[0];
    };
    expect(await first(MONDAY)).toStrictEqual({ ...rose, requestedToday: true });
    expect(await first(TUESDAY)).toStrictEqual({ ...rose, requestedToday: false });
  });
});

describe('requestRefund', () => {
  it('sends each phone of the debtor the creditor, their name and the amount, once a day, another debtor the same day, the same one the next UTC day', async () => {
    const groupId = await newGroup(['rose', 'rose', 'daphne']);
    await pay(groupId);
    const { sent, notifier } = fakeQueue();
    expect(await requestRefund(notifier, askedOf(groupId, 'rose'))).toStrictEqual({
      debtor: 'rose',
      amount: 5000,
      reachable: true,
      requestedToday: true,
      lastRequestedAt: '2026-12-14T19:00:00.000Z',
      sent: true,
    });
    expect(told(sent)).toStrictEqual(['rose rose-0 charles CHARLES 5000', 'rose rose-1 charles CHARLES 5000']);
    expect(sent[0]?.message).toStrictEqual({ type: 'refund_request', groupId: 'g', creditor: 'charles', creditorName: 'CHARLES', amount: 5000 });
    expect(await requestRefund(notifier, askedOf(groupId, 'rose', 'charles', MONDAY + 60_000))).toMatchObject({
      requestedToday: true,
      lastRequestedAt: '2026-12-14T19:00:00.000Z',
      sent: false,
    });
    expect(await requestRefund(notifier, askedOf(groupId, 'daphne'))).toMatchObject({ amount: 2500, sent: true });
    expect(await requestRefund(notifier, askedOf(groupId, 'rose', 'charles', TUESDAY))).toMatchObject({
      lastRequestedAt: '2026-12-15T00:30:00.000Z',
      sent: true,
    });
    expect(told(sent)).toHaveLength(5);
    expect(await lines()).toStrictEqual([
      { creditor: 'charles', debtor: 'daphne', day: dayOf(MONDAY), requestedAt: MONDAY / 1000 },
      { creditor: 'charles', debtor: 'rose', day: dayOf(TUESDAY), requestedAt: TUESDAY / 1000 },
    ]);
  });

  it('sends a request to a guest to their own phones, never to the member they settle with', async () => {
    const groupId = await newGroup(['rose', 'gilles']);
    await pay(groupId);
    const { sent, notifier } = fakeQueue();
    expect(await requestRefund(notifier, askedOf(groupId, 'gilles', 'rose'))).toMatchObject({ amount: 2500, sent: true });
    expect(told(sent)).toStrictEqual(['gilles gilles-1 rose ROSE 2500']);
  });

  it('refuses a debtor who owes the creditor nothing by the suggested transfers, and a member the group does not have', async () => {
    const groupId = await newGroup();
    await pay(groupId);
    const { sent, notifier } = fakeQueue();
    // Gilles owes Rose, not Charles; Charles owes nobody.
    expect(await requestRefund(notifier, askedOf(groupId, 'gilles'))).toBe('refund_not_owed');
    expect(await requestRefund(notifier, askedOf(groupId, 'charles', 'rose'))).toBe('refund_not_owed');
    expect(await requestRefund(notifier, askedOf(groupId, 'zoe'))).toBe('unknown_member');
    expect(await requestRefund(notifier, askedOf(groupId, 'rose', 'zoe'))).toBe('unknown_member');
    expect(sent).toStrictEqual([]);
    expect(await lines()).toStrictEqual([]);
  });

  it('consumes no request for a debtor without a phone, or whose every phone turned the requests off, and sends once they can be reached', async () => {
    const groupId = await newGroup([['rose', { refundRequests: false }]]);
    await pay(groupId);
    const { sent, notifier } = fakeQueue();
    for (const debtor of ['rose', 'daphne']) {
      expect(await requestRefund(notifier, askedOf(groupId, debtor))).toMatchObject({ reachable: false, requestedToday: false, sent: false });
    }
    expect(await lines()).toStrictEqual([]);
    await db.prepare("UPDATE subscriptions SET preferences = '{}'").run();
    expect(await requestRefund(notifier, askedOf(groupId, 'rose'))).toMatchObject({ reachable: true, sent: true });
    expect(told(sent)).toStrictEqual(['rose rose-0 charles CHARLES 5000']);
  });

  it('leaves out the phone that turned the requests off when another of the same member did not', async () => {
    const groupId = await newGroup([['rose', { refundRequests: false }], 'rose']);
    await pay(groupId);
    const { sent, notifier } = fakeQueue();
    expect(await requestRefund(notifier, askedOf(groupId, 'rose'))).toMatchObject({ sent: true });
    expect(told(sent)).toStrictEqual(['rose rose-1 charles CHARLES 5000']);
  });

  it('sends once when two requests come at the same time', async () => {
    const groupId = await newGroup();
    await pay(groupId);
    // Both read before either writes.
    let reads = 0;
    const { promise: opened, resolve: open } = Promise.withResolvers<undefined>();
    const both = heldReads(opened, () => {
      reads += 1;
      if (reads === 2) {
        open(undefined);
      }
    });
    const { sent, notifier } = fakeQueue(() => false, both);
    const answers = await Promise.all([requestRefund(notifier, askedOf(groupId, 'rose')), requestRefund(notifier, askedOf(groupId, 'rose'))]);
    expect(reads).toBe(2);
    expect(answers.map((answer) => typeof answer === 'object' && answer.sent).toSorted()).toStrictEqual([false, true]);
    expect(answers.every((answer) => typeof answer === 'object' && answer.requestedToday)).toBe(true);
    expect(told(sent)).toStrictEqual(['rose rose-1 charles CHARLES 5000']);
  });

  it('puts back the request another one sent meanwhile when the queue fails, not the line it read before', async () => {
    const groupId = await newGroup();
    await pay(groupId);
    // Tuesday's request reads an empty table, then Monday's goes, then Tuesday's writes and its queue fails.
    const { promise: opened, resolve: open } = Promise.withResolvers<undefined>();
    const tuesday = requestRefund(fakeQueue(() => true, heldReads(opened)).notifier, askedOf(groupId, 'rose', 'charles', TUESDAY));
    expect(await requestRefund(fakeQueue().notifier, askedOf(groupId, 'rose'))).toMatchObject({ sent: true });
    open(undefined);
    expect(await tuesday).toBe('unavailable');
    expect(await lines()).toStrictEqual([{ creditor: 'charles', debtor: 'rose', day: dayOf(MONDAY), requestedAt: MONDAY / 1000 }]);
    expect(await requestRefund(fakeQueue().notifier, askedOf(groupId, 'rose', 'charles', TUESDAY))).toMatchObject({ sent: true });
  });

  it('answers as before when the request that won in between was taken back since', async () => {
    const groupId = await newGroup();
    await pay(groupId);
    // The insert loses as if another request had written its line, which its failed queue then took back.
    const { notifier } = fakeQueue(() => false, {
      prepare: (query: string) => db.prepare(query.startsWith('INSERT INTO refund_requests') ? 'SELECT 1 WHERE 0 = ?1 + ?2 + ?3 + ?4 + ?5' : query),
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as D1Database);
    expect(await requestRefund(notifier, askedOf(groupId, 'rose'))).toStrictEqual({
      debtor: 'rose',
      amount: 5000,
      reachable: true,
      requestedToday: false,
      sent: false,
    });
  });

  it('takes the line back when the queue takes no message, so that the next try sends, the day before kept', async () => {
    const groupId = await newGroup();
    await pay(groupId);
    expect(await requestRefund(fakeQueue(() => true).notifier, askedOf(groupId, 'rose'))).toBe('unavailable');
    expect(logged()).toStrictEqual({ refundRequest: 'not_queued', queued: 0, error: 'Error: queue down' });
    expect(await lines()).toStrictEqual([]);
    expect(await requestRefund(fakeQueue().notifier, askedOf(groupId, 'rose'))).toMatchObject({ sent: true });
    expect(await requestRefund(fakeQueue(() => true).notifier, askedOf(groupId, 'rose', 'charles', TUESDAY))).toBe('unavailable');
    expect(await lines()).toStrictEqual([{ creditor: 'charles', debtor: 'rose', day: dayOf(MONDAY), requestedAt: MONDAY / 1000 }]);
    const { sent, notifier } = fakeQueue();
    expect(await requestRefund(notifier, askedOf(groupId, 'rose', 'charles', TUESDAY))).toMatchObject({ sent: true });
    expect(told(sent)).toHaveLength(1);
  });

  it('keeps the request when the queue took some of the messages before it failed', async () => {
    // Over the 100 messages of a batch.
    const groupId = await newGroup(Array.from({ length: 101 }, () => 'rose'));
    await pay(groupId);
    expect(await requestRefund(fakeQueue((batch) => batch === 2).notifier, askedOf(groupId, 'rose'))).toMatchObject({ sent: true });
    expect(logged()).toStrictEqual({ refundRequest: 'not_queued', queued: 100, error: 'Error: queue down' });
    expect(await requestRefund(fakeQueue().notifier, askedOf(groupId, 'rose'))).toMatchObject({ requestedToday: true, sent: false });
  });

  it('uses the address of the request for a phone that has none kept', async () => {
    const groupId = await newGroup(['rose'], null);
    await pay(groupId);
    const { sent, notifier } = fakeQueue();
    await requestRefund(notifier, askedOf(groupId, 'rose'));
    expect(sent[0]?.subject).toBe('https://asked.example');
  });
});
