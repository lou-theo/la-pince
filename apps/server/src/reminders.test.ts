import { type GroupId, groupIdSchema, memberIdSchema, operationIdSchema, revisionIdSchema } from '@la-pince/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';
import type { NotificationMessage, Notifier } from './notifications.ts';
import { MAX_PASS_EXPENSES, remindAutomatically, remindersOf, remindMissing } from './reminders.ts';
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
// What the last line of the logs says.
const logged = () => JSON.parse(String(logs.mock.lastCall?.[0])) as Record<string, unknown>;

// A pass reads every group: each test starts from an empty database.
beforeEach(async () => {
  logs.mockClear();
  await db.batch(['reminders', 'subscriptions', 'operations', 'revisions', 'members', 'groups'].map((table) => db.prepare(`DELETE FROM ${table}`)));
});

const ORIGIN = 'https://pince.example';
const MEMBERS = ['agathe', 'basile', 'firmin', 'isidore'];

const newGroup = async (id: string, subscribed: readonly string[] = MEMBERS, origin: string | null = ORIGIN): Promise<GroupId> => {
  await db.batch([
    db.prepare("INSERT INTO groups (id, token_hash, title) VALUES (?1, ?1, 'Trip')").bind(id),
    ...MEMBERS.map((member, position) =>
      db.prepare('INSERT INTO members (group_id, id, name, position) VALUES (?, ?, ?, ?)').bind(id, member, member.toUpperCase(), position),
    ),
    ...subscribed.map((member, index) =>
      db
        .prepare("INSERT INTO subscriptions (group_id, endpoint, member_id, p256dh, auth, origin) VALUES (?, ?, ?, 'key', 'auth', ?)")
        .bind(id, `https://fcm.googleapis.com/fcm/send/${id}-${member}-${String(index)}`, member, origin),
    ),
  ]);
  return groupIdSchema.parse(id);
};

// Monday 14 December 2026, 19:00 UTC, and the instants of the pass on the days after it.
const MONDAY = Date.UTC(2026, 11, 14, 19);
const DAY = 86_400_000;
const passOn = (days: number) => Date.UTC(2026, 11, 14 + days, 17);

// An expense shared by everyone where each of `missing` has nothing, each dish at 10.00 €, with 4.70 € to nobody when `rest` says so.
let revisions = 0;
const revisionOf = (
  id: string,
  missing: readonly string[],
  { author = 'basile', rest = false, deleted = false }: { author?: string; rest?: boolean; deleted?: boolean } = {},
) => {
  revisions += 1;
  const revisionId = revisionIdSchema.parse(`rem${String(revisions)}`);
  const raw = {
    id,
    revisionId,
    title: `Title ${id}`,
    date: '2026-12-14',
    author,
    ...(deleted
      ? { deleted }
      : {
          entry: {
            version: 3,
            kind: 'expense',
            payer: 'basile',
            total: 4000 + (rest ? 470 : 0),
            participants: MEMBERS,
            lines: [],
            items: MEMBERS.map((member) => ({
              id: `dish-${member}`,
              label: 'Dish',
              amount: 1000,
              members: missing.includes(member) ? [] : [member],
            })),
          },
        }),
  };
  return { revisionId, raw };
};

// Writes revisions received at the same time in one batch, which may hold more than a request: one by one, their calls to D1 take seconds in CI.
const writeAll = async (groupId: GroupId, batch: readonly ReturnType<typeof revisionOf>[], at = MONDAY) => {
  expect((await applyBatch(db, groupId, batch)).written).toHaveLength(batch.length);
  await db
    .prepare('UPDATE revisions SET received_at = ? WHERE revision_id IN (SELECT value FROM json_each(?))')
    .bind(Math.floor(at / 1000), JSON.stringify(batch.map(({ revisionId }) => revisionId)))
    .run();
};

const write = (
  groupId: GroupId,
  id: string,
  missing: readonly string[],
  { at, ...options }: { at?: number; author?: string; rest?: boolean; deleted?: boolean } = {},
) => writeAll(groupId, [revisionOf(id, missing, options)], at);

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

const told = (sent: readonly NotificationMessage[]) =>
  sent.map(({ groupId, member, message }) => {
    const [notice] = message.type === 'operations' ? message.notices : [];
    return `${groupId} ${member} ${message.type === 'operations' ? String(message.count) : ''} ${notice?.title ?? ''}`;
  });

const asked = (groupId: GroupId, operation: string, member = 'basile', now = MONDAY) => ({
  groupId,
  operationId: operationIdSchema.parse(operation),
  member: memberIdSchema.parse(member),
  origin: 'https://asked.example',
  now,
});

const countLines = async () => (await db.prepare('SELECT COUNT(*) AS count FROM reminders').first<{ count: number }>())?.count;

// Counts the calls to the database: a batch, D1's transaction, is one.
const counted = () => {
  let calls = 0;
  const statement = (inner: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(inner, {
      get: (target, key) => {
        if (key === 'bind') {
          return (...values: unknown[]) => statement(target.bind(...values));
        }
        if (key === 'all' || key === 'run' || key === 'first') {
          return () => {
            calls += 1;
            return target[key]();
          };
        }
        return key === 'inner' ? target : (Reflect.get(target, key) as unknown);
      },
    });
  const base = {
    prepare: (query: string) => statement(db.prepare(query)),
    batch: (statements: (D1PreparedStatement & { inner: D1PreparedStatement })[]) => {
      calls += 1;
      return db.batch(statements.map(({ inner }) => inner));
    },
  } as unknown as D1Database;
  return { base, calls: () => calls };
};

describe('remindersOf', () => {
  it('counts who can be reached, who was reminded today and who has no notifications, never who asks', async () => {
    const groupId = await newGroup('g', ['agathe', 'basile', 'firmin', 'firmin']);
    await write(groupId, 'pizzas', MEMBERS);
    const { notifier } = fakeQueue();
    expect(await remindersOf(notifier, asked(groupId, 'pizzas'))).toStrictEqual({ reachable: 2, remindedToday: 0, withoutNotifications: 1 });
    expect(await remindersOf(notifier, asked(groupId, 'pizzas', 'isidore'))).toStrictEqual({
      reachable: 3,
      remindedToday: 0,
      withoutNotifications: 0,
    });
    expect(await countLines()).toBe(0);
  });

  it('answers zero everywhere when who asks is the only one missing', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['basile']);
    const none = { reachable: 0, remindedToday: 0, withoutNotifications: 0 };
    expect(await remindersOf(fakeQueue().notifier, asked(groupId, 'pizzas'))).toStrictEqual(none);
    expect(await remindMissing(fakeQueue().notifier, asked(groupId, 'pizzas'))).toStrictEqual({ ...none, sent: 0 });
  });
});

describe('remindMissing', () => {
  it('sends each phone of those who miss something one message, with the title of their only expense', async () => {
    const groupId = await newGroup('g', ['agathe', 'basile', 'firmin', 'firmin']);
    await write(groupId, 'pizzas', ['basile', 'firmin', 'isidore']);
    const { sent, notifier } = fakeQueue();
    expect(await remindMissing(notifier, asked(groupId, 'pizzas'))).toStrictEqual({
      reachable: 1,
      remindedToday: 1,
      withoutNotifications: 1,
      sent: 1,
    });
    expect(told(sent)).toStrictEqual(['g firmin 1 Title pizzas', 'g firmin 1 Title pizzas']);
    expect(sent[0]).toMatchObject({
      subject: ORIGIN,
      message: { type: 'operations', groupId, count: 1, notices: [{ kind: 'reminder', operationId: 'pizzas', title: 'Title pizzas' }] },
    });
    expect((await db.prepare('SELECT * FROM reminders').all()).results).toStrictEqual([
      { group_id: 'g', member_id: 'firmin', kind: 'to_complete', day: Math.floor(MONDAY / DAY), operations: '["pizzas"]' },
    ]);
  });

  it('leaves out a phone whose preferences turn the reminders off, and counts apart a member whose every phone does', async () => {
    const groupId = await newGroup('g', ['agathe', 'basile', 'firmin', 'firmin']);
    await db
      .prepare(`UPDATE subscriptions SET preferences = '{"reminders":false}' WHERE endpoint LIKE '%-basile-1' OR endpoint LIKE '%-firmin-2'`)
      .run();
    await write(groupId, 'pizzas', ['basile', 'firmin', 'isidore']);
    const { sent, notifier } = fakeQueue();
    const state = { reachable: 1, remindedToday: 0, withoutNotifications: 1, remindersOff: 1 };
    expect(await remindersOf(notifier, asked(groupId, 'pizzas', 'agathe'))).toStrictEqual(state);
    expect(await remindMissing(notifier, asked(groupId, 'pizzas', 'agathe'))).toStrictEqual({ ...state, remindedToday: 1, sent: 1 });
    expect(sent.map(({ endpoint }) => endpoint.split('/').at(-1))).toStrictEqual(['g-firmin-3']);
    await remindAutomatically(notifier, passOn(2));
    expect(sent.map(({ endpoint }) => endpoint.split('/').at(-1))).toStrictEqual(['g-firmin-3', 'g-firmin-3']);
  });

  it('sends one message counting every expense waiting for a member, however many are asked about, and never refuses who asks', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['firmin']);
    await write(groupId, 'bar', ['firmin', 'isidore']);
    await write(groupId, 'taxi', [], { rest: true });
    await write(groupId, 'cinema', ['agathe']);
    const { sent, notifier } = fakeQueue();
    const state = { remindedToday: 1, withoutNotifications: 0 };
    expect(await remindMissing(notifier, asked(groupId, 'pizzas'))).toStrictEqual({ ...state, reachable: 1, sent: 1 });
    expect(await remindMissing(notifier, asked(groupId, 'bar'))).toStrictEqual({ ...state, reachable: 2, remindedToday: 2, sent: 1 });
    expect(await remindMissing(notifier, asked(groupId, 'pizzas', 'agathe'))).toStrictEqual({ ...state, reachable: 1, sent: 0 });
    expect(told(sent)).toStrictEqual(['g firmin 3 Title pizzas', 'g isidore 2 Title bar']);
    // The next UTC day opens a new one.
    expect(await remindMissing(notifier, asked(groupId, 'pizzas', 'basile', MONDAY + 5 * 3_600_000))).toMatchObject({ sent: 1 });
  });

  it('sends once when two members ask at the same time', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['firmin', 'isidore']);
    const { sent, notifier } = fakeQueue();
    const answers = await Promise.all(['agathe', 'basile', 'agathe'].map((member) => remindMissing(notifier, asked(groupId, 'pizzas', member))));
    expect(told(sent).toSorted()).toStrictEqual(['g firmin 1 Title pizzas', 'g isidore 1 Title pizzas']);
    expect(answers.map((answer) => (typeof answer === 'object' ? answer.remindedToday : answer))).toStrictEqual([2, 2, 2]);
    expect(answers.reduce((sum, answer) => sum + (typeof answer === 'object' ? answer.sent : 0), 0)).toBe(2);
  });

  it('answers nothing for an expense nobody misses in: complete, deleted, unknown, of another group, or with a rest only', async () => {
    const groupId = await newGroup('g');
    const other = await newGroup('h');
    await write(groupId, 'complete', []);
    await write(groupId, 'deleted', ['firmin']);
    await write(groupId, 'deleted', [], { deleted: true });
    await write(groupId, 'rest', [], { rest: true });
    await write(other, 'elsewhere', ['firmin']);
    const { sent, notifier } = fakeQueue();
    for (const operation of ['complete', 'deleted', 'rest', 'elsewhere', 'unknown']) {
      expect(await remindersOf(notifier, asked(groupId, operation))).toBeUndefined();
      expect(await remindMissing(notifier, asked(groupId, operation))).toBeUndefined();
    }
    expect([sent, await countLines()]).toStrictEqual([[], 0]);
  });

  it('takes back what it wrote when the queue fails, so that the next try sends', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['firmin']);
    const down = fakeQueue(() => true);
    expect(await remindMissing(down.notifier, asked(groupId, 'pizzas'))).toBe('unavailable');
    expect(logged()).toStrictEqual({ reminders: 'not_queued', error: 'Error: queue down' });
    expect(await countLines()).toBe(0);
    const up = fakeQueue();
    expect(await remindMissing(up.notifier, asked(groupId, 'pizzas'))).toMatchObject({ sent: 1 });
    expect(told(up.sent)).toStrictEqual(['g firmin 1 Title pizzas']);
  });

  it('tells the logs the queue failed even when what it wrote cannot be taken back, the reminder then lost', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['firmin']);
    const { notifier } = fakeQueue(() => true, {
      prepare: (query: string) => {
        if (query.startsWith('DELETE')) {
          throw new Error('database down');
        }
        return db.prepare(query);
      },
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as D1Database);
    await expect(remindMissing(notifier, asked(groupId, 'pizzas'))).rejects.toThrow('database down');
    expect(logged()).toStrictEqual({ reminders: 'not_queued', error: 'Error: queue down' });
    expect(await remindMissing(fakeQueue().notifier, asked(groupId, 'pizzas'))).toMatchObject({ remindedToday: 1, sent: 0 });
  });

  it('keeps reminded those the queue took before it failed', async () => {
    // Over the 100 messages of a batch: the first one holds every phone of the first member.
    const groupId = await newGroup('g', [...Array.from({ length: 100 }, () => 'firmin'), 'isidore']);
    await write(groupId, 'pizzas', ['firmin', 'isidore']);
    expect(await remindMissing(fakeQueue((batch) => batch === 2).notifier, asked(groupId, 'pizzas'))).toBe('unavailable');
    const { sent, notifier } = fakeQueue();
    expect(await remindMissing(notifier, asked(groupId, 'pizzas'))).toMatchObject({ remindedToday: 2, sent: 1 });
    expect(told(sent)).toStrictEqual(['g isidore 1 Title pizzas']);
  });

  it('uses the address of the request for a phone that has none kept', async () => {
    const groupId = await newGroup('g', ['firmin'], null);
    await write(groupId, 'pizzas', ['firmin']);
    const { sent, notifier } = fakeQueue();
    await remindMissing(notifier, asked(groupId, 'pizzas'));
    expect(sent[0]?.subject).toBe('https://asked.example');
  });

  it('calls the database three times, taking back included', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['firmin', 'isidore']);
    const { base, calls } = counted();
    await remindMissing(fakeQueue(() => true, base).notifier, asked(groupId, 'pizzas'));
    expect(calls()).toBe(3);
  });
});

describe('remindAutomatically', () => {
  it('reminds at the second day and at the seventh, once each, from one pass a day', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    const { sent, notifier } = fakeQueue();
    const days: number[] = [];
    for (let day = 0; day <= 12; day += 1) {
      const before = sent.length;
      await remindAutomatically(notifier, passOn(day));
      days.push(...sent.slice(before).map(() => day));
    }
    expect(days).toStrictEqual([2, 7]);
    expect(told(sent)).toStrictEqual(['g isidore 1 Title pizzas', 'g isidore 1 Title pizzas']);
    expect(sent[0]?.subject).toBe(ORIGIN);
  });

  it('catches up a pass that did not run, and sends only the second reminder after five', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    const { sent, notifier } = fakeQueue();
    for (const day of [5, 6, 7]) {
      await remindAutomatically(notifier, passOn(day));
    }
    expect(sent).toHaveLength(2);
    await db.prepare('DELETE FROM reminders').run();
    const late = fakeQueue();
    for (const day of [8, 9]) {
      await remindAutomatically(late.notifier, passOn(day));
    }
    expect(late.sent).toHaveLength(1);
  });

  it('sends one message for every expense waiting in a group, due or not, and one for each group', async () => {
    const groupId = await newGroup('g');
    const other = await newGroup('h');
    await write(groupId, 'pizzas', ['isidore']);
    await write(groupId, 'old', ['isidore'], { at: MONDAY - 40 * DAY });
    await write(groupId, 'new', ['isidore', 'agathe'], { at: MONDAY + 2 * DAY - 10 });
    await write(other, 'bar', ['isidore']);
    const { sent, notifier } = fakeQueue();
    await remindAutomatically(notifier, passOn(2));
    expect(told(sent).toSorted()).toStrictEqual(['g isidore 3 Title pizzas', 'h isidore 1 Title bar']);
    expect(logged()).toStrictEqual({ reminders: 'passed', expenses: 3, due: 2, members: 2, messages: 2 });
  });

  it('sends nothing the evening of a reminder asked in the morning, which stands for the one due that day', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    await write(groupId, 'bar', ['isidore']);
    const { sent, notifier } = fakeQueue();
    await remindMissing(notifier, asked(groupId, 'bar', 'basile', passOn(2) - 8 * 3_600_000));
    for (const day of [2, 3, 4, 5, 6]) {
      await remindAutomatically(notifier, passOn(day));
    }
    expect(sent).toHaveLength(1);
    await remindAutomatically(notifier, passOn(7));
    expect(sent).toHaveLength(2);
  });

  it('still sends the reminder due the day after one asked before it', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    const { sent, notifier } = fakeQueue();
    await remindMissing(notifier, asked(groupId, 'pizzas', 'basile', passOn(1)));
    await remindAutomatically(notifier, passOn(2));
    expect(sent).toHaveLength(2);
  });

  it('sends the next day what a message of the day did not count', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    const { sent, notifier } = fakeQueue();
    await db
      .prepare("INSERT INTO reminders (group_id, member_id, kind, day, operations) VALUES ('g', 'isidore', 'to_complete', ?, '[\"other\"]')")
      .bind(Math.floor(passOn(2) / DAY))
      .run();
    await remindAutomatically(notifier, passOn(2));
    expect(sent).toHaveLength(0);
    await remindAutomatically(notifier, passOn(3));
    expect(sent).toHaveLength(1);
  });

  it('sends once when the pass runs twice at the same time', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    const { sent, notifier } = fakeQueue();
    await Promise.all([remindAutomatically(notifier, passOn(2)), remindAutomatically(notifier, passOn(2))]);
    expect(sent).toHaveLength(1);
  });

  it('writes nothing for a member without notifications, reminded as soon as they have some', async () => {
    const groupId = await newGroup('g', []);
    await write(groupId, 'pizzas', ['isidore']);
    const { sent, notifier } = fakeQueue();
    await remindAutomatically(notifier, passOn(2));
    expect([sent.length, await countLines()]).toStrictEqual([0, 0]);
    await db
      .prepare("INSERT INTO subscriptions (group_id, endpoint, member_id, p256dh, auth, origin) VALUES ('g', 'e', 'isidore', 'k', 'a', ?)")
      .bind(ORIGIN)
      .run();
    await remindAutomatically(notifier, passOn(3));
    expect(sent).toHaveLength(1);
  });

  it('reminds nobody of an expense completed or deleted since, nor of one completed while the pass reads', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'complete', ['isidore']);
    await write(groupId, 'complete', [], { at: MONDAY + DAY });
    await write(groupId, 'deleted', ['isidore']);
    await write(groupId, 'deleted', [], { at: MONDAY + DAY, deleted: true });
    await write(groupId, 'late', ['isidore']);
    const { sent, notifier } = fakeQueue(undefined, {
      prepare: (query: string) => db.prepare(query),
      batch: async (statements: D1PreparedStatement[]) => {
        const results = await db.batch(statements);
        // The first call of the pass, which lists the expenses: one is completed right after it.
        if (statements.length === 2) {
          await db.prepare("DELETE FROM operations WHERE id = 'late'").run();
        }
        return results;
      },
    } as unknown as D1Database);
    await remindAutomatically(notifier, passOn(2));
    expect(sent).toStrictEqual([]);
    expect(logged()).toMatchObject({ expenses: 1, due: 1, members: 0 });
  });

  it('reminds everyone but the last author of a rest nobody misses', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', [], { rest: true, author: 'firmin' });
    const { sent, notifier } = fakeQueue();
    await remindAutomatically(notifier, passOn(2));
    expect(sent.map(({ member }) => member).toSorted()).toStrictEqual(['agathe', 'basile', 'isidore']);
  });

  it('leaves out a version 3 that misses nothing, kept from before they were written in version 2', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    await write(groupId, 'old', ['isidore']);
    await db.prepare('UPDATE operations SET content = replace(content, \'"members":[]\', \'"members":["isidore"]\') WHERE id = \'old\'').run();
    const { sent, notifier } = fakeQueue();
    await remindAutomatically(notifier, passOn(2));
    expect(told(sent)).toStrictEqual(['g isidore 1 Title pizzas']);
  });

  it('tries again the next day when the queue failed', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    await remindAutomatically(fakeQueue(() => true).notifier, passOn(2));
    expect(logs.mock.calls).toContainEqual([JSON.stringify({ reminders: 'not_queued', error: 'Error: queue down' })]);
    expect(logged()).toMatchObject({ reminders: 'passed', members: 0, messages: 0 });
    const { sent, notifier } = fakeQueue();
    await remindAutomatically(notifier, passOn(3));
    expect(sent).toHaveLength(1);
  });

  it('takes the address another phone kept, and sends nothing but a line of the logs when none did', async () => {
    const groupId = await newGroup('g', ['isidore'], null);
    await write(groupId, 'pizzas', ['isidore']);
    const { sent, notifier } = fakeQueue();
    await remindAutomatically(notifier, passOn(2));
    expect([sent.length, await countLines(), logged().withoutAddress]).toStrictEqual([0, 0, true]);
    await newGroup('h', ['agathe']);
    await remindAutomatically(notifier, passOn(2));
    expect(sent.map(({ subject }) => subject)).toStrictEqual([ORIGIN]);
  });

  it('counts days the same way across a change of time', async () => {
    // Clocks move in France in the night of 28 to 29 March 2026; the evening of the 27th and of the 26th are at UTC+1.
    for (const [id, written, pass] of [
      ['before', Date.UTC(2026, 2, 26, 20), Date.UTC(2026, 2, 28, 17)],
      ['after', Date.UTC(2026, 2, 27, 20), Date.UTC(2026, 2, 29, 17)],
    ] as const) {
      const groupId = await newGroup(id);
      await write(groupId, id, ['isidore'], { at: written });
      const { sent, notifier } = fakeQueue();
      await remindAutomatically(notifier, pass - DAY);
      expect(told(sent).filter((line) => line.startsWith(id))).toStrictEqual([]);
      await remindAutomatically(notifier, pass);
      expect(told(sent).filter((line) => line.startsWith(id))).toStrictEqual([`${id} isidore 1 Title ${id}`]);
    }
  });

  it('reminds nobody of a version whose time was not kept', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    await db.prepare('UPDATE revisions SET received_at = NULL').run();
    await write(groupId, 'pizzas', ['isidore'], { at: MONDAY + DAY });
    const { sent, notifier } = fakeQueue();
    await remindAutomatically(notifier, passOn(3));
    expect(sent).toStrictEqual([]);
    expect(logged()).toMatchObject({ expenses: 1, due: 0 });
  });

  it(`reads ${String(MAX_PASS_EXPENSES)} expenses at most a day, says when there are more, and reaches them all in turn`, async () => {
    const groupId = await newGroup('g');
    await writeAll(
      groupId,
      Array.from({ length: MAX_PASS_EXPENSES + 1 }, (_, index) =>
        revisionOf(`e${String(index)}`, [index === MAX_PASS_EXPENSES ? 'agathe' : 'isidore']),
      ),
    );
    const { sent, notifier } = fakeQueue();
    const read: unknown[] = [];
    for (const day of [2, 3]) {
      await remindAutomatically(notifier, passOn(day));
      expect(logged().over).toBe(MAX_PASS_EXPENSES + 1);
      read.push(logged().expenses);
    }
    expect(read.toSorted()).toStrictEqual([1, MAX_PASS_EXPENSES]);
    expect(told(sent).toSorted()).toStrictEqual(['g agathe 1 Title e50', `g isidore ${String(MAX_PASS_EXPENSES)} Title e0`]);
  });

  it('forgets the reminders of more than 30 days', async () => {
    await newGroup('g');
    const today = Math.floor(passOn(2) / DAY);
    await db.batch(
      [30, 31].map((age) =>
        db
          .prepare("INSERT INTO reminders (group_id, member_id, kind, day, operations) VALUES ('g', 'isidore', 'to_complete', ?, '[]')")
          .bind(today - age),
      ),
    );
    await remindAutomatically(fakeQueue().notifier, passOn(2));
    expect((await db.prepare('SELECT day FROM reminders').all()).results).toStrictEqual([{ day: today - 30 }]);
  });

  it('calls the database five times, taking back included, whatever the number of groups, and names nobody in the logs', async () => {
    for (const id of ['g', 'h', 'i']) {
      await write(await newGroup(id), `pizzas-${id}`, ['firmin', 'isidore']);
    }
    const { base, calls } = counted();
    await remindAutomatically(fakeQueue(() => true, base).notifier, passOn(2));
    expect(calls()).toBe(5);
    expect(JSON.stringify(logs.mock.calls)).not.toMatch(/Title|firmin|isidore/i);
  });

  it('only tells the logs on an instance without notifications', async () => {
    await remindAutomatically(undefined, passOn(2));
    expect(logged()).toStrictEqual({ reminders: 'notifications_disabled' });
  });
});

describe('the statements of the reminders', () => {
  // Every statement the two ways of reminding run, planned by D1 itself.
  it('read the expenses to complete and the versions by their indexes, never a whole table of operations nor of revisions', async () => {
    const groupId = await newGroup('g');
    await write(groupId, 'pizzas', ['isidore']);
    const queries: string[] = [];
    const { notifier } = fakeQueue(undefined, {
      prepare: (query: string) => {
        queries.push(query);
        return db.prepare(query);
      },
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as D1Database);
    await remindAutomatically(notifier, passOn(2));
    const plans = await Promise.all(
      queries.map(async (query) => {
        const parameters = Math.max(query.split('?').length - 1, 0);
        const numbered = /\?\d/.test(query) ? Math.max(...[...query.matchAll(/\?(\d)/g)].map(([, number]) => Number(number))) : parameters;
        const { results } = await db
          .prepare(`EXPLAIN QUERY PLAN ${query}`)
          .bind(...Array.from({ length: numbered }, () => '[]'))
          .all<{ detail: string }>();
        return results.map(({ detail }) => detail);
      }),
    );
    const details = plans.flat().filter((detail) => /\b(?:operations|revisions)\b/.test(detail));
    expect(details).toStrictEqual([
      'SCAN operations USING INDEX operations_waiting',
      'SEARCH revisions USING INTEGER PRIMARY KEY (rowid=?)',
      'SEARCH revisions USING INDEX revisions_operations (operation_id=?)',
      'SEARCH operations USING INDEX operations_waiting (group_id=?)',
    ]);
  });
});
