import { describe, expect, it } from 'vitest';

import type { MemberId, OperationId } from './ids.ts';
import {
  allows,
  DEFAULT_NOTIFICATION_PREFERENCES,
  endpointRequestSchema,
  isReminder,
  MAX_PUSH_NOTICES,
  type Notice,
  noticesByMember,
  noticeSchema,
  type NoticeSetting,
  notificationPreferencesSchema,
  pushKeyResponseSchema,
  pushMessageSchema,
  pushSubscriptionSchema,
  subscribeRequestSchema,
} from './notifications.ts';
import { type Operation, operationSchema } from './operation.ts';

interface Revision {
  readonly id?: string;
  readonly title?: string;
  readonly payer?: string;
  readonly lines?: readonly ({ member: string; amount: number } | { member: string; weight: number })[];
  readonly total?: number;
  readonly author?: string;
  readonly deleted?: true;
}

let revisions = 0;
const revision = ({
  id = 'op1',
  title = 'Pizza',
  payer = 'max',
  lines = [{ member: 'lea', weight: 1 }],
  total = 2500,
  author,
  deleted,
}: Revision): Operation => {
  revisions += 1;
  return operationSchema.parse({
    id,
    revisionId: `rev${String(revisions)}`,
    title,
    date: '2026-11-19',
    ...(author === undefined ? {} : { author }),
    ...(deleted === true ? { deleted } : { entry: { version: 1, kind: 'expense', payer, total, lines } }),
  });
};

const previousOf = (...operations: Operation[]): Map<OperationId, Operation> => new Map(operations.map((operation) => [operation.id, operation]));
const notified = (notices: ReadonlyMap<MemberId, readonly Notice[]>) =>
  Object.fromEntries([...notices].map(([member, list]) => [member, list.map((notice) => `${notice.kind} ${notice.operationId} ${notice.title}`)]));

describe('noticesByMember', () => {
  it('tells the payer and the members with a share about an added operation, not its author nor the others', () => {
    const pizza = revision({
      lines: [
        { member: 'lea', weight: 1 },
        { member: 'max', weight: 1 },
      ],
      author: 'max',
      payer: 'tom',
    });
    expect(notified(noticesByMember(new Map(), [pizza]))).toStrictEqual({ tom: ['added op1 Pizza'], lea: ['added op1 Pizza'] });
    expect(noticesByMember(new Map(), [pizza]).get('lea' as MemberId)).toStrictEqual([
      { kind: 'added', operationId: 'op1', title: 'Pizza', author: 'max', setting: 'concerning_added' },
    ]);
  });

  it('tells a co-payer without a share about an added operation', () => {
    const pizza = operationSchema.parse({
      id: 'op1',
      revisionId: 'rev-copayer',
      title: 'Pizza',
      date: '2026-11-19',
      author: 'max',
      entry: {
        version: 2,
        kind: 'expense',
        payer: 'max',
        coPayers: [{ member: 'tom', amount: 1000 }],
        total: 2500,
        lines: [{ member: 'lea', weightHundredths: 100 }],
      },
    });
    expect(notified(noticesByMember(new Map(), [pizza]))).toStrictEqual({ tom: ['added op1 Pizza'], lea: ['added op1 Pizza'] });
  });

  it('leaves out a member whose share comes to nothing', () => {
    // One cent shared by two: one of them gets nothing.
    const cent = revision({
      lines: [
        { member: 'lea', weight: 1 },
        { member: 'tom', weight: 1 },
      ],
      total: 1,
      author: 'max',
    });
    expect(noticesByMember(new Map(), [cent]).size).toBe(1);
  });

  it('tells, about a change, the members concerned before or after it, under the new title', () => {
    const before = revision({ lines: [{ member: 'lea', weight: 1 }], author: 'max' });
    const after = revision({ title: 'Pizzas', lines: [{ member: 'tom', weight: 1 }], author: 'max' });
    expect(notified(noticesByMember(previousOf(before), [after]))).toStrictEqual({ lea: ['changed op1 Pizzas'], tom: ['changed op1 Pizzas'] });
  });

  it('tells the members the deleted version concerned about a deletion', () => {
    const before = revision({ lines: [{ member: 'lea', weight: 1 }], author: 'max' });
    expect(notified(noticesByMember(previousOf(before), [revision({ deleted: true, author: 'max' })]))).toStrictEqual({
      lea: ['deleted op1 Pizza'],
    });
  });

  it('tells no one about the deletion of an operation it never had, nor counts a restored one as changed', () => {
    const deletion = revision({ deleted: true, author: 'max' });
    expect(notified(noticesByMember(new Map(), [deletion]))).toStrictEqual({});
    expect(notified(noticesByMember(previousOf(deletion), [revision({ author: 'max' })]))).toStrictEqual({ lea: ['added op1 Pizza'] });
  });

  it('tells no one about a revision without an author, which only an import writes', () => {
    expect(notified(noticesByMember(new Map(), [revision({})]))).toStrictEqual({});
  });

  it('tells the author of a revision about one another member entered', () => {
    const pizza = revision({
      lines: [
        { member: 'lea', weight: 1 },
        { member: 'max', weight: 1 },
      ],
      author: 'max',
    });
    const changed = revision({
      title: 'Pizzas',
      lines: [
        { member: 'lea', weight: 1 },
        { member: 'max', weight: 1 },
      ],
      author: 'lea',
    });
    expect(notified(noticesByMember(new Map(), [pizza, changed]))).toStrictEqual({ lea: ['added op1 Pizza'], max: ['changed op1 Pizzas'] });
  });

  it('makes one notice of several revisions of one operation in the batch, in the order first written', () => {
    const batch = [
      revision({ id: 'op1', author: 'max' }),
      revision({ id: 'op2', title: 'Train', author: 'max' }),
      revision({ id: 'op1', title: 'Pizzas', author: 'max' }),
    ];
    expect(notified(noticesByMember(new Map(), batch))).toStrictEqual({ lea: ['added op1 Pizzas', 'added op2 Train'] });
    const before = revision({ id: 'op3', title: 'Hotel', author: 'max' });
    const changedThenDeleted = [revision({ id: 'op3', title: 'Hôtel', author: 'max' }), revision({ id: 'op3', deleted: true, author: 'max' })];
    expect(notified(noticesByMember(previousOf(before), changedThenDeleted))).toStrictEqual({ lea: ['deleted op3 Pizza'] });
    const changedTwice = [revision({ id: 'op3', title: 'Hôtel', author: 'max' }), revision({ id: 'op3', title: 'Hôtel 2', author: 'max' })];
    expect(notified(noticesByMember(previousOf(before), changedTwice))).toStrictEqual({ lea: ['changed op3 Hôtel 2'] });
  });

  it('tells no one about an operation added then deleted in the same batch, only about the rest of the batch', () => {
    const undone = [
      revision({ id: 'op1', author: 'max' }),
      revision({ id: 'op2', title: 'Train', author: 'max' }),
      revision({ id: 'op1', deleted: true, author: 'max' }),
    ];
    expect(notified(noticesByMember(new Map(), undone))).toStrictEqual({ lea: ['added op2 Train'] });
    expect(noticesByMember(new Map(), [revision({ author: 'max' }), revision({ deleted: true, author: 'max' })]).size).toBe(0);
    // Added, changed, then deleted: still nothing; deleted then added again: new to the member.
    const changedBetween = [revision({ author: 'max' }), revision({ title: 'Pizzas', author: 'max' }), revision({ deleted: true, author: 'max' })];
    expect(notified(noticesByMember(new Map(), changedBetween))).toStrictEqual({});
    const addedAgain = [revision({ author: 'max' }), revision({ deleted: true, author: 'max' }), revision({ title: 'Pizzas', author: 'max' })];
    expect(notified(noticesByMember(new Map(), addedAgain))).toStrictEqual({ lea: ['added op1 Pizzas'] });

    // Whoever it concerned along the way, and whoever entered each revision.
    const movedThenDeleted = [
      revision({ lines: [{ member: 'lea', weight: 1 }], author: 'max' }),
      revision({ lines: [{ member: 'tom', weight: 1 }], author: 'max' }),
      revision({ deleted: true, author: 'max' }),
    ];
    expect(notified(noticesByMember(new Map(), movedThenDeleted))).toStrictEqual({});
    const deletedByAnother = [revision({ author: 'max' }), revision({ deleted: true, author: 'lea' })];
    expect(notified(noticesByMember(new Map(), deletedByAnother))).toStrictEqual({});
    // Restored then deleted again: it was deleted before the batch, still nobody saw it.
    const restored = [revision({ author: 'max' }), revision({ deleted: true, author: 'max' })];
    expect(notified(noticesByMember(previousOf(revision({ deleted: true })), restored))).toStrictEqual({});
  });

  it('tells each member what changed for them between the version before the batch and the last one, not what came between', () => {
    const forLea = revision({ lines: [{ member: 'lea', weight: 1 }], author: 'max' });
    const forTom = revision({ lines: [{ member: 'tom', weight: 1 }], author: 'max' });
    const deletion = revision({ deleted: true, author: 'max' });
    // Lived for Léa, moved to Tom then deleted: Léa sees it go, Tom never saw it.
    expect(notified(noticesByMember(previousOf(forLea), [forTom, deletion]))).toStrictEqual({ lea: ['deleted op1 Pizza'] });
    expect(notified(noticesByMember(previousOf(forLea), [deletion, forTom, deletion]))).toStrictEqual({ lea: ['deleted op1 Pizza'] });
    // New, for Léa then for Tom: only Tom has something new.
    expect(notified(noticesByMember(new Map(), [forLea, forTom]))).toStrictEqual({ tom: ['added op1 Pizza'] });
    expect(notified(noticesByMember(new Map(), [forLea, deletion, forTom]))).toStrictEqual({ tom: ['added op1 Pizza'] });
  });

  it('tells an addition then its deletion when they come in two batches', () => {
    const added = revision({ author: 'max' });
    expect(notified(noticesByMember(new Map(), [added]))).toStrictEqual({ lea: ['added op1 Pizza'] });
    expect(notified(noticesByMember(previousOf(added), [revision({ deleted: true, author: 'max' })]))).toStrictEqual({ lea: ['deleted op1 Pizza'] });
  });

  // docs/decisions/notifications.md (g): nothing is sized on the largest group seen (13 members).
  it.each([13, 40])('tells every member of a group of %i but the author, each once', (size) => {
    const members = Array.from({ length: size }, (_, index) => `m${String(index)}`);
    const dinner = revision({ payer: 'm0', lines: members.map((member) => ({ member, weight: 1 })), author: 'm0' });
    const notices = noticesByMember(new Map(), [dinner]);
    expect([...notices.keys()].toSorted()).toStrictEqual(members.slice(1).toSorted());
    expect([...notices.values()].every((list) => list.length === 1)).toBe(true);
  });
});

describe('noticesByMember to the other members of the group', () => {
  const group = ['lea', 'max', 'tom', 'zoe'] as MemberId[];
  // Each notice as its kind and the setting it depends on.
  const settings = (notices: ReadonlyMap<MemberId, readonly { kind: string; setting: NoticeSetting }[]>) =>
    Object.fromEntries([...notices].map(([member, list]) => [member, list.map(({ kind, setting }) => `${kind} ${setting}`)]));

  it('tells each member an operation does not concern, but its author, that it was added, changed or deleted', () => {
    const added = revision({ author: 'max' });
    expect(settings(noticesByMember(new Map(), [added], group))).toStrictEqual({
      lea: ['added concerning_added'],
      tom: ['added others_added'],
      zoe: ['added others_added'],
    });
    const changed = revision({ title: 'Pizzas', author: 'max' });
    expect(settings(noticesByMember(previousOf(added), [changed], group))).toStrictEqual({
      lea: ['changed concerning_changed'],
      tom: ['changed others_changed'],
      zoe: ['changed others_changed'],
    });
    const deleted = revision({ deleted: true, author: 'max' });
    expect(settings(noticesByMember(previousOf(added), [deleted], group))).toStrictEqual({
      lea: ['deleted concerning_changed'],
      tom: ['deleted others_changed'],
      zoe: ['deleted others_changed'],
    });
  });

  it('counts a restoration as a change, for those it concerns as for the others', () => {
    const restored = noticesByMember(previousOf(revision({ deleted: true })), [revision({ author: 'max' })], group);
    expect(settings(restored)).toStrictEqual({ lea: ['added concerning_changed'], tom: ['added others_changed'], zoe: ['added others_changed'] });
  });

  it('tells a member the operation no longer concerns as one it concerned, and one it never concerned as one of the others', () => {
    const forLea = revision({ lines: [{ member: 'lea', weight: 1 }], author: 'max' });
    const forTom = revision({ lines: [{ member: 'tom', weight: 1 }], author: 'max' });
    expect(settings(noticesByMember(previousOf(forLea), [forTom], group))).toStrictEqual({
      lea: ['changed concerning_changed'],
      tom: ['changed concerning_changed'],
      zoe: ['changed others_changed'],
    });
  });

  it('tells the others nothing about an operation deleted before the batch, nor about one added then deleted in it', () => {
    const deletion = revision({ deleted: true, author: 'max' });
    expect(settings(noticesByMember(previousOf(revision({ deleted: true })), [deletion], group))).toStrictEqual({});
    expect(settings(noticesByMember(new Map(), [revision({ author: 'max' }), revision({ deleted: true, author: 'max' })], group))).toStrictEqual({});
    // Zoé deleted it herself before Max deleted it again: nothing new to her.
    const forTom = revision({ lines: [{ member: 'tom', weight: 1 }], author: 'max' });
    const twice = [revision({ deleted: true, author: 'zoe' }), revision({ deleted: true, author: 'max' })];
    expect(settings(noticesByMember(previousOf(forTom), twice, group)).zoe).toBeUndefined();
  });

  it('tells the others nothing about a revision without an author', () => {
    expect(settings(noticesByMember(new Map(), [revision({})], group))).toStrictEqual({});
  });

  it('tells a member who is asked nothing more as one of the others while the others answer an expense to complete', () => {
    const bar = (amounts: Record<string, number>) =>
      operationSchema.parse({
        id: 'bar',
        revisionId: `bar${String(Object.keys(amounts).length)}`,
        title: 'Bar',
        date: '2026-11-19',
        author: 'max',
        entry: {
          version: 3,
          kind: 'expense',
          payer: 'max',
          total: 2500,
          participants: ['lea', 'max'],
          lines: Object.entries(amounts).map(([member, amount]) => ({ member, amount })),
        },
      });
    expect(settings(noticesByMember(previousOf(bar({})), [bar({ max: 1000 })], group))).toStrictEqual({
      tom: ['changed others_changed'],
      zoe: ['changed others_changed'],
    });
  });
});

describe('allows', () => {
  const every: NoticeSetting[] = [
    'concerning_added',
    'concerning_changed',
    'others_added',
    'others_changed',
    'toComplete',
    'completed',
    'reminders',
    'belowThreshold',
    'weeklyBelowThreshold',
    'refundRequests',
  ];
  const refunds = ['belowThreshold', 'weeklyBelowThreshold', 'refundRequests'];
  const allowed = (preferences: object) => every.filter((setting) => allows(notificationPreferencesSchema.parse(preferences), setting));

  it('lets through, without preferences, all but the expenses of the others, what was sent before there were settings', () => {
    expect(allowed({})).toStrictEqual(['concerning_added', 'concerning_changed', 'toComplete', 'completed', 'reminders', ...refunds]);
    expect(allowed(DEFAULT_NOTIFICATION_PREFERENCES)).toStrictEqual(allowed({}));
  });

  it('lets through no expense, their additions, or their additions and changes', () => {
    expect(allowed({ concerning: 'none' })).toStrictEqual(['toComplete', 'completed', 'reminders', ...refunds]);
    expect(allowed({ concerning: 'added', others: 'added' })).toStrictEqual([
      'concerning_added',
      'others_added',
      'toComplete',
      'completed',
      'reminders',
      ...refunds,
    ]);
    expect(allowed({ concerning: 'none', others: 'added_and_changed' })).toStrictEqual([
      'others_added',
      'others_changed',
      'toComplete',
      'completed',
      'reminders',
      ...refunds,
    ]);
  });

  it('turns off each setting of the expenses to complete alone', () => {
    expect(allowed({ toComplete: false })).toStrictEqual(['concerning_added', 'concerning_changed', 'completed', 'reminders', ...refunds]);
    expect(allowed({ completed: false })).toStrictEqual(['concerning_added', 'concerning_changed', 'toComplete', 'reminders', ...refunds]);
    expect(allowed({ reminders: false })).toStrictEqual(['concerning_added', 'concerning_changed', 'toComplete', 'completed', ...refunds]);
  });

  it('turns off each setting of the refunds alone', () => {
    const others = ['concerning_added', 'concerning_changed', 'toComplete', 'completed', 'reminders'];
    expect(allowed({ belowThreshold: false })).toStrictEqual([...others, 'weeklyBelowThreshold', 'refundRequests']);
    expect(allowed({ weeklyBelowThreshold: false })).toStrictEqual([...others, 'belowThreshold', 'refundRequests']);
    expect(allowed({ refundRequests: false })).toStrictEqual([...others, 'belowThreshold', 'weeklyBelowThreshold']);
  });
});

const keys = { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) };

describe('noticesByMember about an expense to complete', () => {
  type Amounts = Readonly<Record<string, number>>;
  const linesOf = (amounts: Amounts) => Object.entries(amounts).map(([member, amount]) => ({ member, amount }));
  const bar = (fields: object): Operation => {
    revisions += 1;
    return operationSchema.parse({ id: 'bar', revisionId: `bar${String(revisions)}`, title: 'Bar', date: '2026-11-19', author: 'max', ...fields });
  };
  const everyone = ['lea', 'max', 'tom'];
  // 25,00 € paid by Zoé, who takes no part in it, for Léa, Max and Tom unless told otherwise.
  const expense = (
    amounts: Amounts,
    { participants = everyone, items, payer = 'zoe', ...fields }: { participants?: string[]; items?: object[]; payer?: string; author?: string } = {},
  ) =>
    bar({
      entry: { version: 3, kind: 'expense', payer, total: 2500, participants, lines: linesOf(amounts), ...(items && { items }) },
      ...fields,
    });
  // The version 2 the same expense becomes once complete.
  const full = (amounts: Amounts, fields: { author?: string; title?: string } = {}) =>
    bar({ entry: { version: 2, kind: 'expense', payer: 'zoe', total: 2500, lines: linesOf(amounts) }, ...fields });
  const deletion = (fields: { author?: string } = {}) => bar({ deleted: true, ...fields });
  const told = (before: Operation | undefined, ...written: Operation[]) =>
    Object.fromEntries(
      [...noticesByMember(before === undefined ? new Map() : previousOf(before), written)].map(([member, list]) => [
        member,
        list.map((notice) => notice.kind).join(),
      ]),
    );

  const maxAnswered = expense({ max: 1000 });
  const complete = full({ lea: 700, max: 1000, tom: 800 });

  it('asks those it waits for when it is created or restored, not its author nor a payer who takes no part in it', () => {
    expect(told(undefined, maxAnswered)).toStrictEqual({ lea: 'to_complete', tom: 'to_complete' });
    expect(told(deletion(), maxAnswered)).toStrictEqual({ lea: 'to_complete', tom: 'to_complete' });
    expect(told(undefined, expense({}))).toStrictEqual({ lea: 'to_complete', tom: 'to_complete' });
    expect(told(undefined, expense({ lea: 500 }))).toStrictEqual({ tom: 'to_complete' });
    expect(noticesByMember(new Map(), [maxAnswered]).get('lea' as MemberId)).toStrictEqual([
      { kind: 'to_complete', operationId: 'bar', title: 'Bar', author: 'max', setting: 'toComplete' },
    ]);
  });

  it('asks every participant and payer when it is created with something left though nobody is missing', () => {
    expect(told(undefined, expense({ lea: 500, max: 1000, tom: 500 }))).toStrictEqual({ lea: 'to_complete', tom: 'to_complete', zoe: 'to_complete' });
  });

  it('tells nothing while the others answer, nor when a part is taken back', () => {
    expect(told(maxAnswered, expense({ max: 1000, lea: 500 }, { author: 'lea' }))).toStrictEqual({});
    expect(told(expense({ max: 1000, lea: 500 }), expense({ max: 1500 }))).toStrictEqual({});
    const pizza = (member: string) => expense({ max: 1000 }, { items: [{ id: 'pizza', amount: 900, members: [member] }] });
    expect(told(pizza('lea'), pizza('tom'))).toStrictEqual({});
    expect(told(maxAnswered, expense({ max: 1000 }, { participants: ['lea', 'max'] }))).toStrictEqual({});
  });

  it('asks a participant added since, alone, unless they already have a part', () => {
    const before = expense({ max: 1000 }, { participants: ['lea', 'max'] });
    expect(told(before, maxAnswered)).toStrictEqual({ tom: 'to_complete' });
    expect(told(before, expense({ max: 1000, tom: 500 }))).toStrictEqual({});
    expect(told(before, expense({ max: 1000 }, { participants: ['lea', 'max', 'zoe'] }))).toStrictEqual({ zoe: 'to_complete' });
  });

  it('asks everyone, once, when something is left and nobody is missing any more', () => {
    const before = expense({ max: 1000, lea: 500 });
    const left = expense({ max: 1000, lea: 500, tom: 500 }, { author: 'tom' });
    expect(told(before, left)).toStrictEqual({ lea: 'to_complete', max: 'to_complete', zoe: 'to_complete' });
    expect(told(left, expense({ max: 1000, lea: 500, tom: 600 }, { author: 'tom' }))).toStrictEqual({});
    // Unticking the last one missing leaves nobody missing either.
    expect(told(before, expense({ max: 1000, lea: 500 }, { participants: ['lea', 'max'] }))).toStrictEqual({
      lea: 'to_complete',
      zoe: 'to_complete',
    });
    // A participant added with a part of their own finds the expense waiting for them as for the others.
    expect(told(left, expense({ max: 1000, lea: 500, tom: 500, ana: 100 }, { participants: [...everyone, 'ana'] }))).toStrictEqual({
      ana: 'to_complete',
    });
    // The payer, asked like everyone, then added as a participant: now the one it waits for. A new payer who takes no part is not asked again.
    expect(told(left, expense({ max: 1000, lea: 500, tom: 500 }, { participants: [...everyone, 'zoe'] }))).toStrictEqual({ zoe: 'to_complete' });
    expect(told(left, expense({ max: 1000, lea: 500, tom: 500 }, { payer: 'ana' }))).toStrictEqual({});
  });

  it('tells every participant and payer that it is complete, but the author', () => {
    expect(told(expense({ max: 1000, lea: 700 }), full({ lea: 700, max: 1000, tom: 800 }, { author: 'tom' }))).toStrictEqual({
      lea: 'completed',
      max: 'completed',
      zoe: 'completed',
    });
    // Written in version 3 too.
    expect(told(maxAnswered, expense({ lea: 700, max: 1000, tom: 800 }))).toStrictEqual({ lea: 'completed', tom: 'completed', zoe: 'completed' });
    // Tom, unticked on the way, took nothing.
    expect(told(maxAnswered, full({ lea: 1500, max: 1000 }))).toStrictEqual({ lea: 'completed', zoe: 'completed' });
  });

  it('tells that it is complete to a participant whose discount takes their whole share away', () => {
    const items = [
      { id: 'pizza', amount: 900, members: ['lea'] },
      { id: 'promo', amount: -900, members: ['lea'] },
    ];
    expect(told(expense({ max: 1000 }, { items }), expense({ max: 1000, tom: 600 }, { items }))).toStrictEqual({
      lea: 'completed',
      tom: 'completed',
      zoe: 'completed',
    });
  });

  it('tells its deletion to its participants and payers', () => {
    expect(told(maxAnswered, deletion())).toStrictEqual({ lea: 'deleted', tom: 'deleted', zoe: 'deleted' });
  });

  it('asks those a complete expense waits for again, and tells a change to the others it affected', () => {
    expect(told(complete, expense({ lea: 700, max: 1000 }))).toStrictEqual({ lea: 'changed', tom: 'to_complete', zoe: 'changed' });
    expect(told(complete, expense({ lea: 700, max: 1000, tom: 500 }))).toStrictEqual({ lea: 'to_complete', tom: 'to_complete', zoe: 'to_complete' });
    expect(told(complete, expense({ lea: 700, max: 1000 }, { participants: ['lea', 'max'] }))).toStrictEqual({
      lea: 'to_complete',
      tom: 'changed',
      zoe: 'to_complete',
    });
  });

  it('tells a complete expense like any other', () => {
    expect(told(complete, full({ lea: 700, max: 1000, tom: 800 }, { title: 'Bars' }))).toStrictEqual({
      lea: 'changed',
      tom: 'changed',
      zoe: 'changed',
    });
  });

  it('makes one notice of what one batch did, from the version before it to the last one', () => {
    expect(told(undefined, maxAnswered, complete)).toStrictEqual({ lea: 'added', tom: 'added', zoe: 'added' });
    expect(told(undefined, maxAnswered, deletion())).toStrictEqual({});
    expect(told(undefined, maxAnswered, expense({ max: 1000, lea: 500 }))).toStrictEqual({ tom: 'to_complete' });
    expect(told(maxAnswered, expense({ max: 1000, lea: 500 }), complete)).toStrictEqual({ lea: 'completed', tom: 'completed', zoe: 'completed' });
    expect(told(complete, maxAnswered, complete)).toStrictEqual({ lea: 'changed', tom: 'changed', zoe: 'changed' });
  });

  it('does not ask a member for what they gave later in the same batch, sent by a phone used by two members', () => {
    expect(told(undefined, maxAnswered, full({ lea: 700, max: 1000, tom: 800 }, { author: 'tom' }))).toStrictEqual({
      lea: 'added',
      max: 'completed',
      zoe: 'added',
    });
    expect(told(undefined, maxAnswered, expense({ max: 1000, lea: 500 }, { author: 'lea' }))).toStrictEqual({ tom: 'to_complete' });
  });

  it('tells of an income that gives money back on it like of any income, and of nothing about the income when it completes', () => {
    const refund = operationSchema.parse({
      id: 'refund',
      revisionId: 'rev-refund',
      title: 'Consigne',
      date: '2026-11-19',
      author: 'max',
      refundOf: 'bar',
      entry: { version: 1, kind: 'income', payer: 'max', total: 200, lines: [{ member: 'lea', weight: 1 }] },
    });
    expect(notified(noticesByMember(previousOf(maxAnswered), [refund]))).toStrictEqual({ lea: ['added refund Consigne'] });
    expect(notified(noticesByMember(previousOf(maxAnswered, refund), [complete]))).toStrictEqual({
      lea: ['completed bar Bar'],
      tom: ['completed bar Bar'],
      zoe: ['completed bar Bar'],
    });
  });
});

describe('pushSubscriptionSchema', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ])('accepts a subscription to the push service at %s, dropping other fields', (endpoint) => {
    expect(pushSubscriptionSchema.parse({ endpoint, expirationTime: null, keys })).toStrictEqual({ endpoint, keys });
  });

  it.each([
    ['another host', 'https://example.com/push'],
    ['a host that only ends like a push service', 'https://evilfcm.googleapis.com.example.com/x'],
    ['plain http', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['an endpoint over 1000 characters', `https://fcm.googleapis.com/${'a'.repeat(1000)}`],
    ['no address', 'not a url'],
  ])('rejects %s', (_, endpoint) => {
    expect(pushSubscriptionSchema.safeParse({ endpoint, keys }).success).toBe(false);
  });

  it.each([
    ['a short key', { ...keys, p256dh: 'a'.repeat(86) }],
    ['a secret in base64 with padding', { ...keys, auth: `${'b'.repeat(20)}==` }],
    ['a missing secret', { p256dh: keys.p256dh }],
  ])('rejects %s', (_, badKeys) => {
    expect(pushSubscriptionSchema.safeParse({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: badKeys }).success).toBe(false);
  });
});

describe('request and response schemas', () => {
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys };

  it('reads a subscription with its member, and nothing else', () => {
    expect(subscribeRequestSchema.parse({ member: 'lea', subscription })).toStrictEqual({ member: 'lea', subscription });
    expect(subscribeRequestSchema.safeParse({ member: 'lea', subscription, all: true }).success).toBe(false);
    expect(subscribeRequestSchema.safeParse({ member: 'l e a', subscription }).success).toBe(false);
  });

  it('reads a subscription with preferences, any of them missing, and refuses an unknown one or value', () => {
    const preferences = { concerning: 'added', others: 'none', reminders: false, refundRequests: false };
    expect(subscribeRequestSchema.parse({ member: 'lea', subscription, preferences })).toStrictEqual({ member: 'lea', subscription, preferences });
    expect(subscribeRequestSchema.parse({ member: 'lea', subscription, preferences: {} })).toStrictEqual({
      member: 'lea',
      subscription,
      preferences: {},
    });
    expect(subscribeRequestSchema.safeParse({ member: 'lea', subscription, preferences: { everything: true } }).success).toBe(false);
    expect(subscribeRequestSchema.safeParse({ member: 'lea', subscription, preferences: { concerning: 'changed' } }).success).toBe(false);
    expect(subscribeRequestSchema.safeParse({ member: 'lea', subscription, preferences: { reminders: 'yes' } }).success).toBe(false);
  });

  it('reads an endpoint, from any host so that a subscription kept from before can still be stopped', () => {
    expect(endpointRequestSchema.parse({ endpoint: 'https://example.com/push' })).toStrictEqual({ endpoint: 'https://example.com/push' });
    expect(endpointRequestSchema.safeParse({}).success).toBe(false);
  });

  it('reads a public key of 65 bytes in base64url', () => {
    expect(pushKeyResponseSchema.parse({ publicKey: keys.p256dh })).toStrictEqual({ publicKey: keys.p256dh });
    expect(pushKeyResponseSchema.safeParse({ publicKey: 'abc' }).success).toBe(false);
  });
});

describe('isReminder', () => {
  it('is a message with reminders alone', () => {
    const reminder = { kind: 'reminder', operationId: 'op1', title: 'Bar' };
    const added = { kind: 'added', operationId: 'op2', title: 'Bar', author: 'm1', authorName: 'Alice' };
    const told = (...notices: object[]) => isReminder(pushMessageSchema.parse({ type: 'operations', groupId: 'g1', count: 2, notices }));
    expect([told(reminder), told(reminder, reminder), told(reminder, added), told(added)]).toStrictEqual([true, true, false, false]);
    expect(isReminder(pushMessageSchema.parse({ type: 'test', groupId: 'g1' }))).toBe(false);
  });
});

describe('pushMessageSchema', () => {
  const notice = { kind: 'added', operationId: 'op1', title: 'Pizza', author: 'max', authorName: 'Max' };

  it('reads a test message and a message about operations', () => {
    expect(pushMessageSchema.parse({ type: 'test', groupId: 'g1' })).toStrictEqual({ type: 'test', groupId: 'g1' });
    const message = { type: 'operations', groupId: 'g1', count: 7, notices: Array.from({ length: MAX_PUSH_NOTICES }, () => notice) };
    expect(pushMessageSchema.parse(message)).toStrictEqual(message);
  });

  it('reads a refund request, of a whole positive number of cents, which reminds nothing', () => {
    const request = { type: 'refund_request', groupId: 'g1', creditor: 'max', creditorName: 'Max', amount: 9131 };
    expect(pushMessageSchema.parse(request)).toStrictEqual(request);
    expect(isReminder(pushMessageSchema.parse(request))).toBe(false);
    expect([0, 12.5, -1].map((amount) => pushMessageSchema.safeParse({ ...request, amount }).success)).toStrictEqual([false, false, false]);
  });

  it('reads a relaunch of the refunds, crossing or weekly, with three creditors named at most, which reminds nothing', () => {
    const relaunch = { type: 'refund_reminder', groupId: 'g1', kind: 'crossed', amount: 9910, creditorNames: ['Max', 'Léa'], creditorCount: 2 };
    expect(pushMessageSchema.parse(relaunch)).toStrictEqual(relaunch);
    expect(pushMessageSchema.parse({ ...relaunch, kind: 'weekly', creditorNames: ['A', 'B', 'C'], creditorCount: 5 }).type).toBe('refund_reminder');
    expect(isReminder(pushMessageSchema.parse(relaunch))).toBe(false);
    for (const refused of [
      { kind: 'reminder' },
      { amount: 0 },
      { amount: 99.1 },
      { creditorNames: [] },
      { creditorNames: ['A', 'B', 'C', 'D'], creditorCount: 4 },
      { creditorCount: 1 },
      { creditorCount: 3 },
      { creditorNames: ['A', 'B'], creditorCount: 4 },
    ]) {
      expect(pushMessageSchema.safeParse({ ...relaunch, ...refused }).success).toBe(false);
    }
  });

  it('reads that an expense is to complete, complete, or still waiting, the last one without author', () => {
    const notices = [
      { ...notice, kind: 'to_complete' },
      { ...notice, kind: 'completed' },
      { kind: 'reminder', operationId: 'op1', title: 'Pizza' },
    ];
    const message = { type: 'operations', groupId: 'g1', count: 3, notices };
    expect(pushMessageSchema.parse(message)).toStrictEqual(message);
    expect(
      notices.map(({ kind, operationId, title }) => ({ kind, operationId, title, author: 'max' })).map((one) => noticeSchema.safeParse(one).success),
    ).toStrictEqual([true, true, false]);
  });

  it.each([
    ['no notice', { count: 1, notices: [] }],
    ['too many notices', { count: 6, notices: Array.from({ length: MAX_PUSH_NOTICES + 1 }, () => notice) }],
    ['a count below the notices carried', { count: 1, notices: [notice, notice] }],
    ['an unknown kind', { count: 1, notices: [{ ...notice, kind: 'moved' }] }],
    ['a reminder with an author', { count: 1, notices: [{ ...notice, kind: 'reminder' }] }],
    ['an expense to complete without author', { count: 1, notices: [{ kind: 'to_complete', operationId: 'op1', title: 'Pizza' }] }],
  ])('rejects a message with %s', (_, fields) => {
    expect(pushMessageSchema.safeParse({ type: 'operations', groupId: 'g1', ...fields }).success).toBe(false);
  });
});
