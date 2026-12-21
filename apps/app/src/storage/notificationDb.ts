import {
  type GroupId,
  groupIdSchema,
  groupTitleSchema,
  groupTokenSchema,
  type MemberId,
  memberIdSchema,
  type NotificationPreferences,
  notificationPreferencesSchema,
} from '@la-pince/core';
import { type DBSchema, openDB } from 'idb';
import { z } from 'zod';

const notifiedGroupSchema = z.strictObject({
  groupId: groupIdSchema,
  token: groupTokenSchema,
  title: groupTitleSchema,
  /** Address of this phone at its push service when it subscribed to the group. */
  endpoint: z.string(),
  /** The member the server sends this phone the notices of. */
  member: memberIdSchema,
  /** What this phone wants to be told of the group, as last chosen, sent or not yet; absent from an entry saved before the settings. */
  preferences: notificationPreferencesSchema.optional(),
});

const leavingGroupSchema = notifiedGroupSchema.pick({ groupId: true, token: true, endpoint: true });

/** A group this phone receives the notifications of, as the server last saved its subscription. */
export interface NotifiedGroup {
  readonly groupId: GroupId;
  readonly token: string;
  readonly title: string;
  readonly endpoint: string;
  readonly member: MemberId;
  readonly preferences?: NotificationPreferences | undefined;
}

/** A group removed from this phone whose subscription the server has not yet been told to stop. */
type LeavingGroup = Pick<NotifiedGroup, 'groupId' | 'token' | 'endpoint'>;

interface Schema extends DBSchema {
  groups: { key: string; value: unknown };
  leaving: { key: string; value: unknown };
}

/**
 * The groups this phone receives notifications from, by group id, which is all a push message names: the service worker reads it to title the
 * notification and open the group's link. One database for the whole phone, apart from the copies of the groups (`groupDb.ts`), since the service
 * worker knows no token. An entry that no longer matches its schema is skipped, as if the phone were not subscribed.
 */
export interface NotificationDb {
  readonly all: () => Promise<NotifiedGroup[]>;
  readonly get: (groupId: GroupId) => Promise<NotifiedGroup | undefined>;
  readonly put: (group: NotifiedGroup) => Promise<void>;
  readonly remove: (groupId: GroupId) => Promise<void>;
  /**
   * Moves a group out of those this phone receives notifications from, into those whose subscription is still to stop on the server, in one
   * transaction: the token stays on the phone there only, until the server answers.
   */
  readonly leave: (group: NotifiedGroup) => Promise<void>;
  /** The groups whose subscription is still to stop on the server. */
  readonly leaving: () => Promise<LeavingGroup[]>;
  /** The server stopped the subscription of a group left: forgotten. */
  readonly left: (groupId: GroupId) => Promise<void>;
}

export async function openNotificationDb(): Promise<NotificationDb> {
  // Version 2 adds `leaving`: the stops to send of the groups removed without network.
  const db = await openDB<Schema>('la-pince-notifications', 2, {
    upgrade(database, oldVersion) {
      if (oldVersion < 1) {
        database.createObjectStore('groups', { keyPath: 'groupId' });
      }
      if (oldVersion < 2) {
        database.createObjectStore('leaving', { keyPath: 'groupId' });
      }
    },
    blocking() {
      db.close();
    },
  });
  const read = (stored: unknown): NotifiedGroup | undefined => {
    const parsed = notifiedGroupSchema.safeParse(stored);
    return parsed.success ? parsed.data : undefined;
  };
  return {
    async all() {
      return (await db.getAll('groups')).flatMap((stored) => read(stored) ?? []);
    },
    async get(groupId) {
      return read(await db.get('groups', groupId));
    },
    async put(group) {
      await db.put('groups', group);
    },
    async remove(groupId) {
      await db.delete('groups', groupId);
    },
    async leave({ groupId, token, endpoint }) {
      const transaction = db.transaction(['groups', 'leaving'], 'readwrite');
      await Promise.all([
        transaction.objectStore('groups').delete(groupId),
        transaction.objectStore('leaving').put({ groupId, token, endpoint } satisfies LeavingGroup),
        transaction.done,
      ]);
    },
    async leaving() {
      return (await db.getAll('leaving')).flatMap((stored) => {
        const parsed = leavingGroupSchema.safeParse(stored);
        return parsed.success ? [parsed.data] : [];
      });
    },
    async left(groupId) {
      await db.delete('leaving', groupId);
    },
  };
}
