import { groupIdSchema, memberIdSchema, operationSchema } from '@la-pince/core';
import { openDB } from 'idb';
import { describe, expect, it, vi } from 'vitest';

import { CAPTURE_CACHE } from '../storage/captureCache.ts';
import { deleteGroupDb, openGroupDb } from '../storage/groupDb.ts';
import { GROUP_EMOJI_CACHE } from '../storage/groupEmojiCache.ts';
import { type NotifiedGroup, openNotificationDb } from '../storage/notificationDb.ts';
import { listPhoneGroups, recordOpening, setArchived, updateSummary } from '../storage/phoneGroups.ts';
import { PHOTO_CACHE } from '../storage/photoCache.ts';
import { pendingRemovals, removalsKey } from '../storage/removalJournal.ts';
import { json } from '../testing/fake-server.ts';
import { memoryCache } from '../testing/photo.ts';
import { createApiClient } from './client.ts';
import { leaveNotifications, saveSubscription } from './groupNotifications.ts';
import type { PushPlatform } from './push.ts';
import { checkRemoval, followRemovals, type RemovalSources, removeGroup, resumeRemovals, runRemovals, settleRemoval } from './removeGroup.ts';

const token = (name: string) => `${name}-token-${'x'.repeat(32)}`;
const corse = token('corse');
const ski = token('ski');
const coloc = token('coloc');
const expense = (id: string) =>
  operationSchema.parse({
    id,
    revisionId: `${id}-1`,
    title: 'Courses',
    date: '2026-11-05',
    entry: { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm1', amount: 500 }] },
  });
const journal = () => JSON.parse(localStorage.getItem(removalsKey) ?? '[]') as unknown;
const databases = async () => (await indexedDB.databases()).filter((database) => database.name?.startsWith('la-pince-group-') === true).length;

/** Opens two groups on the phone, the Corsican one last, with a copy of each. */
async function twoGroups() {
  for (const [at, group] of [ski, corse].entries()) {
    await (await openGroupDb(group)).saveCurrentMember(memberIdSchema.parse('m1'));
    recordOpening(group, { title: group === corse ? 'Corse' : 'Ski' }, at + 1);
  }
}

/** A browser holding a push subscription, which tells whether it was dropped. */
function browser() {
  const subscription = {
    unsubscribed: false,
    unsubscribe() {
      subscription.unsubscribed = true;
      return Promise.resolve(true);
    },
  };
  const platform: PushPlatform = {
    support: 'ready',
    permission: () => 'granted',
    requestPermission: () => Promise.resolve('granted'),
    getSubscription: () => Promise.resolve(subscription as unknown as PushSubscription),
    subscribe: () => Promise.reject(new Error('not here')),
  };
  return { platform, subscription };
}

const notified = (group: string, id: string): NotifiedGroup => ({
  groupId: groupIdSchema.parse(id),
  token: group,
  title: 'Groupe',
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  member: memberIdSchema.parse('m1'),
});

/** The phone's own sources, recorded step by step, with caches in memory and a fake browser; `fail` makes a step fail once. */
function phone(fail?: 'notifications' | 'database' | 'caches') {
  const done: string[] = [];
  const caches = new Map([
    [PHOTO_CACHE, memoryCache()],
    [CAPTURE_CACHE, memoryCache()],
    [GROUP_EMOJI_CACHE, memoryCache()],
    ['la-pince-emoji', memoryCache()],
  ]);
  const opened: string[] = [];
  let failing = fail;
  const once = (step: typeof fail) => {
    if (failing === step) {
      failing = undefined;
      throw new Error(`${String(step)} failed`);
    }
    done.push(String(step));
  };
  const { platform, subscription } = browser();
  const sources: RemovalSources = {
    openGroupDb,
    async deleteGroupDb(group) {
      once('database');
      await deleteGroupDb(group);
    },
    async leaveNotifications(group, given) {
      once('notifications');
      await leaveNotifications(group, given);
    },
    openCache(name) {
      if (done.at(-1) !== 'caches') {
        once('caches');
      }
      opened.push(name);
      return Promise.resolve(caches.get(name));
    },
    platform: () => platform,
  };
  return { sources, done, caches, opened, subscription };
}

describe('removing a group from the phone', () => {
  it('is refused while entries wait in its outbox, one this app cannot read included, and changes nothing', async () => {
    await twoGroups();
    const db = await openGroupDb(corse);
    await db.addToOutbox(expense('a'));
    await db.addToOutbox(expense('b'));
    const { sources } = phone();
    expect(await removeGroup(corse, {}, sources)).toStrictEqual({ removed: false, pending: 2, notFound: false });
    await db.removeFromOutbox((await db.loadOutbox()).map((entry) => entry.key));
    const raw = await openDB(db.name);
    await raw.add('outbox', { ...expense('c'), mood: 'a field of a newer app' });
    raw.close();
    expect(await checkRemoval(corse, 0, sources)).toStrictEqual({ pending: 1, notFound: false });
    expect(await removeGroup(corse, {}, sources)).toStrictEqual({ removed: false, pending: 1, notFound: false });
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([corse, ski]);
    expect(journal()).toStrictEqual([]);
  });

  it('counts the entries the screen shows, for an outbox kept in memory only', async () => {
    await twoGroups();
    const { sources } = phone();
    expect(await removeGroup(corse, { shown: 1 }, { ...sources, openGroupDb: () => Promise.reject(new Error('storage refused')) })).toStrictEqual({
      removed: false,
      pending: 1,
      notFound: false,
    });
  });

  it('removes a group whose link no longer works over the entries it was told it loses, no more', async () => {
    await twoGroups();
    updateSummary(corse, { notFound: true });
    const db = await openGroupDb(corse);
    await db.addToOutbox(expense('a'));
    await db.addToOutbox(expense('b'));
    const { sources } = phone();
    expect(await checkRemoval(corse, 0, sources)).toStrictEqual({ pending: 2, notFound: true });
    expect(await removeGroup(corse, {}, sources)).toStrictEqual({ removed: false, pending: 2, notFound: true });
    expect(await removeGroup(corse, { lose: 1 }, sources)).toStrictEqual({ removed: false, pending: 2, notFound: true });
    expect(await removeGroup(corse, { lose: 2 }, sources)).toStrictEqual({ removed: true, next: ski });
    await resumeRemovals(sources);
    expect(await databases()).toBe(1);
  });

  it('forgets the group at once, then its notifications, its database and its answers kept, in that order, and names the next group', async () => {
    await twoGroups();
    localStorage.setItem('la-pince:last-group', corse);
    const db = await notificationsOf([corse, 'corse'], [ski, 'ski']);
    const { sources, done, caches, opened, subscription } = phone();
    const photo = (group: string) => `https://la-pince.example/api/groups/${group}/members/m1/photos/v1`;
    const capture = (group: string) => `https://la-pince.example/api/groups/${group}/operations/o1/captures/AAAAAAAAAAAAAAAAAAAAAA`;
    for (const group of [corse, ski]) {
      await caches.get(PHOTO_CACHE)?.put(photo(group), new Response('photo'));
      await caches.get(GROUP_EMOJI_CACHE)?.put(`https://la-pince.example/api/groups/${group}/emoji/e1/images/v1`, new Response('image'));
      await caches.get(CAPTURE_CACHE)?.put(capture(group), new Response('capture'));
      await caches.get(CAPTURE_CACHE)?.put(`${capture(group)}/reading`, new Response('{}'));
    }
    await caches.get('la-pince-emoji')?.put('https://la-pince.example/emoji/catalog.json', new Response('{}'));

    expect(await removeGroup(corse, {}, sources)).toStrictEqual({ removed: true, next: ski });
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([ski]);
    expect(localStorage.getItem('la-pince:last-group')).toBeNull();
    expect(journal()).toStrictEqual([{ token: corse, step: 'notifications' }]);
    expect(pendingRemovals()).toStrictEqual([corse]);
    expect(done).toStrictEqual([]);

    await resumeRemovals(sources);
    expect(done).toStrictEqual(['notifications', 'database', 'caches']);
    expect(journal()).toStrictEqual([]);
    expect((await db.all()).map((group) => group.groupId)).toStrictEqual(['ski']);
    expect((await db.leaving()).map((group) => group.token)).toStrictEqual([corse]);
    // Another group still receives notifications: the browser keeps its subscription.
    expect(subscription.unsubscribed).toBe(false);
    expect(await databases()).toBe(1);
    expect(await (await openGroupDb(ski)).loadCurrentMember()).toBe('m1');
    expect(opened).toStrictEqual([PHOTO_CACHE, CAPTURE_CACHE, GROUP_EMOJI_CACHE]);
    expect(caches.get(CAPTURE_CACHE)?.urls()).toStrictEqual([capture(ski), `${capture(ski)}/reading`]);
    expect(caches.get(PHOTO_CACHE)?.urls()).toStrictEqual([photo(ski)]);
    expect(caches.get(GROUP_EMOJI_CACHE)?.urls()).toStrictEqual([`https://la-pince.example/api/groups/${ski}/emoji/e1/images/v1`]);
    expect(caches.get('la-pince-emoji')?.urls()).toHaveLength(1);
  });

  it('drops the subscription of the browser with the last group subscribed, and leaves the browser alone for a group never subscribed', async () => {
    await twoGroups();
    await notificationsOf([corse, 'corse']);
    const first = phone();
    await removeGroup(ski, {}, first.sources);
    await resumeRemovals(first.sources);
    expect(first.subscription.unsubscribed).toBe(false);
    const second = phone();
    expect(await removeGroup(corse, {}, second.sources)).toStrictEqual({ removed: true, next: undefined });
    await resumeRemovals(second.sources);
    expect(second.subscription.unsubscribed).toBe(true);
    expect(await databases()).toBe(0);
  });

  it('opens the group not archived last opened next, else the archived one', async () => {
    await twoGroups();
    recordOpening(coloc, { title: 'Coloc' }, 0);
    setArchived(ski, true);
    const { sources } = phone();
    expect(await removeGroup(corse, {}, sources)).toStrictEqual({ removed: true, next: coloc });
    expect(await removeGroup(coloc, {}, sources)).toStrictEqual({ removed: true, next: ski });
  });

  it.each(['notifications', 'database', 'caches'] as const)('ends at the next start a removal stopped at its step %s', async (step) => {
    await twoGroups();
    await notificationsOf([corse, 'corse']);
    const stopped = phone(step);
    await removeGroup(corse, {}, stopped.sources);
    await resumeRemovals(stopped.sources);
    expect(journal()).toStrictEqual([{ token: corse, step }]);
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([ski]);

    const next = phone();
    await resumeRemovals(next.sources);
    expect(next.done).toStrictEqual(['notifications', 'database', 'caches'].slice(['notifications', 'database', 'caches'].indexOf(step)));
    expect(journal()).toStrictEqual([]);
    expect(await databases()).toBe(1);
    expect((await (await openNotificationDb()).leaving()).map((group) => group.token)).toStrictEqual([corse]);
  });

  it('ends the removal of a link opened again before its copy opens, which then starts empty', async () => {
    await twoGroups();
    await (await openGroupDb(corse)).addToOutbox(expense('a'));
    updateSummary(corse, { notFound: true });
    const stopped = phone('database');
    await removeGroup(corse, { lose: 1 }, stopped.sources);
    await resumeRemovals(stopped.sources);
    expect(journal()).toStrictEqual([{ token: corse, step: 'database' }]);

    await settleRemoval(corse, phone().sources);
    expect(journal()).toStrictEqual([]);
    const reopened = await openGroupDb(corse);
    expect(await reopened.loadCurrentMember()).toBeUndefined();
    expect(await reopened.countOutbox()).toBe(0);
  });

  it('leaves alone a group back in the list, opened again by a window that did not wait for the removal', async () => {
    await twoGroups();
    const stopped = phone('notifications');
    await removeGroup(corse, {}, stopped.sources);
    await resumeRemovals(stopped.sources);
    recordOpening(corse, { title: 'Corse' }, 10);
    const next = phone();
    await resumeRemovals(next.sources);
    expect(next.done).toStrictEqual([]);
    expect(journal()).toStrictEqual([]);
    expect(await (await openGroupDb(corse)).loadCurrentMember()).toBe('m1');
  });

  it('decides under the locks of the outbox and of the entries, so that an entry queued by another window meanwhile is counted', async () => {
    await twoGroups();
    const lock = fakeLocks();
    Object.defineProperty(navigator, 'locks', { value: lock, configurable: true });
    try {
      const db = await openGroupDb(corse);
      let release: () => void = () => undefined;
      // Another window queuing an entry holds the lock of the entries.
      const queuing = lock.request(`${db.name}-entries`, async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        await db.addToOutbox(expense('a'));
      });
      const removal = removeGroup(corse, {}, phone().sources);
      await expect.poll(() => lock.names).toContain(`${db.name}-outbox`);
      release();
      await queuing;
      expect(await removal).toStrictEqual({ removed: false, pending: 1, notFound: false });
      expect(lock.names).toStrictEqual([`${db.name}-entries`, `${db.name}-outbox`, `${db.name}-entries`]);
    } finally {
      Reflect.deleteProperty(navigator, 'locks');
    }
  });

  it('runs one removal at a time, every window included, so that a removal resumed twice deletes the database once', async () => {
    await twoGroups();
    const lock = fakeLocks();
    Object.defineProperty(navigator, 'locks', { value: lock, configurable: true });
    try {
      const { sources, done } = phone();
      await removeGroup(corse, {}, sources);
      await Promise.all([resumeRemovals(sources), settleRemoval(corse, sources), resumeRemovals(sources)]);
      expect(done).toStrictEqual(['notifications', 'database', 'caches']);
      expect(lock.names.filter((name) => name === 'la-pince-removals')).toHaveLength(3);
    } finally {
      Reflect.deleteProperty(navigator, 'locks');
    }
  });

  it('keeps the journal for the page where the browser refuses to write it, and ends the removal all the same', async () => {
    await twoGroups();
    const stored = localStorage;
    // Storage full: reads still work, the write of the journal does not.
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.getItem(key),
      removeItem: (key: string) => {
        stored.removeItem(key);
      },
      setItem: (key: string, value: string) => {
        if (key === removalsKey) {
          throw new DOMException('full', 'QuotaExceededError');
        }
        stored.setItem(key, value);
      },
    });
    const { sources, done } = phone();
    try {
      await removeGroup(corse, {}, sources);
      expect(localStorage.getItem(removalsKey)).toBeNull();
      expect(pendingRemovals()).toStrictEqual([corse]);
      await resumeRemovals(sources);
      expect(done).toStrictEqual(['notifications', 'database', 'caches']);
      expect(pendingRemovals()).toStrictEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
    // Back to storage once it accepts the journal.
    await removeGroup(ski, {}, sources);
    expect(journal()).toStrictEqual([{ token: ski, step: 'notifications' }]);
  });

  it('skips an entry of the journal it cannot read, and reads a broken journal as empty', () => {
    localStorage.setItem(
      removalsKey,
      JSON.stringify([
        { token: corse, step: 'later' },
        { token: 'short', step: 'database' },
      ]),
    );
    expect(pendingRemovals()).toStrictEqual([]);
    localStorage.setItem(removalsKey, '{not json');
    expect(pendingRemovals()).toStrictEqual([]);
    localStorage.setItem(removalsKey, '{}');
    expect(pendingRemovals()).toStrictEqual([]);
  });
});

/** Subscribes the phone to the notifications of groups, by token and group id. */
async function notificationsOf(...groups: (readonly [string, string])[]) {
  const db = await openNotificationDb();
  for (const [group, id] of groups) {
    await db.put(notified(group, id));
  }
  return db;
}

/** Locks shared by the windows, granted in the order asked, which records the names asked. */
function fakeLocks() {
  const tails = new Map<string, Promise<unknown>>();
  const names: string[] = [];
  return {
    names,
    request<T>(name: string, callback: () => Promise<T>): Promise<T> {
      names.push(name);
      const run = (tails.get(name) ?? Promise.resolve()).then(callback);
      tails.set(
        name,
        run.catch(() => undefined),
      );
      return run;
    },
  };
}

describe('the stop of the notifications of a group removed', () => {
  /** A server that answers each stop by the next status given, a network failure for `null`. */
  function server(...answers: (number | null)[]) {
    const stops: string[] = [];
    const client = createApiClient((url, init) => {
      stops.push(`${init?.method ?? 'GET'} ${url}`);
      const status = answers.shift();
      if (status === null) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return Promise.resolve(status === 404 ? json({ error: 'group_not_found' }, 404) : new Response(null, { status: status ?? 204 }));
    });
    return { client, stops };
  }

  it('is sent once the group left, and kept to send again until the server answers, a group it no longer has counting as stopped', async () => {
    await twoGroups();
    await notificationsOf([corse, 'corse'], [ski, 'ski']);
    const { sources } = phone();
    await removeGroup(corse, {}, sources);
    const offline = server(null);
    await runRemovals(offline.client, sources);
    expect(offline.stops).toStrictEqual([`DELETE /api/groups/${corse}/subscription`]);
    expect((await (await openNotificationDb()).leaving()).map((group) => group.token)).toStrictEqual([corse]);

    const failing = server(500);
    await runRemovals(failing.client, sources);
    expect((await (await openNotificationDb()).leaving()).map((group) => group.token)).toStrictEqual([corse]);

    const gone = server(404);
    await runRemovals(gone.client, sources);
    expect(gone.stops).toHaveLength(1);
    expect(await (await openNotificationDb()).leaving()).toStrictEqual([]);
  });

  it('follows a subscription in flight when the group is removed, so that the server is told to stop it', async () => {
    await twoGroups();
    let answer: (response: Response) => void = () => undefined;
    const methods: string[] = [];
    const client = createApiClient((_url, init) => {
      methods.push(init?.method ?? 'GET');
      return init?.method === 'PUT'
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : Promise.resolve(new Response(null, { status: 204 }));
    });
    const keys = { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) };
    const subscription = { toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/corse', keys }) } as unknown as PushSubscription;
    const saving = saveSubscription(client, { token: corse, title: 'Corse', member: memberIdSchema.parse('m1') }, subscription);
    await expect.poll(() => methods).toStrictEqual(['PUT']);
    const { sources } = phone();
    await removeGroup(corse, {}, sources);
    const removing = runRemovals(client, sources);
    answer(json({ groupId: 'corse' }));
    expect(await saving).toStrictEqual({ ok: true, value: 'saved' });
    await removing;
    expect(methods).toStrictEqual(['PUT', 'DELETE']);
    const db = await openNotificationDb();
    expect(await db.all()).toStrictEqual([]);
    expect(await db.leaving()).toStrictEqual([]);
  });

  it('is tried again when the network comes back and when the app comes back to the foreground, until stopped', async () => {
    await twoGroups();
    await notificationsOf([corse, 'corse']);
    const { sources } = phone();
    await removeGroup(corse, {}, sources);
    const { client, stops } = server(null, null, 204);
    const stop = followRemovals(client, sources);
    await expect.poll(() => stops.length).toBe(1);
    window.dispatchEvent(new Event('online'));
    await expect.poll(() => stops.length).toBe(2);
    document.dispatchEvent(new Event('visibilitychange'));
    await expect.poll(async () => (await (await openNotificationDb()).leaving()).length).toBe(0);
    expect(stops).toHaveLength(3);
    stop();
    window.dispatchEvent(new Event('online'));
    expect(stops).toHaveLength(3);
  });
});
