import {
  centsSchema,
  type Change,
  changeSchema,
  type GroupEmoji,
  groupEmojiSchema,
  memberIdSchema,
  type Operation,
  operationIdSchema,
  operationSchema,
  type RevisionDiff,
  revisionIdSchema,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { operationHistory, operationVersion, restoration, restorationOf, shareBadges, zip } from './history.ts';

// Members of the mock-ups; Agathe is who I am.
const agathe = memberIdSchema.parse('agathe');
const basile = memberIdSchema.parse('basile');
const capucine = memberIdSchema.parse('capucine');
const dinner = operationIdSchema.parse('dinner');

let seq = 0;
/** A revision of the dinner as the server sends it back, its seq growing with each call. */
const change = (fields: Record<string, unknown>): Change => {
  seq += 1;
  return changeSchema.parse({ id: 'dinner', revisionId: `rev-${String(seq)}`, title: 'Dîner', date: '2026-11-21', seq, createdSeq: 1, ...fields });
};
const queued = (fields: Record<string, unknown>): Operation =>
  operationSchema.parse({ id: 'dinner', revisionId: `queued-${String(++seq)}`, title: 'Dîner', date: '2026-11-21', ...fields });

// The dinner of the mock-ups: Agathe 1,5 part, the others one, wine for Agathe and Capucine, then a separate amount for the three of them.
const wine = { label: 'Vin', amount: 2_400, members: ['agathe', 'capucine'] };
const dinnerEntry = (total: number, items: readonly object[]) => ({
  version: 2,
  kind: 'expense',
  payer: 'basile',
  total,
  lines: [
    { member: 'agathe', weightHundredths: 150 },
    { member: 'basile', weightHundredths: 100 },
    { member: 'capucine', weightHundredths: 100 },
  ],
  items,
});
const added = () => change({ author: 'basile', recordedAt: '2026-11-21T22:12:00Z', entry: dinnerEntry(8_401, [wine]) });
const moreItems = () =>
  change({
    author: 'capucine',
    recordedAt: '2026-11-22T09:05:00Z',
    entry: dinnerEntry(9_001, [wine, { amount: 600, members: ['agathe', 'basile', 'capucine'] }]),
  });
const retitled = () =>
  change({
    author: 'agathe',
    recordedAt: '2026-11-22T17:30:00Z',
    title: 'Dîner du samedi',
    entry: dinnerEntry(9_001, [wine, { amount: 600, members: ['agathe', 'basile', 'capucine'] }]),
  });

const never = (): never => {
  throw new Error('missing in the test');
};

const kindsOf = (diffs: readonly { readonly diff: RevisionDiff }[]) => diffs.map(({ diff }) => diff.kind);

describe('history of an operation', () => {
  it('gives the versions of the mock-up, the latest first, numbered, with author, time, fields and my share', () => {
    const history = operationHistory(dinner, [added(), moreItems(), retitled()], [], agathe, []);
    expect(history?.title).toBe('Dîner du samedi');
    expect(history?.total).toBe(9_001);
    expect(history?.kind).toBe('expense');
    expect(
      history?.entries.map(({ number, author, recordedAt, total, pending, diff }) => ({
        number,
        author,
        recordedAt,
        total,
        pending,
        fields: diff.changes.map((fieldChange) => fieldChange.field),
        myShare: diff.myShare,
      })),
    ).toStrictEqual([
      {
        number: 3,
        author: agathe,
        recordedAt: '2026-11-22T17:30:00Z',
        total: 9_001,
        pending: false,
        fields: ['title'],
        myShare: { before: 3_972, after: 3_972 },
      },
      {
        number: 2,
        author: capucine,
        recordedAt: '2026-11-22T09:05:00Z',
        total: 9_001,
        pending: false,
        fields: ['amount', 'split'],
        myShare: { before: 3_772, after: 3_972 },
      },
      {
        number: 1,
        author: basile,
        recordedAt: '2026-11-21T22:12:00Z',
        total: 8_401,
        pending: false,
        fields: [],
        myShare: { before: 0, after: 3_772 },
      },
    ]);
  });

  it('adds the versions of the outbox after the server’s, marked pending, once only when the server has one already', () => {
    const first = added();
    const sentAlready = queued({ author: 'agathe', title: 'Dîner du samedi', entry: dinnerEntry(8_401, [wine]) });
    const onServer = changeSchema.parse({ ...sentAlready, seq: ++seq, createdSeq: 1 });
    const waiting = queued({ author: 'agathe', title: 'Dîner du dimanche', entry: dinnerEntry(8_401, [wine]) });
    const other = { ...waiting, id: operationIdSchema.parse('other') };
    const history = operationHistory(dinner, [first, onServer], [sentAlready, other, waiting], agathe, []);
    expect(history?.entries.map(({ number, revisionId, pending }) => ({ number, revisionId, pending }))).toStrictEqual([
      { number: 3, revisionId: waiting.revisionId, pending: true },
      { number: 2, revisionId: onServer.revisionId, pending: false },
      { number: 1, revisionId: first.revisionId, pending: false },
    ]);
    expect(history?.title).toBe('Dîner du dimanche');
  });

  it('gives an operation entered on this phone and not sent yet from the outbox alone', () => {
    const history = operationHistory(dinner, undefined, [queued({ author: 'agathe', entry: dinnerEntry(8_401, [wine]) })], agathe, []);
    expect(history?.entries.map(({ number, pending, diff }) => ({ number, pending, kind: diff.kind }))).toStrictEqual([
      { number: 1, pending: true, kind: 'added' },
    ]);
  });

  it('counts a deletion as a version, the header keeping the title deleted and the amount of the last version with an entry', () => {
    const history = operationHistory(
      dinner,
      [added(), change({ author: 'basile', title: 'Dîner annulé', deleted: true }), retitled()],
      [],
      agathe,
      [],
    );
    expect(history?.entries.map(({ number }) => number)).toStrictEqual([3, 2, 1]);
    expect(kindsOf(history?.entries ?? [])).toStrictEqual(['undeleted', 'deleted', 'added']);
    expect(history?.entries[1]?.total).toBeUndefined();
    const deleted = operationHistory(dinner, [added(), change({ title: 'Dîner annulé', deleted: true })], [], agathe, []);
    expect(deleted?.title).toBe('Dîner annulé');
    expect(deleted?.total).toBe(8_401);
  });

  it('knows no operation without a version that has an entry', () => {
    expect(operationHistory(dinner, undefined, [], agathe, [])).toBeUndefined();
    expect(operationHistory(dinner, [change({ deleted: true })], [], agathe, [])).toBeUndefined();
  });

  it('compares the emoji as shown: an emoji of the group deleted since gives its replacement, or none', () => {
    const groupEmoji: GroupEmoji[] = [
      groupEmojiSchema.parse({ id: 'canard', name: 'canard', keywords: [], deleted: true, replacement: '🦆' }),
      groupEmojiSchema.parse({ id: 'vide', name: 'vide', keywords: [], deleted: true }),
      groupEmojiSchema.parse({ id: 'chef', name: 'chef', keywords: [], image: 'AAAAAAAAAAAAAAAAAAAAAA' }),
    ];
    const entry = dinnerEntry(8_401, [wine]);
    const versions = [
      change({ emoji: { group: 'canard' }, entry }),
      change({ emoji: '🦆', entry }),
      change({ emoji: { group: 'vide' }, entry }),
      change({ entry }),
      change({ emoji: { group: 'chef' }, entry }),
    ];
    const history = operationHistory(dinner, versions, [], agathe, groupEmoji);
    expect(history?.entries.map(({ diff }) => diff.changes)).toStrictEqual([
      [{ field: 'emoji', before: undefined, after: { group: 'chef' } }],
      [],
      [{ field: 'emoji', before: '🦆', after: undefined }],
      [],
      [],
    ]);
  });

  it('shows no change of emoji on a reimbursement, which always shows 🤝', () => {
    const reimbursement = { version: 1, kind: 'reimbursement', payer: 'basile', lines: [{ member: 'agathe', amount: 1_500 }] };
    const history = operationHistory(dinner, [change({ entry: reimbursement }), change({ emoji: '🤝', entry: reimbursement })], [], agathe, []);
    expect(history?.entries.map(({ diff }) => diff.changes)).toStrictEqual([[], []]);
  });

  it('gives each version its own kind, a deletion that of the version it deleted, one before any entry that of the last', () => {
    const reimbursement = { version: 1, kind: 'reimbursement', payer: 'basile', lines: [{ member: 'agathe', amount: 8_401 }] };
    const history = operationHistory(
      dinner,
      [change({ deleted: true }), added(), change({ deleted: true }), change({ entry: reimbursement })],
      [],
      agathe,
      [],
    );
    expect(history?.entries.map(({ kind }) => kind)).toStrictEqual(['reimbursement', 'expense', 'expense', 'reimbursement']);
    // A deletion before any entry has nothing to show on its own screen.
    expect(history?.entries.map(({ viewable }) => viewable)).toStrictEqual([true, true, true, false]);
    expect(history?.kind).toBe('reimbursement');
  });
});

describe('one version of an operation', () => {
  it('gives each version of the mock-up as it was, by its id, numbered as the history numbers it, with its author, time and neighbours', () => {
    const versions = [added(), moreItems(), retitled()];
    const [v1, v2, v3] = versions.map(({ revisionId }) => revisionId);
    const first = operationVersion(dinner, versions, [], v1 ?? '', []);
    expect(first).toMatchObject({ number: 1, count: 3, previous: undefined, next: v2, author: basile, recordedAt: '2026-11-21T22:12:00Z' });
    expect(first).toMatchObject({ deleted: false, restorable: true });
    expect(first?.operation).toMatchObject({ id: dinner, title: 'Dîner', date: '2026-11-21', kind: 'expense', edited: false, pending: false });
    expect(first?.operation.effect.total).toBe(8_401);
    // Its effect is the one the core computes, share by share.
    expect(first?.operation.effect.shares.find((share) => share.member === agathe)?.amount).toBe(3_772);
    const last = operationVersion(dinner, versions, [], v3 ?? '', []);
    expect(last).toMatchObject({ number: 3, count: 3, previous: v2, next: undefined, author: agathe, deleted: false, restorable: false });
    expect(last?.operation).toMatchObject({ title: 'Dîner du samedi', edited: true, createdSeq: 1 });
    expect(last?.operation.effect.total).toBe(9_001);
  });

  it('shows a deletion as what it deleted, with the author and time of the deletion, never restorable', () => {
    const versions = [added(), change({ author: 'capucine', recordedAt: '2026-11-29T17:40:00Z', deleted: true }), retitled()];
    const deletion = operationVersion(dinner, versions, [], versions[1]?.revisionId ?? '', []);
    expect(deletion).toMatchObject({ number: 2, count: 3, author: capucine, recordedAt: '2026-11-29T17:40:00Z', deleted: true, restorable: false });
    expect(deletion?.operation).toMatchObject({ title: 'Dîner', author: capucine, recordedAt: '2026-11-29T17:40:00Z' });
    expect(deletion?.operation.effect.total).toBe(8_401);
  });

  it('numbers the versions of the outbox after the server’s, pending, and an operation of the outbox alone', () => {
    const waiting = queued({ author: 'agathe', title: 'Dîner du dimanche', entry: dinnerEntry(8_401, [wine]) });
    const version = operationVersion(dinner, [added()], [waiting], waiting.revisionId, []);
    expect(version).toMatchObject({ number: 2, count: 2, author: agathe });
    expect(version?.operation).toMatchObject({ title: 'Dîner du dimanche', pending: true });
    const alone = operationVersion(dinner, undefined, [waiting], waiting.revisionId, []);
    expect(alone?.operation).toMatchObject({ pending: true, createdSeq: Number.MAX_SAFE_INTEGER });
  });

  it('keeps showing the version it names when a version of another phone arrives before one of the outbox is sent', () => {
    const first = added();
    const waiting = queued({ author: 'agathe', title: 'Dîner du dimanche', entry: dinnerEntry(8_401, [wine]) });
    expect(operationVersion(dinner, [first], [waiting], waiting.revisionId, [])).toMatchObject({ number: 2, count: 2 });
    // The other phone's version is read first: the one of the outbox becomes the third, and is still the one shown.
    const version = operationVersion(dinner, [first, moreItems()], [waiting], waiting.revisionId, []);
    expect(version).toMatchObject({ number: 3, count: 3, author: agathe });
    expect(version?.operation.title).toBe('Dîner du dimanche');
  });

  it('knows no version it does not have, nor one of an unknown operation or before any entry', () => {
    const versions = [added(), moreItems()];
    expect(operationVersion(dinner, versions, [], 'rev-unknown', [])).toBeUndefined();
    expect(operationVersion(dinner, undefined, [], versions[0]?.revisionId ?? '', [])).toBeUndefined();
    // A deletion before any entry has nothing to show: the next version is the first one shown, without a previous one.
    const lateEntry = [change({ deleted: true }), added()];
    expect(operationVersion(dinner, lateEntry, [], lateEntry[0]?.revisionId ?? '', [])).toBeUndefined();
    expect(operationVersion(dinner, lateEntry, [], lateEntry[1]?.revisionId ?? '', [])).toMatchObject({ number: 2, count: 2, previous: undefined });
  });
});

describe('restoring a version', () => {
  it('offers to restore every earlier version with an entry that differs from the current one', () => {
    const versions = [added(), moreItems(), retitled()];
    const history = operationHistory(dinner, versions, [], agathe, []);
    expect(history?.entries.map(({ number, restorable }) => ({ number, restorable }))).toStrictEqual([
      { number: 3, restorable: false },
      { number: 2, restorable: true },
      { number: 1, restorable: true },
    ]);
    // A version equal to the current one, whoever wrote it, would change nothing; a deletion is never restored here.
    const same = change({
      author: 'basile',
      title: 'Dîner du samedi',
      entry: dinnerEntry(9_001, [wine, { amount: 600, members: ['agathe', 'basile', 'capucine'] }]),
    });
    const withDeletion = [added(), change({ deleted: true }), retitled(), same];
    expect(operationHistory(dinner, withDeletion, [], agathe, [])?.entries.map(({ restorable }) => restorable)).toStrictEqual([
      false,
      false,
      false,
      true,
    ]);
    // An operation deleted is restored as such, not from one of its versions.
    const deleted = operationHistory(dinner, [added(), retitled(), change({ deleted: true })], [], agathe, []);
    expect(deleted?.entries.map(({ restorable }) => restorable)).toStrictEqual([false, false, false]);
  });

  it('compares the emoji as shown: an emoji of the group deleted for its replacement is the same emoji', () => {
    const groupEmoji: GroupEmoji[] = [groupEmojiSchema.parse({ id: 'canard', name: 'canard', keywords: [], deleted: true, replacement: '🦆' })];
    const entry = dinnerEntry(8_401, [wine]);
    const versions = [change({ emoji: { group: 'canard' }, entry }), change({ emoji: '🦆', entry })];
    expect(operationHistory(dinner, versions, [], agathe, groupEmoji)?.entries.map(({ restorable }) => restorable)).toStrictEqual([false, false]);
    expect(restoration(dinner, versions, [], versions[0]?.revisionId ?? never(), agathe, groupEmoji)).toBeUndefined();
  });

  it('says what restoring the first version of the mock-up changes to the current one, and my share', () => {
    const versions = [added(), moreItems(), retitled()];
    const first = versions[0] ?? never();
    const restored = restoration(dinner, versions, [], first.revisionId, agathe, []);
    expect(restored).toMatchObject({
      number: 1,
      author: basile,
      recordedAt: '2026-11-21T22:12:00Z',
      kind: 'expense',
      current: versions[2]?.revisionId,
    });
    expect(restored?.source).toBe(first);
    expect(restored?.diff.kind).toBe('changed');
    expect(restored?.diff.changes.map(({ field }) => field)).toStrictEqual(['title', 'amount', 'split']);
    expect(restored?.diff.myShare).toStrictEqual({ before: 3_972, after: 3_772 });
    expect(restored?.diff.changes.find((fieldChange) => fieldChange.field === 'split')).toMatchObject({
      members: [
        { member: agathe, before: 3_972, after: 3_772 },
        { member: basile, before: 1_915, after: 1_715 },
        { member: capucine, before: 3_114, after: 2_914 },
      ],
      addedItems: [],
      removedItems: [{ amount: 600, members: [agathe, basile, capucine] }],
    });
  });

  it('restores against the current version of the outbox, and knows no version it cannot restore', () => {
    const versions = [added(), moreItems()];
    const waiting = queued({ author: 'agathe', title: 'Dîner du dimanche', entry: dinnerEntry(9_001, [wine]) });
    expect(restoration(dinner, versions, [waiting], versions[1]?.revisionId ?? never(), agathe, [])?.current).toBe(waiting.revisionId);
    expect(restoration(dinner, versions, [], versions[1]?.revisionId ?? never(), agathe, [])).toBeUndefined();
    expect(restoration(dinner, versions, [], revisionIdSchema.parse('rev-unknown'), agathe, [])).toBeUndefined();
    const deletion = [added(), change({ deleted: true }), moreItems()];
    expect(restoration(dinner, deletion, [], deletion[1]?.revisionId ?? never(), agathe, [])).toBeUndefined();
  });

  it('writes a copy of the version restored, its emoji as written, by who I am, naming it', () => {
    const source = change({
      author: 'basile',
      recordedAt: '2026-11-21T22:12:00Z',
      emoji: { group: 'canard' },
      restoredFrom: 'rev-0',
      entry: dinnerEntry(8_401, [wine]),
    });
    if (!('entry' in source)) {
      throw new Error('a version with an entry');
    }
    const revisionId = revisionIdSchema.parse('rev-restoring');
    expect(restorationOf(source, { revisionId, author: agathe })).toStrictEqual({
      id: dinner,
      revisionId,
      title: 'Dîner',
      date: '2026-11-21',
      author: agathe,
      emoji: { group: 'canard' },
      restoredFrom: source.revisionId,
      entry: source.entry,
    });
    const withoutEmoji = { ...source, emoji: undefined };
    expect(restorationOf(withoutEmoji, { revisionId, author: agathe })).not.toHaveProperty('emoji');
  });

  it('numbers the version a restoration restores, none for a version the phone does not know', () => {
    const versions = [added(), moreItems()];
    const restoring = change({ author: 'agathe', restoredFrom: versions[0]?.revisionId, entry: dinnerEntry(8_401, [wine]) });
    const stranger = change({ author: 'agathe', restoredFrom: 'rev-elsewhere', entry: dinnerEntry(9_001, [wine]) });
    const history = operationHistory(dinner, [...versions, restoring, stranger], [], agathe, []);
    expect(history?.entries.map(({ restoredFrom }) => restoredFrom)).toStrictEqual([undefined, 1, undefined, undefined]);
  });
});

describe('pairs of two lists', () => {
  it('pairs the items at the same place, as many as the shorter list has', () => {
    expect(zip([1, 2, 3], ['a', 'b'])).toStrictEqual([
      [1, 'a'],
      [2, 'b'],
    ]);
    expect(zip([1], ['a', 'b'])).toStrictEqual([[1, 'a']]);
  });
});

describe('what a version did to who I am', () => {
  const shift = ([before, after]: readonly [number, number]) => ({ before: centsSchema.parse(before), after: centsSchema.parse(after) });
  const diff = (kind: RevisionDiff['kind'], myShare: [number, number], myPayment: [number, number] = [0, 0]): RevisionDiff => ({
    kind,
    changes: [],
    myShare: shift(myShare),
    myPayment: shift(myPayment),
  });

  it('says my share on an expense when it moved, without a before on the first version', () => {
    expect(shareBadges(diff('added', [0, 3_772]), 'expense')).toStrictEqual([{ kind: 'share', before: undefined, after: 3_772 }]);
    expect(shareBadges(diff('changed', [3_772, 3_972]), 'expense')).toStrictEqual([{ kind: 'share', before: 3_772, after: 3_972 }]);
    expect(shareBadges(diff('deleted', [3_972, 0]), 'expense')).toStrictEqual([{ kind: 'share', before: 3_972, after: 0 }]);
    expect(shareBadges(diff('changed', [3_972, 3_972], [0, 9_001]), 'expense')).toStrictEqual([]);
    expect(shareBadges(diff('added', [0, 0]), 'expense')).toStrictEqual([]);
  });

  it('says what I sent and what I received on a reimbursement, each when it moved', () => {
    expect(shareBadges(diff('changed', [0, 0], [2_000, 2_500]), 'reimbursement')).toStrictEqual([{ kind: 'sent', before: 2_000, after: 2_500 }]);
    expect(shareBadges(diff('added', [1_500, 1_500]), 'reimbursement')).toStrictEqual([]);
    expect(shareBadges(diff('changed', [0, 1_500], [1_500, 0]), 'reimbursement')).toStrictEqual([
      { kind: 'sent', before: 1_500, after: 0 },
      { kind: 'received', before: 0, after: 1_500 },
    ]);
  });
});
