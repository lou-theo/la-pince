import { type GroupId, groupIdSchema, revisionIdSchema } from '@la-pince/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';
import type { NotificationMessage, Notifier, QueuedMessage, RefundPass } from './notifications.ts';
import { consumeBatch, passRefunds, plannedTask, queueRefundPasses } from './refundReminders.ts';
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

// The planned task reads every group: each test starts from an empty database.
beforeEach(async () => {
  logs.mockClear();
  await db.batch(
    ['refund_reminders', 'subscriptions', 'operations', 'revisions', 'members', 'groups'].map((table) => db.prepare(`DELETE FROM ${table}`)),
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
const EVERYONE = MEMBERS.map(([member]) => member);

// A group whose members have a phone each, or the phones `phones` names, each with its preferences.
const newGroup = async (id = 'g', phones: readonly (string | [string, object])[] = EVERYONE, origin: string | null = ORIGIN) => {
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
        .bind(id, `https://fcm.googleapis.com/fcm/send/${id}-${member}-${String(index)}`, member, origin, preferences);
    }),
  ]);
  return groupIdSchema.parse(id);
};

let revisions = 0;
// `payer` pays `total` shared evenly by `members`: Charles paying 100.00 € for everyone makes Rose owe him 50.00 €, her share and Gilles's, and Daphné
// 25.00 €; Gilles owes Rose 25.00 €.
const pay = async (groupId: GroupId, total = 10000, members = EVERYONE, payer = 'charles') => {
  revisions += 1;
  const revisionId = revisionIdSchema.parse(`relaunch${String(revisions)}`);
  const raw = {
    id: `op${String(revisions)}`,
    revisionId,
    title: 'Dinner',
    date: '2026-12-14',
    author: payer,
    entry: { version: 1, kind: 'expense', payer, total, lines: members.map((member) => ({ member, weight: 1 })) },
  };
  expect((await applyBatch(db, groupId, [{ revisionId, raw }])).written).toHaveLength(1);
  return raw.id;
};

// Charles pays 150.03 € shared by Rose, Daphné and himself: Rose and Daphné owe him 50.01 € each, more than the 50.00 € of the threshold.
const owesMore = (groupId: GroupId) => pay(groupId, 15003, ['charles', 'rose', 'daphne']);

const remove = async (groupId: GroupId, id: string) => {
  revisions += 1;
  const revisionId = revisionIdSchema.parse(`relaunch${String(revisions)}`);
  const raw = { id, revisionId, title: 'Dinner', date: '2026-12-14', author: 'charles', deleted: true };
  expect((await applyBatch(db, groupId, [{ revisionId, raw }])).written).toHaveLength(1);
};

// The queue, played by the test: `fails` says which of its batches it refuses.
const fakeQueue = (fails: (batch: number) => boolean = () => false) => {
  const sent: QueuedMessage[] = [];
  let batches = 0;
  const queue = {
    sendBatch: (messages: Iterable<MessageSendRequest<QueuedMessage>>) => {
      batches += 1;
      if (fails(batches)) {
        return Promise.reject(new Error('queue down'));
      }
      sent.push(...[...messages].map((message) => message.body));
      return Promise.resolve();
    },
  } as unknown as Queue<QueuedMessage>;
  return { sent, notifier: { db, queue, publicKey: 'key' } satisfies Notifier };
};

// Monday 14 December 2026, the UTC day of the pass, in days since 1970.
const MONDAY = Math.floor(Date.UTC(2026, 11, 14, 17) / 86_400_000);
const passOf = (groupId: GroupId, day = MONDAY): RefundPass => ({ type: 'refund_pass', groupId, day });

// Plays the pass, and tells who received what.
const sendPass = async (groupId: GroupId, day = MONDAY, queue = fakeQueue()) => {
  await passRefunds(queue.notifier, passOf(groupId, day));
  return (queue.sent as NotificationMessage[]).map(({ member, message }) => [
    member,
    message.type === 'refund_reminder' ? message.kind : message.type,
  ]);
};

const states = async () =>
  (
    await db
      .prepare('SELECT member_id AS member, since, last FROM refund_reminders ORDER BY member_id')
      .all<{ member: string; since: number; last: number }>()
  ).results;

describe('queueRefundPasses', () => {
  it('queues the pass of the day over each group that has a phone subscribed, none over a group without', async () => {
    await newGroup('a');
    await newGroup('b', ['daphne']);
    await newGroup('c', []);
    const { sent, notifier } = fakeQueue();
    await queueRefundPasses(notifier, Date.UTC(2026, 11, 14, 17));
    expect(sent.toSorted((x, y) => x.groupId.localeCompare(y.groupId))).toStrictEqual([
      passOf(groupIdSchema.parse('a')),
      passOf(groupIdSchema.parse('b')),
    ]);
    expect(logged()).toStrictEqual({ refundReminders: 'queued', groups: 2 });
  });

  it('queues nothing on an instance without notifications', async () => {
    await queueRefundPasses(undefined, Date.UTC(2026, 11, 14, 17));
    expect(logged()).toStrictEqual({ refundReminders: 'notifications_disabled' });
  });
});

describe('plannedTask', () => {
  it('queues the passes after the reminders, and even when the reminders fail, whose error then goes up', async () => {
    await newGroup('a');
    const order: string[] = [];
    const { sent, notifier } = fakeQueue();
    await plannedTask(notifier, Date.UTC(2026, 11, 14, 17), () => {
      order.push('reminders');
      return Promise.resolve();
    });
    expect([order, sent]).toStrictEqual([['reminders'], [passOf(groupIdSchema.parse('a'))]]);
    const failing = fakeQueue();
    await expect(plannedTask(failing.notifier, Date.UTC(2026, 11, 14, 17), () => Promise.reject(new Error('d1 down')))).rejects.toThrow('d1 down');
    expect(failing.sent).toStrictEqual([passOf(groupIdSchema.parse('a'))]);
    expect(logs.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toContainEqual({ reminders: 'failed', error: 'Error: d1 down' });
  });
});

describe('passRefunds', () => {
  it('logs what it did in numbers alone, without a name nor an amount', async () => {
    const groupId = await newGroup();
    await pay(groupId, 10002);
    expect(await sendPass(groupId)).toStrictEqual([['rose', 'crossed']]);
    expect(logged()).toStrictEqual({
      refundReminders: 'passed',
      group: 'g',
      operations: 1,
      above: 1,
      crossed: 1,
      weekly: 0,
      cleared: 0,
      messages: 1,
    });
    const line = String(logs.mock.lastCall?.[0]);
    for (const secret of ['ROSE', 'CHARLES', 'rose', 'charles', 'Dinner', '5001', '10002']) {
      expect(line).not.toContain(secret);
    }
  });

  it('invites a member who owes strictly more than the threshold: 50.00 € is not more, 50.01 € is, the creditor never', async () => {
    const groupId = await newGroup();
    await pay(groupId);
    expect(await sendPass(groupId)).toStrictEqual([]);
    expect(logged()).toMatchObject({ above: 0, crossed: 0, messages: 0 });
    // One cent more for Rose, paid by Charles.
    await pay(groupId, 1, ['rose']);
    const queue = fakeQueue();
    expect(await sendPass(groupId, MONDAY, queue)).toStrictEqual([['rose', 'crossed']]);
    expect((queue.sent[0] as NotificationMessage).message).toStrictEqual({
      type: 'refund_reminder',
      groupId: 'g',
      kind: 'crossed',
      amount: 5001,
      creditorNames: ['CHARLES'],
      creditorCount: 1,
    });
    expect(await states()).toStrictEqual([{ member: 'rose', since: MONDAY, last: MONDAY }]);
    expect(logged()).toMatchObject({ above: 1, crossed: 1, weekly: 0, cleared: 0, messages: 1 });
  });

  it('reminds seven days after the last notice, nothing the six days before, and catches up a missed pass the day after', async () => {
    const groupId = await newGroup();
    await owesMore(groupId);
    expect(await sendPass(groupId)).toStrictEqual([
      ['rose', 'crossed'],
      ['daphne', 'crossed'],
    ]);
    for (const days of [1, 2, 3, 4, 5, 6]) {
      expect(await sendPass(groupId, MONDAY + days)).toStrictEqual([]);
    }
    expect(await sendPass(groupId, MONDAY + 7)).toStrictEqual([
      ['rose', 'weekly'],
      ['daphne', 'weekly'],
    ]);
    // The pass of the 14th day missed: the 15th reminds, and the next one comes seven days after it.
    expect(await sendPass(groupId, MONDAY + 15)).toStrictEqual([
      ['rose', 'weekly'],
      ['daphne', 'weekly'],
    ]);
    expect(await sendPass(groupId, MONDAY + 21)).toStrictEqual([]);
    expect(await states()).toStrictEqual([
      { member: 'daphne', since: MONDAY, last: MONDAY + 15 },
      { member: 'rose', since: MONDAY, last: MONDAY + 15 },
    ]);
  });

  it('forgets a member who no longer owes more, and invites them again as a crossing once they do', async () => {
    const groupId = await newGroup();
    const dinner = await owesMore(groupId);
    await sendPass(groupId);
    await remove(groupId, dinner);
    expect(await sendPass(groupId, MONDAY + 2)).toStrictEqual([]);
    expect(logged()).toMatchObject({ above: 0, cleared: 2 });
    expect(await states()).toStrictEqual([]);
    await owesMore(groupId);
    expect(await sendPass(groupId, MONDAY + 3)).toStrictEqual([
      ['rose', 'crossed'],
      ['daphne', 'crossed'],
    ]);
  });

  it('follows the threshold of the group: raised above what is owed forgets, lowered under it invites', async () => {
    const groupId = await newGroup();
    await owesMore(groupId);
    await sendPass(groupId);
    // Owing as much as the threshold is not owing more.
    await db.prepare('UPDATE groups SET refund_threshold = 5001').run();
    expect(await sendPass(groupId, MONDAY + 1)).toStrictEqual([]);
    expect(logged()).toMatchObject({ cleared: 2 });
    await db.prepare('UPDATE groups SET refund_threshold = 4999').run();
    expect(await sendPass(groupId, MONDAY + 2)).toStrictEqual([
      ['rose', 'crossed'],
      ['daphne', 'crossed'],
    ]);
  });

  it('tells a guest what they owe the member they settle with, and that member what they owe for both, naming the creditors the largest first', async () => {
    const groupId = await newGroup();
    // Charles pays 40.00 € for everyone and Daphné 160.00 € for Rose and Gilles: Rose owes 150.00 € to Daphné and 30.00 € to Charles, carrying the
    // 90.00 € of Gilles, who owes them to her.
    await pay(groupId, 4000);
    await pay(groupId, 16000, ['rose', 'gilles'], 'daphne');
    const queue = fakeQueue();
    await passRefunds(queue.notifier, passOf(groupId));
    const messages = Object.fromEntries((queue.sent as NotificationMessage[]).map(({ member, message }) => [member, message]));
    expect(messages).toStrictEqual({
      rose: { type: 'refund_reminder', groupId: 'g', kind: 'crossed', amount: 18000, creditorNames: ['DAPHNE', 'CHARLES'], creditorCount: 2 },
      gilles: { type: 'refund_reminder', groupId: 'g', kind: 'crossed', amount: 9000, creditorNames: ['ROSE'], creditorCount: 1 },
    });
  });

  it('names a creditor the group no longer has by their id, which the server never lets happen', async () => {
    const groupId = await newGroup('g', ['rose']);
    await owesMore(groupId);
    await db.prepare("DELETE FROM members WHERE id = 'charles'").run();
    const queue = fakeQueue();
    await passRefunds(queue.notifier, passOf(groupId));
    expect((queue.sent as NotificationMessage[]).map(({ message }) => message)).toMatchObject([{ creditorNames: ['charles'], creditorCount: 1 }]);
  });

  it('sends to the phones whose preferences let each notice through, a phone without preferences taking the defaults', async () => {
    const groupId = await newGroup('g', [
      ['rose', { belowThreshold: false }],
      'rose',
      ['daphne', { belowThreshold: false, concerning: 'none' }],
      ['daphne', { belowThreshold: false, weeklyBelowThreshold: false }],
    ]);
    await owesMore(groupId);
    const endpoints = async (day: number) => {
      const queue = fakeQueue();
      await passRefunds(queue.notifier, passOf(groupId, day));
      return (queue.sent as NotificationMessage[]).map(({ endpoint }) => endpoint.split('/').at(-1));
    };
    expect(await endpoints(MONDAY)).toStrictEqual(['g-rose-1']);
    // Daphné turned the crossing off on every phone: her weekly reminder still comes a week after it, to the phone that lets it through.
    expect(await states()).toStrictEqual([
      { member: 'daphne', since: MONDAY, last: MONDAY },
      { member: 'rose', since: MONDAY, last: MONDAY },
    ]);
    expect(await endpoints(MONDAY + 7)).toStrictEqual(['g-rose-0', 'g-rose-1', 'g-daphne-2']);
  });

  it('leaves a member without a phone as they are, so that their first phone is invited as a crossing', async () => {
    const groupId = await newGroup('g', ['charles']);
    await owesMore(groupId);
    expect(await sendPass(groupId)).toStrictEqual([]);
    expect(logged()).toMatchObject({ above: 2, crossed: 0, messages: 0 });
    expect(await states()).toStrictEqual([]);
  });

  it('skips a group without a phone subscribed, and a group it does not find', async () => {
    const groupId = await newGroup('g', []);
    await owesMore(groupId);
    await passRefunds(fakeQueue().notifier, passOf(groupId));
    expect(logged()).toStrictEqual({ refundReminders: 'skipped', group: 'g' });
    await passRefunds(fakeQueue().notifier, passOf(groupIdSchema.parse('nowhere')));
    expect(logged()).toStrictEqual({ refundReminders: 'skipped', group: 'nowhere' });
  });

  it('sends nothing twice when the queue plays the same pass again', async () => {
    const groupId = await newGroup();
    await owesMore(groupId);
    expect(await sendPass(groupId)).toHaveLength(2);
    expect(await sendPass(groupId)).toStrictEqual([]);
    await sendPass(groupId, MONDAY + 7);
    expect(await sendPass(groupId, MONDAY + 7)).toStrictEqual([]);
  });

  it('sends nothing twice when the same pass is played twice at once, the second written between the read and the write of the first', async () => {
    const groupId = await newGroup();
    await owesMore(groupId);
    // A database whose write of the relaunches (three statements) first lets the other pass go to its end.
    const racing = (day: number, other: ReturnType<typeof fakeQueue>) =>
      ({
        prepare: (query: string) => db.prepare(query),
        batch: async (statements: D1PreparedStatement[]) => {
          if (statements.length === 3) {
            await passRefunds(other.notifier, passOf(groupId, day));
          }
          return db.batch(statements);
        },
      }) as unknown as D1Database;
    for (const day of [MONDAY, MONDAY + 7]) {
      const [first, second] = [fakeQueue(), fakeQueue()];
      await passRefunds({ ...first.notifier, db: racing(day, second) }, passOf(groupId, day));
      expect([first.sent.length, second.sent.length]).toStrictEqual([0, 2]);
    }
  });

  it('keeps the reminder a later pass wrote between the read and the write of a pass that clears', async () => {
    const groupId = await newGroup();
    await owesMore(groupId);
    await sendPass(groupId);
    // The first pass reads a threshold over what Rose and Daphné owe; it is lowered back, and another pass reminds them, before the first one writes.
    await db.prepare('UPDATE groups SET refund_threshold = 6000').run();
    const other = fakeQueue();
    const racing = {
      prepare: (query: string) => db.prepare(query),
      batch: async (statements: D1PreparedStatement[]) => {
        if (statements.length === 3) {
          await db.prepare('UPDATE groups SET refund_threshold = 5000').run();
          await passRefunds(other.notifier, passOf(groupId, MONDAY + 7));
        }
        return db.batch(statements);
      },
    } as unknown as D1Database;
    await passRefunds({ ...fakeQueue().notifier, db: racing }, passOf(groupId, MONDAY + 7));
    expect(other.sent).toHaveLength(2);
    expect(await states()).toStrictEqual([
      { member: 'daphne', since: MONDAY, last: MONDAY + 7 },
      { member: 'rose', since: MONDAY, last: MONDAY + 7 },
    ]);
    expect(await sendPass(groupId, MONDAY + 8)).toStrictEqual([]);
  });

  it('puts back only the relaunches whose messages the queue refused, when it takes a first batch and refuses the next', async () => {
    // A hundred phones of Rose fill the first batch, Daphné's phone goes in the second.
    const groupId = await newGroup('g', [...Array.from({ length: 100 }, () => 'rose'), 'daphne']);
    await owesMore(groupId);
    await sendPass(groupId);
    await expect(passRefunds(fakeQueue((batch) => batch === 2).notifier, passOf(groupId, MONDAY + 7))).rejects.toThrow('queue down');
    expect(await states()).toStrictEqual([
      { member: 'daphne', since: MONDAY, last: MONDAY },
      { member: 'rose', since: MONDAY, last: MONDAY + 7 },
    ]);
  });

  it('puts the relaunches back when the queue fails, so that the pass played again sends them', async () => {
    const groupId = await newGroup();
    await owesMore(groupId);
    await sendPass(groupId);
    await expect(passRefunds(fakeQueue(() => true).notifier, passOf(groupId, MONDAY + 7))).rejects.toThrow('queue down');
    expect(await states()).toStrictEqual([
      { member: 'daphne', since: MONDAY, last: MONDAY },
      { member: 'rose', since: MONDAY, last: MONDAY },
    ]);
    await newGroup('h');
    await owesMore(groupIdSchema.parse('h'));
    await expect(passRefunds(fakeQueue(() => true).notifier, passOf(groupIdSchema.parse('h')))).rejects.toThrow('queue down');
    expect((await states()).filter(({ last }) => last === MONDAY + 7)).toStrictEqual([]);
    expect(await db.prepare("SELECT COUNT(*) AS count FROM refund_reminders WHERE group_id = 'h'").first('count')).toBe(0);
    expect(await sendPass(groupId, MONDAY + 7)).toStrictEqual([
      ['rose', 'weekly'],
      ['daphne', 'weekly'],
    ]);
  });
});

describe('consumeBatch', () => {
  const queued = (body: unknown) => ({ body, attempts: 1, ack: vi.fn(), retry: vi.fn() });
  const envOf = (queue: Queue<QueuedMessage>) => ({ DB: db, NOTIFICATIONS: queue, VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' });

  it('plays a pass and hands the pushes to the delivery', async () => {
    const groupId = await newGroup();
    const pass = queued(passOf(groupId));
    const push = queued({ unreadable: true });
    const send = vi.fn();
    await consumeBatch({ messages: [pass, push] as unknown as Message[] }, envOf(fakeQueue().notifier.queue), send);
    expect([pass.ack, push.ack].map((ack) => ack.mock.calls.length)).toStrictEqual([1, 1]);
    expect(send).not.toHaveBeenCalled();
    expect(logs.mock.calls.map(([line]) => (JSON.parse(String(line)) as Record<string, unknown>).refundReminders ?? 'push')).toStrictEqual([
      'passed',
      'push',
    ]);
  });

  it('retries a pass that fails, and acknowledges one on an instance without notifications', async () => {
    const failing = queued(passOf(groupIdSchema.parse('g')));
    const broken = { prepare: () => ({ bind: () => ({}) }), batch: () => Promise.reject(new Error('d1 down')) } as unknown as D1Database;
    await consumeBatch({ messages: [failing] as unknown as Message[] }, { ...envOf(fakeQueue().notifier.queue), DB: broken }, vi.fn());
    expect(failing.retry).toHaveBeenCalledWith({ delaySeconds: 30 });
    expect(logged()).toStrictEqual({ refundReminders: 'failed', group: 'g', attempt: 1, error: 'Error: d1 down' });
    const disabled = queued(passOf(groupIdSchema.parse('g')));
    await consumeBatch({ messages: [disabled] as unknown as Message[] }, { DB: db }, vi.fn());
    expect(disabled.ack).toHaveBeenCalledOnce();
    expect(logged()).toStrictEqual({ refundReminders: 'notifications_disabled', group: 'g' });
  });
});
