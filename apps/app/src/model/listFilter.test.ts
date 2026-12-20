import { memberIdSchema, operationIdSchema, tagIdSchema, tagTypeIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { testTaggedGroup } from '../testing/group.ts';
import { liveOperations, splitOperations } from './group.ts';
import { deletedOperations } from './history.ts';
import {
  amountBound,
  commonKind,
  filterOperations,
  hasAdvanced,
  headlineFocus,
  isActive,
  type ListFilter,
  listHeading,
  listing,
  NO_FILTER,
  normalized,
  toggleTag,
  withKnownTags,
  withoutDeleted,
} from './listFilter.ts';

const m1 = memberIdSchema.parse('m1');
const me = memberIdSchema.parse('m2');
const m3 = memberIdSchema.parse('m3');

// The list, latest first: what each filter keeps is named by the ids.
const operations = liveOperations([
  // Alice paid for the three, 10,00 + 20,00 + 15,00.
  change({
    id: 'shopping',
    date: '2026-11-05',
    title: 'Courses du Marché',
    payer: 'm1',
    lines: [
      ['m1', 1_000],
      ['m2', 2_000],
      ['m3', 1_500],
    ],
  }),
  // I paid for Chloé alone: I advanced it without a share.
  change({ id: 'cinema', date: '2026-11-04', title: 'Cinéma', payer: 'm2', lines: [['m3', 1_200]] }),
  // I paid my own coffee.
  change({ id: 'coffee', date: '2026-11-03', title: 'Café', payer: 'm2', lines: [['m2', 250]] }),
  // Chloé paid for Alice.
  change({ id: 'pizza', date: '2026-11-02', title: 'PIZZA', payer: 'm3', lines: [['m1', 2_000]] }),
  // Chloé paid me back.
  change({ id: 'back', date: '2026-11-01', title: 'Remboursement', kind: 'reimbursement', payer: 'm3', lines: [['m2', 1_200]] }),
]);

// The day of the phone, which the period counts from.
const today = '2026-11-05';

const ids = (filter: Partial<ListFilter>, on = today) =>
  filterOperations(operations, { ...NO_FILTER, ...filter }, me, on).map((operation) => operation.id);

describe('filterOperations', () => {
  it('keeps under « Me concerne » an expense whose discount brings my share below zero, and filters it by what was paid', () => {
    const [owed] = liveOperations([
      change({
        id: 'owed',
        date: '2026-11-05',
        entry: {
          version: 2,
          kind: 'expense',
          payer: 'm1',
          total: 2_000,
          lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 })),
          items: [{ amount: -1_500, members: ['m2'] }],
        },
      }),
    ]);
    if (owed === undefined) {
      throw new Error('a live operation');
    }
    const kept = (filter: Partial<ListFilter>) => filterOperations([owed], { ...NO_FILTER, ...filter }, me, today).map((operation) => operation.id);
    expect(kept({ involvesMe: true })).toStrictEqual(['owed']);
    expect(kept({ involved: [me] })).toStrictEqual(['owed']);
    expect(kept({ minAmount: '5', maxAmount: '5' })).toStrictEqual(['owed']);
    expect(kept({ minAmount: '20' })).toStrictEqual([]);
  });

  it('keeps the whole list, in its order, without a filter', () => {
    expect(ids({})).toStrictEqual(['shopping', 'cinema', 'coffee', 'pizza', 'back']);
  });

  it('keeps what I have a share of under « Me concerne », what I paid with me as the payer, and only what meets both together', () => {
    expect(ids({ involvesMe: true })).toStrictEqual(['shopping', 'coffee', 'back']);
    expect(ids({ payers: [me] })).toStrictEqual(['cinema', 'coffee']);
    // Neither the cinema I advanced without a share, nor the shopping Alice paid.
    expect(ids({ involvesMe: true, payers: [me] })).toStrictEqual(['coffee']);
    expect(ids({ involvesMe: true, payers: [m1, m3] })).toStrictEqual(['shopping', 'back']);
    expect(ids({ involvesMe: true, payers: [me, m3] })).toStrictEqual(['coffee', 'back']);
  });

  it('keeps any of the payers chosen', () => {
    expect(ids({ payers: [m1, m3] })).toStrictEqual(['shopping', 'pizza', 'back']);
  });

  it('keeps an expense paid by several when one of the payers chosen is among them, a co-payer included', () => {
    const together = liveOperations([
      change({
        id: 'together',
        date: '2026-11-06',
        entry: {
          version: 2,
          kind: 'expense',
          payer: 'm1',
          coPayers: [{ member: 'm2', amount: 100 }],
          total: 300,
          lines: [{ member: 'm3', amount: 300 }],
        },
      }),
    ]);
    const kept = (filter: Partial<ListFilter>) => filterOperations(together, { ...NO_FILTER, ...filter }, me, today).map((operation) => operation.id);
    expect(kept({ payers: [me] })).toStrictEqual(['together']);
    expect(kept({ payers: [m1] })).toStrictEqual(['together']);
    expect(kept({ payers: [m3] })).toStrictEqual([]);
    // Co-paid without a share of mine, it does not concern me.
    expect(kept({ involvesMe: true, payers: [me] })).toStrictEqual([]);
  });

  it('keeps the operations where all the members chosen have a share, or at least one of them', () => {
    expect(ids({ involved: [m1, m3] })).toStrictEqual(['shopping']);
    expect(ids({ involved: [m1, m3], involvedMode: 'any' })).toStrictEqual(['shopping', 'cinema', 'pizza']);
    // A payer without a share is not involved.
    expect(ids({ involved: [m3], involvedMode: 'any' })).toStrictEqual(['shopping', 'cinema']);
  });

  it('keeps one kind of operation', () => {
    expect(ids({ kind: 'reimbursement' })).toStrictEqual(['back']);
    expect(ids({ kind: 'expense' })).toStrictEqual(['shopping', 'cinema', 'coffee', 'pizza']);
  });

  it('finds a part of the title whatever its case and accents', () => {
    expect(ids({ search: ' cinema ' })).toStrictEqual(['cinema']);
    expect(ids({ search: 'Pizza' })).toStrictEqual(['pizza']);
    expect(ids({ search: 'MARCHÉ' })).toStrictEqual(['shopping']);
    expect(ids({ search: 'café' })).toStrictEqual(['coffee']);
    expect(ids({ search: '   ' })).toStrictEqual(ids({}));
  });

  it('bounds the total of the operation to the cent, both bounds included, an unreadable bound being ignored', () => {
    expect(ids({ minAmount: '20' })).toStrictEqual(['shopping', 'pizza']);
    expect(ids({ minAmount: '20,01' })).toStrictEqual(['shopping']);
    expect(ids({ maxAmount: '12' })).toStrictEqual(['cinema', 'coffee', 'back']);
    expect(ids({ maxAmount: '11,99' })).toStrictEqual(['coffee']);
    expect(ids({ minAmount: '2,50', maxAmount: '2,50' })).toStrictEqual(['coffee']);
    expect(ids({ minAmount: '12 €', maxAmount: '20' })).toStrictEqual(['cinema', 'pizza', 'back']);
    expect(ids({ minAmount: 'abc', maxAmount: '1,234' })).toStrictEqual(ids({}));
  });

  it('keeps the days of the period, both bounds included', () => {
    expect(ids({ period: { kind: 'days', from: '2026-11-04' } })).toStrictEqual(['shopping', 'cinema']);
    expect(ids({ period: { kind: 'days', from: '2026-11-02', to: '2026-11-03' } })).toStrictEqual(['coffee', 'pizza']);
    expect(ids({ period: { kind: 'days', from: '2026-11-03', to: '2026-11-03' } })).toStrictEqual(['coffee']);
  });

  it('counts « 30 jours » back from the day of the phone, today included, « 12 mois » from the day after the same day a year before, « Tout » every day', () => {
    // The 1st is the 30th day before the 30th, the 31st of October the 31st.
    expect(ids({ period: { kind: 'last30' } }, '2026-11-30')).toStrictEqual(['shopping', 'cinema', 'coffee', 'pizza', 'back']);
    expect(ids({ period: { kind: 'last30' } }, '2026-12-01')).toStrictEqual(['shopping', 'cinema', 'coffee', 'pizza']);
    // Past midnight, the same choice keeps other days.
    expect(ids({ period: { kind: 'last30' } }, '2026-12-04')).toStrictEqual(['shopping']);
    // « 12 mois » by default: the 5th a year later still keeps the day after the 5th, not the 5th itself.
    expect(ids({}, '2027-11-01')).toStrictEqual(['shopping', 'cinema', 'coffee', 'pizza']);
    expect(ids({}, '2027-11-04')).toStrictEqual(['shopping']);
    expect(ids({}, '2027-11-05')).toStrictEqual([]);
    expect(ids({ period: { kind: 'all' } }, '2030-01-01')).toStrictEqual(['shopping', 'cinema', 'coffee', 'pizza', 'back']);
  });
});

describe('the pills and the sheet', () => {
  it('tells a criterion of the sheet from the pills', () => {
    // « 12 mois » is where the filters start, not a filter set.
    expect(isActive(NO_FILTER)).toBe(false);
    expect(NO_FILTER.period).toStrictEqual({ kind: 'last12' });
    expect(hasAdvanced({ ...NO_FILTER, involvesMe: true, toComplete: true })).toBe(false);
    expect(isActive({ ...NO_FILTER, involvesMe: true })).toBe(true);
    expect(isActive({ ...NO_FILTER, toComplete: true })).toBe(true);
    const advanced: Partial<ListFilter>[] = [
      { search: 'pizza' },
      { kind: 'expense' },
      { payers: [me] },
      { payers: [m1] },
      { payers: [me, m1] },
      { involved: [me] },
      { minAmount: '1' },
      { maxAmount: '0' },
      { period: { kind: 'last30' } },
      { period: { kind: 'all' } },
      { period: { kind: 'days', from: '2026-01-01' } },
      { tags: [{ type: tagTypeIdSchema.parse('category'), tag: null }] },
    ];
    for (const criterion of advanced) {
      expect(hasAdvanced({ ...NO_FILTER, ...criterion })).toBe(true);
      expect(isActive({ ...NO_FILTER, ...criterion })).toBe(true);
    }
    // Blank or unreadable, a field sets nothing.
    expect(hasAdvanced({ ...NO_FILTER, search: ' ', minAmount: 'x', maxAmount: ' ' })).toBe(false);
    // The mode alone, without members, sets nothing either.
    expect(hasAdvanced({ ...NO_FILTER, involvedMode: 'any' })).toBe(false);
  });

  it('reads a bound typed in euros, to the cent, never through a float', () => {
    expect(amountBound('20')).toBe(2_000);
    expect(amountBound('0,1')).toBe(10);
    expect(amountBound('1 234,56 €')).toBe(123_456);
    expect(amountBound('19.99€')).toBe(1_999);
    expect(amountBound('')).toBeUndefined();
    expect(amountBound('-5')).toBeUndefined();
  });

  it('compares titles without accents nor case', () => {
    expect(normalized('  Œufs à la Crème Brûlée ')).toBe('œufs a la creme brulee');
  });
});

describe('headlineFocus', () => {
  it('puts first what I paid for the payers reduced to me alone, whatever narrows it beside people', () => {
    for (const filter of [{}, { period: { kind: 'last30' } }, { search: 'café' }, { kind: 'expense' }, { minAmount: '10' }] as const) {
      expect(headlineFocus({ ...NO_FILTER, payers: [me], ...filter }, me)).toBe('paid');
    }
  });

  it('puts first my share for « Me concerne » or the involved reduced to me, in either mode, without payers', () => {
    expect(headlineFocus({ ...NO_FILTER, involvesMe: true }, me)).toBe('share');
    expect(headlineFocus({ ...NO_FILTER, involvesMe: true, period: { kind: 'all' }, search: 'café' }, me)).toBe('share');
    expect(headlineFocus({ ...NO_FILTER, involved: [me] }, me)).toBe('share');
    expect(headlineFocus({ ...NO_FILTER, involved: [me], involvedMode: 'any' }, me)).toBe('share');
    expect(headlineFocus({ ...NO_FILTER, involvesMe: true, involved: [me] }, me)).toBe('share');
  });

  it('puts first the total otherwise: « Me concerne » with me as the payer, other people, or no criterion on people', () => {
    const others: Partial<ListFilter>[] = [
      { involvesMe: true, payers: [me] },
      { payers: [me], involved: [me] },
      { payers: [me], involved: [m1] },
      { payers: [m1] },
      { payers: [me, m1] },
      { involvesMe: true, payers: [m1] },
      { involved: [m1] },
      { involved: [me, m1], involvedMode: 'any' },
      { involvesMe: true, involved: [m1] },
      { search: 'café' },
      { period: { kind: 'days', from: '2026-11-01' } },
      { kind: 'expense' },
      {},
    ];
    expect(others.map((filter) => headlineFocus({ ...NO_FILTER, ...filter }, me))).toStrictEqual(others.map(() => 'total'));
  });
});

describe('listHeading', () => {
  const heading = (filter: Partial<ListFilter>, balance = 0) => {
    const full = { ...NO_FILTER, ...filter };
    return listHeading(full, listing(operations, [], full, me, today), me, balance);
  };

  it('says my balance without a filter, owing or ahead from the cent, settled at zero exactly', () => {
    expect(heading({}, -1)).toStrictEqual({ kind: 'balance', balance: -1, standing: 'owes' });
    expect(heading({}, 0)).toStrictEqual({ kind: 'balance', balance: 0, standing: 'settled' });
    expect(heading({}, 1)).toStrictEqual({ kind: 'balance', balance: 1, standing: 'ahead' });
    expect(heading({}, -9_910)).toStrictEqual({ kind: 'balance', balance: -9_910, standing: 'owes' });
  });

  it('says nothing over an empty list, filtered or not', () => {
    expect(listHeading(NO_FILTER, listing([], [], NO_FILTER, me, today), me, -1)).toStrictEqual({ kind: 'none' });
    expect(heading({ period: { kind: 'days', from: '2027-01-01' } })).toStrictEqual({ kind: 'none' });
  });

  it('counts the expenses shown, to the cent, the figure the filter chooses first, the reimbursements left out', () => {
    // The shopping and the coffee, the reimbursement shown but not counted.
    expect(heading({ involvesMe: true })).toStrictEqual({
      kind: 'share',
      share: 2_000 + 250,
      count: 2,
      total: 4_500 + 250,
      deletedAside: false,
      toComplete: 0,
    });
    // The cinema I advanced for Chloé and my coffee.
    expect(heading({ payers: [me] })).toStrictEqual({
      kind: 'paid',
      paid: 1_200 + 250,
      count: 2,
      forOthers: 1_200,
      deletedAside: false,
      toComplete: 0,
    });
    expect(heading({ involvesMe: true, payers: [me] })).toStrictEqual({
      kind: 'total',
      total: 250,
      count: 1,
      share: 250,
      deletedAside: false,
      toComplete: 0,
    });
    expect(heading({ search: 'a' })).toStrictEqual({
      kind: 'total',
      total: 4_500 + 1_200 + 250 + 2_000,
      count: 4,
      share: 2_000 + 250,
      deletedAside: false,
      toComplete: 0,
    });
  });

  it('counts the reimbursements when nothing shown is spending', () => {
    expect(heading({ kind: 'reimbursement' })).toStrictEqual({
      kind: 'apart',
      reimbursements: { total: 1_200, count: 1 },
      incomes: { total: 0, count: 0 },
      deletedAside: false,
      toComplete: 0,
    });
    expect(heading({ involvesMe: true, kind: 'reimbursement' })).toStrictEqual({
      kind: 'apart',
      reimbursements: { total: 1_200, count: 1 },
      incomes: { total: 0, count: 0 },
      deletedAside: false,
      toComplete: 0,
    });
  });
});

describe('incomes in a filtered list', () => {
  // I received 40,00 € back for the three; Alice received 5,00 € for Chloé alone.
  const refund = change({
    id: 'refund',
    date: '2026-11-06',
    title: 'Chalet',
    kind: 'income',
    payer: 'm2',
    lines: [
      ['m1', 1_000],
      ['m2', 1_000],
      ['m3', 2_000],
    ],
  });
  const deposit = change({ id: 'deposit', date: '2026-11-06', title: 'Consigne', kind: 'income', payer: 'm1', lines: [['m3', 500]] });
  const together = [...liveOperations([refund, deposit]), ...operations];
  const shown = (filter: Partial<ListFilter>) => listing(together, [], { ...NO_FILTER, ...filter }, me, today);
  const kept = (filter: Partial<ListFilter>) => shown(filter).live.map(({ id }) => id);
  const heading = (filter: Partial<ListFilter>) => listHeading({ ...NO_FILTER, ...filter }, shown(filter), me, 0);

  it('keeps them alone by their type, and never with the expenses nor the reimbursements', () => {
    expect(kept({ kind: 'income' })).toStrictEqual(['deposit', 'refund']);
    expect(kept({ kind: 'expense' })).toStrictEqual(['shopping', 'cinema', 'coffee', 'pizza']);
    expect(kept({ kind: 'reimbursement' })).toStrictEqual(['back']);
  });

  it('never keeps one by who paid, whoever received it, and keeps it for those who have a share', () => {
    expect(kept({ payers: [me] })).toStrictEqual(['cinema', 'coffee']);
    expect(kept({ payers: [m1] })).toStrictEqual(['shopping']);
    expect(kept({ involvesMe: true })).toStrictEqual(['refund', 'shopping', 'coffee', 'back']);
    expect(kept({ involvesMe: true, payers: [me] })).toStrictEqual(['coffee']);
    expect(kept({ involved: [m3], kind: 'income' })).toStrictEqual(['deposit', 'refund']);
  });

  it('keeps as mine one I received without having a share of it, never with me as the payer, the members of the sheet being those who share', () => {
    const forOthers = change({ id: 'for-others', date: '2026-11-07', title: 'Avoir', kind: 'income', payer: 'm2', lines: [['m1', 900]] });
    const mine = (filter: Partial<ListFilter>) =>
      listing(liveOperations([forOthers, deposit]), [], { ...NO_FILTER, ...filter }, me, today).live.map(({ id }) => id);
    expect(mine({ involvesMe: true })).toStrictEqual(['for-others']);
    expect(mine({ involvesMe: true, payers: [me] })).toStrictEqual([]);
    expect(mine({ involved: [me] })).toStrictEqual([]);
  });

  it('counts the expenses alone as soon as one shows, and the incomes apart from the reimbursements otherwise', () => {
    expect(heading({ search: 'a' })).toMatchObject({ kind: 'total', total: 4_500 + 1_200 + 250 + 2_000, count: 4 });
    expect(heading({ kind: 'income' })).toStrictEqual({
      kind: 'apart',
      reimbursements: { count: 0, total: 0 },
      incomes: { count: 2, total: 4_500 },
      deletedAside: false,
      toComplete: 0,
    });
    expect(heading({ search: 'e', involved: [me], minAmount: '12', maxAmount: '40' })).toStrictEqual({
      kind: 'apart',
      reimbursements: { count: 1, total: 1_200 },
      incomes: { count: 1, total: 4_000 },
      deletedAside: false,
      toComplete: 0,
    });
  });
});

describe('deleted operations in the list', () => {
  // A concert Alice paid, 30,00 € on me, renamed then deleted by Chloé; a dinner I paid with Alice, deleted by me; a bill the import deleted.
  const concertAdded = change({ id: 'concert', date: '2026-11-04', title: 'Avant', payer: 'm1', lines: [['m2', 3_000]] });
  const concert = [
    concertAdded,
    change({ id: 'concert', date: '2026-11-04', title: 'Concert', payer: 'm1', lines: [['m2', 3_000]], createdSeq: concertAdded.createdSeq }),
    change({ id: 'concert', date: '2026-11-04', title: 'Concert', author: 'm3', recordedAt: '2026-11-05T10:00:00Z', deleted: true }),
  ];
  const dinnerAdded = change({
    id: 'dinner',
    date: '2026-11-01',
    title: 'Dîner',
    payer: 'm2',
    lines: [
      ['m1', 500],
      ['m2', 500],
    ],
  });
  const dinner = [
    dinnerAdded,
    change({ id: 'dinner', date: '2026-11-01', title: 'Dîner', author: 'm2', deleted: true, createdSeq: dinnerAdded.createdSeq }),
  ];
  const billAdded = change({ id: 'bill', date: '2026-11-03', title: 'Facture', payer: 'm1', lines: [['m2', 9_900]] });
  const bill = [billAdded, change({ id: 'bill', date: '2026-11-03', title: 'Facture', deleted: true, createdSeq: billAdded.createdSeq })];
  const deleted = deletedOperations(
    new Map([
      [operationIdSchema.parse('concert'), concert],
      [operationIdSchema.parse('dinner'), dinner],
      [operationIdSchema.parse('bill'), bill],
    ]),
    [],
    [],
  );
  const shown = (filter: Partial<ListFilter>) => listing(operations, deleted, { ...NO_FILTER, ...filter }, me, today);
  const lines = (filter: Partial<ListFilter>) =>
    shown(filter).lines.map(({ operation, deletion }) => (deletion === undefined ? operation.id : `${operation.id} by ${String(deletion.author)}`));
  const all = { kind: 'total', total: 4_500 + 1_200 + 250 + 2_000, count: 4, share: 2_000 + 250 } as const;

  it('hides them, shows them among the others by day then order of entry, or alone; never those the import deleted', () => {
    expect(lines({})).toStrictEqual(['shopping', 'cinema', 'coffee', 'pizza', 'back']);
    expect(lines({ deleted: 'with' })).toStrictEqual(['shopping', 'concert by m3', 'cinema', 'coffee', 'pizza', 'dinner by m2', 'back']);
    expect(lines({ deleted: 'only' })).toStrictEqual(['concert by m3', 'dinner by m2']);
    expect(shown({ deleted: 'only' }).live).toStrictEqual([]);
    // A live operation entered after the concert, on its day, comes before it.
    const late = liveOperations([change({ id: 'late', date: '2026-11-04', title: 'Tard', payer: 'm1', lines: [['m1', 100]] })]);
    expect(
      listing([...operations.slice(0, 1), ...late, ...operations.slice(1)], deleted, { ...NO_FILTER, deleted: 'with' }, me, today).lines.map(
        ({ operation }) => operation.id,
      ),
    ).toStrictEqual(['shopping', 'late', 'concert', 'cinema', 'coffee', 'pizza', 'dinner', 'back']);
    // Alive on this phone, a revision of its outbox winning over a deletion of the server read meanwhile: shown once, alive.
    const concertAlive = liveOperations([change({ id: 'concert', date: '2026-11-04', title: 'Concert', payer: 'm1', lines: [['m2', 3_000]] })]);
    expect(
      listing([...operations, ...concertAlive], deleted, { ...NO_FILTER, deleted: 'only' }, me, today).lines.map(({ operation }) => operation.id),
    ).toStrictEqual(['dinner']);
    expect(deleted.map(({ deletion }) => deletion)).toStrictEqual([
      { author: 'm3', recordedAt: '2026-11-05T10:00:00Z' },
      { author: 'm2', recordedAt: undefined },
    ]);
  });

  it('judges a deleted operation on its last version before the deletion', () => {
    expect(lines({ deleted: 'only', search: 'concert' })).toStrictEqual(['concert by m3']);
    expect(lines({ deleted: 'only', search: 'avant' })).toStrictEqual([]);
    expect(lines({ deleted: 'with', involvesMe: true })).toStrictEqual(['shopping', 'concert by m3', 'coffee', 'dinner by m2', 'back']);
    expect(lines({ deleted: 'with', payers: [m3] })).toStrictEqual(['pizza', 'back']);
    expect(lines({ deleted: 'only', minAmount: '20' })).toStrictEqual(['concert by m3']);
    expect(shown({ deleted: 'only' }).lines[0]?.operation).toMatchObject({ title: 'Concert', effect: { total: 3_000 } });
  });

  it('counts none in the heading, said « hors supprimées » while some show, nothing over deleted ones alone', () => {
    const heading = (filter: Partial<ListFilter>) => {
      const full = { ...NO_FILTER, ...filter };
      return listHeading(full, listing(operations, deleted, full, me, today), me, 0);
    };
    expect(heading({ deleted: 'with' })).toStrictEqual({ ...all, deletedAside: true, toComplete: 0 });
    // The concert and the dinner would add 30,00 € and 5,00 € to my share: none of it.
    expect(heading({ deleted: 'with', involvesMe: true })).toStrictEqual({
      kind: 'share',
      share: 2_250,
      count: 2,
      total: 4_750,
      deletedAside: true,
      toComplete: 0,
    });
    expect(heading({ deleted: 'with', payers: [me] })).toStrictEqual({
      kind: 'paid',
      paid: 1_450,
      count: 2,
      forOthers: 1_200,
      deletedAside: true,
      toComplete: 0,
    });
    expect(heading({ deleted: 'with', kind: 'reimbursement' })).toStrictEqual({
      kind: 'apart',
      reimbursements: { total: 1_200, count: 1 },
      incomes: { total: 0, count: 0 },
      deletedAside: false,
      toComplete: 0,
    });
    // No deleted operation kept: the figure says nothing of them.
    expect(heading({ deleted: 'with', search: 'pizza' })).toStrictEqual({
      kind: 'total',
      total: 2_000,
      count: 1,
      share: 0,
      deletedAside: false,
      toComplete: 0,
    });
    expect(heading({ deleted: 'only' })).toStrictEqual({ kind: 'none' });
  });

  it('sets a criterion of the sheet, cleared by « Tout effacer », and leaves the statistics without', () => {
    expect(hasAdvanced({ ...NO_FILTER, deleted: 'with' })).toBe(true);
    expect(hasAdvanced({ ...NO_FILTER, deleted: 'only' })).toBe(true);
    expect(NO_FILTER.deleted).toBe('hidden');
    const filter: ListFilter = { ...NO_FILTER, involvesMe: true, deleted: 'only' };
    expect(withoutDeleted(filter)).toStrictEqual({ ...filter, deleted: 'hidden' });
    expect(withoutDeleted(NO_FILTER)).toBe(NO_FILTER);
    expect(isActive(withoutDeleted({ ...NO_FILTER, deleted: 'with' }))).toBe(false);
  });
});

describe('tags', () => {
  const category = tagTypeIdSchema.parse('category');
  const place = tagTypeIdSchema.parse('place');
  const choice = (type: typeof category, tag: string | null) => ({ type, tag: tag === null ? null : tagIdSchema.parse(tag) });
  // Groceries (Courses, Montagne), a restaurant (Restaurant), a cinema (Cinéma, archived), an expense without a tag, one whose tag the group no
  // longer has, and a reimbursement.
  const group = { tagTypes: testTaggedGroup.tagTypes ?? [], tags: testTaggedGroup.tags ?? [] };
  const tagged = liveOperations(
    [
      change({ id: 'groceries', date: '2026-11-05', payer: 'm1', lines: [['m2', 1_000]], tags: { category: 't-groceries', place: 't-mountain' } }),
      change({ id: 'restaurant', date: '2026-11-04', payer: 'm1', lines: [['m2', 1_000]], tags: { category: 't-restaurant' } }),
      change({ id: 'cinema', date: '2026-11-03', payer: 'm1', lines: [['m2', 1_000]], tags: { category: 't-cinema' } }),
      change({ id: 'plain', date: '2026-11-02', payer: 'm1', lines: [['m2', 1_000]] }),
      change({ id: 'gone', date: '2026-11-02', payer: 'm1', lines: [['m2', 1_000]], tags: { category: 't-gone' } }),
      change({ id: 'back', date: '2026-11-01', kind: 'reimbursement', payer: 'm3', lines: [['m2', 1_200]] }),
    ],
    new Set(),
    group,
  );
  const kept = (tags: ListFilter['tags'], more: Partial<ListFilter> = {}) =>
    filterOperations(tagged, { ...NO_FILTER, ...more, tags }, me, today).map((operation) => operation.id);

  it('keeps one tag or another within a type, an archived one included, and both types at once', () => {
    expect(kept([choice(category, 't-restaurant')])).toStrictEqual(['restaurant']);
    expect(kept([choice(category, 't-restaurant'), choice(category, 't-cinema')])).toStrictEqual(['restaurant', 'cinema']);
    expect(kept([choice(category, 't-groceries'), choice(place, 't-mountain')])).toStrictEqual(['groceries']);
    expect(kept([choice(category, 't-restaurant'), choice(place, 't-mountain')])).toStrictEqual([]);
  });

  it('keeps under « Sans <type> » the expenses without a tag of the type the group has, alone or with a tag of the same type', () => {
    expect(kept([choice(category, null)])).toStrictEqual(['gone', 'plain']);
    expect(kept([choice(place, null)])).toStrictEqual(['restaurant', 'cinema', 'gone', 'plain']);
    expect(kept([choice(category, null), choice(category, 't-cinema')])).toStrictEqual(['cinema', 'gone', 'plain']);
  });

  it('never keeps a reimbursement, even among the reimbursements alone', () => {
    expect(kept([choice(place, null)], { kind: 'reimbursement' })).toStrictEqual([]);
    expect(kept([], { kind: 'reimbursement' })).toStrictEqual(['back']);
  });

  it('judges a deleted expense on its last version before the deletion', () => {
    const added = change({ id: 'party', date: '2026-11-04', title: 'Fête', payer: 'm1', lines: [['m2', 3_000]], tags: { category: 't-restaurant' } });
    const deleted = deletedOperations(
      new Map([
        [
          operationIdSchema.parse('party'),
          [added, change({ id: 'party', date: '2026-11-04', author: 'm3', deleted: true, createdSeq: added.createdSeq })],
        ],
      ]),
      [],
      [],
      group,
    );
    const shown = (tags: ListFilter['tags']) =>
      listing(tagged, deleted, { ...NO_FILTER, deleted: 'with', tags }, me, today).lines.map(({ operation }) => operation.id);
    expect(shown([choice(category, 't-restaurant')])).toStrictEqual(['party', 'restaurant']);
    expect(shown([choice(category, null)])).toStrictEqual(['gone', 'plain']);
  });

  it('chooses a tag or « Sans <type> », and drops it at a second touch', () => {
    const one = toggleTag(NO_FILTER, choice(category, 't-restaurant'));
    const two = toggleTag(one, choice(category, null));
    expect(two.tags).toStrictEqual([choice(category, 't-restaurant'), choice(category, null)]);
    expect(toggleTag(two, choice(category, 't-restaurant')).tags).toStrictEqual([choice(category, null)]);
    expect(toggleTag(one, choice(category, 't-restaurant'))).toStrictEqual(NO_FILTER);
  });

  it('leaves out of the filter a tag or a type the group no longer has, and gives the same filter when nothing goes', () => {
    const filter = { ...NO_FILTER, tags: [choice(category, 't-restaurant'), choice(place, null), choice(place, 't-mountain')] };
    expect(withKnownTags(filter, group)).toBe(filter);
    expect(withKnownTags(NO_FILTER, group)).toBe(NO_FILTER);
    const withoutPlace = { tagTypes: group.tagTypes.filter((type) => type.id !== place), tags: group.tags.filter((tag) => tag.type !== place) };
    expect(withKnownTags(filter, withoutPlace).tags).toStrictEqual([choice(category, 't-restaurant')]);
    const withoutRestaurant = { ...group, tags: group.tags.filter((tag) => tag.id !== 't-restaurant') };
    expect(withKnownTags(filter, withoutRestaurant).tags).toStrictEqual([choice(place, null), choice(place, 't-mountain')]);
    // A tag named under another type than its own is unknown too.
    expect(withKnownTags({ ...NO_FILTER, tags: [choice(place, 't-restaurant')] }, group).tags).toStrictEqual([]);
  });
});

describe('an expense to complete in the list', () => {
  // Alice paid a bar for her and Chloé, who has nothing yet; I paid pizzas for the two of them; 10,00 came back on the bar, received by Alice.
  const entry = (fields: object) => ({
    version: 3,
    kind: 'expense',
    total: 6_000,
    participants: ['m1', 'm3'],
    lines: [{ member: 'm1', amount: 1_000 }],
    ...fields,
  });
  const bread = change({ id: 'bread', date: '2026-11-02', title: 'Pain', payer: 'm1', lines: [['m2', 300]] });
  const { alive } = splitOperations(
    [
      bread,
      change({ id: 'bar', date: '2026-11-05', title: 'Bar', tags: { category: 't-restaurant' }, entry: entry({ payer: 'm1' }) }),
      change({ id: 'pizzas', date: '2026-11-03', title: 'Pizzas', entry: entry({ payer: 'm2' }) }),
      change({ id: 'refund', date: '2026-11-04', title: 'Geste', kind: 'income', refundOf: 'bar', payer: 'm1', lines: [['m3', 1_000]] }),
    ],
    new Set(),
    testTaggedGroup,
  );
  const shown = (filter: Partial<ListFilter>) => listing(alive, [], { ...NO_FILTER, ...filter }, me, today);
  const kept = (filter: Partial<ListFilter>) => shown(filter).lines.map(({ operation }) => operation.id);

  it('keeps its place by day, counted apart in the heading, its amount never among those that count', () => {
    expect(kept({})).toStrictEqual(['bar', 'refund', 'pizzas', 'bread']);
    expect(shown({}).live.map(({ id }) => id)).toStrictEqual(['bread']);
    const dated = shown({ period: { kind: 'last30' } });
    expect(dated.lines).toHaveLength(4);
    expect(listHeading({ ...NO_FILTER, period: { kind: 'last30' } }, dated, me, 0)).toStrictEqual({
      kind: 'total',
      total: 300,
      count: 1,
      share: 300,
      deletedAside: false,
      toComplete: 2,
    });
  });

  it('shows an expense to complete however old under « À compléter » and « 12 mois », not under a period chosen', () => {
    const later = (filter: Partial<ListFilter>) =>
      listing(alive, [], { ...NO_FILTER, ...filter }, me, '2030-01-01').lines.map(({ operation }) => operation.id);
    expect(later({ toComplete: true })).toStrictEqual(['bar', 'pizzas']);
    expect(listing(alive, [], { ...NO_FILTER, toComplete: true }, me, '2030-01-01').older).toBeUndefined();
    expect(later({ toComplete: true, period: { kind: 'last30' } })).toStrictEqual([]);
    expect(later({})).toStrictEqual([]);
  });

  it('adds up what was paid when it is alone, and how many expect who I am', () => {
    const over = (filter: Partial<ListFilter>, member = me) => listHeading({ ...NO_FILTER, ...filter }, shown(filter), member, 0);
    const waiting = { kind: 'waiting', deletedAside: false };
    // Chloé misses something in both; I only paid the pizzas.
    expect(over({ minAmount: '60' })).toStrictEqual({ ...waiting, total: 12_000, count: 2, mine: 0 });
    expect(over({ minAmount: '60' }, m3)).toStrictEqual({ ...waiting, total: 12_000, count: 2, mine: 2 });
    // The income that waits for the bar is neither counted nor added, and has no heading alone.
    expect(over({ period: { kind: 'days', from: '2026-11-04' } })).toStrictEqual({ ...waiting, total: 6_000, count: 1, mine: 0 });
    expect(over({ kind: 'income' })).toStrictEqual({ kind: 'none' });
  });

  it('adds up what was paid, the discounts taken off', () => {
    const items = [{ id: 'i1', label: 'Code', amount: -1_500, members: ['m1'] }];
    const coded = splitOperations([change({ id: 'coded', date: '2026-11-05', title: 'Code', entry: entry({ payer: 'm1', items }) })]);
    const filter: ListFilter = { ...NO_FILTER, search: 'code' };
    expect(listHeading(filter, listing(coded.alive, [], filter, me, today), me, 0)).toMatchObject({ kind: 'waiting', total: 4_500, count: 1 });
  });

  it('never counts one deleted, its heading then said « hors supprimées »', () => {
    const history = new Map([
      [
        operationIdSchema.parse('gone'),
        [
          change({ id: 'gone', date: '2026-11-04', title: 'Glaces', author: 'm1', entry: entry({ payer: 'm1' }) }),
          change({ id: 'gone', date: '2026-11-04', title: 'Glaces', author: 'm1', deleted: true }),
        ],
      ],
    ]);
    const filter: ListFilter = { ...NO_FILTER, deleted: 'with', minAmount: '60' };
    const deleted = deletedOperations(history, [], []);
    expect(deleted).toHaveLength(1);
    expect(listHeading(filter, listing(alive, deleted, filter, me, today), me, 0)).toStrictEqual({
      kind: 'waiting',
      total: 12_000,
      count: 2,
      mine: 0,
      deletedAside: true,
    });
    const only: ListFilter = { ...filter, deleted: 'only' };
    expect(listHeading(only, listing(alive, deleted, only, me, today), me, 0)).toStrictEqual({ kind: 'none' });
  });

  it('leaves my balance over a list without filter that only waits', () => {
    const waiting = listing(
      alive.filter((operation) => operation.id !== bread.id),
      [],
      NO_FILTER,
      me,
      today,
    );
    expect(waiting.live).toStrictEqual([]);
    expect(listHeading(NO_FILTER, waiting, me, 1_250)).toMatchObject({ kind: 'balance', balance: 1_250 });
  });

  it('concerns its participants and its payers', () => {
    expect(kept({ involvesMe: true })).toStrictEqual(['pizzas', 'bread']);
    expect(listing(alive, [], { ...NO_FILTER, involvesMe: true }, m3, today).lines.map(({ operation }) => operation.id)).toStrictEqual([
      'bar',
      'refund',
      'pizzas',
    ]);
    expect(kept({ involved: [m1] })).toStrictEqual(['bar', 'pizzas']);
    // Who only paid takes no part in it.
    expect(kept({ involved: [me] })).toStrictEqual(['bread']);
  });

  it('follows the payers, the amount, the type, the tags and the title as any expense', () => {
    expect(kept({ payers: [me] })).toStrictEqual(['pizzas']);
    expect(kept({ payers: [m1] })).toStrictEqual(['bar', 'bread']);
    expect(kept({ minAmount: '60', maxAmount: '60' })).toStrictEqual(['bar', 'pizzas']);
    expect(kept({ kind: 'income' })).toStrictEqual(['refund']);
    expect(kept({ tags: [{ type: tagTypeIdSchema.parse('category'), tag: tagIdSchema.parse('t-restaurant') }] })).toStrictEqual(['bar']);
    expect(kept({ search: 'pizz' })).toStrictEqual(['pizzas']);
    expect(kept({ deleted: 'only' })).toStrictEqual([]);
  });

  it('is alone under « À compléter », without the income that waits for it, the other criteria narrowing it', () => {
    expect(kept({ toComplete: true })).toStrictEqual(['bar', 'pizzas']);
    expect(kept({ toComplete: true, involvesMe: true })).toStrictEqual(['pizzas']);
    expect(kept({ toComplete: true, payers: [m1] })).toStrictEqual(['bar']);
    expect(kept({ toComplete: true, search: 'pizz' })).toStrictEqual(['pizzas']);
    expect(kept({ toComplete: true, kind: 'income' })).toStrictEqual([]);
    const filter: ListFilter = { ...NO_FILTER, toComplete: true };
    expect(listHeading(filter, shown(filter), m3, 0)).toStrictEqual({ kind: 'waiting', total: 12_000, count: 2, mine: 2, deletedAside: false });
    // Nothing that counts is among them, for the statistics neither.
    expect(filterOperations(operations, filter, me, today)).toStrictEqual([]);
  });

  it('is no longer under « À compléter » once deleted, whatever the setting of deletions', () => {
    const history = new Map([
      [
        operationIdSchema.parse('gone'),
        [
          change({ id: 'gone', date: '2026-11-04', title: 'Glaces', author: 'm1', entry: entry({ payer: 'm1' }) }),
          change({ id: 'gone', date: '2026-11-04', title: 'Glaces', author: 'm1', deleted: true }),
        ],
      ],
    ]);
    const deleted = deletedOperations(history, [], []);
    const lines = (filter: Partial<ListFilter>) =>
      listing(alive, deleted, { ...NO_FILTER, ...filter }, me, today).lines.map(({ operation }) => operation.id);
    expect(lines({ deleted: 'only' })).toStrictEqual(['gone']);
    expect(lines({ deleted: 'only', toComplete: true })).toStrictEqual([]);
    expect(lines({ deleted: 'with', toComplete: true })).toStrictEqual(['bar', 'pizzas']);
  });
});

describe('commonKind', () => {
  it('gives the kind every operation has, « mixed » when they differ, none for no operation', () => {
    expect(commonKind([{ kind: 'expense' }, { kind: 'expense' }])).toBe('expense');
    expect(commonKind([{ kind: 'reimbursement' }])).toBe('reimbursement');
    expect(commonKind([{ kind: 'income' }, { kind: 'income' }])).toBe('income');
    expect(commonKind([{ kind: 'expense' }, { kind: 'income' }])).toBe('mixed');
    expect(commonKind([])).toBeUndefined();
  });
});

describe('« 12 mois » and the older lines', () => {
  // A year after, the 12 months start on the 4th: the shopping and the cinema are in them, the other three before.
  const later = '2027-11-03';
  const shown = (filter: Partial<ListFilter>) => listing(operations, [], { ...NO_FILTER, ...filter }, me, later);

  it('counts apart the lines before the 12 months, with the first day of the 12 months', () => {
    const list = shown({});
    expect(list.lines.map(({ operation }) => operation.id)).toStrictEqual(['shopping', 'cinema']);
    expect(list.live.map(({ id }) => id)).toStrictEqual(['shopping', 'cinema']);
    expect(list.older).toStrictEqual({ count: 3, kind: 'mixed', before: '2026-11-04' });
    // The first day of the 12 months is in them.
    expect(listing(operations, [], NO_FILTER, me, '2027-11-04').older).toStrictEqual({ count: 4, kind: 'mixed', before: '2026-11-05' });
  });

  it('counts the older lines the other filters keep, pills and criteria of the sheet alike', () => {
    // Of the three, my coffee and Chloé paying me back concern me; the pizza does not.
    expect(shown({ involvesMe: true }).older).toStrictEqual({ count: 2, kind: 'mixed', before: '2026-11-04' });
    expect(shown({ search: 'pizza' }).older).toStrictEqual({ count: 1, kind: 'expense', before: '2026-11-04' });
    expect(shown({ search: 'cinéma' }).older).toBeUndefined();
  });

  it('counts none under another period, nor when every line is in the 12 months', () => {
    expect(shown({ period: { kind: 'all' } }).older).toBeUndefined();
    expect(shown({ period: { kind: 'all' } }).lines).toHaveLength(5);
    expect(shown({ period: { kind: 'last30' } }).older).toBeUndefined();
    expect(listing(operations, [], NO_FILTER, me, today).older).toBeUndefined();
  });

  it('keeps my balance over a list without a filter whose lines are all older, nothing once filtered', () => {
    const empty = listing(operations, [], NO_FILTER, me, '2030-01-01');
    expect(empty.lines).toStrictEqual([]);
    expect(empty.older).toStrictEqual({ count: 5, kind: 'mixed', before: '2029-01-02' });
    expect(listHeading(NO_FILTER, empty, me, -1)).toStrictEqual({ kind: 'balance', balance: -1, standing: 'owes' });
    const filter = { ...NO_FILTER, involvesMe: true };
    expect(listHeading(filter, listing(operations, [], filter, me, '2030-01-01'), me, -1)).toStrictEqual({ kind: 'none' });
  });
});
