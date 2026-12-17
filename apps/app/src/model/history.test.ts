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

import { testTaggedGroup } from '../testing/group.ts';
import { isToComplete, type OperationView, type ShownOperation } from './group.ts';
import {
  deletedOperation,
  deletedOperations,
  deletionsIn,
  operationHistory,
  operationVersion,
  restoration,
  restorationOf,
  shareBadges,
  undoOf,
  zip,
} from './history.ts';

// Members of the mock-ups; Agathe is who I am.
const agathe = memberIdSchema.parse('agathe');
const basile = memberIdSchema.parse('basile');
const capucine = memberIdSchema.parse('capucine');
const dinner = operationIdSchema.parse('dinner');

/** An operation read from the history that a test expects to count. */
const counted = (operation: ShownOperation | undefined): OperationView => {
  if (operation === undefined || isToComplete(operation)) {
    throw new Error('an operation that counts');
  }
  return operation;
};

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

describe('history of an expense with a discount', () => {
  it('says the amount entered, before the discount, in its header and on each version, as its diff compares it', () => {
    const code = { label: 'Code promo', amount: -1_500, members: ['agathe', 'basile', 'capucine'] };
    const versions = [added(), change({ author: 'agathe', recordedAt: '2026-11-23T10:00:00Z', entry: dinnerEntry(8_401, [wine, code]) })];
    const history = operationHistory(dinner, versions, [], agathe, []);
    expect(history?.total).toBe(8_401);
    expect(history?.entries.map(({ total }) => total)).toStrictEqual([8_401, 8_401]);
    // The discount alone changes the split, never the amount.
    expect(history?.entries[0]?.diff.changes.map(({ field }) => field)).toStrictEqual(['split']);
    const first = versions[0] ?? never();
    expect(restoration(dinner, versions, [], first.revisionId, agathe, [])?.total).toBe(8_401);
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
    expect(counted(first?.operation).effect.total).toBe(8_401);
    // Its effect is the one the core computes, share by share.
    expect(counted(first?.operation).effect.shares.find((share) => share.member === agathe)?.amount).toBe(3_772);
    const last = operationVersion(dinner, versions, [], v3 ?? '', []);
    expect(last).toMatchObject({ number: 3, count: 3, previous: v2, next: undefined, author: agathe, deleted: false, restorable: false });
    expect(last?.operation).toMatchObject({ title: 'Dîner du samedi', edited: true, createdSeq: 1 });
    expect(counted(last?.operation).effect.total).toBe(9_001);
  });

  it('shows a deletion as what it deleted, with the author and time of the deletion, never restorable', () => {
    const versions = [added(), change({ author: 'capucine', recordedAt: '2026-11-29T17:40:00Z', deleted: true }), retitled()];
    const deletion = operationVersion(dinner, versions, [], versions[1]?.revisionId ?? '', []);
    expect(deletion).toMatchObject({ number: 2, count: 3, author: capucine, recordedAt: '2026-11-29T17:40:00Z', deleted: true, restorable: false });
    expect(deletion?.operation).toMatchObject({ title: 'Dîner', author: capucine, recordedAt: '2026-11-29T17:40:00Z' });
    expect(counted(deletion?.operation).effect.total).toBe(8_401);
  });

  it('numbers the versions of the outbox after the server’s, pending, and an operation of the outbox alone', () => {
    const waiting = queued({ author: 'agathe', title: 'Dîner du dimanche', entry: dinnerEntry(8_401, [wine]) });
    const version = operationVersion(dinner, [added()], [waiting], waiting.revisionId, []);
    expect(version).toMatchObject({ number: 2, count: 2, author: agathe });
    expect(version?.operation).toMatchObject({ title: 'Dîner du dimanche', pending: true });
    const alone = operationVersion(dinner, undefined, [waiting], waiting.revisionId, []);
    expect(alone?.operation).toMatchObject({ pending: true, createdSeq: Number.MAX_SAFE_INTEGER - 1 });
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

describe('an expense to complete', () => {
  const entered = (fields: object) => ({ version: 3, kind: 'expense', payer: 'basile', total: 6_000, participants: ['agathe', 'basile'], ...fields });
  const bar = (lines: Record<string, number>, fields: object = {}) =>
    change({
      author: 'basile',
      title: 'Bar',
      entry: entered({ lines: Object.entries(lines).map(([member, amount]) => ({ member, amount })), ...fields }),
    });
  const shared = () =>
    change({
      title: 'Bar',
      entry: { version: 1, kind: 'expense', payer: 'basile', total: 6_000, lines: ['agathe', 'basile'].map((member) => ({ member, weight: 1 })) },
    });
  const gone = () => change({ title: 'Bar', author: 'basile', deleted: true });

  it('has its versions in the history, each to open, the arrows leading from one to the next', () => {
    const [opened, complete, reopened] = [bar({ agathe: 1_000 }), bar({ agathe: 1_000, basile: 5_000 }), bar({ agathe: 2_000 })];
    const versions = [opened, complete, reopened];
    const history = operationHistory(dinner, versions, [], agathe, []);
    expect(history?.entries).toMatchObject([
      { total: 6_000, viewable: true, entered: { weights: undefined }, diff: { completion: 'reopened', myShare: { before: 1_000, after: 0 } } },
      { total: 6_000, viewable: true, entered: { weights: undefined }, diff: { completion: 'completed', myShare: { before: 0, after: 1_000 } } },
      { total: 6_000, viewable: true, diff: { kind: 'added', myShare: { before: 0, after: 0 } } },
    ]);
    expect(history?.entries.at(-1)).not.toHaveProperty('entered');
    expect(operationVersion(dinner, versions, [], opened.revisionId, [])).toMatchObject({
      number: 1,
      next: complete.revisionId,
      restorable: true,
      operation: { completion: { left: 5_000 }, paid: { total: 6_000 } },
    });
    expect(operationVersion(dinner, versions, [], complete.revisionId, [])).toMatchObject({
      count: 3,
      previous: opened.revisionId,
      next: reopened.revisionId,
      operation: { entry: { version: 2 } },
    });
  });

  it('says the sharing by weights that comes or goes, which no amount tells', () => {
    const { entries = [] } = operationHistory(dinner, [bar({}), shared(), bar({})], [], agathe, []) ?? {};
    expect(entries.map((entry) => entry.entered)).toStrictEqual([{ weights: 'removed' }, { weights: 'added' }, undefined]);
  });

  it('says who may complete it when a mark of common costs alone changed that', () => {
    const delivery = (marked: object) => bar({ basile: 5_000 }, { items: [{ id: 'i1', amount: 400, members: ['agathe', 'basile'], ...marked }] });
    const [plain, marked] = [delivery({}), delivery({ common: true })];
    // With 6,00 left to give, everyone is waited for; once marked, Agathe alone, who has nothing but the delivery.
    const versions = [plain, marked];
    expect(operationHistory(dinner, versions, [], agathe, [])?.entries[0]).toMatchObject({ diff: { changes: [] }, waitedFor: true });
    expect(restoration(dinner, versions, [], plain.revisionId, agathe, [])).toMatchObject({
      diff: { changes: [] },
      waitedFor: true,
      toComplete: true,
    });
    // A title changed with it already says that something changed.
    const renamed = [plain, { ...marked, title: 'Bar du port' }];
    expect(operationHistory(dinner, renamed, [], agathe, [])?.entries[0]).not.toHaveProperty('waitedFor');
  });

  it('restores over a version that counts, and the other way round, saying which', () => {
    const [opened, complete] = [bar({ agathe: 1_000 }), bar({ agathe: 1_000, basile: 5_000 })];
    expect(restoration(dinner, [opened, complete], [], opened.revisionId, agathe, [])).toMatchObject({
      toComplete: true,
      diff: { kind: 'changed', completion: 'reopened', myShare: { before: 1_000, after: 0 } },
    });
    expect(restoration(dinner, [complete, opened], [], complete.revisionId, agathe, [])).toMatchObject({
      toComplete: false,
      diff: { completion: 'completed', myShare: { before: 0, after: 1_000 } },
    });
  });

  it('deleted, comes back as it was, or complete again as an earlier version left it', () => {
    const [complete, opened] = [bar({ agathe: 1_000, basile: 5_000 }), bar({ agathe: 1_000 })];
    const versions = [complete, opened, gone()];
    expect(deletedOperation(dinner, versions, [], [])).toMatchObject({ deleted: true, operation: { completion: { left: 5_000 } } });
    const last = restoration(dinner, versions, [], opened.revisionId, agathe, []);
    expect(last).toMatchObject({ latest: true, toComplete: true, diff: { kind: 'undeleted', changes: [] } });
    expect(last?.diff).not.toHaveProperty('completion');
    expect(restoration(dinner, versions, [], complete.revisionId, agathe, [])).toMatchObject({
      latest: false,
      toComplete: false,
      diff: { kind: 'undeleted', completion: 'completed', myShare: { before: 0, after: 1_000 } },
    });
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
    // A version equal to the current one, whoever wrote it, would change nothing; a deletion is never restored.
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
    // Every version with an entry of an operation deleted brings it back, the last one before the deletion included.
    const deleted = operationHistory(dinner, [added(), retitled(), change({ deleted: true })], [], agathe, []);
    expect(deleted?.entries.map(({ restorable }) => restorable)).toStrictEqual([false, true, true]);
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

  it('writes a copy of the version restored, its emoji as written and its captures, by who I am, naming it', () => {
    const source = change({
      author: 'basile',
      recordedAt: '2026-11-21T22:12:00Z',
      emoji: { group: 'canard' },
      restoredFrom: 'rev-0',
      captures: [{ version: 'c'.repeat(22) }],
      // Copied as written, a tag the group no longer has included, as the emoji are.
      tags: { category: 't-groceries', gone: 't-x' },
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
      captures: [{ version: 'c'.repeat(22) }],
      tags: { category: 't-groceries', gone: 't-x' },
      entry: source.entry,
    });
    const without = { ...source, emoji: undefined, captures: undefined, tags: undefined };
    expect(restorationOf(without, { revisionId, author: agathe })).not.toHaveProperty('emoji');
    expect(restorationOf(without, { revisionId, author: agathe })).not.toHaveProperty('captures');
    expect(restorationOf(without, { revisionId, author: agathe })).not.toHaveProperty('tags');
  });

  it('numbers the version a restoration restores, none for a version the phone does not know', () => {
    const versions = [added(), moreItems()];
    const restoring = change({ author: 'agathe', restoredFrom: versions[0]?.revisionId, entry: dinnerEntry(8_401, [wine]) });
    const stranger = change({ author: 'agathe', restoredFrom: 'rev-elsewhere', entry: dinnerEntry(9_001, [wine]) });
    const history = operationHistory(dinner, [...versions, restoring, stranger], [], agathe, []);
    expect(history?.entries.map(({ restoredFrom }) => restoredFrom)).toStrictEqual([undefined, 1, undefined, undefined]);
  });
});

describe('a deleted operation', () => {
  // The pizzas of the mock-ups: added by Agathe, modified by Basile (38,50 €, drinks apart for Basile and Capucine), deleted by Basile.
  const pizzasEntry = (total: number, items: readonly object[]) => ({
    version: 2,
    kind: 'expense',
    payer: 'basile',
    total,
    lines: [
      { member: 'agathe', amount: 1_200 },
      { member: 'basile', amount: total - 2_700 },
      { member: 'capucine', amount: 900 },
    ],
    items,
  });
  const drinks = { label: 'Boissons', amount: 600, members: ['basile', 'capucine'] };
  const pizzas = () => [
    change({ title: 'Pizzas', date: '2026-11-28', author: 'agathe', recordedAt: '2026-11-28T19:00:00Z', entry: pizzasEntry(3_550, [drinks]) }),
    change({ title: 'Pizzas', date: '2026-11-28', author: 'basile', recordedAt: '2026-11-28T20:15:00Z', entry: pizzasEntry(3_850, [drinks]) }),
    change({ title: 'Pizzas', date: '2026-11-28', author: 'basile', recordedAt: '2026-11-29T17:40:00Z', deleted: true }),
  ];

  it('shows as its last version before the deletion left it, with the author and time of the deletion', () => {
    const versions = pizzas();
    const [, kept, deletion] = versions;
    const shown = deletedOperation(dinner, versions, [], []);
    expect(shown).toMatchObject({
      number: 3,
      count: 3,
      deleted: true,
      author: basile,
      recordedAt: '2026-11-29T17:40:00Z',
      revisionId: deletion?.revisionId,
      content: kept?.revisionId,
      restorable: false,
    });
    expect(shown?.operation).toMatchObject({ title: 'Pizzas', date: '2026-11-28', kind: 'expense', pending: false });
    expect(counted(shown?.operation).effect.total).toBe(3_850);
    expect(counted(shown?.operation).effect.shares.find((share) => share.member === agathe)?.amount).toBe(1_200);
  });

  it('waits in the outbox when its deletion does, and is none for an operation alive, unknown, or whose versions are not read', () => {
    const [first, second] = pizzas();
    const deleting = queued({ title: 'Pizzas', date: '2026-11-28', author: 'agathe', deleted: true });
    expect(deletedOperation(dinner, [first ?? never(), second ?? never()], [deleting], [])?.operation.pending).toBe(true);
    expect(deletedOperation(dinner, [first ?? never(), second ?? never()], [], [])).toBeUndefined();
    expect(deletedOperation(dinner, undefined, [], [])).toBeUndefined();
    // Before its versions are read, the phone holds the deletion alone.
    expect(deletedOperation(dinner, [change({ deleted: true })], [], [])).toBeUndefined();
  });

  it('brings back its last version before the deletion, without fields, my share from 0, saying who deleted it', () => {
    const versions = pizzas();
    const [, kept, deletion] = versions;
    const back = restoration(dinner, versions, [], kept?.revisionId ?? never(), agathe, []);
    expect(back).toMatchObject({
      number: 2,
      author: basile,
      kind: 'expense',
      total: 3_850,
      deletion: { author: basile },
      latest: true,
      current: deletion?.revisionId,
    });
    expect(back?.source).toBe(kept);
    expect(back?.diff).toStrictEqual({ kind: 'undeleted', changes: [], myShare: { before: 0, after: 1_200 }, myPayment: { before: 0, after: 0 } });
  });

  it('restores an older version too, its fields against the last version before the deletion', () => {
    const versions = pizzas();
    const [first] = versions;
    const older = restoration(dinner, versions, [], first?.revisionId ?? never(), agathe, []);
    expect(older).toMatchObject({ number: 1, author: agathe, total: 3_550, deletion: { author: basile }, latest: false });
    expect(older?.diff.kind).toBe('undeleted');
    expect(older?.diff.changes.map(({ field }) => field)).toStrictEqual(['amount', 'split']);
    expect(older?.diff.myShare).toStrictEqual({ before: 0, after: 1_200 });
    // A live operation has no deletion to undo.
    const alive = restoration(dinner, versions.slice(0, 2), [], first?.revisionId ?? never(), agathe, []);
    expect(alive).toMatchObject({ deletion: undefined, latest: false });
  });
});

describe('deleted operations of the list', () => {
  const history = (revisions: readonly Change[]) => new Map([[dinner, revisions]]);

  it('lists one a member deleted, as its last version before the deletion left it, with who deleted it and when', () => {
    const deletion = change({ author: 'capucine', recordedAt: '2026-11-29T17:40:00Z', deleted: true });
    const [line, ...others] = deletedOperations(history([added(), retitled(), deletion]), [], []);
    expect(others).toStrictEqual([]);
    expect(line?.deletion).toStrictEqual({ author: capucine, recordedAt: '2026-11-29T17:40:00Z' });
    expect(line?.operation).toMatchObject({ id: dinner, title: 'Dîner du samedi', date: '2026-11-21', createdSeq: 1, effect: { total: 9_001 } });
  });

  it('lists one deleted on this phone and not sent yet, and none the import deleted, alive, or whose versions are not read yet', () => {
    const versions = [added(), moreItems()];
    const mine = deletedOperations(history(versions), [queued({ author: 'agathe', deleted: true })], []);
    expect(mine.map(({ deletion, operation }) => [deletion.author, operation.pending, counted(operation).effect.total])).toStrictEqual([
      [agathe, true, 9_001],
    ]);
    expect(deletedOperations(history([...versions, change({ deleted: true })]), [], [])).toStrictEqual([]);
    expect(deletedOperations(history(versions), [], [])).toStrictEqual([]);
    // Before the phone reads every version, it knows the deletion alone.
    expect(deletedOperations(history([change({ author: 'basile', deleted: true })]), [], [])).toStrictEqual([]);
    // Restored after its deletion, it is alive again.
    expect(deletedOperations(history([added(), change({ author: 'basile', deleted: true }), retitled()]), [], [])).toStrictEqual([]);
  });

  it('lists one added and deleted on this phone, both still in the outbox', () => {
    const lines = deletedOperations(
      new Map(),
      [queued({ author: 'agathe', entry: dinnerEntry(8_401, [wine]) }), queued({ author: 'agathe', deleted: true })],
      [],
    );
    expect(lines.map(({ operation }) => operation.id)).toStrictEqual([dinner]);
    // Ordered as `overlay` orders a live operation of the outbox: after every operation of the server, then by its first revision in the outbox.
    expect(lines[0]?.operation.createdSeq).toBe(Number.MAX_SAFE_INTEGER - 2);
  });
});

describe('tags of a version', () => {
  it('reads the tags of a version, of a deleted operation and of the deleted ones of the list against those of the group, none without them', () => {
    const tagged = change({ author: 'basile', tags: { category: 't-groceries', place: 't-gone' }, entry: dinnerEntry(8_401, [wine]) });
    const deletion = change({ author: 'capucine', deleted: true });
    const versions = [tagged, deletion];
    expect(operationVersion(dinner, versions, [], tagged.revisionId, [], testTaggedGroup)?.operation.tags).toStrictEqual({ category: 't-groceries' });
    expect(operationVersion(dinner, versions, [], tagged.revisionId, [])?.operation.tags).toStrictEqual({});
    expect(deletedOperation(dinner, versions, [], [], testTaggedGroup)?.operation.tags).toStrictEqual({ category: 't-groceries' });
    const [line] = deletedOperations(new Map([[dinner, versions]]), [], [], testTaggedGroup);
    expect(line?.operation.tags).toStrictEqual({ category: 't-groceries' });
  });

  const tagged = (tags: Record<string, string> | undefined) =>
    change({ author: 'basile', ...(tags === undefined ? {} : { tags }), entry: dinnerEntry(8_401, [wine]) });

  it('tells and restores a change of the tags the group has, compared as it has them', () => {
    const versions = [tagged({ category: 't-groceries' }), tagged({ category: 't-groceries', place: 't-mountain' })];
    const history = operationHistory(dinner, versions, [], agathe, [], testTaggedGroup);
    expect(history?.entries[0]?.diff.changes).toStrictEqual([
      { field: 'tags', before: { category: 't-groceries' }, after: { category: 't-groceries', place: 't-mountain' } },
    ]);
    expect(history?.entries.map(({ restorable }) => restorable)).toStrictEqual([false, true]);
    const restored = restoration(dinner, versions, [], versions[0]?.revisionId ?? never(), agathe, [], testTaggedGroup);
    expect(restored?.diff.changes).toStrictEqual([
      { field: 'tags', before: { category: 't-groceries', place: 't-mountain' }, after: { category: 't-groceries' } },
    ]);
    // Without the group's tags, none is known: nothing to tell nor to restore.
    expect(operationHistory(dinner, versions, [], agathe, [])?.entries[0]?.diff.changes).toStrictEqual([]);
    expect(restoration(dinner, versions, [], versions[0]?.revisionId ?? never(), agathe, [])).toBeUndefined();
  });

  it('tells no change, and restores nothing, when only tags or types the group no longer has changed', () => {
    // A tag deleted since, a type deleted since, and a known tag filed under another type: each counts for nothing.
    const versions = [
      tagged({ category: 't-groceries' }),
      tagged({ category: 't-groceries', place: 't-gone' }),
      tagged({ category: 't-groceries', gone: 't-mountain' }),
      tagged({ category: 't-groceries', place: 't-restaurant' }),
    ];
    const history = operationHistory(dinner, versions, [], agathe, [], testTaggedGroup);
    expect(history?.entries.map(({ diff }) => diff.changes)).toStrictEqual([[], [], [], []]);
    expect(history?.entries.map(({ restorable }) => restorable)).toStrictEqual([false, false, false, false]);
    expect(restoration(dinner, versions, [], versions[0]?.revisionId ?? never(), agathe, [], testTaggedGroup)).toBeUndefined();
    // No tag known on either side: no field and an empty object are the same.
    expect(
      operationHistory(dinner, [tagged(undefined), tagged({ gone: 't-x' })], [], agathe, [], testTaggedGroup)?.entries[0]?.diff.changes,
    ).toStrictEqual([]);
  });

  it('undoes a restoration of tags by the tags the group has', () => {
    const versions = [tagged({ category: 't-groceries' }), tagged({ category: 't-restaurant' })];
    const [first, second] = versions;
    const source = first ?? never();
    if (!('entry' in source)) {
      throw new Error('a version with an entry');
    }
    const restoring = restorationOf(source, { revisionId: revisionIdSchema.parse('rev-restoring'), author: agathe });
    const band = { restored: restoring.revisionId, previous: second?.revisionId ?? never() };
    const undo = undoOf(dinner, versions, [restoring], band, agathe, [], testTaggedGroup);
    expect(undo?.kind === 'restore' ? undo.target.diff.changes : undefined).toStrictEqual([
      { field: 'tags', before: { category: 't-groceries' }, after: { category: 't-restaurant' } },
    ]);
    // Without the group's tags, undoing would change nothing that shows.
    expect(undoOf(dinner, versions, [restoring], band, agathe, [])).toBeUndefined();
  });
});

describe('undoing a restoration', () => {
  const restoringOf = (source: Change) => {
    if (!('entry' in source)) {
      throw new Error('a version with an entry');
    }
    return queued({ author: 'agathe', title: source.title, entry: source.entry, restoredFrom: source.revisionId });
  };

  it('restores the version the restoration followed while it is the current version and follows it', () => {
    const versions = [added(), moreItems()];
    const [first, second] = versions;
    const restoring = restoringOf(first ?? never());
    const undo = undoOf(dinner, versions, [restoring], { restored: restoring.revisionId, previous: second?.revisionId ?? never() }, agathe, []);
    expect(undo?.kind).toBe('restore');
    expect(undo?.kind === 'restore' ? undo.target.source : undefined).toBe(second);
  });

  it('deletes again an operation the restoration brought back', () => {
    const versions = [added(), change({ author: 'basile', deleted: true })];
    const [first, deletion] = versions;
    const restoring = restoringOf(first ?? never());
    const undo = undoOf(dinner, versions, [restoring], { restored: restoring.revisionId, previous: deletion?.revisionId ?? never() }, agathe, []);
    expect(undo).toStrictEqual({ kind: 'delete', operation: restoring });
  });

  it('offers nothing once another version came after the restoration or before it, nor when undoing would change nothing', () => {
    const versions = [added(), moreItems()];
    const [first, second] = versions;
    const restoring = restoringOf(first ?? never());
    const band = { restored: restoring.revisionId, previous: second?.revisionId ?? never() };
    const later = change({ author: 'capucine', deleted: true });
    // Sent, then another phone's deletion after it.
    const sent = changeSchema.parse({ ...restoring, seq: 99, createdSeq: 1 });
    expect(undoOf(dinner, [...versions, sent, later], [], band, agathe, [])).toBeUndefined();
    // Another phone's version ranked before it while it waited.
    expect(undoOf(dinner, [...versions, retitled()], [restoring], band, agathe, [])).toBeUndefined();
    expect(undoOf(dinner, undefined, [], band, agathe, [])).toBeUndefined();
    // A restoration equal to the version it followed, written by another app: restoring that version would change nothing.
    const same = restoringOf(second ?? never());
    expect(undoOf(dinner, versions, [same], { restored: same.revisionId, previous: second?.revisionId ?? never() }, agathe, [])).toBeUndefined();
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

  it('says what I received of an income and my share of it, each when it moved', () => {
    expect(shareBadges(diff('added', [0, 1_000], [0, 4_000]), 'income')).toStrictEqual([
      { kind: 'received', before: undefined, after: 4_000 },
      { kind: 'share', before: undefined, after: 1_000 },
    ]);
    expect(shareBadges(diff('changed', [1_000, 1_250]), 'income')).toStrictEqual([{ kind: 'share', before: 1_000, after: 1_250 }]);
  });
});

describe('an income and the expense it gives money back on', () => {
  const chalet = operationIdSchema.parse('chalet');
  const refund = operationIdSchema.parse('refund');
  const entryOf = (kind: string, total: number) => ({
    version: 1,
    kind,
    payer: 'basile',
    total,
    lines: ['agathe', 'basile', 'capucine'].map((member) => ({ member, weight: 1 })),
  });
  const chaletAdded = () => change({ id: 'chalet', title: 'Chalet', author: 'basile', entry: entryOf('expense', 12_000) });
  const chaletDeleted = () => change({ id: 'chalet', title: 'Chalet', author: 'capucine', recordedAt: '2026-12-08T18:10:00Z', deleted: true });
  const refunded = (total: number, link: { readonly refundOf?: string } = { refundOf: 'chalet' }) =>
    change({ id: 'refund', title: 'Geste commercial', author: 'basile', ...link, entry: entryOf('income', total) });
  const refundDeleted = () => change({ id: 'refund', title: 'Geste commercial', author: 'agathe', deleted: true });
  const groupOf = (ofChalet: readonly Change[], ofRefund: readonly Change[]) =>
    new Map([
      [chalet, ofChalet],
      [refund, ofRefund],
    ]);

  it('reads the deletions as the list does, the outbox after the server, none for an operation alive or unknown', () => {
    const deletion = chaletDeleted();
    expect(deletionsIn(groupOf([chaletAdded(), deletion], []), [])(chalet)).toBe(deletion);
    expect(deletionsIn(groupOf([chaletAdded()], []), [])(chalet)).toBeUndefined();
    expect(deletionsIn(new Map(), [])(chalet)).toBeUndefined();
    const waiting = queued({ id: 'chalet', title: 'Chalet', author: 'agathe', deleted: true });
    expect(deletionsIn(groupOf([chaletAdded()], []), [waiting])(chalet)).toBe(waiting);
  });

  it('shows the income as it is, deleted with its expense, and not to be restored by itself', () => {
    const versions = [refunded(4_000)];
    const deletion = chaletDeleted();
    const deletionOf = deletionsIn(groupOf([chaletAdded(), deletion], versions), []);
    const shown = deletedOperation(refund, versions, [], [], undefined, deletionOf);
    expect(shown).toMatchObject({ with: { id: 'chalet', title: 'Chalet' }, revivable: false, deleted: false, number: 1 });
    expect(shown?.operation).toMatchObject({ title: 'Geste commercial', kind: 'income', refundOf: 'chalet', effect: { total: 4_000 } });
    // Back with it, and alive too when the phone knows nothing of the expense.
    expect(deletedOperation(refund, versions, [], [], undefined, deletionsIn(groupOf([chaletAdded()], versions), []))).toBeUndefined();
    expect(deletedOperation(refund, versions, [], [])).toBeUndefined();
  });

  it('keeps an income deleted itself under its own deletion, to be restored once its expense is back', () => {
    const versions = [refunded(4_000), refundDeleted()];
    const gone = deletionsIn(groupOf([chaletAdded(), chaletDeleted()], versions), []);
    expect(deletedOperation(refund, versions, [], [], undefined, gone)).toMatchObject({ with: undefined, revivable: false, author: agathe });
    const back = deletionsIn(groupOf([chaletAdded(), chaletDeleted(), chaletAdded()], versions), []);
    expect(deletedOperation(refund, versions, [], [], undefined, back)).toMatchObject({ with: undefined, revivable: true, author: agathe });
  });

  it('restores no version linked to a deleted expense, in the history, on the screen of a version and in the sheet; one linked to none, it does', () => {
    const versions = [refunded(3_000, {}), refunded(3_500), refunded(4_000)];
    const [alone, linked] = versions.map(({ revisionId }) => revisionId);
    const gone = deletionsIn(groupOf([chaletAdded(), chaletDeleted()], versions), []);
    const restorables = (deletionOf?: typeof gone) =>
      operationHistory(refund, versions, [], agathe, [], undefined, deletionOf)?.entries.map(({ restorable }) => restorable);
    expect(restorables(gone)).toStrictEqual([false, false, true]);
    expect(restorables()).toStrictEqual([false, true, true]);
    expect(operationVersion(refund, versions, [], linked ?? never(), [], undefined, gone)?.restorable).toBe(false);
    expect(operationVersion(refund, versions, [], linked ?? never(), [])?.restorable).toBe(true);
    expect(restoration(refund, versions, [], linked ?? never(), agathe, [], undefined, gone)).toBeUndefined();
    const target = restoration(refund, versions, [], alone ?? never(), agathe, [], undefined, gone);
    expect(target?.diff.changes.map(({ field }) => field)).toStrictEqual(['refundOf', 'amount']);
  });

  it('keeps the expense an income gives money back on once restored', () => {
    const [source] = [refunded(4_000)];
    const restored = restorationOf('entry' in source ? source : never(), { revisionId: revisionIdSchema.parse('back'), author: agathe });
    expect(restored).toMatchObject({ refundOf: 'chalet', restoredFrom: source.revisionId, entry: { kind: 'income' } });
  });

  it('lists the income deleted with its expense by the deletion of the expense, the import included, and its own deletion first', () => {
    const linesOf = (ofChalet: readonly Change[], ofRefund: readonly Change[]) =>
      deletedOperations(groupOf(ofChalet, ofRefund), [], []).map(({ operation, deletion }) => [operation.id, deletion.author, deletion.with?.title]);
    expect(linesOf([chaletAdded(), chaletDeleted()], [refunded(4_000)])).toStrictEqual([
      ['chalet', capucine, undefined],
      ['refund', capucine, 'Chalet'],
    ]);
    const byImport = change({ id: 'chalet', title: 'Chalet', deleted: true });
    expect(linesOf([chaletAdded(), byImport], [refunded(4_000)])).toStrictEqual([['refund', undefined, 'Chalet']]);
    expect(linesOf([chaletAdded(), chaletDeleted()], [refunded(4_000), refundDeleted()])).toStrictEqual([
      ['chalet', capucine, undefined],
      ['refund', agathe, undefined],
    ]);
    expect(linesOf([chaletAdded()], [refunded(4_000)])).toStrictEqual([]);
    expect(linesOf([chaletAdded()], [])).toStrictEqual([]);
  });
});
