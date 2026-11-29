import {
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
} from '@la-pince/core';
import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import { z } from 'zod';

/** The last complete read of a group: its title and members, the current revision of each operation, deleted ones included, and the cursor. */
export interface GroupCopy {
  readonly group: GroupResponse;
  readonly changes: ReadonlyMap<OperationId, Change>;
  readonly cursor: Cursor;
  /** When the read ended, in milliseconds since the epoch. */
  readonly readAt: number;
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
  /** Saves a complete read in one transaction, then gives the copy as stored, which another window of the same group may have moved further. */
  readonly saveRead: (read: CompleteRead) => Promise<GroupCopy>;
  readonly loadCurrentMember: () => Promise<MemberId | undefined>;
  readonly saveCurrentMember: (member: MemberId) => Promise<void>;
  /** The revisions of the outbox this app can read, in the order they were entered. */
  readonly loadOutbox: () => Promise<Queued[]>;
  /** Queues a revision after the others, and gives its key. */
  readonly addToOutbox: (operation: Operation) => Promise<number>;
  readonly removeFromOutbox: (keys: readonly number[]) => Promise<void>;
  /** Name of the database, which names the lock that lets one window at a time send the outbox. */
  readonly name: string;
}

// Format of the copy, raised when a change of the core makes an older copy miss what the server sent (2: the emoji of an operation, which an older
// app leaves out of the changes it saves). A copy without it is shown, then read again from the start.
const FORMAT = 2;

// `read`: the last complete read; `currentMember`: who I am in the group, as chosen on this phone.
const storedReadSchema = z.strictObject({
  format: z.literal(FORMAT).optional(),
  group: groupResponseSchema,
  cursor: cursorSchema,
  /** When the read ended, in milliseconds since the epoch. */
  readAt: z.int().nonnegative(),
});

interface Schema extends DBSchema {
  /** The server's copy: the current revision of each operation, by operation id. */
  operations: { key: OperationId; value: Change };
  meta: { key: 'read' | 'currentMember'; value: unknown };
  /** Revisions entered on this phone and not yet acknowledged by the server, by order of entry. */
  outbox: { key: number; value: Operation };
}

/**
 * Opens the copy of the group of a link. One database per group, named after the SHA-256 of the link's token: the token itself, which gives write
 * access to the group, appears in no name that the browser lists.
 */
export async function openGroupDb(token: string): Promise<GroupDb> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const name = `la-pince-group-${hex}`;
  // Version 2 changes no store: opening it closes the connections of an older app open in another window (`blocking`), whose stricter schemas would
  // drop from the shared outbox a revision carrying an emoji, amounts included.
  const db: IDBPDatabase<Schema> = await openDB<Schema>(name, 2, {
    upgrade(database, oldVersion) {
      if (oldVersion < 1) {
        database.createObjectStore('operations', { keyPath: 'id' });
        database.createObjectStore('meta');
        database.createObjectStore('outbox', { autoIncrement: true });
      }
    },
    // A newer version of the app, open in another window, waits for this connection to close before changing the schema.
    blocking() {
      db.close();
    },
  });

  return {
    name,

    async loadCopy() {
      const transaction = db.transaction(['operations', 'meta'], 'readwrite');
      const meta = transaction.objectStore('meta');
      const operations = transaction.objectStore('operations');
      const [stored, records] = await Promise.all([meta.get('read'), operations.getAll()]);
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
        // A copy of an older format is shown until a read from the start replaces it, which a cursor at 0 asks for: offline, the group stays on screen.
        const cursor = read.data.format === FORMAT ? read.data.cursor : cursorSchema.parse(0);
        return { group: read.data.group, changes, cursor, readAt: read.data.readAt };
      }
      // Dropped, so that the next save, finding no copy, writes a whole one instead of merging into records it cannot read.
      await Promise.all([meta.delete('read'), operations.clear()]);
      await transaction.done;
      return undefined;
    },

    async saveRead({ group, since, changes, cursor, known, reset }) {
      const transaction = db.transaction(['operations', 'meta'], 'readwrite');
      const operations = transaction.objectStore('operations');
      const meta = transaction.objectStore('meta');
      try {
        const previous = storedReadSchema.safeParse(await meta.get('read'));
        let saved = cursor;
        let savedGroup = group;
        // A copy of an older format lacks fields of its changes: never merged into, replaced whole.
        const mergeable = !reset && previous.success && previous.data.format === FORMAT && previous.data.cursor >= since;
        // A change another window saved past where this read started, which this read, checked by the server from the same point, brought older, as
        // another revision under the same seq, or not at all, belongs to a history the server no longer has (database restored after that window
        // read it).
        const fromLostHistory = (stored: Change) => {
          const read = known.get(stored.id);
          return read === undefined || read.seq < stored.seq || (read.seq === stored.seq && read.revisionId !== stored.revisionId);
        };
        const diverged =
          mergeable && (await operations.getAll()).some((stored) => stored.seq > since && stored.seq <= cursor && fromLostHistory(stored));
        if (!mergeable || diverged) {
          // No copy, one of an older format, one that misses changes before the read started (an earlier save failed), or one from a lost history: the window's whole copy
          // replaces it.
          await operations.clear();
          for (const change of known.values()) {
            await operations.put(change);
          }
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
          }
        }
        const readAt = Date.now();
        await meta.put({ format: FORMAT, group: savedGroup, cursor: saved, readAt } satisfies z.input<typeof storedReadSchema>, 'read');
        const all = await operations.getAll();
        await transaction.done;
        return { group: savedGroup, changes: new Map(all.map((change) => [change.id, change])), cursor: saved, readAt };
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

    async addToOutbox(operation) {
      return db.add('outbox', operation);
    },

    async removeFromOutbox(keys) {
      const transaction = db.transaction('outbox', 'readwrite');
      await Promise.all(keys.map((key) => transaction.store.delete(key)));
      await transaction.done;
    },
  };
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
