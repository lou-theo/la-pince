import { groupIdSchema, memberIdSchema } from '@la-pince/core';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';

import { type NotifiedGroup, openNotificationDb } from './notificationDb.ts';

const entry = (id: string, endpoint = `https://fcm.googleapis.com/fcm/send/${id}`): NotifiedGroup => ({
  groupId: groupIdSchema.parse(id),
  token: `${id}-token-${'x'.repeat(32)}`,
  title: 'Week-end',
  endpoint,
  member: memberIdSchema.parse('m1'),
});

describe('openNotificationDb', () => {
  it('keeps the groups this phone is subscribed to by group id, across openings', async () => {
    const db = await openNotificationDb();
    await db.put(entry('a'));
    await db.put(entry('b'));
    await db.put({ ...entry('a'), member: memberIdSchema.parse('m2') });
    const again = await openNotificationDb();
    expect(await again.get(groupIdSchema.parse('a'))).toStrictEqual({ ...entry('a'), member: 'm2' });
    expect((await again.all()).map((group) => group.groupId)).toStrictEqual(['a', 'b']);
    await again.remove(groupIdSchema.parse('a'));
    expect(await again.get(groupIdSchema.parse('a'))).toBeUndefined();
    expect((await again.all()).map((group) => group.groupId)).toStrictEqual(['b']);
  });

  it('keeps the preferences of a group, and reads an entry saved before them without any', async () => {
    const db = await openNotificationDb();
    await db.put(entry('a'));
    await db.put({ ...entry('b'), preferences: { others: 'added', reminders: false } });
    expect(await db.all()).toStrictEqual([entry('a'), { ...entry('b'), preferences: { others: 'added', reminders: false } }]);
  });

  it('skips an entry that no longer matches its schema', async () => {
    const db = await openNotificationDb();
    await db.put(entry('a'));
    const raw = await openDB('la-pince-notifications', 2);
    await raw.put('groups', { groupId: 'old', token: 'short' });
    await raw.put('leaving', { groupId: 'old', token: 'short' });
    raw.close();
    expect(await db.get(groupIdSchema.parse('old'))).toBeUndefined();
    expect((await db.all()).map((group) => group.groupId)).toStrictEqual(['a']);
    expect(await db.leaving()).toStrictEqual([]);
  });

  it('moves a group left into the stops to send, out of what the service worker reads, until the server stopped it', async () => {
    const db = await openNotificationDb();
    await db.put(entry('a'));
    await db.put(entry('b'));
    await db.leave(entry('a'));
    expect(await db.get(groupIdSchema.parse('a'))).toBeUndefined();
    expect((await db.all()).map((group) => group.groupId)).toStrictEqual(['b']);
    const { groupId, token, endpoint } = entry('a');
    expect(await db.leaving()).toStrictEqual([{ groupId, token, endpoint }]);
    await db.left(groupIdSchema.parse('a'));
    expect(await db.leaving()).toStrictEqual([]);
  });

  it('keeps the groups of a base of version 1 when it passes to version 2', async () => {
    const old = await openDB('la-pince-notifications', 1, {
      upgrade(database) {
        database.createObjectStore('groups', { keyPath: 'groupId' });
      },
    });
    await old.put('groups', entry('a'));
    old.close();
    const db = await openNotificationDb();
    expect(await db.all()).toStrictEqual([entry('a')]);
    expect(await db.leaving()).toStrictEqual([]);
  });
});
