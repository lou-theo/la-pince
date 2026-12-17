import {
  type Conflict,
  type GroupId,
  groupIdSchema,
  MAX_BATCH_REVISIONS,
  operationBatchResponseSchema,
  type RevisionId,
  revisionIdSchema,
} from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';
import { z } from 'zod';

import worker, { type Env } from './index.ts';
import type { NotificationMessage } from './notifications.ts';
import { readBatch } from './revisions.ts';
import { applyBatch, readBatchContext, settleBatch } from './store.ts';

// Answers to an expense to complete, added by the server to those received since the version they start from, on the local D1 of workerd. A bar of
// 60,00 € Basile paid for four: he had the Margherita, nobody took the other dishes yet.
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

const people = ['agathe', 'basile', 'firmin', 'isidore'];
const prices = { margherita: 1490, calzone: 1250, reine: 1790, burger: 1470 };
type Dish = keyof typeof prices;

let groups = 0;
const newGroup = async (): Promise<GroupId> => {
  groups += 1;
  const id = groupIdSchema.parse(`answers${String(groups)}`);
  await db.batch([
    db.prepare('INSERT INTO groups (id, token_hash, title) VALUES (?, ?, ?)').bind(id, `hash-${id}`, 'Bar'),
    ...people.map((member, position) =>
      db.prepare('INSERT INTO members (group_id, id, name, position) VALUES (?, ?, ?, ?)').bind(id, member, member.toUpperCase(), position),
    ),
  ]);
  return id;
};

type BasedOn = readonly [revision: string, as: 'sent' | 'written'];
interface Bar {
  /** Who has each dish, nobody by default. */
  readonly has?: Readonly<Partial<Record<Dish, readonly string[]>>>;
  readonly author?: string;
  readonly title?: string;
  readonly date?: string;
  readonly total?: number;
  readonly participants?: readonly string[];
  readonly basedOn?: BasedOn;
  readonly restoredFrom?: string;
}
/** A revision of the bar of a group, as a phone sends it; ids are those of the test, made unique by the group. */
const bar = (group: GroupId, revision: string, { has = {}, author = 'basile', basedOn, restoredFrom, ...change }: Bar = {}, operation = 'bar') => {
  const of = (id: string) => `${group}-${id}`;
  return {
    revisionId: revisionIdSchema.parse(of(revision)),
    raw: {
      id: of(operation),
      revisionId: of(revision),
      title: change.title ?? 'Bar',
      date: change.date ?? '2026-12-10',
      author,
      ...(basedOn !== undefined && { basedOn: { revision: of(basedOn[0]), as: basedOn[1] } }),
      ...(restoredFrom !== undefined && { restoredFrom: of(restoredFrom) }),
      entry: {
        version: 3,
        kind: 'expense',
        payer: 'basile',
        total: change.total ?? 6000,
        participants: change.participants ?? people,
        lines: [],
        items: Object.entries(prices).map(([label, amount]) => ({ id: label, label, amount, members: has[label as Dish] ?? [] })),
      },
    },
  };
};
const deletion = (group: GroupId, revision: string, author: string) => {
  const { revisionId, raw } = bar(group, revision, { author });
  const { id, title, date } = raw;
  return { revisionId, raw: { id, revisionId, title, date, author, deleted: true } };
};

const start = { has: { margherita: ['basile'] } } satisfies Bar;
const open = async (group: GroupId) => {
  await applyBatch(db, group, [bar(group, 'a', start)]);
};
/** An answer to the bar as it opened, its dishes added to the Margherita of Basile. */
const answer = (group: GroupId, revision: string, author: string, has: Bar['has'], change: Bar = {}) =>
  bar(group, revision, { author, has: { ...start.has, ...has }, basedOn: ['a', 'written'], ...change });

/** The revisions of an operation in the order written, as a phone reads them. */
const written = async (group: GroupId, operation = 'bar') => {
  const { results } = await db
    .prepare('SELECT revision_id AS id, content FROM revisions WHERE operation_id = ? ORDER BY seq')
    .bind(`${group}-${operation}`)
    .all<{ id: string; content: string }>();
  return results.map(({ id, content }) => ({
    ...(JSON.parse(content) as { title: string; date: string; author: string; deleted?: true; entry?: { version: number; items: Dishes } }),
    id: id.slice(group.length + 1),
  }));
};
type Dishes = readonly { readonly label: string; readonly members: readonly string[] }[];
const current = async (group: GroupId, operation = 'bar') => {
  const row = await db.prepare('SELECT content FROM operations WHERE id = ?').bind(`${group}-${operation}`).first<{ content: string }>();
  return JSON.parse(row?.content ?? 'null') as Awaited<ReturnType<typeof written>>[number];
};
const taken = ({ entry }: { entry?: { items: Dishes } }) =>
  Object.fromEntries((entry?.items ?? []).filter((item) => item.members.length > 0).map((item) => [item.label, item.members]));

const answers = ({ results }: Awaited<ReturnType<typeof applyBatch>>) =>
  results?.map((result) => (result.status !== 'rejected' ? result.status : result.reason === 'not_added' ? result.conflict : result.reason));
const calzone = { id: 'calzone', label: 'calzone', amount: 1250 };
const calzoneTaken: Conflict = { kind: 'item_taken', item: calzone, members: ['firmin'] } as unknown as Conflict;

/** The database, `others` writing one by one just before each write of the request under test; what it wrote and read is counted as D1 counts it. */
const raced = (others: (() => Promise<unknown>)[]) => {
  const count = { queries: 0 };
  let last = '';
  const racing = new Proxy(db, {
    get(target, key) {
      if (key === 'prepare') {
        return (query: string) => {
          count.queries += 1;
          last = query;
          return target.prepare(query);
        };
      }
      if (key === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          // A batch is one query, whatever its statements.
          count.queries += 1 - statements.length;
          // The reads of a pass are a batch too.
          if (last.trimStart().startsWith('INSERT')) {
            await others.shift()?.();
          }
          return target.batch(statements);
        };
      }
      return Reflect.get(target, key) as unknown;
    },
  });
  return { racing, count };
};

describe('two answers at the same time', () => {
  it('adds the second to the first, written between its read and its write', async () => {
    const group = await newGroup();
    await open(group);
    const { racing } = raced([() => applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })])]);
    expect(answers(await applyBatch(racing, group, [answer(group, 'c', 'isidore', { reine: ['isidore'] })]))).toStrictEqual(['written']);
    const revisions = await written(group);
    expect(revisions.map(({ id, author }) => [id, author])).toStrictEqual([
      ['a', 'basile'],
      ['b', 'firmin'],
      ['c', 'isidore'],
    ]);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'], calzone: ['firmin'], reine: ['isidore'] });
  });

  it('refuses the second whole when both took the same dish, saying who has it', async () => {
    const group = await newGroup();
    await open(group);
    const { racing } = raced([() => applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })])]);
    const second = answer(group, 'c', 'isidore', { calzone: ['isidore'] }, { title: 'Bar du port' });
    expect(answers(await applyBatch(racing, group, [second]))).toStrictEqual([calzoneTaken]);
    expect((await current(group)).title).toBe('Bar');
    expect((await written(group)).map(({ id }) => id)).toStrictEqual(['a', 'b']);
  });

  it('writes in version 2 the one that leaves nothing missing', async () => {
    const group = await newGroup();
    await open(group);
    const { racing } = raced([() => applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'], burger: ['agathe'] })])]);
    expect(answers(await applyBatch(racing, group, [answer(group, 'c', 'isidore', { reine: ['isidore'] })]))).toStrictEqual(['written']);
    expect((await current(group)).entry?.version).toBe(2);
  });
});

describe('two answers entered offline', () => {
  const offline = (group: GroupId) => [
    answer(group, 'r1', 'isidore', { calzone: ['isidore'] }),
    answer(group, 'r2', 'isidore', { calzone: ['isidore'] }, { date: '2026-12-12', basedOn: ['r1', 'sent'] }),
  ];

  it('refuses the first and adds what the second changed itself', async () => {
    const group = await newGroup();
    await open(group);
    await applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })]);
    expect(answers(await applyBatch(db, group, offline(group)))).toStrictEqual([calzoneTaken, 'written']);
    const now = await current(group);
    expect([now.date, taken(now)]).toStrictEqual(['2026-12-12', { margherita: ['basile'], calzone: ['firmin'] }]);
  });

  it('keeps what the first was refused over when the second is judged again after someone else wrote', async () => {
    const group = await newGroup();
    await open(group);
    await applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })]);
    const { racing } = raced([() => applyBatch(db, group, [answer(group, 'c', 'agathe', { burger: ['agathe'] })])]);
    expect(answers(await applyBatch(racing, group, offline(group)))).toStrictEqual([calzoneTaken, 'written']);
    const now = await current(group);
    expect([now.date, taken(now)]).toStrictEqual(['2026-12-12', { margherita: ['basile'], calzone: ['firmin'], burger: ['agathe'] }]);
  });

  it('does not know the first once refused, for a second sent in another batch', async () => {
    const group = await newGroup();
    await open(group);
    await applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })]);
    const [first, second] = offline(group);
    expect(answers(await applyBatch(db, group, first ? [first] : []))).toStrictEqual([calzoneTaken]);
    expect(answers(await applyBatch(db, group, second ? [second] : []))).toStrictEqual([{ kind: 'unknown_base' }]);
  });

  it('starts the second from the first as sent, not as written with the answers of others, and the other way round', async () => {
    const group = await newGroup();
    await open(group);
    await applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })]);
    const reine = { reine: ['isidore'] };
    await applyBatch(db, group, [answer(group, 'r1', 'isidore', reine)]);
    // Corrected before reading back: the Calzone, missing from what the phone held, was not given back.
    const corrected = answer(group, 'r2', 'isidore', reine, { date: '2026-12-12', basedOn: ['r1', 'sent'] });
    expect(answers(await applyBatch(db, group, [corrected]))).toStrictEqual(['written']);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'], calzone: ['firmin'], reine: ['isidore'] });
    // Opened again once read: it was.
    const freed = answer(group, 'r3', 'isidore', reine, { date: '2026-12-12', basedOn: ['r2', 'written'] });
    expect(answers(await applyBatch(db, group, [freed]))).toStrictEqual(['written']);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'], reine: ['isidore'] });
  });

  it('judges again an answer refused over one of its batch that was not written after all', async () => {
    const group = await newGroup();
    await open(group);
    // Isidore is first refused the Reine Agathe took in the same batch; then Firmin takes the Calzone, the answer of Agathe is refused whole, and the
    // Reine is free.
    const { racing } = raced([() => applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })])]);
    const results = await applyBatch(racing, group, [
      answer(group, 'r1', 'agathe', { calzone: ['agathe'], reine: ['agathe'] }),
      answer(group, 'r2', 'isidore', { reine: ['isidore'] }),
    ]);
    expect(answers(results)).toStrictEqual([calzoneTaken, 'written']);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'], calzone: ['firmin'], reine: ['isidore'] });
  });
});

describe('an answer sent again', () => {
  it('is a duplicate, though the server wrote it with the answers of others', async () => {
    const group = await newGroup();
    await open(group);
    await applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })]);
    const sent = answer(group, 'c', 'isidore', { reine: ['isidore'] });
    expect(answers(await applyBatch(db, group, [sent]))).toStrictEqual(['written']);
    expect(answers(await applyBatch(db, group, [sent]))).toStrictEqual(['duplicate']);
    expect(answers(await applyBatch(db, group, [answer(group, 'c', 'isidore', { burger: ['isidore'] })]))).toStrictEqual(['revision_conflict']);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'], calzone: ['firmin'], reine: ['isidore'] });
  });

  it('stays refused when what followed it was written, rather than be written over it', async () => {
    const group = await newGroup();
    await open(group);
    await applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })]);
    // The restoration frees the Calzone the answer was refused over; the phone never received the answer to its batch.
    const batch = [answer(group, 'r1', 'isidore', { calzone: ['isidore'] }), bar(group, 'r2', { ...start, author: 'isidore', restoredFrom: 'a' })];
    expect(answers(await applyBatch(db, group, batch))).toStrictEqual([calzoneTaken, 'written']);
    expect(answers(await applyBatch(db, group, batch))).toStrictEqual([{ kind: 'other' }, 'duplicate']);
    expect((await written(group)).map(({ id }) => id)).toStrictEqual(['a', 'b', 'r2']);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'] });
  });

  it('keeps what was received apart from what is written, only where they differ, and when it came', async () => {
    const group = await newGroup();
    const sent = answer(group, 'b', 'firmin', { calzone: ['firmin'] });
    await applyBatch(db, group, [bar(group, 'a', start), sent]);
    const { results } = await db
      .prepare('SELECT content, received, unixepoch() - received_at AS age FROM revisions WHERE group_id = ? ORDER BY seq')
      .bind(group)
      .all<{ content: string; received: string | null; age: number }>();
    expect(results.map(({ received }) => JSON.parse(received ?? 'null') as unknown)).toStrictEqual([null, sent.raw]);
    expect(JSON.parse(results[1]?.content ?? '')).not.toHaveProperty('basedOn');
    expect(results.every(({ age }) => age >= 0 && age < 60)).toBe(true);
  });
});

describe('an expense and an answer to it in the same batch', () => {
  it('adds the answer to the expense as the batch left it, in one transaction', async () => {
    const group = await newGroup();
    const { racing, count } = raced([]);
    const batch = [bar(group, 'r0', start), answer(group, 'r1', 'firmin', { calzone: ['firmin'] }, { basedOn: ['r0', 'sent'] })];
    expect(answers(await applyBatch(racing, group, batch))).toStrictEqual(['written', 'written']);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'], calzone: ['firmin'] });
    expect(count.queries).toBe(2);
  });
});

describe('an answer that comes once the expense is complete', () => {
  const everything = { calzone: ['firmin'], reine: ['isidore'], burger: ['agathe'] };

  it('changes nothing when it says the same, and never writes over it otherwise', async () => {
    const group = await newGroup();
    await open(group);
    await applyBatch(db, group, [answer(group, 'b', 'basile', everything)]);
    const complete = await current(group);
    expect(complete.entry?.version).toBe(2);
    expect(answers(await applyBatch(db, group, [answer(group, 'c', 'isidore', { reine: ['isidore'] })]))).toStrictEqual(['written']);
    expect((await current(group)).entry).toStrictEqual(complete.entry);
    expect(answers(await applyBatch(db, group, [answer(group, 'd', 'isidore', { calzone: ['isidore'] })]))).toStrictEqual([calzoneTaken]);
    expect((await current(group)).entry).toStrictEqual(complete.entry);
  });

  it('is refused when it would take the expense out of the balances', async () => {
    const group = await newGroup();
    const three = ['basile', 'firmin', 'isidore'];
    await applyBatch(db, group, [bar(group, 'a', { ...start, participants: three })]);
    const all = { calzone: ['firmin'], reine: ['isidore'], burger: ['firmin'] };
    await applyBatch(db, group, [answer(group, 'b', 'basile', all, { participants: three })]);
    expect(answers(await applyBatch(db, group, [answer(group, 'c', 'isidore', {})]))).toStrictEqual([{ kind: 'completed_since' }]);
  });
});

describe('an answer whose start is not known', () => {
  it('is refused, whatever it says', async () => {
    const [group, other] = [await newGroup(), await newGroup()];
    await open(group);
    await open(other);
    await applyBatch(db, group, [bar(group, 'taxi', start, 'taxi'), deletion(group, 'gone', 'basile'), bar(group, 'back', start)]);
    const from = (revision: string, as: 'sent' | 'written' = 'written') =>
      answer(group, `from-${revision}-${as}`, 'firmin', { calzone: ['firmin'] }, { basedOn: [revision, as] });
    const ofOther = { ...from('other'), raw: { ...from('other').raw, basedOn: { revision: `${other}-a`, as: 'written' } } };
    const unknown = { kind: 'unknown_base' };
    expect(
      answers(
        await applyBatch(db, group, [
          from('lost'),
          from('lost', 'sent'),
          // A version of another expense, of another group, and a deletion.
          from('taxi'),
          ofOther,
          from('gone'),
          // An expense the server does not have: the one that created it was refused, or the database restored before it.
          bar(group, 'new', { ...start, basedOn: ['new-0', 'sent'] }, 'new'),
          // Refused, so known as sent and not as written.
          from('from-lost-sent', 'written'),
        ]),
      ),
    ).toStrictEqual([unknown, unknown, unknown, unknown, unknown, unknown, unknown]);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'] });
  });
});

describe('an expense deleted or restored meanwhile', () => {
  it('is not brought back by an answer', async () => {
    const group = await newGroup();
    await open(group);
    await applyBatch(db, group, [deletion(group, 'b', 'agathe')]);
    expect(answers(await applyBatch(db, group, [answer(group, 'c', 'firmin', { calzone: ['firmin'] })]))).toStrictEqual([
      { kind: 'deleted', author: 'agathe' },
    ]);
    // Restored, it takes the answer if the dish is free there.
    await applyBatch(db, group, [bar(group, 'd', { ...start, restoredFrom: 'a' })]);
    expect(answers(await applyBatch(db, group, [answer(group, 'e', 'firmin', { calzone: ['firmin'] })]))).toStrictEqual(['written']);
  });

  it('refuses an answer entered on another total than the version restored has', async () => {
    const group = await newGroup();
    await open(group);
    await applyBatch(db, group, [bar(group, 'b', { ...start, total: 6200 }), bar(group, 'c', { ...start, restoredFrom: 'a' })]);
    const late = answer(group, 'd', 'firmin', { calzone: ['firmin'] }, { total: 6200, basedOn: ['b', 'written'] });
    expect(answers(await applyBatch(db, group, [late]))).toStrictEqual([{ kind: 'total_changed', before: 6200, after: 6000 }]);
  });

  it('is as the restoration says when that one comes last, an answer judged again in between included', async () => {
    const group = await newGroup();
    await open(group);
    const { racing } = raced([() => applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })])]);
    const results = await applyBatch(racing, group, [
      answer(group, 'c', 'isidore', { reine: ['isidore'] }),
      bar(group, 'd', { ...start, author: 'isidore', restoredFrom: 'a' }),
    ]);
    expect(answers(results)).toStrictEqual(['written', 'written']);
    expect((await written(group)).map(({ id }) => id)).toStrictEqual(['a', 'b', 'c', 'd']);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'] });
  });
});

describe('others who keep writing the same expense', () => {
  const rename = (group: GroupId, title: string) => () => applyBatch(db, group, [answer(group, title, 'agathe', {}, { title })]);

  it.each([1, 2])('lets an answer in after its guard failed %i times', async (times) => {
    const group = await newGroup();
    await open(group);
    const { racing, count } = raced(['x', 'y'].slice(0, times).map((title) => rename(group, title)));
    const { written: told, results } = await applyBatch(racing, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })]);
    expect(results).toStrictEqual([{ revisionId: `${group}-b`, status: 'written', seq: expect.any(Number) as number }]);
    expect(told).toStrictEqual([`${group}-b`]);
    // One read and one write a pass, each a batch.
    expect(count.queries).toBe(2 * (times + 1));
    const now = await current(group);
    expect([now.title, taken(now)]).toStrictEqual([times === 1 ? 'x' : 'y', { margherita: ['basile'], calzone: ['firmin'] }]);
  });

  it('gives up after three, telling what it wrote, and the resend ends it', async () => {
    const group = await newGroup();
    await open(group);
    const { racing, count } = raced(['x', 'y', 'z'].map((title) => rename(group, title)));
    const batch = [bar(group, 'taxi', start, 'taxi'), answer(group, 'b', 'firmin', { calzone: ['firmin'] })];
    expect(await applyBatch(racing, group, batch)).toStrictEqual({ written: [`${group}-taxi`], results: undefined });
    expect(count.queries).toBe(6);
    expect(answers(await applyBatch(db, group, batch))).toStrictEqual(['duplicate', 'written']);
    expect(taken(await current(group))).toStrictEqual({ margherita: ['basile'], calzone: ['firmin'] });
  });

  it('answers 503 through the route, the notifications of what it wrote sent once', async () => {
    const group = await newGroup();
    const token = `${group}-token-${'x'.repeat(32)}`;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    await db.batch([
      db.prepare('UPDATE groups SET token_hash = ? WHERE id = ?').bind(hash, group),
      db
        .prepare("INSERT INTO subscriptions (group_id, endpoint, member_id, p256dh, auth) VALUES (?, ?, 'agathe', 'key', 'secret')")
        .bind(group, 'https://push.example/agathe'),
    ]);
    await open(group);
    const { racing, count } = raced(['x', 'y', 'z'].map((title) => rename(group, title)));
    const sent: NotificationMessage[][] = [];
    const batch = [bar(group, 'taxi', start, 'taxi'), answer(group, 'b', 'firmin', { calzone: ['firmin'] })];
    const post = async () => {
      const waiting: Promise<unknown>[] = [];
      const queue = {
        sendBatch: (messages: Iterable<MessageSendRequest<NotificationMessage>>) => {
          sent.push([...messages].map((message) => message.body));
          return Promise.resolve();
        },
      };
      const env = {
        DB: racing,
        NOTIFICATIONS: queue as unknown as Queue<NotificationMessage>,
        VAPID_PUBLIC_KEY: 'public',
        VAPID_PRIVATE_KEY: 'private',
      };
      const context = { waitUntil: (promise: Promise<unknown>) => waiting.push(promise), passThroughOnException: () => undefined };
      const body = JSON.stringify({ operations: batch.map((item) => item.raw) });
      const response = await worker.fetch(
        new Request(`https://pince.example/api/groups/${token}/operations`, { method: 'POST', body }),
        env,
        context as unknown as ExecutionContext,
      );
      await Promise.all(waiting);
      return [response.status, await response.json()];
    };
    expect(await post()).toStrictEqual([503, { error: 'busy' }]);
    const told = () =>
      sent.map((messages) =>
        messages.map(({ member, message }) => [member, 'notices' in message && message.notices.map((notice) => notice.operationId)]),
      );
    expect(told()).toStrictEqual([[['agathe', [`${group}-taxi`]]]]);
    // The group, three passes of two, then the notifications: the worst a request may do, far under the 50 queries of the free plan.
    expect(count.queries).toBe(11);
    expect(await post()).toMatchObject([200, { results: [{ status: 'duplicate' }, { status: 'written' }] }]);
    expect(told()).toHaveLength(1);
  });
});

describe('the batches of an app that sends no start', () => {
  // The answer to a batch as the app before the answers reads it, copied and never to change: a reason it does not know makes it refuse the whole
  // answer, its outbox then never emptying.
  const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
  const previousResponse = z.strictObject({
    results: z.array(
      z.discriminatedUnion('status', [
        z.strictObject({ revisionId: id, status: z.literal('written'), seq: z.int().positive() }),
        z.strictObject({ revisionId: id, status: z.literal('duplicate') }),
        z.strictObject({
          revisionId: id,
          status: z.literal('rejected'),
          reason: z.enum(['invalid_operation', 'unknown_member', 'operation_in_other_group', 'revision_conflict']),
        }),
      ]),
    ),
  });

  it('replaces the whole expense as before, whatever others answered, and answers what that app reads', async () => {
    const [group, other] = [await newGroup(), await newGroup()];
    await open(group);
    await open(other);
    await applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })]);
    const before = bar(group, 'c', { has: { reine: ['isidore'] }, author: 'isidore' });
    const batch = [
      before,
      before,
      { ...before, raw: { ...before.raw, title: 'Other' } },
      bar(group, 'd', { participants: [...people, 'mallory'] }),
      { ...bar(group, 'e'), raw: { ...bar(group, 'e').raw, effect: {} } },
      { ...bar(group, 'f'), raw: { ...bar(group, 'f').raw, id: `${other}-bar` } },
      deletion(group, 'g', 'isidore'),
      bar(group, 'h', { has: { burger: ['agathe'] }, author: 'isidore', restoredFrom: 'a' }),
    ];
    const settled = await applyBatch(db, group, batch);
    expect(answers(settled)).toStrictEqual([
      'written',
      'duplicate',
      'revision_conflict',
      'unknown_member',
      'invalid_operation',
      'operation_in_other_group',
      'written',
      'written',
    ]);
    expect(previousResponse.parse({ results: settled.results })).toStrictEqual({ results: settled.results });
    expect((await written(group)).map((revision) => [revision.id, revision.deleted ?? taken(revision)])).toStrictEqual([
      ['a', { margherita: ['basile'] }],
      ['b', { margherita: ['basile'], calzone: ['firmin'] }],
      ['c', { reine: ['isidore'] }],
      ['g', true],
      ['h', { burger: ['agathe'] }],
    ]);
  });

  it('is written whoever wrote between its read and its write', async () => {
    const group = await newGroup();
    await open(group);
    const { racing, count } = raced([() => applyBatch(db, group, [answer(group, 'b', 'firmin', { calzone: ['firmin'] })])]);
    expect(answers(await applyBatch(racing, group, [bar(group, 'c', { title: 'Mine' })]))).toStrictEqual(['written']);
    expect(await current(group)).toMatchObject({ title: 'Mine' });
    expect(count.queries).toBe(2);
  });

  it('never receives the reason it does not know, which that app would refuse', () => {
    const results = [{ revisionId: 'r', status: 'rejected', reason: 'not_added', conflict: { kind: 'other' } }];
    expect(operationBatchResponseSchema.safeParse({ results }).success).toBe(true);
    expect(previousResponse.safeParse({ results }).success).toBe(false);
  });
});

describe('a full batch', () => {
  it(`takes ${String(MAX_BATCH_REVISIONS)} answers, each from a version of its own, though D1 takes 100 parameters a query`, async () => {
    const group = await newGroup();
    const each = (make: (index: number) => ReturnType<typeof bar>) => Array.from({ length: MAX_BATCH_REVISIONS }, (_, index) => make(index));
    const starts = each((index) => bar(group, `start${String(index)}`, start, `bar${String(index)}`));
    expect((await applyBatch(db, group, starts)).written).toHaveLength(MAX_BATCH_REVISIONS);
    const batch = each((index) => {
      const has = { ...start.has, calzone: ['firmin'] };
      return bar(group, `answer${String(index)}`, { has, basedOn: [`start${String(index)}`, 'written'] }, `bar${String(index)}`);
    });
    const read = readBatch(batch);
    const context = await readBatchContext(db, group, read);
    expect(context.storedRevisions.size).toBe(MAX_BATCH_REVISIONS);
    const ids: RevisionId[] = batch.map((item) => item.revisionId);
    expect((await settleBatch(db, read, context)).written).toStrictEqual(ids);
    // Sent again, every one of the 100 identifiers is found.
    expect((await readBatchContext(db, group, read)).storedRevisions.size).toBe(2 * MAX_BATCH_REVISIONS);
  });
});
