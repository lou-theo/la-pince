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
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { operationHistory, operationVersion, shareBadges, zip } from './history.ts';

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
  it('gives each version of the mock-up as it was, numbered as the history numbers it, with its author and time', () => {
    const versions = [added(), moreItems(), retitled()];
    const first = operationVersion(dinner, versions, [], 1);
    expect(first).toMatchObject({ number: 1, count: 3, first: 1, author: basile, recordedAt: '2026-11-21T22:12:00Z', deleted: false });
    expect(first?.operation).toMatchObject({ id: dinner, title: 'Dîner', date: '2026-11-21', kind: 'expense', edited: false, pending: false });
    expect(first?.operation.effect.total).toBe(8_401);
    // Its effect is the one the core computes, share by share.
    expect(first?.operation.effect.shares.find((share) => share.member === agathe)?.amount).toBe(3_772);
    const last = operationVersion(dinner, versions, [], 3);
    expect(last).toMatchObject({ number: 3, count: 3, author: agathe, deleted: false });
    expect(last?.operation).toMatchObject({ title: 'Dîner du samedi', edited: true, createdSeq: 1 });
    expect(last?.operation.effect.total).toBe(9_001);
  });

  it('shows a deletion as what it deleted, with the author and time of the deletion', () => {
    const versions = [added(), change({ author: 'capucine', recordedAt: '2026-11-29T17:40:00Z', deleted: true }), retitled()];
    const deletion = operationVersion(dinner, versions, [], 2);
    expect(deletion).toMatchObject({ number: 2, count: 3, author: capucine, recordedAt: '2026-11-29T17:40:00Z', deleted: true });
    expect(deletion?.operation).toMatchObject({ title: 'Dîner', author: capucine, recordedAt: '2026-11-29T17:40:00Z' });
    expect(deletion?.operation.effect.total).toBe(8_401);
  });

  it('numbers the versions of the outbox after the server’s, pending, and an operation of the outbox alone', () => {
    const waiting = queued({ author: 'agathe', title: 'Dîner du dimanche', entry: dinnerEntry(8_401, [wine]) });
    const version = operationVersion(dinner, [added()], [waiting], 2);
    expect(version).toMatchObject({ number: 2, count: 2, author: agathe });
    expect(version?.operation).toMatchObject({ title: 'Dîner du dimanche', pending: true });
    const alone = operationVersion(dinner, undefined, [waiting], 1);
    expect(alone?.operation).toMatchObject({ pending: true, createdSeq: Number.MAX_SAFE_INTEGER });
  });

  it('knows no version out of range, nor one of an unknown operation or before any entry', () => {
    const versions = [added(), moreItems()];
    expect(operationVersion(dinner, versions, [], 0)).toBeUndefined();
    expect(operationVersion(dinner, versions, [], 3)).toBeUndefined();
    expect(operationVersion(dinner, versions, [], 1.5)).toBeUndefined();
    expect(operationVersion(dinner, undefined, [], 1)).toBeUndefined();
    // A deletion before any entry has nothing to show: the next version is the first one shown.
    const lateEntry = [change({ deleted: true }), added()];
    expect(operationVersion(dinner, lateEntry, [], 1)).toBeUndefined();
    expect(operationVersion(dinner, lateEntry, [], 2)).toMatchObject({ number: 2, count: 2, first: 2 });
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
