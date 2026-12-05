import { type Change, cursorSchema, groupIdSchema, type GroupResponse, groupResponseSchema, memberIdSchema, operationSchema } from '@la-pince/core';
import { openDB } from 'idb';
import { describe, expect, it, vi } from 'vitest';

import { SUMMARY_VERSION } from '../model/groupSummary.ts';
import { change } from '../testing/fake-server.ts';
import { openGroupDb } from './groupDb.ts';
import { migratePhoneGroups } from './migratePhoneGroups.ts';
import { openNotificationDb } from './notificationDb.ts';
import { listPhoneGroups, phoneGroupsKey, recordOpening } from './phoneGroups.ts';

const token = (name: string) => `${name}-token-${'x'.repeat(32)}`;
const corse = token('corse');
const ski = token('ski');
const coloc = token('coloc');
const legacyKey = 'la-pince:last-group';
const now = 1_765_000_000_000;
const sources = { openGroupDb, openNotificationDb, now: () => now };
const groupOf = (title: string): GroupResponse =>
  groupResponseSchema.parse({
    title,
    members: [
      { id: 'm1', name: 'Alice' },
      { id: 'm2', name: 'Bruno' },
    ],
  });
// Alice paid 30,00 €, 10,00 on her and 20,00 on Bruno.
const dinner = (): Change =>
  change({
    id: 'op-dinner',
    date: '2026-11-05',
    payer: 'm1',
    lines: [
      ['m1', 1_000],
      ['m2', 2_000],
    ],
  });

/** Keeps a copy of the group on this phone as an older app read it, with who I am, as an earlier visit would. */
async function keepCopy(groupToken: string, title: string, member?: string): Promise<void> {
  const db = await openGroupDb(groupToken);
  const changes = [dinner()];
  await db.saveRead({
    group: groupOf(title),
    since: cursorSchema.parse(0),
    changes,
    cursor: cursorSchema.parse(changes[0]?.seq),
    known: new Map(changes.map((current) => [current.id, current])),
    history: new Map(changes.map((current) => [current.id, [current]])),
    reset: false,
  });
  if (member !== undefined) {
    await db.saveCurrentMember(memberIdSchema.parse(member));
  }
}

async function subscribe(groupToken: string, id: string, title: string): Promise<void> {
  const db = await openNotificationDb();
  await db.put({
    groupId: groupIdSchema.parse(id),
    token: groupToken,
    title,
    endpoint: 'https://push.example/1',
    member: memberIdSchema.parse('m2'),
  });
}

const listed = () => listPhoneGroups().map((entry) => [entry.token, entry.title, entry.openedAt, entry.balance?.cents]);

describe('taking over the groups of an older app', () => {
  it('leaves out a group whose removal is not ended, its notifications still on the phone', async () => {
    await subscribe(ski, 'ski', 'Ski');
    await subscribe(coloc, 'coloc', 'Coloc');
    localStorage.setItem('la-pince:removals', JSON.stringify([{ token: ski, step: 'notifications' }]));
    await migratePhoneGroups(sources);
    expect(listed()).toStrictEqual([[coloc, 'Coloc', 0, undefined]]);
  });

  it('takes over the last group opened, summed up from its copy, then forgets the old key', async () => {
    await keepCopy(corse, 'Corse, juillet', 'm2');
    localStorage.setItem(legacyKey, corse);
    await migratePhoneGroups(sources);
    expect(listPhoneGroups()).toStrictEqual([
      { token: corse, archived: false, openedAt: now, title: 'Corse, juillet', balance: { member: 'm2', cents: -2_000 }, summary: SUMMARY_VERSION },
    ]);
    expect(localStorage.getItem(legacyKey)).toBeNull();
  });

  it('adds the groups this phone receives notifications from, once each, the last opened first and the others by title', async () => {
    await keepCopy(corse, 'Corse, juillet', 'm2');
    await keepCopy(ski, 'Ski à Morzine', 'm1');
    await keepCopy(coloc, 'Coloc des Lilas');
    localStorage.setItem(legacyKey, ski);
    await subscribe(ski, 'g-ski', 'Ski à Morzine');
    await subscribe(corse, 'g-corse', 'Corse, juillet');
    await subscribe(coloc, 'g-coloc', 'Coloc des Lilas');
    await migratePhoneGroups(sources);
    expect(listed()).toStrictEqual([
      [ski, 'Ski à Morzine', now, 2_000],
      [coloc, 'Coloc des Lilas', 0, undefined],
      [corse, 'Corse, juillet', 0, -2_000],
    ]);
  });

  it('keeps without a title the last group whose copy is gone and that sends no notifications, and takes the title of a subscribed one from its notifications', async () => {
    localStorage.setItem(legacyKey, corse);
    await subscribe(ski, 'g-ski', 'Ski à Morzine');
    await migratePhoneGroups(sources);
    expect(listPhoneGroups()).toStrictEqual([
      { token: corse, archived: false, openedAt: now },
      { token: ski, archived: false, openedAt: 0, title: 'Ski à Morzine' },
    ]);
  });

  it('sums up a copy of an older format, counting what waits to be sent', async () => {
    await keepCopy(corse, 'Corse, juillet', 'm2');
    const db = await openGroupDb(corse);
    await db.addToOutbox(
      operationSchema.parse({
        id: 'op-back',
        revisionId: 'r1',
        title: 'Remboursement',
        date: '2026-11-06',
        entry: { version: 1, kind: 'reimbursement', payer: 'm2', lines: [{ member: 'm1', amount: 500 }] },
      }),
    );
    const [database] = await indexedDB.databases();
    const raw = await openDB(database?.name ?? '');
    const stored = (await raw.get('meta', 'read')) as { format?: number };
    delete stored.format;
    await raw.put('meta', stored, 'read');
    raw.close();
    localStorage.setItem(legacyKey, corse);
    await migratePhoneGroups(sources);
    expect(listed()).toStrictEqual([[corse, 'Corse, juillet', now, -1_500]]);
  });

  it('skips a token that is not one, and writes an empty list for a phone without groups', async () => {
    localStorage.setItem(legacyKey, 'short');
    await migratePhoneGroups(sources);
    expect(JSON.parse(localStorage.getItem(phoneGroupsKey) ?? 'null')).toStrictEqual({ version: 1, groups: [] });
    expect(localStorage.getItem(legacyKey)).toBeNull();
  });

  it('does nothing when run again', async () => {
    await keepCopy(corse, 'Corse, juillet', 'm2');
    localStorage.setItem(legacyKey, corse);
    await migratePhoneGroups(sources);
    const written = localStorage.getItem(phoneGroupsKey);
    await subscribe(ski, 'g-ski', 'Ski à Morzine');
    await migratePhoneGroups({ ...sources, now: () => now + 1 });
    expect(localStorage.getItem(phoneGroupsKey)).toBe(written);
  });

  it('keeps an opening that came while it ran, and still takes over the old key once a group was opened first', async () => {
    await keepCopy(corse, 'Corse, juillet', 'm2');
    await keepCopy(ski, 'Ski à Morzine', 'm2');
    localStorage.setItem(legacyKey, corse);
    await subscribe(ski, 'g-ski', 'Ski à Morzine');
    const running = migratePhoneGroups(sources);
    recordOpening(ski, { title: 'Ski à Morzine, renamed' }, now + 5);
    await running;
    expect(listed()).toStrictEqual([
      [ski, 'Ski à Morzine, renamed', now + 5, undefined],
      [corse, 'Corse, juillet', now, -2_000],
    ]);
  });

  it('dates the last group taken over before any wait, so that a group opened meanwhile by a notification stays the last opened', async () => {
    await keepCopy(corse, 'Corse, juillet', 'm2');
    localStorage.setItem(legacyKey, corse);
    let clock = now;
    await migratePhoneGroups({
      ...sources,
      now: () => clock,
      openNotificationDb: async () => {
        recordOpening(ski, { title: 'Ski à Morzine' }, now + 5);
        clock = now + 10;
        return openNotificationDb();
      },
    });
    expect(listed().map(([entry]) => entry)).toStrictEqual([ski, corse]);
  });

  it('writes nothing, keeping the old key, when the notifications cannot be read, and takes over at the next start', async () => {
    await keepCopy(corse, 'Corse, juillet', 'm2');
    localStorage.setItem(legacyKey, corse);
    await subscribe(ski, 'g-ski', 'Ski à Morzine');
    await expect(
      migratePhoneGroups({ ...sources, openNotificationDb: () => Promise.reject(new DOMException('aborted', 'AbortError')) }),
    ).rejects.toThrow();
    expect(localStorage.getItem(phoneGroupsKey)).toBeNull();
    expect(localStorage.getItem(legacyKey)).toBe(corse);
    await migratePhoneGroups(sources);
    expect(listed().map(([entry]) => entry)).toStrictEqual([corse, ski]);
  });

  it('keeps the old key while the list cannot be stored, so that the next start takes it over again', async () => {
    localStorage.setItem(legacyKey, corse);
    const real = localStorage;
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => real.getItem(key),
      removeItem: (key: string) => {
        real.removeItem(key);
      },
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    try {
      await migratePhoneGroups(sources);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(localStorage.getItem(legacyKey)).toBe(corse);
    // The storage takes writes again: the next start takes the group over.
    await migratePhoneGroups(sources);
    expect(localStorage.getItem(legacyKey)).toBeNull();
    expect(listed()).toStrictEqual([[corse, undefined, now, undefined]]);
  });

  it('computes again from its copy a summary of another version, and leaves the others', async () => {
    await keepCopy(corse, 'Corse, juillet', 'm2');
    localStorage.setItem(
      phoneGroupsKey,
      JSON.stringify({
        version: 1,
        groups: [
          { token: corse, archived: true, openedAt: 3, title: 'Corse', balance: { member: 'm2', cents: 7 }, summary: SUMMARY_VERSION - 1 },
          { token: ski, archived: false, openedAt: 2, title: 'Ski', summary: SUMMARY_VERSION - 1 },
          { token: coloc, archived: false, openedAt: 1, title: 'Coloc', summary: SUMMARY_VERSION },
        ],
      }),
    );
    await migratePhoneGroups(sources);
    expect(listPhoneGroups()).toStrictEqual([
      { token: corse, archived: true, openedAt: 3, title: 'Corse, juillet', balance: { member: 'm2', cents: -2_000 }, summary: SUMMARY_VERSION },
      // No copy left: kept as it was, until the group is opened.
      { token: ski, archived: false, openedAt: 2, title: 'Ski', summary: SUMMARY_VERSION - 1 },
      { token: coloc, archived: false, openedAt: 1, title: 'Coloc', summary: SUMMARY_VERSION },
    ]);
  });
});
