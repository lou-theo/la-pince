import {
  balanceHistory,
  balancesOn,
  type Change,
  memberIdSchema,
  memberSchema,
  type Operation,
  type OperationId,
  operationIdSchema,
  operationSchema,
  revisionIdSchema,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { testTaggedGroup } from '../testing/group.ts';
import {
  groupTotals,
  isToComplete,
  liveOperations,
  myShare,
  overlay,
  pendingInBalances,
  sortedBalances,
  splitOperations,
  transfers,
  waitingRole,
} from './group.ts';

const members = ['Alice', 'Bruno', 'Chloé', 'Denis'].map((name, index) => memberSchema.parse({ id: `m${String(index + 1)}`, name }));
const [, bruno, chloe] = members.map((member) => member.id);

describe('liveOperations', () => {
  it('leaves out deleted operations and sorts the latest day first, then the latest entered first', () => {
    const operations = liveOperations([
      change({ id: 'a', date: '2026-11-01', createdSeq: 1 }),
      change({ id: 'b', date: '2026-11-03', createdSeq: 2 }),
      change({ id: 'c', date: '2026-11-01', createdSeq: 5 }),
      change({ id: 'd', date: '2026-11-02', deleted: true }),
    ]);
    expect(operations.map((operation) => operation.id)).toStrictEqual(['b', 'c', 'a']);
  });

  it('tells an operation modified on the server from one only added, by the seq of its revision', () => {
    const first = change({ id: 'e', date: '2026-11-01', author: 'm1', recordedAt: '2026-11-01T10:00:00Z' });
    const operations = liveOperations([
      change({ id: 'e', date: '2026-11-01', createdSeq: first.createdSeq, author: 'm3', recordedAt: '2026-11-02T08:30:00Z' }),
      change({ id: 'f', date: '2026-11-01' }),
    ]);
    expect(operations.map(({ id, edited, author, recordedAt }) => ({ id, edited, author, recordedAt }))).toStrictEqual([
      { id: 'f', edited: false, author: undefined, recordedAt: undefined },
      { id: 'e', edited: true, author: 'm3', recordedAt: '2026-11-02T08:30:00Z' },
    ]);
  });

  it('counts a revision of the outbox as modified when it follows one on the server or earlier in the outbox', () => {
    const expense = { date: '2026-11-02', entry: { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm1', amount: 100 }] } };
    const entered = (id: string, revisionId: string) => operationSchema.parse({ id, revisionId, title: 'Pain', ...expense });
    const stored = change({ id: 's', date: '2026-11-01' });
    const server = new Map<OperationId, Change>([[stored.id, stored]]);
    const edited = (outbox: Operation[]) => liveOperations(overlay(server, outbox).revisions).map((operation) => [operation.id, operation.edited]);
    expect(edited([entered('n', 'r1')])).toStrictEqual([
      ['n', false],
      ['s', false],
    ]);
    expect(edited([entered('n', 'r1'), entered('n', 'r2'), entered('s', 'r3')])).toStrictEqual([
      ['n', true],
      ['s', true],
    ]);
    // Its own revision read back from the server while still in the outbox is not a change.
    expect(edited([entered('s', stored.revisionId)])).toStrictEqual([['s', false]]);
  });

  it('keeps title, day, kind, author and the effect computed from the entry', () => {
    const [reimbursement] = liveOperations([
      change({ id: 'r', date: '2026-11-04', kind: 'reimbursement', payer: 'm2', lines: [['m1', 2_500]], author: 'm2' }),
    ]);
    expect(reimbursement).toMatchObject({ id: 'r', title: 'Opération r', date: '2026-11-04', kind: 'reimbursement', author: 'm2' });
    expect(reimbursement?.effect).toStrictEqual({
      direction: 'paid',
      payments: [{ member: 'm2', amount: 2_500 }],
      countsAsSpending: false,
      total: 2_500,
      shares: [{ member: 'm1', amount: 2_500 }],
    });
  });
});

describe('overlay', () => {
  const copy = (changes: Change[]) => new Map<OperationId, Change>(changes.map((current) => [current.id, current]));
  const revision = (id: string, revisionId: string, fields: Record<string, unknown>): Operation =>
    operationSchema.parse({ id, revisionId, title: `Saisie ${id}`, date: '2026-11-02', ...fields });
  const expense = (payer: string, lines: [string, number][]) => ({
    entry: { version: 1, kind: 'expense', payer, lines: lines.map(([member, amount]) => ({ member, amount })) },
  });

  it('shows the outbox over the server copy: its last revision of each operation wins, and an operation new to the server comes last entered', () => {
    const server = copy([
      change({ id: 'a', date: '2026-11-02', createdSeq: 3 }),
      change({ id: 'b', date: '2026-11-02', createdSeq: 4 }),
      change({ id: 'c', date: '2026-11-01', createdSeq: 5 }),
    ]);
    const outbox = [
      revision('new-1', 'r1', expense('m1', [['m1', 100]])),
      revision('a', 'r2', expense('m2', [['m1', 700]])),
      revision('new-2', 'r3', expense('m1', [['m2', 200]])),
      revision('a', 'r4', { ...expense('m2', [['m1', 900]]), title: 'Renamed' }),
      revision('c', 'r5', { deleted: true }),
    ];
    const { revisions, pending } = overlay(server, outbox);
    const operations = liveOperations(revisions, pending);
    // `a` keeps its place in the order of entry; `c`, deleted on the phone, is gone.
    expect(operations.map((operation) => [operation.id, operation.title, operation.pending])).toStrictEqual([
      ['new-2', 'Saisie new-2', true],
      ['new-1', 'Saisie new-1', true],
      ['b', 'Opération b', false],
      ['a', 'Renamed', true],
    ]);
    expect([...pending]).toStrictEqual(['new-1', 'a', 'new-2', 'c']);
  });

  it('shows a revision the server has and the outbox not given up yet as the server wrote it, and what the outbox has after it', () => {
    const sent = revision('bar', 'r1', expense('m1', [['m1', 700]]));
    const server = copy([
      { ...change({ id: 'bar', date: '2026-11-02', title: 'Added to others', createdSeq: 3 }), revisionId: revisionIdSchema.parse('r1') },
    ]);
    const shown = (changes: ReadonlyMap<OperationId, Change>, outbox: Operation[]) => {
      const { revisions, pending } = overlay(changes, outbox);
      return liveOperations(revisions, pending).map((operation) => [operation.title, operation.pending, operation.edited]);
    };
    expect(shown(server, [sent])).toStrictEqual([['Added to others', true, true]]);
    const renamed = { ...sent, revisionId: revisionIdSchema.parse('r2'), title: 'Renamed' };
    expect(shown(server, [sent, renamed])).toStrictEqual([['Renamed', true, true]]);
    // The server has both: the first, still in the outbox, does not come back over the second.
    const both = copy([
      { ...change({ id: 'bar', date: '2026-11-02', title: 'Both added', createdSeq: 3 }), revisionId: revisionIdSchema.parse('r2') },
    ]);
    expect(shown(both, [sent, renamed])).toStrictEqual([['Both added', true, true]]);
  });

  it('counts the outbox in the balances to the cent, the revision of the outbox replacing the server one', () => {
    const server = copy([
      change({
        id: 'a',
        date: '2026-11-01',
        payer: 'm1',
        lines: [
          ['m1', 1_001],
          ['m2', 2_002],
          ['m3', 3_003],
        ],
      }),
      change({ id: 'b', date: '2026-11-01', payer: 'm2', lines: [['m3', 4_999]] }),
    ]);
    const outbox = [
      revision('b', 'r1', expense('m2', [['m3', 5_001]])),
      revision('new', 'r2', {
        entry: { version: 1, kind: 'expense', payer: 'm3', total: 900, lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weight: 1 })) },
      }),
    ];
    const { revisions, pending } = overlay(server, outbox);
    const balances = sortedBalances(members, liveOperations(revisions, pending));
    // Computed by hand: Alice 60,06 - 10,01 - 3,00; Bruno 50,01 - 20,02 - 3,00; Chloé 9,00 - 30,03 - 50,01 - 3,00.
    expect(balances.map((line) => [line.member.id, line.balance])).toStrictEqual([
      ['m1', 4_705],
      ['m2', 2_699],
      ['m4', 0],
      ['m3', -7_404],
    ]);

    // The same, with the operations, the transfers and what waits, in one pass for the group's screens and its summary.
    const totals = groupTotals(members, server, outbox);
    expect(totals.operations.map((operation) => [operation.id, operation.pending])).toStrictEqual([
      ['new', true],
      ['b', true],
      ['a', false],
    ]);
    expect(totals.balances).toStrictEqual(balances);
    expect(totals.transfers).toStrictEqual(transfers(balances, members));
    expect(totals.pendingCount).toBe(2);
  });

  describe('an income and the expense it gives money back on', () => {
    // A chalet of 120,00 € paid by Alice for the four, 40,00 € given back to her.
    const four = ['m1', 'm2', 'm3', 'm4'].map((member) => ({ member, weight: 1 }));
    const chaletEntry = { version: 1, kind: 'expense', payer: 'm1', total: 12_000, lines: four };
    const refundEntry = { version: 1, kind: 'income', payer: 'm1', total: 4_000, lines: four };
    const day = { date: '2026-12-08' };
    const chalet = () => change({ id: 'chalet', ...day, entry: chaletEntry });
    const refund = () => change({ id: 'refund', ...day, refundOf: 'chalet', entry: refundEntry });
    const chaletGone = () => change({ id: 'chalet', ...day, author: 'm2', deleted: true });
    /** The balances of Alice, then of Bruno, Chloé and Denis, who are alike. */
    const balancesOf = (changes: Change[], outbox: Operation[] = []) => {
      const { balances, operations } = groupTotals(members, copy(changes), outbox);
      return { ids: operations.map(({ id }) => id), balances: Object.fromEntries(balances.map((line) => [line.member.id, line.balance])) };
    };
    const everyone = (alice: number, others: number) => ({ m1: alice, m2: others, m3: others, m4: others });

    it('lightens the balances while the expense lives', () => {
      expect(balancesOf([chalet()]).balances).toStrictEqual(everyone(9_000, -3_000));
      expect(balancesOf([chalet(), refund()])).toStrictEqual({ ids: ['refund', 'chalet'], balances: everyone(6_000, -2_000) });
    });

    it('is deleted with the expense, whichever of the deletion and the income arrives first', () => {
      const none = { ids: [], balances: everyone(0, 0) };
      const added = refund();
      expect(balancesOf([chaletGone(), added])).toStrictEqual(none);
      expect(balancesOf([added, chaletGone()])).toStrictEqual(none);
    });

    it('is deleted with the expense while the deletion, or the income itself, waits in the outbox', () => {
      const deletion = revision('chalet', 'gone', { deleted: true });
      expect(balancesOf([chalet(), refund()], [deletion])).toStrictEqual({ ids: [], balances: everyone(0, 0) });
      const waiting = revision('refund', 'mine', { refundOf: 'chalet', entry: refundEntry });
      expect(balancesOf([chaletGone()], [waiting])).toStrictEqual({ ids: [], balances: everyone(0, 0) });
    });

    it('comes back with the expense restored, unless it was deleted itself', () => {
      const restored = revision('chalet', 'back', { entry: chaletEntry });
      expect(balancesOf([chaletGone(), refund()], [restored])).toStrictEqual({ ids: ['refund', 'chalet'], balances: everyone(6_000, -2_000) });
      const refundGone = change({ id: 'refund', ...day, author: 'm1', deleted: true });
      expect(balancesOf([chaletGone(), refundGone], [restored])).toStrictEqual({ ids: ['chalet'], balances: everyone(9_000, -3_000) });
    });

    it('counts when the phone knows nothing of the expense, and without one', () => {
      expect(balancesOf([refund()])).toStrictEqual({ ids: ['refund'], balances: everyone(-3_000, 1_000) });
      const alone = change({ id: 'refund', ...day, entry: refundEntry });
      expect(balancesOf([alone, chaletGone()])).toStrictEqual({ ids: ['refund'], balances: everyone(-3_000, 1_000) });
    });
  });

  describe('an expense to complete', () => {
    const everyone = ['m1', 'm2', 'm3', 'm4'];
    const day = { date: '2026-12-08' };
    // A bar of 60,00 € paid by Bruno for the four; something else before it, so that the balances do not start from nothing.
    const bar = (lines: Record<string, number>, total = 6_000) => ({
      version: 3,
      kind: 'expense',
      payer: 'm2',
      total,
      participants: everyone,
      lines: Object.entries(lines).map(([member, amount]) => ({ member, amount })),
    });
    const opened = bar({ m2: 1_490 });
    const complete = bar({ m2: 1_490, m3: 1_790, m1: 1_250, m4: 1_470 });
    const bread = change({ id: 'bread', date: '2026-12-01', payer: 'm1', lines: [['m2', 333]] });
    const refundOf = (id: string) =>
      change({
        id: 'refund',
        ...day,
        refundOf: id,
        kind: 'income',
        payer: 'm2',
        lines: [
          ['m1', 1_000],
          ['m2', 1_000],
          ['m3', 1_000],
          ['m4', 1_000],
        ],
      });
    const read = (changes: Change[], outbox: Operation[] = []) => {
      const { balances, operations, waiting } = groupTotals(members, copy(changes), outbox);
      return {
        ids: operations.map(({ id }) => id),
        waiting: waiting.map(({ id }) => id),
        balances: Object.fromEntries(balances.map((line) => [line.member.id, line.balance])),
      };
    };
    const without = { m1: 333, m2: -333, m3: 0, m4: 0 };
    // Bruno paid 60,00 and owes 14,90 of it: 45,10 more.
    const counted = { m1: 333 - 1_250, m2: -333 + 4_510, m3: -1_790, m4: -1_470 };

    it('changes no balance until it misses nothing, then counts to the cent', () => {
      expect(read([bread]).balances).toStrictEqual(without);
      expect(read([bread, change({ id: 'bar', ...day, entry: opened })])).toStrictEqual({ ids: ['bread'], waiting: ['bar'], balances: without });
      expect(read([bread, change({ id: 'bar', ...day, entry: complete })])).toStrictEqual({ ids: ['bar', 'bread'], waiting: [], balances: counted });
    });

    it('stays out of the history of the balances read from the operations that count, which ends on the balances of the screen', () => {
      // An expense deleted later in the month, so that the history also leaves out what is no longer alive.
      const gone = change({ id: 'gone', date: '2026-12-20', payer: 'm4', deleted: true });
      const { operations, balances } = groupTotals(members, copy([bread, change({ id: 'bar', ...day, entry: opened }), refundOf('bar'), gone]), []);
      const history = balanceHistory(operations);
      expect(history.map(({ day: stepDay }) => stepDay)).toStrictEqual(['2026-12-01']);
      expect(balancesOn(history, '2026-12-31')).toStrictEqual(
        new Map(balances.filter((line) => line.balance !== 0).map((line) => [line.member.id, line.balance])),
      );
    });

    it('leaves the operations the statistics and the filters read as they are without it', () => {
      const bars = [change({ id: 'bar', ...day, entry: opened }), refundOf('bar')];
      expect(groupTotals(members, copy([bread, ...bars]), []).operations).toStrictEqual(groupTotals(members, copy([bread]), []).operations);
    });

    it('counts, completed or opened again in the outbox, as on the server', () => {
      const completed = revision('bar', 'r-complete', { entry: complete });
      const reopened = revision('bar', 'r-reopened', { entry: opened });
      expect(read([bread, change({ id: 'bar', ...day, entry: opened })], [completed])).toMatchObject({ waiting: [], balances: counted });
      expect(read([bread, change({ id: 'bar', ...day, entry: complete })], [reopened])).toMatchObject({ waiting: ['bar'], balances: without });
    });

    it('takes the income given back on it with it, in and out of the balances', () => {
      expect(read([bread, change({ id: 'bar', ...day, entry: opened }), refundOf('bar')])).toStrictEqual({
        ids: ['bread'],
        waiting: ['refund', 'bar'],
        balances: without,
      });
      // Bruno received 40,00 and keeps 10,00 of it; each other is owed 10,00.
      expect(read([bread, change({ id: 'bar', ...day, entry: complete }), refundOf('bar')]).balances).toStrictEqual({
        m1: counted.m1 + 1_000,
        m2: counted.m2 - 3_000,
        m3: counted.m3 + 1_000,
        m4: counted.m4 + 1_000,
      });
    });

    it('is gone once deleted, its income too', () => {
      const deleted = change({ id: 'bar', ...day, author: 'm1', deleted: true });
      expect(read([bread, deleted, refundOf('bar')])).toStrictEqual({ ids: ['bread'], waiting: [], balances: without });
    });

    it('says what is missing and who paid, and what an income waits for', () => {
      const { waiting } = splitOperations(
        [change({ id: 'bar', ...day, title: 'Bar', entry: opened }), refundOf('bar')],
        new Set([operationIdSchema.parse('bar')]),
      );
      expect(waiting).toMatchObject([
        { id: 'refund', kind: 'income', awaiting: { id: 'bar', title: 'Bar' }, effect: { total: 4_000 }, pending: false },
        {
          id: 'bar',
          kind: 'expense',
          completion: { left: 4_510, missing: ['m1', 'm3', 'm4'] },
          paid: { direction: 'paid', payments: [{ member: 'm2', amount: 6_000 }], total: 6_000 },
          pending: true,
        },
      ]);
      expect(waiting[1]).not.toHaveProperty('effect');
    });

    it.each([
      ['the participant who has nothing', { m2: 1_490 }, 'm1', 'mine'],
      ['a participant who has something, while another has nothing', { m2: 1_490, m1: 1_000 }, 'm1', 'others'],
      ['every participant, nobody missing but something left', { m1: 1_000, m2: 1_000, m3: 1_000, m4: 1_000 }, 'm1', 'mine'],
      ['a payer without a share', { m1: 1_000 }, 'm5', 'others', { payer: 'm5' }],
      ['a co-payer without a share', { m1: 1_000 }, 'm5', 'others', { coPayers: [{ member: 'm5', amount: 100 }] }],
      ['a payer without a share, nobody missing but something left', { m1: 1_000 }, 'm5', 'mine', { payer: 'm5', participants: ['m1'] }],
      ['someone else', { m2: 1_490 }, 'm5', 'none'],
    ])('tells what it expects of %s', (_, lines, member, role, fields: object = {}) => {
      const [waiting] = splitOperations([change({ id: 'bar', ...day, entry: { ...bar(lines), ...fields } })]).waiting;
      expect(waiting !== undefined && isToComplete(waiting) && waitingRole(waiting, memberIdSchema.parse(member))).toBe(role);
    });

    it('is among the operations alive, in the order of the list, the same array as those that count without any', () => {
      const { alive } = splitOperations([bread, change({ id: 'bar', ...day, entry: opened }), change({ id: 'late', date: '2026-12-31' })]);
      expect(alive.map(({ id }) => id)).toStrictEqual(['late', 'bar', 'bread']);
      const counting = splitOperations([bread]);
      expect(counting.alive).toBe(counting.operations);
    });

    describe('waiting to be sent', () => {
      const said = (changes: Change[], outbox: Operation[]) =>
        pendingInBalances({
          operations: groupTotals(members, copy(changes), outbox).operations,
          outbox,
          history: new Map(changes.map((current) => [current.id, [current]])),
        });
      const onServer = (entry: object) => change({ id: 'bar', ...day, entry });
      const gone = revision('bar', 'r-gone', { author: 'm1', deleted: true });

      it('is said of the balances when it leaves or enters them, not while it counts on neither side', () => {
        expect(said([onServer(complete)], [revision('bar', 'r1', { entry: opened })])).toBe(1);
        expect(said([onServer(opened)], [revision('bar', 'r1', { entry: opened }), revision('bar', 'r2', { entry: complete })])).toBe(1);
        expect(said([onServer(opened)], [revision('bar', 'r1', { entry: opened })])).toBe(0);
        expect(said([], [revision('bar', 'r1', { entry: opened })])).toBe(0);
      });

      it('is said deleted only when the server counts it', () => {
        expect(said([onServer(complete)], [gone])).toBe(1);
        expect(said([onServer(opened)], [gone])).toBe(0);
        expect(said([change({ id: 'bar', ...day, author: 'm1', deleted: true })], [gone])).toBe(0);
      });

      it('is said of its income when the server counts both, or knows no such expense', () => {
        const refund = refundOf('bar');
        const refundGone = revision('refund', 'r-refund', { author: 'm1', deleted: true });
        expect(said([onServer(complete), refund], [refundGone])).toBe(1);
        expect(said([refund], [refundGone])).toBe(1);
        expect(said([onServer(opened), refund], [refundGone])).toBe(0);
        expect(said([onServer(complete), change({ id: 'refund', ...day, entry: complete })], [refundGone])).toBe(1);
      });
    });

    it('is read as its version 2 once it misses nothing', () => {
      expect(liveOperations([change({ id: 'bar', ...day, entry: complete })])[0]?.entry.version).toBe(2);
    });
  });

  it("reads the tags of each operation against those of the group, the server's and the outbox's alike, none without them", () => {
    const stored = change({ id: 's', date: '2026-11-01', tags: { category: 't-cinema', place: 't-mountain', gone: 't-x' } });
    const server = new Map<OperationId, Change>([[stored.id, stored]]);
    const entered = operationSchema.parse({
      id: 'n',
      revisionId: 'r1',
      title: 'Pain',
      date: '2026-11-02',
      // A tag filed under another type than its own is left out.
      tags: { category: 't-mountain' },
      entry: { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm1', amount: 100 }] },
    });
    const tagsOf = (operations: readonly { readonly id: OperationId; readonly tags: object }[]) => operations.map(({ id, tags }) => [id, tags]);
    // An archived tag is still one of the group's.
    expect(tagsOf(groupTotals(members, server, [entered], testTaggedGroup).operations)).toStrictEqual([
      ['n', {}],
      ['s', { category: 't-cinema', place: 't-mountain' }],
    ]);
    expect(tagsOf(liveOperations([stored]))).toStrictEqual([['s', {}]]);
  });
});

describe('myShare', () => {
  it('reads my share of an operation, 0 when I am not involved', () => {
    const [operation] = liveOperations([
      change({
        id: 'x',
        date: '2026-11-01',
        lines: [
          ['m1', 700],
          ['m2', 300],
        ],
      }),
    ]);
    if (operation === undefined || bruno === undefined || chloe === undefined) {
      throw new Error('one operation, four members');
    }
    expect(myShare(operation.effect, bruno)).toBe(300);
    expect(myShare(operation.effect, chloe)).toBe(0);
  });
});

describe('sortedBalances and transfers', () => {
  const operations = liveOperations([
    // Alice pays 90 € for Alice, Bruno and Chloé; Bruno pays 30 € for Chloé alone.
    change({
      id: 'p',
      date: '2026-11-01',
      payer: 'm1',
      lines: [
        ['m1', 3_000],
        ['m2', 3_000],
        ['m3', 3_000],
      ],
    }),
    change({ id: 'q', date: '2026-11-02', payer: 'm2', lines: [['m3', 3_000]] }),
  ]);

  it('gives every member a balance, the largest first, members at 0 in the order they were added', () => {
    expect(sortedBalances(members, operations).map(({ member, balance }) => [member.name, balance])).toStrictEqual([
      ['Alice', 6_000],
      ['Bruno', 0],
      ['Denis', 0],
      ['Chloé', -6_000],
    ]);
  });

  it('keeps a member missing from the list under their identifier, so that the balances still sum to zero', () => {
    const lines = sortedBalances(members.slice(0, 2), operations);
    expect(lines.map(({ member, balance }) => [member.name, balance])).toStrictEqual([
      ['Alice', 6_000],
      ['Bruno', 0],
      ['m3', -6_000],
    ]);
    expect(lines.reduce((sum, line) => sum + line.balance, 0)).toBe(0);
  });

  it('suggests the transfers that bring the balances to zero, none for an empty group', () => {
    expect(transfers(sortedBalances(members, operations), members)).toStrictEqual([{ from: 'm3', to: 'm1', amount: 6_000 }]);
    expect(transfers(sortedBalances(members, []), members)).toStrictEqual([]);
  });

  it('lets a guest settle with the member they chose, who carries their balance, and ignores a choice the core does not honour', () => {
    const withGuest = members.map((member) => (member.id === 'm3' ? { ...member, settlesWith: memberIdSchema.parse('m2') } : member));
    expect(transfers(sortedBalances(withGuest, operations), withGuest)).toStrictEqual([
      { from: 'm3', to: 'm2', amount: 6_000, guest: 'm3' },
      { from: 'm2', to: 'm1', amount: 6_000 },
    ]);
    // Chained to a guest: Chloé settles with the group, Bruno keeps her.
    const chained = withGuest.map((member) => (member.id === 'm2' ? { ...member, settlesWith: memberIdSchema.parse('m3') } : member));
    expect(transfers(sortedBalances(chained, operations), chained)).toStrictEqual([{ from: 'm3', to: 'm1', amount: 6_000 }]);
    // Settling with a member missing from the list, kept for an operation naming them: Alice settles with the group.
    const listed = members.slice(0, 2).map((member) => (member.id === 'm1' ? { ...member, settlesWith: memberIdSchema.parse('m3') } : member));
    expect(transfers(sortedBalances(listed, operations), listed)).toStrictEqual([{ from: 'm3', to: 'm1', amount: 6_000 }]);
  });
});
