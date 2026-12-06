import {
  computeBalances,
  type Member,
  memberIdSchema,
  memberSchema,
  operationEffect,
  operationIdSchema,
  revisionIdSchema,
  type SuggestedTransfer,
  suggestTransfers,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import type { BalanceLine } from './group.ts';
import { balanceContext, candidates, debtorCards, type PaidTransfer, settlementOf, transferRows } from './settle.ts';

const id = (value: string) => memberIdSchema.parse(value);
const opId = (value: string) => operationIdSchema.parse(value);
const membersOf = (count: number): Member[] =>
  Array.from({ length: count }, (_, index) => memberSchema.parse({ id: `m${String(index + 1)}`, name: `Membre ${String(index + 1)}` }));
const transfer = (from: string, to: string, amount: number) => ({ from, to, amount }) as SuggestedTransfer;
const paidOf = (line: SuggestedTransfer, operation: string): PaidTransfer => ({
  transfer: line,
  operation: { id: opId(operation), title: 'Remboursement', date: '2026-11-24' },
});
const settle = (line: SuggestedTransfer, operation = 'op-1') =>
  settlementOf(line, {
    id: opId(operation),
    title: 'Remboursement',
    today: '2026-11-24',
    revisionId: revisionIdSchema.parse('r-1'),
    author: id('m1'),
  });

describe('settlementOf', () => {
  it('records the transfer as a reimbursement of its amount to the cent, today, by who I am', () => {
    expect(settle(transfer('m2', 'm3', 2_318))).toStrictEqual({
      id: 'op-1',
      revisionId: 'r-1',
      title: 'Remboursement',
      date: '2026-11-24',
      author: 'm1',
      entry: { version: 1, kind: 'reimbursement', payer: 'm2', lines: [{ member: 'm3', amount: 2_318 }] },
    });
    for (const amount of [1, 99, 100, 123_456_789]) {
      expect(operationEffect(settle(transfer('m2', 'm3', amount)))).toStrictEqual({
        countsAsSpending: false,
        payments: [{ member: 'm2', amount }],
        total: amount,
        shares: [{ member: 'm3', amount }],
      });
    }
  });

  it('settles the balances it was suggested for, to the cent', () => {
    // Balances of the demo group, summing to zero: paying every suggested transfer leaves everyone settled.
    const demo = [0, 6_850, -907, 3_548, -3_597, -1_499, -575, 1, -3_390, 2_602, -1_555, -1, -1_477];
    const balances = new Map(demo.map((balance, index) => [id(`m${String(index + 1)}`), balance]));
    const settlements = suggestTransfers(balances).map((line, index) => operationEffect(settle(line, `op-${String(index)}`)));
    const after = computeBalances(settlements.filter((effect) => effect !== undefined));
    for (const [member, balance] of balances) {
      expect(balance + (after.get(member) ?? 0)).toBe(0);
    }
  });

  it('refuses what is not a reimbursement, such as a transfer of nothing', () => {
    expect(() => settle(transfer('m2', 'm3', 0))).toThrow('does not read as a reimbursement');
  });
});

describe('transferRows', () => {
  const paid = paidOf(transfer('m2', 'm3', 500), 'op-paid');
  const undone = paidOf(transfer('m2', 'm4', 100), 'op-undone');

  it('puts the lines paid on the screen first, then those due, and drops one whose reimbursement is gone', () => {
    expect(transferRows([transfer('m2', 'm4', 100)], [paid, undone], new Set([opId('op-paid')]))).toStrictEqual([
      { kind: 'paid', ...paid },
      { kind: 'due', transfer: transfer('m2', 'm4', 100) },
    ]);
    expect(transferRows([], [], new Set())).toStrictEqual([]);
  });
});

describe('debtorCards', () => {
  const members = membersOf(4);
  const live = new Set([opId('op-a')]);

  it('keeps the order the screen opened with, a new debtor last, and the card of one who paid everything', () => {
    // m1 owed the most when the screen opened, then paid m3 all of it: m2 now owes more, m4 owes for the first time.
    const now = [transfer('m2', 'm3', 900), transfer('m4', 'm3', 50)];
    const paid = [paidOf(transfer('m1', 'm3', 1_000), 'op-a')];
    expect(debtorCards(now, members, [], paid, live, [id('m1'), id('m2')])).toStrictEqual([
      { debtor: 'm1', total: 0, rows: [{ kind: 'paid', ...paid[0] }], guest: false, notes: [], toGroup: true },
      { debtor: 'm2', total: 900, rows: [{ kind: 'due', transfer: now[0] }], guest: false, notes: [], toGroup: true },
      { debtor: 'm4', total: 50, rows: [{ kind: 'due', transfer: now[1] }], guest: false, notes: [], toGroup: true },
    ]);
  });

  it('drops the card of a debtor whose only line was undone, and orders like transfersByDebtor without an order', () => {
    const paid = [paidOf(transfer('m1', 'm3', 1_000), 'op-undone')];
    const now = [transfer('m4', 'm3', 50), transfer('m2', 'm3', 900)];
    expect(debtorCards(now, members, [], paid, live, []).map((card) => card.debtor)).toStrictEqual(['m2', 'm4']);
  });

  it('does not add the card twice of a debtor who still owes after a payment', () => {
    const paid = [paidOf(transfer('m2', 'm3', 100), 'op-a')];
    const cards = debtorCards([transfer('m2', 'm4', 300)], members, [], paid, live, [id('m2')]);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.rows.map((row) => row.kind)).toStrictEqual(['paid', 'due']);
  });

  describe('with guests', () => {
    // m3 settles with m1, m4 with m2.
    const withGuests = members.map((member) =>
      member.id === 'm3' ? { ...member, settlesWith: id('m1') } : member.id === 'm4' ? { ...member, settlesWith: id('m2') } : member,
    );
    const balancesOf = (amounts: readonly number[]): BalanceLine[] => withGuests.map((member, index) => ({ member, balance: amounts[index] ?? 0 }));
    const guestOwes = { ...transfer('m3', 'm1', 384), guest: id('m3') };
    const owedToGuest = { ...transfer('m2', 'm4', 3_548), guest: id('m4') };

    it("heads the card of a member who owes by themselves at their own balance, says what they advance for their guest, and tags the guest's card", () => {
      // m1 owes 99,10 € by themselves and 3,84 € for m3, all to m2.
      const now = [guestOwes, transfer('m1', 'm2', 10_294)];
      const cards = debtorCards(now, withGuests, balancesOf([-9_910, 10_294, -384]), [], live, []);
      expect(cards.map(({ debtor, total, guest, notes, toGroup }) => ({ debtor, total, guest, notes, toGroup }))).toStrictEqual([
        { debtor: 'm1', total: 9_910, guest: false, notes: [{ guest: 'm3', amount: 384, kind: 'advances' }], toGroup: true },
        { debtor: 'm3', total: 384, guest: true, notes: [], toGroup: false },
      ]);
    });

    it('heads the card of a member who owes nothing by themselves at the sum of their lines, and says what they owe their guest', () => {
      // m2 is ahead by 1,00 € and owes 35,48 € to m4, ahead by as much: the group gives back 36,48 € to m2.
      const now = [owedToGuest, transfer('m1', 'm2', 3_648)];
      const cards = debtorCards(now, withGuests, balancesOf([-3_648, 100, 0, 3_548]), [], live, []);
      expect(cards.map(({ debtor, total, notes, toGroup }) => ({ debtor, total, notes, toGroup }))).toStrictEqual([
        { debtor: 'm1', total: 3_648, notes: [], toGroup: true },
        { debtor: 'm2', total: 3_548, notes: [{ guest: 'm4', amount: 3_548, kind: 'owes' }], toGroup: false },
      ]);
    });

    it('heads at the sum of their lines the card of a member who owes their guest more than their own debt, the group paying them the rest', () => {
      // m2 owes 10,00 € by themselves, m4 is ahead by 35,48 €: m2 pays m4 35,48 € and m1 pays m2 25,48 €, no line of m2 to the group.
      const now = [owedToGuest, transfer('m1', 'm2', 2_548)];
      const cards = debtorCards(now, withGuests, balancesOf([-2_548, -1_000, 0, 3_548]), [], live, []);
      expect(cards.map(({ debtor, total, toGroup }) => ({ debtor, total, toGroup }))).toStrictEqual([
        { debtor: 'm2', total: 3_548, toGroup: false },
        { debtor: 'm1', total: 2_548, toGroup: true },
      ]);
    });

    it('heads at the sum of their lines the card of a member even by themselves', () => {
      // m1 is at 0 and passes on to m2 the 3,84 € m3 owes.
      const now = [guestOwes, transfer('m1', 'm2', 384)];
      const cards = debtorCards(now, withGuests, balancesOf([0, 384, -384]), [], live, []);
      expect(cards.map(({ debtor, total, toGroup }) => ({ debtor, total, toGroup }))).toStrictEqual([
        { debtor: 'm1', total: 384, toGroup: true },
        { debtor: 'm3', total: 384, toGroup: false },
      ]);
    });
  });
});

describe('balanceContext', () => {
  const lines: BalanceLine[] = membersOf(3).map((member, index) => ({ member, balance: [500, -200, -300][index] ?? 0 }));

  it('says the balance of who gives, or of who receives until the giver is chosen, and nothing for a member it does not know', () => {
    expect(balanceContext(id('m2'), id('m1'), lines)?.balance).toBe(-200);
    expect(balanceContext(undefined, id('m1'), lines)?.balance).toBe(500);
    expect(balanceContext(undefined, undefined, lines)).toBeUndefined();
    expect(balanceContext(id('nobody'), undefined, lines)).toBeUndefined();
  });
});

describe('candidates', () => {
  it('offers the members in the order of the balances, without the other side nor a member who left the group', () => {
    const members = membersOf(3);
    const [m1, m2, m3] = members as [Member, Member, Member];
    const lines: BalanceLine[] = [
      { member: m3, balance: 500 },
      { member: { id: id('gone'), name: 'gone' }, balance: 100 },
      { member: m1, balance: 0 },
      { member: m2, balance: -600 },
    ];
    expect(candidates(lines, members, id('m1')).map((member) => member.id)).toStrictEqual(['m3', 'm2']);
    expect(candidates(lines, members, undefined).map((member) => member.id)).toStrictEqual(['m3', 'm1', 'm2']);
  });
});
