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

// What the phone does with the answers to an expense to complete, which no screen sends yet: a bar of 60,00 € nobody took the dishes of.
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
const answer = (revisionId: string, has: Readonly<Record<string, readonly string[]>>, start: Operation) =>
  operationSchema.parse({
    id: 'bar',
    revisionId,
    title: 'Bar',
    date: '2026-12-10',
    basedOn: { revision: start.revisionId, as: 'written' },
    entry: entryOf(has),
  }) as LiveRevision;

let phones = 0;
/** A phone that read the bar as it opened, the Calzone Firmin took since being on the server alone. */
async function phone() {
  phones += 1;
  const token = `demo-token-of-the-answers-tests-${String(phones).padStart(10, '0')}`;
  const start: Change = change({ id: 'bar', title: 'Bar', date: '2026-12-10', entry: entryOf({}) });
  let online = true;
  const server = fakeServer({
    token,
    group,
    changes: [start],
    answer: () => (online ? undefined : Promise.resolve(json({ error: 'busy' }, 503))),
  });
  const client = createApiClient(server.fetch);
  const store = createGroupStore(client, token);
  await store.load();
  expect(await client.sendOperations(token, [answer('firmin-1', { calzone: ['firmin'] }, start)])).toMatchObject({ value: [{ status: 'written' }] });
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
    store,
    ready,
    setOnline: (next: boolean) => {
      online = next;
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
  });

  it('leaves the outbox once refused, as any other refusal, the revisions behind it going through', async () => {
    const { start, store, ready, shown } = await phone();
    await store.enqueue(answer('isidore-1', { calzone: ['isidore'] }, start));
    const coffee = { version: 1, kind: 'expense', payer: 'basile', lines: [{ member: 'firmin', amount: 200 }] };
    await store.enqueue(operationSchema.parse({ id: 'coffee', revisionId: 'coffee-1', title: 'Café', date: '2026-12-10', entry: coffee }));
    await store.sync();
    expect(ready().outbox).toStrictEqual([]);
    expect(shown()).toStrictEqual({ calzone: ['firmin'], reine: [] });
    expect([...ready().changes.keys()]).toStrictEqual(['bar', 'coffee']);
  });
});

// A phone names the version its revision starts from only once every server knows it: one that does not would refuse the revision, which would leave
// the outbox and be lost.
describe('the start of an answer, which the app reads and does not send yet', () => {
  it('is written by no file of the app', () => {
    const sources = import.meta.glob<string>(['../**/*.ts', '../**/*.tsx', '!../**/*.test.*', '!../testing/**', '!../i18n/paraglide/**'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    expect(Object.keys(sources)).toContain('./groupStore.ts');
    expect(Object.entries(sources).flatMap(([file, text]) => (text.includes('basedOn') ? [file] : []))).toStrictEqual([]);
  });

  it('is not copied by the restoration of a version of the outbox that has one', () => {
    const start = change({ id: 'bar', date: '2026-12-10', entry: entryOf({}) });
    const restored = restorationOf(answer('r1', { reine: ['isidore'] }, start), {
      revisionId: revisionIdSchema.parse('r2'),
      author: memberIdSchema.parse('basile'),
    });
    expect(restored).not.toHaveProperty('basedOn');
  });
});
