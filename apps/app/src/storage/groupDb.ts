import {
  captureVersionSchema,
  type Change,
  changeSchema,
  type Cursor,
  cursorSchema,
  type GroupResponse,
  groupResponseSchema,
  type MemberId,
  memberIdSchema,
  type Operation,
  type OperationId,
  operationSchema,
  type RevisionId,
} from '@la-pince/core';
import { type DBSchema, deleteDB, type IDBPDatabase, openDB } from 'idb';
import { z } from 'zod';

import { type EncodedCapture, withoutCapture } from '../model/keptCaptures.ts';
import { withLock } from './locks.ts';

/** The last complete read of a group: its title and members, the current revision of each operation, deleted ones included, and the cursor. */
export interface GroupCopy {
  readonly group: GroupResponse;
  readonly changes: ReadonlyMap<OperationId, Change>;
  readonly cursor: Cursor;
  /** When the read ended, in milliseconds since the epoch. */
  readonly readAt: number;
}

/** Every revision of each operation of `changes`, by increasing seq, the last one being its revision in `changes`. */
export type History = ReadonlyMap<OperationId, readonly Change[]>;

/** The copy with the history of its operations. */
export interface FullCopy extends GroupCopy {
  readonly history: History;
  /**
   * Whether `history` holds every revision read: false on a copy saved before the phone kept them (older format) or whose revisions no longer read,
   * `history` then holding the current revision of each operation alone, until a read from the start replaces the copy.
   */
  readonly historyComplete: boolean;
}

/** A revision waiting in the outbox, under its key, which follows the order of entry. */
export interface Queued {
  readonly key: number;
  readonly operation: Operation;
}

/** A read ended by a page with `hasMore: false`, to save. */
export interface CompleteRead {
  readonly group: GroupResponse;
  /** The cursor the read started from, and the changes it brought since. */
  readonly since: Cursor;
  readonly changes: readonly Change[];
  readonly cursor: Cursor;
  /** The whole copy the window holds once the read is applied: every change up to `cursor`. */
  readonly known: ReadonlyMap<OperationId, Change>;
  /** Every revision the window holds once the read is applied, every operation of `known` with its own. */
  readonly history: History;
  /** The read started again from 0 (`unknown_cursor`, or a copy without the change at its cursor): what is stored may hold operations the server no longer has. */
  readonly reset: boolean;
}

/** The copy of one group kept on this phone, so that the app opens without network. */
export interface GroupDb {
  /**
   * The last complete read, or nothing before the first one; a copy that no longer matches the schemas of the core is dropped, and one of an older
   * format comes with the cursor at 0, to be read again from the start.
   */
  readonly loadCopy: () => Promise<GroupCopy | undefined>;
  /** The same, with the history of each operation, which takes longer to read: asked once the copy is on screen. */
  readonly loadFullCopy: () => Promise<FullCopy | undefined>;
  /** Saves a complete read in one transaction, then gives the copy as stored, which another window of the same group may have moved further. */
  readonly saveRead: (read: CompleteRead) => Promise<FullCopy>;
  readonly loadCurrentMember: () => Promise<MemberId | undefined>;
  readonly saveCurrentMember: (member: MemberId) => Promise<void>;
  /** The revisions of the outbox this app can read, in the order they were entered. */
  readonly loadOutbox: () => Promise<Queued[]>;
  /**
   * Queues a revision after the others, with the captures it brings, and gives its key: all in one transaction, so that a revision never waits
   * without the captures it cites, nor a capture without its revision.
   */
  readonly addToOutbox: (operation: Operation, captures?: readonly EncodedCapture[]) => Promise<number>;
  /** Removes revisions from the outbox, with the captures they brought. */
  readonly removeFromOutbox: (keys: readonly number[]) => Promise<void>;
  /** The captures the revision under `key` brought, in their order. */
  readonly loadCaptures: (key: number) => Promise<QueuedCapture[]>;
  /**
   * Marks a capture of the revision under `key` as answered, its value given up; one the server did not keep leaves every revision of the outbox
   * of the same operation that cites it, in the same transaction, before any of them is sent: a resend is then the same revision.
   */
  readonly settleCapture: (key: number, position: number, kept: boolean) => Promise<void>;
  /**
   * How many entries wait in the outbox, counted as the screens count them, one per operation whatever its revisions, each revision this app cannot
   * read counting for one: a group is never removed over one of them.
   */
  readonly countOutbox: () => Promise<number>;
  /** Name of the database, which names the lock that lets one window at a time send the outbox. */
  readonly name: string;
}

// Format of the copy, raised when a change of the core makes an older copy miss what the server sent (2: the emoji of an operation, which an older
// app leaves out of the changes it saves; 3: every revision of each operation, an older app keeping the current one alone; 4: the tags of an
// expense, which an app older than them leaves out, a phone asleep since then saving changes through its old shell before it updates). A copy of
// another format is shown, then read again from the start.
const FORMAT = 4;

// `read`: the last complete read; `currentMember`: who I am in the group, as chosen on this phone.
const storedReadSchema = z.strictObject({
  format: z.int().positive().optional(),
  group: groupResponseSchema,
  cursor: cursorSchema,
  /** When the read ended, in milliseconds since the epoch. */
  readAt: z.int().nonnegative(),
});

interface Schema extends DBSchema {
  /** The server's copy: the current revision of each operation, by operation id. */
  operations: { key: OperationId; value: Change };
  /** Every revision read, current ones included, by revision id; `operations` stays apart so that the app opens without reading them. */
  revisions: { key: RevisionId; value: Change; indexes: { seq: number } };
  meta: { key: 'read' | 'currentMember'; value: unknown };
  /** Revisions entered on this phone and not yet acknowledged by the server, by order of entry. */
  outbox: { key: number; value: Operation };
  /** Captures the revisions of the outbox brought, by the key of their revision and their rank, until the revision leaves the outbox. */
  captures: { key: [number, number]; value: QueuedCapture };
}

/**
 * A capture the revision under the key `entry` of the outbox brought, at its rank among them: `pending` with its value until the server answers,
 * then `sent` (kept by the server) or `dropped` (refused, taken out of every revision of its operation in the outbox that cites it), its value given up.
 */
const storedCaptureSchema = z.discriminatedUnion('status', [
  z.strictObject({
    entry: z.int(),
    position: z.int().nonnegative(),
    version: captureVersionSchema,
    status: z.literal('pending'),
    value: z.custom<Uint8Array<ArrayBuffer>>((value) => value instanceof Uint8Array),
  }),
  z.strictObject({ entry: z.int(), position: z.int().nonnegative(), version: captureVersionSchema, status: z.enum(['sent', 'dropped']) }),
]);

export type QueuedCapture = z.infer<typeof storedCaptureSchema>;

/** Every capture of the revision under `entry`, whatever its rank. */
const capturesOfEntry = (entry: number) => IDBKeyRange.bound([entry, 0], [entry, Number.MAX_SAFE_INTEGER]);

/** Name of the database of a group: the SHA-256 of the link's token, which gives write access to the group and appears in no name the browser lists. */
async function groupDbName(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return `la-pince-group-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Deletes the database of a group: copy, who I am and outbox. The connections of every window close on their own (`blocking`), their later writes
 * failing; one that stays open longer than `blockedFor` (an app that does not close it) fails the deletion, which the browser still makes once it closes.
 */
export async function deleteGroupDb(token: string, blockedFor = 5_000): Promise<void> {
  const name = await groupDbName(token);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      deleteDB(name, {
        blocked() {
          timer = setTimeout(() => {
            reject(new Error('database still open'));
          }, blockedFor);
        },
      }).then(resolve, reject);
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `run` alone among the windows that send the outbox of the database `name`: the lock of its outbox, held by each pass of the sender. */
export const withOutboxLock = <T>(name: string, run: () => Promise<T>): Promise<T> => withLock(`${name}-outbox`, run);

/**
 * Runs `run` alone among the windows that queue an entry in the database `name` or decide the removal of its group: a short lock, unlike that of the
 * outbox, which a pass holds over the network, so that an entry is never kept waiting on a send.
 */
export const withEntryLock = <T>(name: string, run: () => Promise<T>): Promise<T> => withLock(`${name}-entries`, run);

/**
 * Opens the copy of the group of a link. One database per group, named after the SHA-256 of the link's token: the token itself, which gives write
 * access to the group, appears in no name that the browser lists.
 */
export async function openGroupDb(token: string): Promise<GroupDb> {
  const name = await groupDbName(token);
  // Each version closes the connections of an older app open in another window (`blocking`). Version 2, which changes no store: its stricter schemas
  // would drop from the shared outbox a revision carrying an emoji, amounts included. Version 3 adds `revisions`: an older app, which cannot read the revisions
  // this app queues (their recorded instant), would send its own past them, and could reverse the order of two revisions of one operation. Version 4
  // adds `captures`: an older app would send a revision before the captures it cites, or citing one the server refused. Version 5, which changes
  // no store: an older app, which cannot read the version an answer starts from, would send its own revisions of the expense past the answer.
  const db: IDBPDatabase<Schema> = await openDB<Schema>(name, 5, {
    upgrade(database, oldVersion) {
      if (oldVersion < 1) {
        database.createObjectStore('operations', { keyPath: 'id' });
        database.createObjectStore('meta');
        database.createObjectStore('outbox', { autoIncrement: true });
      }
      if (oldVersion < 3) {
        database.createObjectStore('revisions', { keyPath: 'revisionId' }).createIndex('seq', 'seq');
      }
      if (oldVersion < 4) {
        database.createObjectStore('captures', { keyPath: ['entry', 'position'] });
      }
    },
    // A newer version of the app, open in another window, waits for this connection to close before changing the schema.
    blocking() {
      db.close();
    },
  });

  /** The copy, and with `history` its revisions when they match it; a copy that no longer reads is dropped, its revisions with it. */
  async function loadStored(history: boolean): Promise<{ copy: GroupCopy; history: History | undefined } | undefined> {
    const transaction = db.transaction(['operations', 'revisions', 'meta'], 'readwrite');
    const meta = transaction.objectStore('meta');
    const operations = transaction.objectStore('operations');
    const revisions = transaction.objectStore('revisions');
    const [stored, records, revisionRecords] = await Promise.all([meta.get('read'), operations.getAll(), history ? revisions.getAll() : []]);
    const read = storedReadSchema.safeParse(stored);
    const changes = new Map<OperationId, Change>();
    for (const record of records) {
      const parsed = changeSchema.safeParse(record);
      if (parsed.success) {
        changes.set(parsed.data.id, parsed.data);
      }
    }
    if (read.success && changes.size === records.length) {
      await transaction.done;
      const current = read.data.format === FORMAT;
      // A copy of an older format is shown until a read from the start replaces it, which a cursor at 0 asks for: offline, the group stays on screen.
      const cursor = current ? read.data.cursor : cursorSchema.parse(0);
      const copy = { group: read.data.group, changes, cursor, readAt: read.data.readAt };
      // Revisions that no longer read leave the copy shown: the history is said incomplete, which makes the next read start from 0.
      const parsed = current && history ? z.array(changeSchema).safeParse(revisionRecords) : undefined;
      return { copy, history: parsed?.success === true ? historyOf(parsed.data, changes) : undefined };
    }
    // Dropped, so that the next save, finding no copy, writes a whole one instead of merging into records it cannot read.
    await Promise.all([meta.delete('read'), operations.clear(), revisions.clear()]);
    await transaction.done;
    return undefined;
  }

  return {
    name,

    loadCopy: async () => (await loadStored(false))?.copy,

    async loadFullCopy() {
      const stored = await loadStored(true);
      return stored === undefined ? undefined : withHistory(stored.copy, stored.history);
    },

    async saveRead({ group, since, changes, cursor, known, history, reset }) {
      const transaction = db.transaction(['operations', 'revisions', 'meta'], 'readwrite');
      const operations = transaction.objectStore('operations');
      const revisions = transaction.objectStore('revisions');
      const meta = transaction.objectStore('meta');
      try {
        const previous = storedReadSchema.safeParse(await meta.get('read'));
        let saved = cursor;
        let savedGroup = group;
        // A copy of an older format lacks fields or revisions: never merged into, replaced whole.
        const mergeable = !reset && previous.success && previous.data.format === FORMAT && previous.data.cursor >= since;
        // A revision another window saved past where this read started, which this read, checked by the server from the same point, did not bring
        // under the same seq, belongs to a history the server no longer has (database restored after that window read it).
        const read = new Map(changes.map((change) => [change.seq, change.revisionId]));
        const diverged =
          mergeable &&
          // An empty read has nothing to compare, and `bound` throws on equal ends with an open lower one.
          cursor > since &&
          (await revisions.index('seq').getAll(IDBKeyRange.bound(since, cursor, true))).some((stored) => read.get(stored.seq) !== stored.revisionId);
        const replaced = !mergeable || diverged;
        const written = [...history.values()].flat();
        if (replaced) {
          // No copy, one of an older format, one that misses changes before the read started (an earlier save failed), or one from a lost history: the window's whole copy
          // replaces it.
          await Promise.all([operations.clear(), revisions.clear()]);
          await putAll(operations, known.values());
          await putAll(revisions, written);
        } else {
          // The stored copy holds every change up to its cursor, at or past where the read started, and another window may have saved it further:
          // keep the most recent revision of each operation and the furthest cursor, so that the copy still holds every change up to its cursor.
          if (previous.data.cursor > cursor) {
            // Title and members go with the cursor kept: the other window read them later.
            saved = previous.data.cursor;
            savedGroup = previous.data.group;
          }
          for (const change of changes) {
            const current = await operations.get(change.id);
            if (current === undefined || current.seq < change.seq) {
              await operations.put(change);
            }
            // Under its revision id: one the other window saved already is written again, the same.
            await revisions.put(change);
          }
        }
        const readAt = Date.now();
        await meta.put({ format: FORMAT, group: savedGroup, cursor: saved, readAt } satisfies z.input<typeof storedReadSchema>, 'read');
        // A replace stored the window's copy as is, no other window writing within this transaction: read back only after a merge, which another
        // window may have moved further. Put in the order a read gives, so that the copy comes the same either way.
        const [all, allRevisions] = replaced
          ? [byKey(known.values(), (change) => change.id), byKey(written, (revision) => revision.revisionId)]
          : await Promise.all([operations.getAll(), revisions.getAll()]);
        await transaction.done;
        const copy = { group: savedGroup, changes: new Map(all.map((change) => [change.id, change])), cursor: saved, readAt };
        // The window's own, or read back from what this app or another window of it wrote, the base keeping out older ones: not checked again by the schemas.
        return withHistory(copy, historyOf(allRevisions, copy.changes));
      } catch (error) {
        // A request that throws (a value the browser cannot store) does not abort the transaction by itself: what was written before would stay.
        void transaction.done.catch(() => undefined);
        try {
          transaction.abort();
        } catch {
          // Already ended: it failed on its own (storage full at commit), nothing was written.
        }
        throw error;
      }
    },

    async loadCurrentMember() {
      const parsed = memberIdSchema.safeParse(await db.get('meta', 'currentMember'));
      return parsed.success ? parsed.data : undefined;
    },

    async saveCurrentMember(member) {
      await db.put('meta', member, 'currentMember');
    },

    async loadOutbox() {
      const transaction = db.transaction('outbox', 'readonly');
      const [keys, records] = await Promise.all([transaction.store.getAllKeys(), transaction.store.getAll()]);
      const queued: Queued[] = [];
      keys.forEach((key, index) => {
        // One this app cannot read is left in place: it may come from a newer app, open in another window, which sends it.
        const parsed = operationSchema.safeParse(records[index]);
        if (parsed.success) {
          queued.push({ key, operation: parsed.data });
        }
      });
      await transaction.done;
      return queued;
    },

    async addToOutbox(operation, captures = []) {
      const transaction = db.transaction(['outbox', 'captures'], 'readwrite');
      try {
        const key = await transaction.objectStore('outbox').add(operation);
        await putAll(
          transaction.objectStore('captures'),
          captures.map(({ version, value }, position) => ({ entry: key, position, version, status: 'pending' as const, value })),
        );
        await transaction.done;
        return key;
      } catch (error) {
        // Storage full while writing the captures: nothing of the revision stays.
        void transaction.done.catch(() => undefined);
        try {
          transaction.abort();
        } catch {
          // Already ended by its own failure.
        }
        throw error;
      }
    },

    async loadCaptures(key) {
      const records = await db.getAll('captures', capturesOfEntry(key));
      return records.flatMap((record) => {
        const parsed = storedCaptureSchema.safeParse(record);
        return parsed.success ? [parsed.data] : [];
      });
    },

    async settleCapture(key, position, kept) {
      const transaction = db.transaction(['outbox', 'captures'], 'readwrite');
      const captures = transaction.objectStore('captures');
      const parsed = storedCaptureSchema.safeParse(await captures.get([key, position]));
      if (parsed.success && parsed.data.status === 'pending') {
        const { entry, version } = parsed.data;
        await captures.put({ entry, position, version, status: kept ? 'sent' : 'dropped' });
        const outbox = transaction.objectStore('outbox');
        const owner = operationSchema.safeParse(await outbox.get(key));
        if (!kept && owner.success) {
          // A revision of the same operation queued after this one may cite the capture too (a change made before the send copies it): it leaves them
          // all. Another operation citing the same bytes keeps them, its capture being stored under its own operation.
          for (let cursor = await outbox.openCursor(); cursor !== null; cursor = await cursor.continue()) {
            const operation = operationSchema.safeParse(cursor.value);
            if (operation.success && operation.data.id === owner.data.id) {
              const without = withoutCapture(operation.data, version);
              if (without !== operation.data) {
                await cursor.update(without);
              }
            }
          }
        }
      }
      await transaction.done;
    },

    async countOutbox() {
      const operations = new Set<string>();
      let unread = 0;
      for (const record of await db.getAll('outbox')) {
        const parsed = operationSchema.safeParse(record);
        if (parsed.success) {
          operations.add(parsed.data.id);
        } else {
          unread += 1;
        }
      }
      return operations.size + unread;
    },

    async removeFromOutbox(keys) {
      const transaction = db.transaction(['outbox', 'captures'], 'readwrite');
      const outbox = transaction.objectStore('outbox');
      const captures = transaction.objectStore('captures');
      await Promise.all(keys.flatMap((key) => [outbox.delete(key), captures.delete(capturesOfEntry(key))]));
      await transaction.done;
    },
  };
}

/**
 * The revisions of each operation of `changes` by increasing seq, or nothing when they do not match it: an operation without its revisions, revisions
 * of an operation it lacks, or a last revision that is not its current one.
 */
function historyOf(revisions: readonly Change[], changes: ReadonlyMap<OperationId, Change>): History | undefined {
  const history = new Map<OperationId, Change[]>();
  for (const revision of revisions) {
    const kept = history.get(revision.id);
    if (kept === undefined) {
      history.set(revision.id, [revision]);
    } else {
      kept.push(revision);
    }
  }
  if (history.size !== changes.size) {
    return undefined;
  }
  for (const [id, kept] of history) {
    kept.sort((a, b) => a.seq - b.seq);
    if (kept.at(-1)?.revisionId !== changes.get(id)?.revisionId) {
      return undefined;
    }
  }
  return history;
}

/** Issues every put at once and waits for them together: awaiting each in turn costs a round trip per value, and the transaction runs them in order anyway. */
function putAll<V>(store: { put: (value: V) => Promise<unknown> }, values: Iterable<V>): Promise<unknown> {
  const puts: Promise<unknown>[] = [];
  try {
    for (const value of values) {
      puts.push(store.put(value));
    }
  } catch (error) {
    // A value the browser cannot store throws at once; the caller aborts the transaction, which fails the puts already issued with another error.
    for (const put of puts) {
      void put.catch(() => undefined);
    }
    throw error;
  }
  return Promise.all(puts);
}

/** In the order of their key, as a store reads back: strings compared by code unit, as IndexedDB does. */
function byKey<T>(values: Iterable<T>, key: (value: T) => string): T[] {
  return [...values].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** The current revision of each operation as its whole history, which stands for a history not read yet. */
export function currentOnly(changes: ReadonlyMap<OperationId, Change>): History {
  return new Map([...changes].map(([id, change]) => [id, [change]]));
}

function withHistory(copy: GroupCopy, history: History | undefined): FullCopy {
  return { ...copy, history: history ?? currentOnly(copy.changes), historyComplete: history !== undefined };
}

/**
 * Asks the browser to keep this site's storage under pressure, and Safari not to erase it after 7 days without a visit; nothing is shown either way.
 * Firefox may ask the person through its own prompt.
 */
export async function askPersistentStorage(): Promise<void> {
  // Missing from older browsers and from test environments, though the DOM types declare it.
  const storage = navigator.storage as StorageManager | undefined;
  if (storage === undefined || (await storage.persisted())) {
    return;
  }
  await storage.persist();
}
