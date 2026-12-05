import { memberIdSchema, standardEmojiSchema } from '@la-pince/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type GroupSummary, SUMMARY_VERSION } from '../model/groupSummary.ts';
import {
  addTakenOver,
  forget,
  hasPhoneGroups,
  lastOpened,
  listPhoneGroups,
  nextGroup,
  type PhoneGroup,
  phoneGroupsKey,
  recordOpening,
  refreshSummary,
  setArchived,
  subscribePhoneGroups,
  updateSummary,
} from './phoneGroups.ts';

const token = (name: string) => `${name}-token-${'x'.repeat(32)}`;
const corse = token('corse');
const ski = token('ski');
const coloc = token('coloc');
const summary = (title: string, cents?: number): GroupSummary => ({
  title,
  ...(cents === undefined ? {} : { balance: { member: memberIdSchema.parse('m2'), cents } }),
});
const stored = () => JSON.parse(localStorage.getItem(phoneGroupsKey) ?? 'null') as unknown;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the list of the groups of this phone', () => {
  it('is empty and unwritten until a group is opened, then lists the last opened first, then by title', () => {
    expect(listPhoneGroups()).toStrictEqual([]);
    expect(hasPhoneGroups()).toBe(false);
    recordOpening(corse, summary('Corse, juillet', -1_200), 1_000);
    recordOpening(ski, { ...summary('Ski à Morzine'), icon: standardEmojiSchema.parse('🎿') }, 3_000);
    addTakenOver([
      { token: coloc, title: 'Coloc des Lilas', archived: false, openedAt: 0 },
      { token: token('apero'), title: 'Apéros', archived: false, openedAt: 0 },
    ]);
    expect(hasPhoneGroups()).toBe(true);
    expect(listPhoneGroups()).toStrictEqual([
      { token: ski, archived: false, openedAt: 3_000, title: 'Ski à Morzine', icon: '🎿', summary: SUMMARY_VERSION },
      { token: corse, archived: false, openedAt: 1_000, title: 'Corse, juillet', balance: { member: 'm2', cents: -1_200 }, summary: SUMMARY_VERSION },
      { token: token('apero'), title: 'Apéros', archived: false, openedAt: 0 },
      { token: coloc, title: 'Coloc des Lilas', archived: false, openedAt: 0 },
    ]);
    expect(stored()).toMatchObject({ version: 1, groups: [{ token: ski }, { token: corse }, { token: coloc }, { token: token('apero') }] });
  });

  it('gives the same array while nothing changed, as useSyncExternalStore needs', () => {
    recordOpening(corse, summary('Corse, juillet'), 1_000);
    const first = listPhoneGroups();
    expect(listPhoneGroups()).toBe(first);
    recordOpening(corse, summary('Corse, juillet'), 2_000);
    expect(listPhoneGroups()).not.toBe(first);
  });

  it('skips an entry that no longer matches its schema, a token twice, and reads broken JSON as empty', () => {
    localStorage.setItem(
      phoneGroupsKey,
      JSON.stringify({
        version: 1,
        groups: [
          { token: corse, archived: false, openedAt: 1 },
          { token: 'short', archived: false, openedAt: 2 },
          { token: ski, archived: 'yes', openedAt: 3 },
          { token: corse, archived: true, openedAt: 4 },
        ],
      }),
    );
    expect(listPhoneGroups()).toStrictEqual([{ token: corse, archived: false, openedAt: 1 }]);
    localStorage.setItem(phoneGroupsKey, '{not json');
    expect(listPhoneGroups()).toStrictEqual([]);
    localStorage.setItem(phoneGroupsKey, JSON.stringify({ groups: 'none' }));
    expect(listPhoneGroups()).toStrictEqual([]);
  });

  it('keeps a group archived when it is opened again, and its link marked dead until a read says otherwise', () => {
    recordOpening(corse, summary('Corse, juillet'), 1_000);
    setArchived(corse, true);
    updateSummary(corse, { notFound: true });
    recordOpening(corse, summary('Corse, juillet', 500), 2_000);
    expect(listPhoneGroups()).toStrictEqual([
      { token: corse, archived: true, openedAt: 2_000, notFound: true, title: 'Corse, juillet', balance: { member: 'm2', cents: 500 }, summary: 1 },
    ]);
    setArchived(corse, false);
    updateSummary(corse, { notFound: false });
    expect(listPhoneGroups()[0]).toStrictEqual({
      token: corse,
      archived: false,
      openedAt: 2_000,
      title: 'Corse, juillet',
      balance: { member: 'm2', cents: 500 },
      summary: 1,
    });
  });

  it('updates the summary of a group without moving it, and never brings back a group no longer in the list', () => {
    recordOpening(corse, summary('Corse, juillet', -1_200), 1_000);
    recordOpening(ski, summary('Ski'), 2_000);
    updateSummary(corse, { summary: { title: 'Corse', icon: standardEmojiSchema.parse('🏝️') } });
    expect(listPhoneGroups().map((entry) => [entry.token, entry.title, entry.icon, entry.balance])).toStrictEqual([
      [ski, 'Ski', undefined, undefined],
      [corse, 'Corse', '🏝️', undefined],
    ]);
    updateSummary(coloc, { summary: summary('Coloc'), notFound: true });
    setArchived(coloc, true);
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([ski, corse]);
  });

  it('forgets a group, an entry of it a newer app wrote included, and keeps the others, those it cannot read too', () => {
    recordOpening(corse, summary('Corse, juillet'), 1_000);
    recordOpening(ski, summary('Ski'), 2_000);
    const raw = stored() as { version: number; groups: unknown[] };
    const newer = { token: corse, archived: 'later', openedAt: 1 };
    const otherNewer = { token: coloc, archived: 'later', openedAt: 1 };
    localStorage.setItem(phoneGroupsKey, JSON.stringify({ ...raw, groups: [...raw.groups, newer, otherNewer, 'odd'] }));
    forget(corse);
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([ski]);
    expect(stored()).toMatchObject({ groups: [{ token: ski }, otherNewer, 'odd'] });
    expect((stored() as { groups: unknown[] }).groups).toHaveLength(3);
  });

  it('writes nothing, and wakes no one, when nothing changed', () => {
    const listener = vi.fn();
    const stop = subscribePhoneGroups(listener);
    recordOpening(corse, summary('Corse, juillet', 0), 1_000);
    expect(listener).toHaveBeenCalledTimes(1);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    updateSummary(corse, { summary: summary('Corse, juillet', 0), notFound: false });
    setArchived(corse, false);
    updateSummary(ski, { notFound: true });
    expect(setItem).not.toHaveBeenCalled();
    expect(listener).toHaveBeenCalledTimes(1);
    setItem.mockRestore();
    stop();
  });

  it('writes nothing before the list exists but for an opening or groups taken over, an empty list included', () => {
    updateSummary(corse, { notFound: true });
    setArchived(corse, true);
    expect(hasPhoneGroups()).toBe(false);
    addTakenOver([]);
    expect(stored()).toStrictEqual({ version: 1, groups: [] });
    expect(hasPhoneGroups()).toBe(true);
  });

  it('writes no entry its schema refuses', () => {
    recordOpening(corse, summary('Corse, juillet'), 1_000);
    recordOpening(ski, summary('x'.repeat(1_000)), 2_000);
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([corse]);
  });

  it('takes over only the groups the list lacks', () => {
    recordOpening(corse, summary('Corse, juillet', 300), 5_000);
    addTakenOver([
      { token: corse, title: 'Old title', archived: false, openedAt: 0 },
      { token: ski, archived: false, openedAt: 0 },
    ]);
    expect(listPhoneGroups().map((entry) => [entry.token, entry.title])).toStrictEqual([
      [corse, 'Corse, juillet'],
      [ski, undefined],
    ]);
  });

  it('computes a summary again only where an older version is kept', () => {
    localStorage.setItem(
      phoneGroupsKey,
      JSON.stringify({
        version: 1,
        groups: [
          { token: corse, archived: false, openedAt: 3, title: 'Corse', balance: { member: 'm2', cents: 1 }, summary: SUMMARY_VERSION - 1 },
          // Written by a newer app: kept.
          { token: token('apero'), archived: false, openedAt: 2, title: 'Apéros', summary: SUMMARY_VERSION + 1 },
          { token: ski, archived: false, openedAt: 1, title: 'Ski', summary: SUMMARY_VERSION },
          { token: coloc, archived: false, openedAt: 0, title: 'Coloc' },
        ],
      }),
    );
    for (const entry of [corse, token('apero'), ski, coloc]) {
      refreshSummary(entry, summary('Recomputed'));
    }
    expect(listPhoneGroups().map((entry) => [entry.title, entry.balance, entry.summary])).toStrictEqual([
      ['Recomputed', undefined, SUMMARY_VERSION],
      ['Apéros', undefined, SUMMARY_VERSION + 1],
      ['Ski', undefined, SUMMARY_VERSION],
      ['Coloc', undefined, undefined],
    ]);
  });

  it('tells a change made in another window, and stops telling once unsubscribed', () => {
    const listener = vi.fn();
    const stop = subscribePhoneGroups(listener);
    localStorage.setItem(phoneGroupsKey, JSON.stringify({ version: 1, groups: [{ token: ski, archived: false, openedAt: 1 }] }));
    window.dispatchEvent(new StorageEvent('storage', { key: phoneGroupsKey }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'la-pince:theme' }));
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([ski]);
    stop();
    window.dispatchEvent(new StorageEvent('storage', { key: phoneGroupsKey }));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('lives for the page where the browser refuses storage', () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });
    expect(hasPhoneGroups()).toBe(false);
    recordOpening(corse, summary('Corse, juillet'), 1_000);
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([corse]);
    expect(addTakenOver([{ token: ski, archived: false, openedAt: 0 }])).toBe(false);
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([corse, ski]);
  });

  it('keeps in place what a newer app wrote: an entry it cannot read, a list of another format', () => {
    const newer = { token: coloc, archived: false, openedAt: 5, icon: { sticker: 'chalet' } };
    localStorage.setItem(phoneGroupsKey, JSON.stringify({ version: 1, groups: [newer, { token: corse, archived: false, openedAt: 1 }] }));
    recordOpening(ski, summary('Ski'), 2_000);
    expect(stored()).toStrictEqual({
      version: 1,
      groups: [
        { token: ski, title: 'Ski', archived: false, openedAt: 2_000, summary: SUMMARY_VERSION },
        { token: corse, archived: false, openedAt: 1 },
        newer,
      ],
    });
    expect(listPhoneGroups().map((entry) => entry.token)).toStrictEqual([ski, corse]);

    // A field a newer app added stays, through an opening of its group and a change of another.
    localStorage.setItem(phoneGroupsKey, JSON.stringify({ version: 1, groups: [{ token: corse, archived: false, openedAt: 1, color: 'sand' }] }));
    recordOpening(corse, { ...summary('Corse'), icon: standardEmojiSchema.parse('🏝️') }, 2_000);
    setArchived(ski, true);
    updateSummary(corse, { summary: summary('Corse') });
    expect(stored()).toStrictEqual({
      version: 1,
      groups: [{ token: corse, archived: false, openedAt: 2_000, color: 'sand', title: 'Corse', summary: 1 }],
    });

    for (const later of [
      { version: 2, groups: [{ token: coloc }] },
      { version: 2, groups: { coloc: {} } },
    ]) {
      localStorage.setItem(phoneGroupsKey, JSON.stringify(later));
      expect(listPhoneGroups()).toStrictEqual([]);
      recordOpening(ski, summary('Ski'), 3_000);
      expect(addTakenOver([])).toBe(false);
      expect(stored()).toStrictEqual(later);
    }
  });
});

describe('the group to open', () => {
  const entry = (name: string, openedAt: number, archived = false): PhoneGroup => ({ token: token(name), archived, openedAt });

  it('opens the last one opened, archived or not, at /', () => {
    expect(lastOpened([entry('corse', 3, true), entry('ski', 2)])).toBe(token('corse'));
    expect(lastOpened([])).toBeUndefined();
  });

  it('after a removal, opens the last opened not archived, else the last opened archived, else none', () => {
    const groups = [entry('corse', 4), entry('ski', 3, true), entry('coloc', 2), entry('apero', 1, true)];
    expect(nextGroup(groups, token('corse'))).toBe(token('coloc'));
    expect(nextGroup(groups, token('coloc'))).toBe(token('corse'));
    expect(nextGroup([entry('corse', 4), entry('ski', 3, true), entry('apero', 1, true)], token('corse'))).toBe(token('ski'));
    expect(nextGroup([entry('corse', 4)], token('corse'))).toBeUndefined();
  });
});
