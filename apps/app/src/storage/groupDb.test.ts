import {
  type Change,
  changeSchema,
  cursorSchema,
  groupResponseSchema,
  memberIdSchema,
  type OperationId,
  operationSchema,
  revisionIdSchema,
} from '@la-pince/core';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';

import { capturesOf, type EncodedCapture, withCaptures } from '../model/keptCaptures.ts';
import { encodeCaptures } from '../sync/captures.ts';
import { captureToKeep } from '../testing/capture.ts';
import { change } from '../testing/fake-server.ts';
import { type CompleteRead, deleteGroupDb, type FullCopy, type GroupCopy, openGroupDb } from './groupDb.ts';

const token = 'demo-token-of-the-database-tests-0123456';
const group = groupResponseSchema.parse({ title: 'Week-end', members: [{ id: 'm1', name: 'Alice' }] });
const titles = (copy: GroupCopy | undefined) =>
  copy === undefined ? undefined : [...copy.changes.values()].map((current) => [current.id, current.title]);
/** Whether the history is complete, and the revision ids of each operation of the copy, in its order. */
const revisionIds = (copy: FullCopy | undefined) =>
  copy === undefined
    ? undefined
    : [copy.historyComplete, [...copy.changes.keys()].map((id) => [id, copy.history.get(id)?.map((revision) => revision.revisionId)])];

/** Revisions by operation, in the order given. */
function historyFrom(revisions: readonly Change[]): Map<OperationId, Change[]> {
  const history = new Map<OperationId, Change[]>();
  for (const revision of revisions) {
    history.set(revision.id, [...(history.get(revision.id) ?? []), revision]);
  }
  return history;
}

/** A read from `since` that brought `changes`, the window holding `before` until then; its cursor is the seq of its last change. */
function readOf(since: number, changes: Change[], before: Change[] = [], reset = false): CompleteRead {
  const last = changes.at(-1)?.seq ?? since;
  return {
    group,
    since: cursorSchema.parse(since),
    changes,
    cursor: cursorSchema.parse(last),
    known: new Map([...before, ...changes].map((current) => [current.id, current])),
    history: historyFrom([...before, ...changes]),
    reset,
  };
}

async function databaseName(): Promise<string> {
  const [database] = await indexedDB.databases();
  if (database?.name === undefined) {
    throw new Error('no database');
  }
  return database.name;
}

describe('openGroupDb', () => {
  it('names the database after the SHA-256 of the token, never the token itself', async () => {
    await openGroupDb(token);
    const names = (await indexedDB.databases()).map((database) => database.name);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^la-pince-group-[0-9a-f]{64}$/);
    expect(names[0]).not.toContain(token);
  });

  it('keeps each group apart, and who I am in each', async () => {
    const a = await openGroupDb(token);
    const b = await openGroupDb('another-token-of-the-database-tests-012');
    await a.saveRead(readOf(0, [change({ id: 'x', date: '2026-11-01' })]));
    await a.saveCurrentMember(memberIdSchema.parse('m1'));
    expect(await b.loadCopy()).toBeUndefined();
    expect(await b.loadCurrentMember()).toBeUndefined();
    expect(await a.loadCurrentMember()).toBe('m1');
  });

  it('merges the read of a late window into a copy saved further by another, keeping the latest revision of each operation and the furthest cursor', async () => {
    const first = change({ id: 'a', date: '2026-11-01' });
    const renamed = change({ id: 'a', date: '2026-11-01', title: 'Renamed' });
    const other = change({ id: 'b', date: '2026-11-02' });
    const ahead = await openGroupDb(token);
    const late = await openGroupDb(token);
    await late.saveRead(readOf(0, [first]));
    await ahead.saveRead(readOf(first.seq, [renamed, other], [first]));
    // The late window read from its own cursor before the other window saved, and saw the rename only.
    const joined = groupResponseSchema.parse({ ...group, members: [...group.members, { id: 'm2', name: 'Bruno' }] });
    await ahead.saveRead({ ...readOf(other.seq, []), group: joined });
    const merged = await late.saveRead(readOf(first.seq, [renamed], [first]));
    // Title and members go with the furthest cursor, read later by the other window.
    expect(merged.group).toStrictEqual(joined);
    expect(titles(merged)).toStrictEqual([
      ['a', 'Renamed'],
      ['b', 'Opération b'],
    ]);
    expect(merged.cursor).toBe(other.seq);
    // Every revision of each operation, those the other window saved with them.
    expect(revisionIds(merged)).toStrictEqual([
      true,
      [
        ['a', [first.revisionId, renamed.revisionId]],
        ['b', [other.revisionId]],
      ],
    ]);
    // An older revision never replaces a newer one, even from a first read saved late.
    await late.saveRead(readOf(0, [first]));
    expect(titles(await late.loadCopy())).toStrictEqual(titles(merged));
    expect((await late.loadCopy())?.cursor).toBe(other.seq);
  });

  it('writes the whole copy of the window when the stored one stops before the read started, an earlier save having failed', async () => {
    const a = change({ id: 'a', date: '2026-11-01' });
    const b = change({ id: 'b', date: '2026-11-02' });
    const c = change({ id: 'c', date: '2026-11-03' });
    const db = await openGroupDb(token);
    await db.saveRead(readOf(0, [a]));
    // The read that brought `b` was not saved; the next one starts after `b`.
    const copy = await db.saveRead(readOf(b.seq, [c], [a, b]));
    expect(titles(copy)).toStrictEqual([
      ['a', 'Opération a'],
      ['b', 'Opération b'],
      ['c', 'Opération c'],
    ]);
    expect(copy.cursor).toBe(c.seq);
  });

  it('gives back from a whole write the copy a read back gives, in the same order, every revision of each operation with it', async () => {
    const db = await openGroupDb(token);
    // Keys in an order other than the read's, for operations and revisions alike; `B` before `a` by code unit, unlike a comparison by locale.
    const first = { ...change({ id: 'a', date: '2026-11-01' }), revisionId: revisionIdSchema.parse('r2') };
    const other = { ...change({ id: 'B', date: '2026-11-02' }), revisionId: revisionIdSchema.parse('r1') };
    const renamed = { ...change({ id: 'a', date: '2026-11-01', title: 'Renamed' }), revisionId: revisionIdSchema.parse('r3') };
    const copy = await db.saveRead(readOf(0, [first, other, renamed]));
    expect(revisionIds(copy)).toStrictEqual([
      true,
      [
        ['B', ['r1']],
        ['a', ['r2', 'r3']],
      ],
    ]);
    const reread = await db.loadFullCopy();
    expect(copy).toStrictEqual(reread);
    // Maps compare without their order: the order of their keys, as a read gives it, checked apart.
    expect([[...copy.changes.keys()], [...copy.history.keys()]]).toStrictEqual([
      [...(reread?.changes.keys() ?? [])],
      [...(reread?.history.keys() ?? [])],
    ]);
  });

  it('replaces the whole copy after the server rebuilt its history, an operation it no longer has leaving the phone', async () => {
    const db = await openGroupDb(token);
    const before = [change({ id: 'a', date: '2026-11-01' }), change({ id: 'gone', date: '2026-11-01' })];
    await db.saveRead(readOf(0, before));
    const again = change({ id: 'a', date: '2026-11-01' });
    const copy = await db.saveRead(readOf(0, [again], [], true));
    expect(titles(copy)).toStrictEqual([['a', 'Opération a']]);
    expect(copy.cursor).toBe(again.seq);
    // The revisions of the history the server no longer has leave too.
    expect(revisionIds(copy)).toStrictEqual([true, [['a', [again.revisionId]]]]);
    expect(revisionIds(await db.loadFullCopy())).toStrictEqual(revisionIds(copy));
  });

  it('replaces the copy another window saved from a history the server lost, instead of merging into it', async () => {
    const a = change({ id: 'a', date: '2026-11-01' });
    const lost = [change({ id: 'lost1', date: '2026-11-02' }), change({ id: 'lost2', date: '2026-11-02' })];
    // Written after the database was restored to `a`: they take the seqs the lost changes had, and one more.
    const written = lost.map((gone, index) => ({
      ...change({ id: `new${String(index)}`, date: '2026-11-03' }),
      seq: gone.seq,
      createdSeq: gone.seq,
    }));
    const next = change({ id: 'new2', date: '2026-11-03' });
    const db = await openGroupDb(token);
    await db.saveRead(readOf(0, [a]));
    // Another window read the lost changes before the restore and saved them.
    await db.saveRead(readOf(a.seq, lost, [a]));
    // This window, still at `a` whose revision the server kept, reads what was written since the restore.
    const copy = await db.saveRead(readOf(a.seq, [...written, next], [a]));
    expect([...copy.changes.keys()]).toStrictEqual(['a', 'new0', 'new1', 'new2']);
    expect(copy.cursor).toBe(next.seq);
    expect(revisionIds(copy)).toStrictEqual([true, [a, ...written, next].map((kept) => [kept.id, [kept.revisionId]])]);
  });

  it('replaces the copy too when the lost history wrote the same operation under the same seq, with another revision', async () => {
    const a = change({ id: 'a', date: '2026-11-01' });
    const lost = change({ id: 'x', date: '2026-11-02', title: 'Lost' });
    // Written again after the restore, as an import does: same operation, same seq, another revision and content.
    const rewritten = { ...change({ id: 'x', date: '2026-11-02', title: 'Rewritten' }), seq: lost.seq, createdSeq: lost.seq };
    const next = change({ id: 'y', date: '2026-11-03' });
    const db = await openGroupDb(token);
    await db.saveRead(readOf(0, [a]));
    await db.saveRead(readOf(a.seq, [lost], [a]));
    const copy = await db.saveRead(readOf(a.seq, [rewritten, next], [a]));
    expect(titles(copy)).toStrictEqual([
      ['a', 'Opération a'],
      ['x', 'Rewritten'],
      ['y', 'Opération y'],
    ]);
  });

  it('replaces the copy too when the read ends on the seq of a change from the lost history', async () => {
    const a = change({ id: 'a', date: '2026-11-01' });
    const lost = change({ id: 'x', date: '2026-11-02' });
    const rewritten = { ...change({ id: 'y', date: '2026-11-02' }), seq: lost.seq, createdSeq: lost.seq };
    const db = await openGroupDb(token);
    await db.saveRead(readOf(0, [a]));
    await db.saveRead(readOf(a.seq, [lost], [a]));
    const copy = await db.saveRead(readOf(a.seq, [rewritten], [a]));
    expect([...copy.changes.keys()]).toStrictEqual(['a', 'y']);
    expect(revisionIds(copy)).toStrictEqual([true, [a, rewritten].map((kept) => [kept.id, [kept.revisionId]])]);
  });

  it('keeps the previous copy whole when a save fails halfway', async () => {
    const db = await openGroupDb(token);
    const a = change({ id: 'a', date: '2026-11-01' });
    await db.saveRead(readOf(0, [a]));
    // A function cannot be stored: the transaction fails after it cleared the copy and wrote `b`.
    const poisoned = { ...change({ id: 'c', date: '2026-11-03' }), title: () => 'x' } as unknown as Change;
    await expect(db.saveRead(readOf(0, [change({ id: 'b', date: '2026-11-02' }), poisoned], [], true))).rejects.toThrow();
    expect(titles(await db.loadCopy())).toStrictEqual([['a', 'Opération a']]);
  });

  it('drops a copy that no longer matches the schemas of the core, so that the next save writes a whole one', async () => {
    const db = await openGroupDb(token);
    const a = change({ id: 'a', date: '2026-11-01' });
    await db.saveRead(readOf(0, [a]));
    const raw = await openDB(await databaseName());
    await raw.put('operations', { id: 'old', title: 'An older format' });
    expect(await db.loadCopy()).toBeUndefined();
    expect(await raw.count('operations')).toBe(0);
    const b = change({ id: 'b', date: '2026-11-02' });
    await db.saveRead(readOf(0, [a, b]));
    await raw.put('meta', { group, cursor: -1, readAt: 0 }, 'read');
    expect(await db.loadCopy()).toBeUndefined();
    await raw.put('meta', 'not a member id!', 'currentMember');
    expect(await db.loadCurrentMember()).toBeUndefined();
  });

  it.each([
    ['without a format, saved before the emoji', undefined],
    ['of format 2, saved before every revision was kept', 2],
    ['of format 3, saved before the tags of an expense', 3],
  ])(
    'shows a copy %s with its cursor at 0 and its history short, then replaces it whole with a read from the start, keeping the outbox and who I am',
    async (_, format) => {
      const db = await openGroupDb(token);
      const plain = change({ id: 'a', date: '2026-11-01' });
      await db.saveRead(readOf(0, [plain]));
      await db.saveCurrentMember(memberIdSchema.parse('m1'));
      await db.addToOutbox(operationSchema.parse({ id: 'b', revisionId: 'b-1', title: 'Pizza', date: '2026-11-02', deleted: true }));
      const raw = await openDB(await databaseName());
      // As saved by an older app, which kept the current revision of each operation alone, without its emoji before format 2.
      const stored = (await raw.get('meta', 'read')) as { format?: number; cursor: number };
      await raw.put('meta', { ...stored, format }, 'read');
      await raw.clear('revisions');
      raw.close();
      const older = await db.loadCopy();
      expect(older?.cursor).toBe(0);
      expect([...(older?.changes.values() ?? [])]).toStrictEqual([plain]);
      expect(revisionIds(await db.loadFullCopy())).toStrictEqual([false, [['a', [plain.revisionId]]]]);
      const withEmoji = changeSchema.parse({ ...plain, emoji: { group: 'raclette' } });
      const earlier = change({ id: 'a', date: '2026-10-31', title: 'Earlier' });
      // The same seq as the stored change: only a whole replacement brings the emoji in, and the revisions before it.
      const createdSeq = plain.seq - 1;
      const replaced = await db.saveRead(
        readOf(
          0,
          [
            { ...earlier, seq: createdSeq, createdSeq },
            { ...withEmoji, createdSeq },
          ],
          [],
          true,
        ),
      );
      expect(replaced.changes.get(withEmoji.id)).toStrictEqual({ ...withEmoji, createdSeq });
      expect(revisionIds(replaced)).toStrictEqual([true, [['a', [earlier.revisionId, plain.revisionId]]]]);
      expect(await db.loadFullCopy()).toMatchObject({ cursor: withEmoji.seq, historyComplete: true });
      expect(await db.loadCurrentMember()).toBe('m1');
      expect(await db.loadOutbox()).toHaveLength(1);
    },
  );

  it('gives a copy whose revisions no longer read or no longer match it with its history short, keeping the copy', async () => {
    const db = await openGroupDb(token);
    const a = change({ id: 'a', date: '2026-11-01' });
    const b = change({ id: 'b', date: '2026-11-02' });
    await db.saveRead(readOf(0, [a, b]));
    const raw = await openDB(await databaseName());
    await raw.delete('revisions', b.revisionId);
    expect(revisionIds(await db.loadFullCopy())).toStrictEqual([
      false,
      [
        ['a', [a.revisionId]],
        ['b', [b.revisionId]],
      ],
    ]);
    await raw.put('revisions', { ...b, title: '' });
    expect(revisionIds(await db.loadFullCopy())).toStrictEqual([
      false,
      [
        ['a', [a.revisionId]],
        ['b', [b.revisionId]],
      ],
    ]);
    expect(titles(await db.loadCopy())).toStrictEqual([
      ['a', 'Opération a'],
      ['b', 'Opération b'],
    ]);
    // A read from 0 writes it whole again.
    expect((await db.saveRead(readOf(0, [a, b], [], true))).historyComplete).toBe(true);
  });

  it.each([1, 2, 3, 4])(
    'closes the connection of an older app on version %i open in another window, keeping its outbox and who I am',
    async (version) => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const name = `la-pince-group-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
      const older = await openDB(name, version, {
        upgrade(database) {
          database.createObjectStore('operations', { keyPath: 'id' });
          database.createObjectStore('meta');
          database.createObjectStore('outbox', { autoIncrement: true });
          if (version >= 3) {
            database.createObjectStore('revisions', { keyPath: 'revisionId' }).createIndex('seq', 'seq');
          }
          if (version === 4) {
            database.createObjectStore('captures', { keyPath: ['entry', 'position'] });
          }
        },
        blocking() {
          older.close();
        },
      });
      await older.put('meta', 'm1', 'currentMember');
      await older.add('outbox', operationSchema.parse({ id: 'b', revisionId: 'b-1', title: 'Pizza', date: '2026-11-02', deleted: true }));
      const db = await openGroupDb(token);
      expect(await db.loadCurrentMember()).toBe('m1');
      const [queued] = await db.loadOutbox();
      expect(queued?.operation.revisionId).toBe('b-1');
      expect(await db.loadCaptures(queued?.key ?? 0)).toStrictEqual([]);
      expect(() => older.transaction('outbox')).toThrow();
    },
  );

  it('loads a copy saved by a newer version of the app, dropping the field this version does not know rather than the copy', async () => {
    const db = await openGroupDb(token);
    await db.saveRead(readOf(0, [change({ id: 'a', date: '2026-11-01' })]));
    const raw = await openDB(await databaseName());
    const stored = (await raw.get('meta', 'read')) as { group: object };
    await raw.put('meta', { ...stored, group: { ...group, members: group.members.map((member) => ({ ...member, picture: 'x' })) } }, 'read');
    expect((await db.loadCopy())?.group).toStrictEqual(group);
    expect(await raw.count('operations')).toBe(1);
  });
});

const versionsOf = (captures: readonly EncodedCapture[]) => captures.map((capture) => capture.version);

const expense = (id: string, revisionId: string) =>
  operationSchema.parse({
    id,
    revisionId,
    title: 'Courses',
    date: '2026-11-05',
    entry: { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm1', amount: 500 }] },
  });

describe('the outbox of a group', () => {
  it('keeps the revisions in the order entered across openings, removes the ones answered, and leaves the copy alone', async () => {
    const db = await openGroupDb(token);
    const keys = [await db.addToOutbox(expense('a', 'a-1')), await db.addToOutbox(expense('b', 'b-1')), await db.addToOutbox(expense('a', 'a-2'))];
    await db.saveRead(readOf(0, [change({ id: 'x', date: '2026-11-01' })], [], true));
    const reopened = await openGroupDb(token);
    expect((await reopened.loadOutbox()).map((entry) => entry.operation.revisionId)).toStrictEqual(['a-1', 'b-1', 'a-2']);
    await reopened.removeFromOutbox(keys.slice(0, 2));
    expect(await reopened.loadOutbox()).toStrictEqual([{ key: keys[2], operation: expense('a', 'a-2') }]);
    expect(reopened.name).toBe(await databaseName());
  });

  it('reads back a revision queued with the instant it was recorded', async () => {
    const db = await openGroupDb(token);
    const stamped = operationSchema.parse({ ...expense('a', 'a-1'), recordedAt: '2026-12-05T18:42:07.123Z' });
    await db.addToOutbox(stamped);
    expect((await (await openGroupDb(token)).loadOutbox()).map((entry) => entry.operation)).toStrictEqual([stamped]);
  });

  it('leaves in place a revision it cannot read, which a newer app open in another window may send', async () => {
    const db = await openGroupDb(token);
    await db.addToOutbox(expense('a', 'a-1'));
    const raw = await openDB(await databaseName());
    await raw.add('outbox', { ...expense('b', 'b-1'), mood: 'a field of a newer app' });
    await db.addToOutbox(expense('c', 'c-1'));
    expect((await db.loadOutbox()).map((entry) => entry.operation.revisionId)).toStrictEqual(['a-1', 'c-1']);
    expect(await raw.count('outbox')).toBe(3);
    // Counted all the same: a group is never removed over it.
    expect(await db.countOutbox()).toBe(3);
  });

  it('keeps the captures a revision brings with it, in their order, across openings, and removes them with it', async () => {
    const db = await openGroupDb(token);
    const captures = await encodeCaptures([captureToKeep(1), captureToKeep(2)]);
    const cited = withCaptures(expense('a', 'a-1'), versionsOf(captures)).operation;
    const key = await db.addToOutbox(cited, captures);
    const other = await db.addToOutbox(expense('b', 'b-1'));
    const reopened = await openGroupDb(token);
    expect(await reopened.loadCaptures(key)).toStrictEqual(
      captures.map(({ version, value }, position) => ({ entry: key, position, version, status: 'pending', value })),
    );
    expect(await reopened.loadCaptures(other)).toStrictEqual([]);
    await reopened.removeFromOutbox([key]);
    expect(await reopened.loadCaptures(key)).toStrictEqual([]);
    expect((await reopened.loadOutbox()).map((entry) => entry.key)).toStrictEqual([other]);
  });

  it('queues nothing when the captures cannot be stored, the revision included', async () => {
    const db = await openGroupDb(token);
    const [capture] = await encodeCaptures([captureToKeep(1)]);
    // A function cannot be stored: the transaction fails after the revision was added, as on a full storage.
    const poisoned = { ...capture, value: () => 'x' } as unknown as EncodedCapture;
    await expect(db.addToOutbox(withCaptures(expense('a', 'a-1'), versionsOf([poisoned])).operation, [poisoned])).rejects.toThrow();
    expect(await db.loadOutbox()).toStrictEqual([]);
    expect(await db.countOutbox()).toBe(0);
  });

  it('marks a capture kept, its value given up, the revision as it was', async () => {
    const db = await openGroupDb(token);
    const captures = await encodeCaptures([captureToKeep(1), captureToKeep(2)]);
    const cited = withCaptures(expense('a', 'a-1'), versionsOf(captures)).operation;
    const key = await db.addToOutbox(cited, captures);
    await db.settleCapture(key, 0, true);
    expect((await db.loadCaptures(key)).map((capture) => [capture.status, 'value' in capture])).toStrictEqual([
      ['sent', false],
      ['pending', true],
    ]);
    expect((await db.loadOutbox()).map((entry) => entry.operation)).toStrictEqual([cited]);
  });

  it('takes a capture refused out of every revision of its operation that cites it, in one transaction, and answers it only once', async () => {
    const db = await openGroupDb(token);
    const captures = await encodeCaptures([captureToKeep(1), captureToKeep(2)]);
    const [first, second] = versionsOf(captures);
    const cited = withCaptures(expense('a', 'a-1'), versionsOf(captures)).operation;
    const key = await db.addToOutbox(cited, captures);
    // A change made before the send copies the captures of the revision it changes.
    await db.addToOutbox(withCaptures(expense('a', 'a-2'), versionsOf(captures)).operation);
    await db.addToOutbox(expense('b', 'b-1'));
    // Another expense with the same bytes, kept under its own operation.
    await db.addToOutbox(withCaptures(expense('c', 'c-1'), versionsOf(captures).slice(0, 1)).operation);
    await db.settleCapture(key, 0, false);
    expect((await db.loadOutbox()).map((entry) => [entry.operation.revisionId, capturesOf(entry.operation)])).toStrictEqual([
      ['a-1', [second]],
      ['a-2', [second]],
      ['b-1', []],
      ['c-1', [first]],
    ]);
    // Answered already: a second answer changes nothing.
    await db.settleCapture(key, 0, true);
    await db.settleCapture(key, 1, false);
    expect((await db.loadCaptures(key)).map((capture) => [capture.version, capture.status])).toStrictEqual([
      [first, 'dropped'],
      [second, 'dropped'],
    ]);
    expect((await db.loadOutbox()).map((entry) => 'captures' in entry.operation)).toStrictEqual([false, false, false, true]);
  });

  it('counts an operation once whatever its revisions waiting, as the screens do', async () => {
    const db = await openGroupDb(token);
    await db.addToOutbox(expense('a', 'a-1'));
    await db.addToOutbox(expense('a', 'a-2'));
    await db.addToOutbox(expense('b', 'b-1'));
    expect(await db.countOutbox()).toBe(2);
  });
});

describe('deleteGroupDb', () => {
  it('deletes the database of one group, closing the connection another window holds, and leaves the others', async () => {
    const other = 'another-token-of-the-database-tests-012';
    const elsewhere = await openGroupDb(token);
    await elsewhere.addToOutbox(expense('a', 'a-1'));
    await (await openGroupDb(other)).saveCurrentMember(memberIdSchema.parse('m1'));
    await deleteGroupDb(token);
    expect(await indexedDB.databases()).toHaveLength(1);
    // The window that held it can no longer write to it.
    await expect(elsewhere.addToOutbox(expense('b', 'b-1'))).rejects.toThrow();
    expect(await (await openGroupDb(other)).loadCurrentMember()).toBe('m1');
    expect(await (await openGroupDb(token)).countOutbox()).toBe(0);
  });

  it('fails while a connection that does not close keeps it open, then the browser deletes it once it closes', async () => {
    await (await openGroupDb(token)).saveCurrentMember(memberIdSchema.parse('m1'));
    const stubborn = await openDB(await databaseName());
    await expect(deleteGroupDb(token, 20)).rejects.toThrow('database still open');
    stubborn.close();
    await expect.poll(async () => (await indexedDB.databases()).length).toBe(0);
  });

  it('succeeds without a database', async () => {
    await deleteGroupDb(token);
    expect(await indexedDB.databases()).toHaveLength(0);
  });
});
