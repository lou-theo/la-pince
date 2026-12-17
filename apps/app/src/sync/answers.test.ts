import {
  type Change,
  groupResponseSchema,
  type LiveRevision,
  memberIdSchema,
  type Operation,
  operationSchema,
  revisionIdSchema,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { overlay } from '../model/group.ts';
import { restorationOf } from '../model/history.ts';
import { openGroupDb } from '../storage/groupDb.ts';
import { change, fakeServer, json } from '../testing/fake-server.ts';
import { createApiClient } from './client.ts';
import { createGroupStore } from './groupStore.ts';

// What the phone does with the answers to an expense to complete, as the form sends them: a bar of 60,00 € nobody took the dishes of.
const members = ['basile', 'firmin', 'isidore'];
const group = groupResponseSchema.parse({ title: 'Week-end', members: members.map((id) => ({ id, name: id })) });

const entryOf = (has: Readonly<Record<string, readonly string[]>>) => ({
  version: 3,
  kind: 'expense',
  payer: 'basile',
  total: 6_000,
  participants: members,
  lines: [],
  items: ['calzone', 'reine'].map((id) => ({ id, label: id, amount: 1_500, members: has[id] ?? [] })),
});
const answer = (revisionId: string, has: Readonly<Record<string, readonly string[]>>, start: string, as = 'written') =>
  operationSchema.parse({
    id: 'bar',
    revisionId,
    title: 'Bar',
    date: '2026-12-10',
    basedOn: { revision: start, as },
    entry: entryOf(has),
  }) as LiveRevision;
const coffee = operationSchema.parse({
  id: 'coffee',
  revisionId: 'coffee-1',
  title: 'Café',
  date: '2026-12-10',
  entry: { version: 1, kind: 'expense', payer: 'basile', lines: [{ member: 'firmin', amount: 200 }] },
});

let phones = 0;
/** A phone that read the bar as it opened, the Calzone Firmin took since being on the server alone; `batches` records the revisions it sends. */
async function phone() {
  phones += 1;
  const token = `demo-token-of-the-answers-tests-${String(phones).padStart(10, '0')}`;
  const opened: Change = change({ id: 'bar', title: 'Bar', date: '2026-12-10', entry: entryOf({}) });
  const start = opened.revisionId;
  let online = true;
  let reading = true;
  const batches: string[][] = [];
  const server = fakeServer({
    token,
    group,
    changes: [opened],
    answer: (url) => (online && (reading || url.endsWith('/operations')) ? undefined : Promise.resolve(json({ error: 'busy' }, 503))),
  });
  const client = createApiClient((url, init) => {
    if (url.endsWith('/operations') && typeof init?.body === 'string') {
      batches.push((JSON.parse(init.body) as { operations: Operation[] }).operations.map((operation) => operation.revisionId));
    }
    return server.fetch(url, init);
  });
  const store = createGroupStore(client, token);
  await store.load();
  expect(await client.sendOperations(token, [answer('firmin-1', { calzone: ['firmin'] }, start)])).toMatchObject({ value: [{ status: 'written' }] });
  batches.length = 0;
  const ready = () => {
    const state = store.getSnapshot();
    if (state.status !== 'ready') {
      throw new Error('the group is read');
    }
    return state;
  };
  return {
    token,
    start,
    bar: opened.id,
    store,
    ready,
    batches,
    setOnline: (next: boolean) => {
      online = next;
    },
    /** Whether the server answers the reads, as it answers the revisions sent. */
    setReading: (next: boolean) => {
      reading = next;
    },
    /** Who has each dish, on screen. */
    shown: () => {
      const bar = overlay(ready().changes, ready().outbox).revisions.find((revision) => revision.id === 'bar');
      const items = bar !== undefined && 'entry' in bar && bar.entry.version !== 1 ? (bar.entry.items ?? []) : [];
      return Object.fromEntries<readonly string[]>(items.map((item) => [item.label ?? '', item.members]));
    },
  };
}

describe('an answer to an expense to complete', () => {
  it('waits in the outbox over a busy server, then shows what the server wrote, the answers of others included', async () => {
    const { token, start, store, ready, setOnline, shown } = await phone();
    setOnline(false);
    const mine = answer('isidore-1', { reine: ['isidore'] }, start);
    expect(await store.enqueue(mine)).toMatchObject({ ok: true });
    await store.sync();
    // Kept with the version it starts from, the phone not having read the answer of Firmin yet.
    expect((await (await openGroupDb(token)).loadOutbox()).map((entry) => entry.operation)).toMatchObject([{ basedOn: mine.basedOn }]);
    expect(shown()).toStrictEqual({ calzone: [], reine: ['isidore'] });

    setOnline(true);
    await store.sync();
    expect(ready().outbox).toStrictEqual([]);
    expect(shown()).toStrictEqual({ calzone: ['firmin'], reine: ['isidore'] });
    expect(ready().changes.get(mine.id)).not.toHaveProperty('basedOn');
    expect(store.refusedAnswers()).toStrictEqual([]);
  });

  it('leaves the outbox once refused, as any other refusal, the revisions behind it going through', async () => {
    const { start, store, ready, shown } = await phone();
    await store.enqueue(answer('isidore-1', { calzone: ['isidore'] }, start));
    await store.enqueue(coffee);
    await store.sync();
    expect(ready().outbox).toStrictEqual([]);
    expect(shown()).toStrictEqual({ calzone: ['firmin'], reine: [] });
    expect([...ready().changes.keys()]).toStrictEqual(['bar', 'coffee']);
  });
});

describe('an answer refused', () => {
  const calzone = (start: string) => answer('isidore-1', { calzone: ['isidore'] }, start);
  const taken = { kind: 'item_taken', members: ['firmin'] };

  it('is told with the expense as it is now, until its screen is left', async () => {
    const { start, bar, store, shown } = await phone();
    const seen: unknown[] = [];
    store.subscribe(() => {
      if (store.refusedAnswers().length > 0) {
        seen.push(shown());
      }
    });
    await store.enqueue(calzone(start));
    await store.sync();
    expect(store.refusedAnswers()).toMatchObject([{ operation: 'bar', revision: 'isidore-1', conflict: taken }]);
    expect(seen[0]).toStrictEqual({ calzone: ['firmin'], reine: [] });
    store.keepAnswersOf(bar);
    expect(store.refusedAnswers()).toHaveLength(1);
    store.keepAnswersOf(undefined);
    expect(store.refusedAnswers()).toStrictEqual([]);
  });

  it('is told by the next read when the one that follows it fails', async () => {
    const { start, store, setReading } = await phone();
    setReading(false);
    await store.enqueue(calzone(start));
    await store.sync();
    expect(store.refusedAnswers()).toStrictEqual([]);
    setReading(true);
    await store.sync();
    expect(store.refusedAnswers()).toMatchObject([{ conflict: taken }]);
  });

  it('says nothing once it waited for the network', async () => {
    const { start, store, ready, setOnline } = await phone();
    setOnline(false);
    await store.enqueue(calzone(start));
    await store.sync();
    setOnline(true);
    await store.sync();
    expect(ready().outbox).toStrictEqual([]);
    expect(store.refusedAnswers()).toStrictEqual([]);
  });

  it('says nothing once the expense was left before the server answered', async () => {
    const { start, store, ready } = await phone();
    await store.enqueue(calzone(start));
    store.keepAnswersOf(undefined);
    await store.sync();
    expect(ready().outbox).toStrictEqual([]);
    expect(store.refusedAnswers()).toStrictEqual([]);
  });

  it('gives way to the next answer to the same expense', async () => {
    const { start, store } = await phone();
    await store.enqueue(calzone(start));
    await store.sync();
    expect(store.refusedAnswers()).toHaveLength(1);
    await store.enqueue(answer('isidore-2', { calzone: ['firmin'], reine: ['isidore'] }, 'firmin-1'));
    expect(store.refusedAnswers()).toStrictEqual([]);
    await store.sync();
    expect(store.refusedAnswers()).toStrictEqual([]);
  });
});

describe('an answer whose form opened on one refused since', () => {
  it('starts from where that one did, and is added', async () => {
    const { start, store, shown } = await phone();
    await store.enqueue(answer('isidore-1', { calzone: ['isidore'] }, start));
    await store.sync();
    await store.enqueue(answer('isidore-2', { reine: ['isidore'] }, 'isidore-1', 'sent'));
    await store.sync();
    expect(store.refusedAnswers()).toStrictEqual([]);
    expect(shown()).toStrictEqual({ calzone: ['firmin'], reine: ['isidore'] });
  });

  it('refused in the same batch, says no more than that the expense changed: it was compared with what nobody else saw', async () => {
    const { start, store, setOnline } = await phone();
    setOnline(false);
    const first = { ...answer('isidore-1', { calzone: ['isidore'] }, start), title: 'Bar du port' };
    await store.enqueue(first);
    await store.sync();
    await store.enqueue(answer('isidore-2', { calzone: ['basile'] }, 'isidore-1', 'sent'));
    setOnline(true);
    await store.sync();
    expect(store.refusedAnswers()).toMatchObject([{ revision: 'isidore-2', conflict: { kind: 'other' } }]);
  });

  it('entered while the read that follows the refusal is waited for, starts from there too', async () => {
    const { start, store, ready, shown } = await phone();
    const reading = store.load();
    await store.enqueue(answer('isidore-1', { calzone: ['isidore'] }, start));
    let entered: Promise<unknown> | undefined;
    store.subscribe(() => {
      if (entered === undefined && ready().outbox.length === 0) {
        entered = store.enqueue(answer('isidore-2', { reine: ['isidore'] }, 'isidore-1', 'sent'));
      }
    });
    await reading;
    await store.sync();
    await entered;
    await store.sync();
    expect(store.refusedAnswers()).toStrictEqual([]);
    expect(shown()).toStrictEqual({ calzone: ['firmin'], reine: ['isidore'] });
  });

  it('names no change the group never saw, even two answers after the one refused', async () => {
    const { start, store, setOnline } = await phone();
    setOnline(false);
    await store.enqueue(answer('isidore-1', { calzone: ['isidore'], reine: ['isidore'] }, start));
    await store.enqueue({ ...answer('isidore-2', { calzone: ['isidore'], reine: ['isidore'] }, 'isidore-1', 'sent'), title: 'Bar du port' });
    await store.sync();
    await store.enqueue(answer('isidore-3', { calzone: ['isidore'], reine: ['isidore', 'basile'] }, 'isidore-2', 'sent'));
    setOnline(true);
    await store.sync();
    expect(store.refusedAnswers()).toMatchObject([{ revision: 'isidore-3', conflict: { kind: 'other' } }]);
  });

  it('written before the refusal of the first is read, takes it away', async () => {
    const { start, store, setReading } = await phone();
    setReading(false);
    await store.enqueue(answer('isidore-1', { calzone: ['isidore'] }, start));
    await store.sync();
    await store.enqueue(answer('isidore-2', { reine: ['isidore'] }, 'isidore-1', 'sent'));
    setReading(true);
    await store.sync();
    expect(store.refusedAnswers()).toStrictEqual([]);
  });
});

describe('an answer refused, then written by its resend', () => {
  it('is what the next one starts from', async () => {
    const { token, start, store, ready } = await phone();
    const db = await openGroupDb(token);
    const mine = answer('isidore-1', { calzone: ['isidore'] }, start);
    await store.enqueue(mine);
    await store.sync();
    // Left in the outbox as by a storage that failed, Firmin having given the Calzone back.
    await db.addToOutbox(answer('isidore-0', { calzone: [] }, 'firmin-1'), []);
    await db.addToOutbox(mine, []);
    await store.sync();
    expect(ready().changes.get(mine.id)?.revisionId).toBe('isidore-1');
    await store.enqueue(answer('isidore-2', { calzone: [], reine: ['isidore'] }, 'isidore-1', 'sent'));
    expect(ready().outbox.at(-1)).toMatchObject({ basedOn: { revision: 'isidore-1', as: 'sent' } });
  });
});

describe('a batch', () => {
  it('holds five answers at most, the revisions behind them going with the next, all in the order entered', async () => {
    const { start, store, ready, setOnline, batches } = await phone();
    setOnline(false);
    const ids = Array.from({ length: 7 }, (_, index) => `isidore-${String(index)}`);
    for (const id of ids) {
      await store.enqueue(answer(id, { reine: ['isidore'] }, start));
    }
    await store.enqueue(coffee);
    await store.sync();
    batches.length = 0;
    setOnline(true);
    await store.sync();
    expect(batches).toStrictEqual([ids.slice(0, 5), [...ids.slice(5), 'coffee-1']]);
    expect(ready().outbox).toStrictEqual([]);
  });
});

describe('the start of an answer', () => {
  it('is not copied by the restoration of a version of the outbox that has one', () => {
    const start = change({ id: 'bar', date: '2026-12-10', entry: entryOf({}) });
    const restored = restorationOf(answer('r1', { reine: ['isidore'] }, start.revisionId), {
      revisionId: revisionIdSchema.parse('r2'),
      author: memberIdSchema.parse('basile'),
    });
    expect(restored).not.toHaveProperty('basedOn');
  });
});
