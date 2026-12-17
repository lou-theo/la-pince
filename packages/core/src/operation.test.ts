import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { computeEffect } from './effect.ts';
import { type MemberId, memberIdSchema } from './ids.ts';
import { changeSchema, type Operation, operationEffect, operationSchema, unknownMembers, writtenRevision } from './operation.ts';

const entry = {
  version: 1,
  kind: 'expense',
  payer: 'alice',
  total: 1000,
  lines: [
    { member: 'alice', weight: 1 },
    { member: 'bob', weight: 1 },
  ],
};
const expense = { id: 'op1', revisionId: 'rev1', title: 'Groceries', date: '2026-11-16', entry };
const entryV2 = {
  version: 2,
  kind: 'expense',
  payer: 'alice',
  total: 1000,
  lines: [{ member: 'alice', weightHundredths: 150 }],
  items: [{ label: 'Wine', amount: 300, members: ['bob'] }],
};
const reimbursement = { version: 1, kind: 'reimbursement', payer: 'alice', lines: [{ member: 'bob', amount: 1500 }] };
const income = { ...expense, id: 'op2', title: 'Refund', entry: { ...entry, kind: 'income' } };
const capture = (seed: number) => ({ version: String(seed).padStart(22, 'c') });
const captures = [capture(1), capture(2)];
const tags = { category: 'groceries', trip: 'brittany' };
const deletion = { id: 'op1', revisionId: 'rev2', title: 'Groceries', date: '2026-11-16', deleted: true };
const group = (...members: string[]): Set<MemberId> => new Set(members.map((member) => memberIdSchema.parse(member)));

describe('operationSchema', () => {
  it('accepts an operation with its entry, with or without an author', () => {
    expect(operationSchema.parse(expense)).toStrictEqual(expense);
    expect(operationSchema.parse({ ...expense, author: 'bob' })).toStrictEqual({ ...expense, author: 'bob' });
  });

  it('accepts an operation with a version 2 entry', () => {
    expect(operationSchema.parse({ ...expense, entry: entryV2 })).toStrictEqual({ ...expense, entry: entryV2 });
  });

  it('accepts the mark of a deleted operation', () => {
    expect(operationSchema.parse(deletion)).toStrictEqual(deletion);
  });

  it('accepts the emoji of an expense, of Unicode or of the group', () => {
    expect(operationSchema.parse({ ...expense, emoji: '🛒' })).toStrictEqual({ ...expense, emoji: '🛒' });
    expect(operationSchema.parse({ ...expense, emoji: { group: 'raclette' } })).toStrictEqual({ ...expense, emoji: { group: 'raclette' } });
  });

  it('accepts the instant a revision was recorded, on an entry and on a deletion', () => {
    const recordedAt = '2026-12-05T18:42:07.123Z';
    expect(operationSchema.parse({ ...expense, recordedAt })).toStrictEqual({ ...expense, recordedAt });
    expect(operationSchema.parse({ ...deletion, recordedAt })).toStrictEqual({ ...deletion, recordedAt });
  });

  it('accepts the revision a restoration copies', () => {
    expect(operationSchema.parse({ ...expense, restoredFrom: 'rev0' })).toStrictEqual({ ...expense, restoredFrom: 'rev0' });
  });

  it('accepts a reimbursement without captures', () => {
    expect(operationSchema.parse({ ...expense, entry: reimbursement })).toStrictEqual({ ...expense, entry: reimbursement });
  });

  it('accepts the captures of an expense, in their order, from 1 to 10', () => {
    expect(operationSchema.parse({ ...expense, captures })).toStrictEqual({ ...expense, captures });
    const ten = Array.from({ length: 10 }, (_, index) => capture(index));
    expect(operationSchema.parse({ ...expense, entry: entryV2, captures: ten })).toStrictEqual({ ...expense, entry: entryV2, captures: ten });
  });

  it.each([
    ['both an entry and the deletion mark', { ...expense, deleted: true }],
    ['neither an entry nor the deletion mark', { ...deletion, deleted: undefined }],
    ['a deletion mark set to false', { ...deletion, deleted: false }],
    ['an unknown field', { ...expense, effect: {} }],
    ['an entry that does not add up', { ...expense, entry: { ...entry, total: undefined } }],
    ['a day that does not exist', { ...expense, date: '2026-02-30' }],
    ['a date with a time', { ...expense, date: '2026-11-16T10:00:00Z' }],
    ['an empty title', { ...expense, title: '' }],
    ['a title over 100 characters', { ...expense, title: 'a'.repeat(101) }],
    ['an empty revision id', { ...expense, revisionId: '' }],
    ['an id over 64 characters', { ...expense, id: 'a'.repeat(65) }],
    // Stored in UTF-8, a lone surrogate would come back as U+FFFD: another id, another leftover cent.
    ['an id with a lone surrogate', { ...expense, id: 'op\uD800' }],
    ['an id with a space', { ...expense, revisionId: 'rev 1' }],
    ['a title with a lone surrogate', { ...expense, title: 'Dinner \uDC00' }],
    ['an author that is not an id', { ...expense, author: 42 }],
    ['an emoji on a deletion', { ...deletion, emoji: '🛒' }],
    ['an emoji that is a word', { ...expense, emoji: 'groceries' }],
    ['an emoji in the entry', { ...expense, entry: { ...entry, emoji: '🛒' } }],
    ['a recorded instant without its time', { ...expense, recordedAt: '2026-12-05' }],
    ['a recorded instant with an offset', { ...expense, recordedAt: '2026-12-05T19:42:07+01:00' }],
    ['a recorded instant as milliseconds', { ...expense, recordedAt: 1764960127123 }],
    ['a recorded instant that does not exist', { ...deletion, recordedAt: '2026-12-05T25:00:00Z' }],
    ['a restored revision that is not an id', { ...expense, restoredFrom: 'rev 0' }],
    ['a restored revision on a deletion', { ...deletion, restoredFrom: 'rev0' }],
    ['an empty list of captures', { ...expense, captures: [] }],
    ['11 captures', { ...expense, captures: Array.from({ length: 11 }, (_, index) => capture(index)) }],
    ['the same capture twice', { ...expense, captures: [capture(1), capture(1)] }],
    ['a capture version that is not one', { ...expense, captures: [{ version: 'c'.repeat(21) }] }],
    ['a capture with an unknown field', { ...expense, captures: [{ ...capture(1), width: 720 }] }],
    ['captures on a reimbursement', { ...expense, entry: reimbursement, captures }],
    ['captures on a deletion', { ...deletion, captures }],
    ['captures in the entry', { ...expense, entry: { ...entryV2, captures } }],
    ['a recorded instant in the entry', { ...expense, entry: { ...entry, recordedAt: '2026-12-05T18:42:07Z' } }],
  ])('rejects %s', (_, operation) => {
    expect(operationSchema.safeParse(operation).success).toBe(false);
  });

  it('accepts the tags of an expense, one per type, tags and types unknown to the group included', () => {
    expect(operationSchema.parse({ ...expense, tags })).toStrictEqual({ ...expense, tags });
    const fifty = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`type${String(index)}`, `tag${String(index)}`]));
    expect(operationSchema.parse({ ...expense, tags: fifty })).toStrictEqual({ ...expense, tags: fifty });
  });

  it.each([
    ['no tag', { ...expense, tags: {} }],
    ['51 tags', { ...expense, tags: Object.fromEntries(Array.from({ length: 51 }, (_, index) => [`type${String(index)}`, 'tag'])) }],
    ['a type that is not an id', { ...expense, tags: { 'a type': 'tag' } }],
    ['a tag that is not an id', { ...expense, tags: { category: 'a tag' } }],
    ['a list of tags', { ...expense, tags: ['groceries'] }],
    ['tags on a reimbursement', { ...expense, entry: reimbursement, tags }],
    ['tags on a deletion', { ...deletion, tags }],
    ['tags in the entry', { ...expense, entry: { ...entry, tags } }],
  ])('rejects %s', (_, operation) => {
    expect(operationSchema.safeParse(operation).success).toBe(false);
  });

  it('accepts an income, with the expense it gives money back on or without', () => {
    expect(operationSchema.parse(income)).toStrictEqual(income);
    expect(operationSchema.parse({ ...income, refundOf: 'op1' })).toStrictEqual({ ...income, refundOf: 'op1' });
  });

  it.each([
    ['captures on an income', { ...income, captures }],
    ['tags on an income', { ...income, tags }],
    ['an expense given back on an expense', { ...expense, refundOf: 'op2' }],
    ['an expense given back on a reimbursement', { ...expense, entry: reimbursement, refundOf: 'op2' }],
    ['an expense given back on a deletion', { ...deletion, refundOf: 'op2' }],
    ['an income that gives itself back', { ...income, refundOf: income.id }],
    ['an expense given back that is not an id', { ...income, refundOf: 'op 1' }],
    ['an expense given back in the entry', { ...income, entry: { ...income.entry, refundOf: 'op1' } }],
  ])('rejects %s', (_, operation) => {
    expect(operationSchema.safeParse(operation).success).toBe(false);
  });

  it('never keeps a tag filed under `__proto__`, which would become the prototype of the tags', () => {
    expect(operationSchema.safeParse({ ...expense, tags: JSON.parse('{"__proto__":"x"}') as unknown }).success).toBe(false);
    expect(operationSchema.parse({ ...expense, tags: JSON.parse('{"__proto__":"x","category":"groceries"}') as unknown })).toStrictEqual({
      ...expense,
      tags: { category: 'groceries' },
    });
  });

  it('accepts a title of 100 characters and ids of 64', () => {
    const longest = { ...expense, id: 'a'.repeat(64), revisionId: 'b'.repeat(64), title: 'c'.repeat(100) };
    expect(operationSchema.parse(longest)).toStrictEqual(longest);
  });
});

describe('the version an answer starts from', () => {
  const basedOn = { revision: 'rev0', as: 'sent' };
  const toComplete = {
    ...expense,
    entry: { version: 3, kind: 'expense', payer: 'alice', total: 1000, participants: ['alice', 'bob'], lines: [{ member: 'bob', amount: 400 }] },
  };

  it('is accepted on an expense, whatever its version, as sent or as written', () => {
    for (const answer of [
      { ...toComplete, basedOn },
      { ...expense, basedOn: { ...basedOn, as: 'written' } },
    ]) {
      expect(operationSchema.parse(answer)).toStrictEqual(answer);
    }
  });

  it.each([
    ['with a restoration', { ...expense, restoredFrom: 'rev0', basedOn }],
    ['on a deletion', { ...deletion, basedOn }],
    ['on an income', { ...income, basedOn }],
    ['on a reimbursement', { ...expense, entry: reimbursement, basedOn }],
    ['without saying which content', { ...expense, basedOn: { revision: 'rev0' } }],
    ['under another content', { ...expense, basedOn: { revision: 'rev0', as: 'shown' } }],
    ['as an identifier alone', { ...expense, basedOn: 'rev0' }],
    ['in the entry', { ...expense, entry: { ...entry, basedOn } }],
  ])('is refused %s', (_, operation) => {
    expect(operationSchema.safeParse(operation).success).toBe(false);
  });

  it('is never in what the server writes, nor in a change read back', () => {
    expect(writtenRevision(operationSchema.parse({ ...toComplete, basedOn }))).toStrictEqual(toComplete);
    expect(changeSchema.parse({ ...toComplete, basedOn, seq: 4, createdSeq: 2 })).not.toHaveProperty('basedOn');
  });

  it('writes in version 2 a version 3 that misses nothing, and anything else as received', () => {
    const lines = [
      { member: 'bob', amount: 400 },
      { member: 'alice', amount: 600 },
    ];
    const complete = operationSchema.parse({ ...toComplete, entry: { ...toComplete.entry, lines } });
    expect(writtenRevision(complete)).toStrictEqual({
      ...expense,
      entry: { version: 2, kind: 'expense', payer: 'alice', total: 1000, lines },
    });
    for (const operation of [expense, deletion, toComplete, income]) {
      expect(writtenRevision(operationSchema.parse(operation))).toStrictEqual(operation);
    }
  });
});

describe('changeSchema', () => {
  const seqs = { seq: 4, createdSeq: 2 };

  it('keeps the emoji of an expense', () => {
    expect(changeSchema.parse({ ...expense, emoji: '🛒', ...seqs })).toStrictEqual({ ...expense, emoji: '🛒', ...seqs });
  });

  it('leaves out an emoji of a kind it does not know, keeping the change', () => {
    expect(changeSchema.parse({ ...expense, emoji: { image: 'x' }, ...seqs })).toStrictEqual({ ...expense, emoji: undefined, ...seqs });
  });

  it('keeps the instant a revision was recorded and the revision it restores', () => {
    const recordedAt = '2026-12-05T18:42:07.123Z';
    expect(changeSchema.parse({ ...expense, recordedAt, restoredFrom: 'rev0', ...seqs })).toStrictEqual({
      ...expense,
      recordedAt,
      restoredFrom: 'rev0',
      ...seqs,
    });
    expect(changeSchema.parse({ ...deletion, recordedAt, ...seqs })).toStrictEqual({ ...deletion, recordedAt, ...seqs });
  });

  it('leaves out a malformed recorded instant or restored revision, keeping the change', () => {
    expect(changeSchema.parse({ ...expense, recordedAt: '2026-12-05', restoredFrom: 'rev 0', ...seqs })).toStrictEqual({
      ...expense,
      recordedAt: undefined,
      restoredFrom: undefined,
      ...seqs,
    });
    expect(changeSchema.parse({ ...deletion, recordedAt: 42, ...seqs })).toStrictEqual({ ...deletion, recordedAt: undefined, ...seqs });
  });

  it('keeps the captures of an expense, and leaves out malformed ones, keeping the change', () => {
    expect(changeSchema.parse({ ...expense, captures, ...seqs })).toStrictEqual({ ...expense, captures, ...seqs });
    expect(changeSchema.parse({ ...expense, captures: [capture(1), capture(1)], ...seqs })).toStrictEqual({
      ...expense,
      captures: undefined,
      ...seqs,
    });
  });

  it('leaves out captures on a reimbursement, keeping the change', () => {
    expect(changeSchema.parse({ ...expense, entry: reimbursement, captures, ...seqs })).toStrictEqual({
      ...expense,
      entry: reimbursement,
      captures: undefined,
      ...seqs,
    });
  });

  it('keeps the tags of an expense, and leaves out malformed ones, keeping the change', () => {
    expect(changeSchema.parse({ ...expense, tags, ...seqs })).toStrictEqual({ ...expense, tags, ...seqs });
    expect(changeSchema.parse({ ...expense, tags: {}, ...seqs })).toStrictEqual({ ...expense, tags: undefined, ...seqs });
  });

  it('leaves out tags on a reimbursement, keeping the change and its captures dropped alike', () => {
    expect(changeSchema.parse({ ...expense, entry: reimbursement, tags, ...seqs })).toStrictEqual({
      ...expense,
      entry: reimbursement,
      tags: undefined,
      ...seqs,
    });
    expect(changeSchema.parse({ ...expense, entry: reimbursement, captures, tags, ...seqs })).toStrictEqual({
      ...expense,
      entry: reimbursement,
      captures: undefined,
      tags: undefined,
      ...seqs,
    });
  });

  it('keeps the expense an income gives money back on', () => {
    expect(changeSchema.parse({ ...income, refundOf: 'op1', ...seqs })).toStrictEqual({ ...income, refundOf: 'op1', ...seqs });
  });

  it.each([
    ['malformed', { ...income, refundOf: 'op 1' }],
    ['naming the income itself', { ...income, refundOf: income.id }],
    ['on an expense', { ...expense, refundOf: 'op2' }],
    ['on a reimbursement', { ...expense, entry: reimbursement, refundOf: 'op2' }],
  ])('leaves out an expense given back %s, keeping the change', (_, change) => {
    expect(changeSchema.parse({ ...change, ...seqs })).toStrictEqual({ ...change, refundOf: undefined, ...seqs });
  });

  it('leaves out a restored revision on a deletion, keeping the deletion', () => {
    expect(changeSchema.parse({ ...deletion, restoredFrom: 'rev0', ...seqs })).toStrictEqual({ ...deletion, ...seqs });
  });
});

describe('operationEffect', () => {
  it('computes the effect of the entry, seeded by the operation id', () => {
    const operation = operationSchema.parse({ ...expense, entry: { ...entry, total: 1001 } });
    if (!('entry' in operation)) {
      throw new Error('expected an entry');
    }
    expect(operationEffect(operation)).toStrictEqual(computeEffect(operation.id, operation.entry));
    expect(
      operationEffect(operation)
        ?.shares.map((share) => share.amount)
        .toSorted((a, b) => a - b),
    ).toStrictEqual([500, 501]);
  });

  it('keeps the leftover cent on the same member from one revision to the next', () => {
    // rev1 and rev2 would give the extra cent to different members if the revision, not the operation, seeded it.
    const revisions = ['rev1', 'rev2'].map((revisionId) => operationSchema.parse({ ...expense, revisionId, entry: { ...entry, total: 1001 } }));
    const [first, second] = revisions.map(operationEffect);
    expect(first).toBeDefined();
    expect(second).toStrictEqual(first);
  });

  it('gives a deleted operation no effect', () => {
    expect(operationEffect(operationSchema.parse(deletion))).toBeUndefined();
  });

  it('gives an expense to complete no effect', () => {
    const toComplete = { version: 3, kind: 'expense', payer: 'alice', total: 1000, participants: ['alice', 'bob'], lines: [] };
    expect(operationEffect(operationSchema.parse({ ...expense, entry: toComplete }))).toBeUndefined();
  });

  const members = ['alice', 'bob', 'carol', 'dave', 'eve'];
  const operations = fc
    .record({
      id: fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/),
      total: fc.integer({ min: 1, max: 100_000_000 }),
      involved: fc.uniqueArray(fc.constantFrom(...members), { minLength: 1 }),
      payer: fc.constantFrom(...members),
    })
    .map(({ id, total, involved, payer }) =>
      operationSchema.parse({
        id,
        revisionId: 'rev',
        title: 'Dinner',
        date: '2026-11-16',
        entry: { version: 1, kind: 'expense', payer, total, lines: involved.map((member) => ({ member, weight: 1 })) },
      }),
    );

  it('gives the same effect once the operation has travelled between phone and server and been stored in UTF-8', () => {
    fc.assert(
      fc.property(operations, (operation) => {
        // Through UTF-8 and back, as storage does; encodeURIComponent throws on a string UTF-8 cannot carry.
        const stored = decodeURIComponent(encodeURIComponent(JSON.stringify(operation)));
        const received = operationSchema.parse(JSON.parse(stored));
        expect(operationEffect(received)).toStrictEqual(operationEffect(operation));
      }),
    );
  });
});

describe('unknownMembers', () => {
  const parse = (operation: Record<string, unknown>): Operation => operationSchema.parse(operation);

  it('finds none when the payer, the lines and the author are members of the group', () => {
    expect(unknownMembers(parse({ ...expense, author: 'bob' }), group('alice', 'bob'))).toStrictEqual([]);
  });

  it.each([
    ['a payer', { ...expense, entry: { ...entry, payer: 'mallory' } }],
    ['a line', { ...expense, entry: { ...entry, lines: [...entry.lines, { member: 'mallory', weight: 1 }] } }],
    ['a member of a separate amount', { ...expense, entry: { ...entryV2, items: [{ amount: 300, members: ['bob', 'mallory'] }] } }],
    ['a co-payer', { ...expense, entry: { ...entryV2, coPayers: [{ member: 'mallory', amount: 100 }] } }],
    ['an author', { ...expense, author: 'mallory' }],
    ['the author of a deletion', { ...deletion, author: 'mallory' }],
  ])('finds %s outside the group', (_, operation) => {
    expect(unknownMembers(parse(operation), group('alice', 'bob'))).toStrictEqual(['mallory']);
  });

  const entryV3 = { version: 3, kind: 'expense', payer: 'alice', total: 1000, participants: ['alice', 'bob'], lines: [] };
  it.each([
    ['a co-payer', { coPayers: [{ member: 'mallory', amount: 100 }] }],
    ['a participant who has nothing yet', { participants: ['alice', 'mallory'] }],
    ['a participant in a separate amount', { participants: ['alice', 'mallory'], items: [{ id: 'a', amount: 300, members: ['mallory'] }] }],
  ])('finds %s of an expense to complete outside the group', (_, fields) => {
    expect(unknownMembers(parse({ ...expense, entry: { ...entryV3, ...fields } }), group('alice', 'bob'))).toStrictEqual(['mallory']);
  });

  it('names each unknown member once, payer first, then the lines, then the author', () => {
    const operation = parse({
      ...expense,
      author: 'oscar',
      entry: {
        ...entry,
        payer: 'mallory',
        lines: [
          { member: 'peggy', amount: 600 },
          { member: 'mallory', amount: 400 },
        ],
      },
    });
    expect(unknownMembers(operation, group('alice', 'bob'))).toStrictEqual(['mallory', 'peggy', 'oscar']);
  });

  it('names the co-payers after the payer, the members of the separate amounts after the lines and before the author', () => {
    const operation = parse({
      ...expense,
      author: 'oscar',
      entry: {
        ...entryV2,
        payer: 'mallory',
        coPayers: [{ member: 'victor', amount: 100 }],
        lines: [{ member: 'peggy', amount: 700 }],
        items: [{ amount: 300, members: ['trent', 'peggy'] }],
      },
    });
    expect(unknownMembers(operation, group('alice', 'bob'))).toStrictEqual(['mallory', 'victor', 'peggy', 'trent', 'oscar']);
  });

  it('finds none in a version 2 whose members are all in the group', () => {
    expect(unknownMembers(parse({ ...expense, entry: entryV2 }), group('alice', 'bob'))).toStrictEqual([]);
    const withoutItems = { ...entryV2, lines: [{ member: 'bob', amount: 1000 }], items: undefined };
    expect(unknownMembers(parse({ ...expense, entry: withoutItems }), group('alice', 'bob'))).toStrictEqual([]);
  });

  it('checks nothing else on a deletion without an author', () => {
    expect(unknownMembers(parse(deletion), group())).toStrictEqual([]);
  });

  it('finds exactly the named members missing from the group', () => {
    const everyone = ['alice', 'bob', 'carol', 'dave'];
    fc.assert(
      fc.property(
        fc.constantFrom(...everyone),
        fc.uniqueArray(fc.constantFrom(...everyone), { minLength: 1 }),
        fc.option(fc.constantFrom(...everyone), { nil: undefined }),
        fc.subarray(everyone),
        (payer, involved, author, inGroup) => {
          const operation = parse({
            ...expense,
            ...(author === undefined ? {} : { author }),
            entry: { ...entry, payer, lines: involved.map((member) => ({ member, weight: 1 })) },
          });
          const named = new Set([payer, ...involved, ...(author === undefined ? [] : [author])]);
          const unknown = unknownMembers(operation, group(...inGroup));
          expect(new Set(unknown)).toStrictEqual(new Set([...named].filter((member) => !inGroup.includes(member))));
          expect(unknown).toHaveLength(new Set(unknown).size);
        },
      ),
    );
  });
});
