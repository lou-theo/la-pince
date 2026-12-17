import { computeEffect, type Entry, itemIdSchema, type MemberId, memberIdSchema, operationIdSchema } from '@la-pince/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { completionIn, type FormAction, formReducer, type FormState, type ItemDraft, newExpense, readEntry } from './operationForm.ts';
import { restQuestion } from './restQuestion.ts';
import { dishesHeading, ticketReducer } from './ticketImport.ts';

const me = memberIdSchema.parse('me');
const basile = memberIdSchema.parse('basile');
const firmin = memberIdSchema.parse('firmin');
const isidore = memberIdSchema.parse('isidore');
const four = [me, basile, firmin, isidore] as const;
const opId = operationIdSchema.parse('op-1');

const blank = newExpense({ id: opId, me, today: '2026-12-10' });
const apply = (state: FormState, ...actions: FormAction[]) => actions.reduce(formReducer, state);
/** A new expense of `amount` for `members`, on the split's step. */
const expense = (amount: string, members: readonly MemberId[] = four) =>
  apply(blank, { type: 'title', value: 'Bar' }, { type: 'amount', value: amount }, { type: 'checkAll', members }, { type: 'tab', mode: 'amounts' });
const typed = (...amounts: readonly (readonly [MemberId, string])[]): FormAction[] =>
  amounts.map(([member, value]) => ({ type: 'memberAmount', member, value }));
const item = (label: string, amount: string, members: readonly MemberId[], fields: Partial<ItemDraft> = {}): FormAction => ({
  type: 'item',
  index: undefined,
  item: { label, amount, members, ...fields },
});
const fee = { common: true } as const;
const adding = (state: FormState, onSplit = true) => restQuestion(state, { opened: blank, saved: false, onSplit });
const entryOf = (state: FormState | undefined): Entry => {
  const read = state === undefined ? undefined : readEntry(state);
  if (read?.ok !== true) {
    throw new Error(`the form does not read: ${JSON.stringify(read)}`);
  }
  return read.value;
};
const sharesOf = (state: FormState | undefined) =>
  Object.fromEntries((computeEffect(opId, entryOf(state))?.shares ?? []).map((share) => [share.member, share.amount]));

/** Burgers of 65,18 €: mine, Basile's, two nobody took, fries for both of us, and fees for the four. */
const burgers = (wrap: readonly MemberId[] = [], menu: readonly MemberId[] = []) =>
  apply(
    expense('65,18'),
    item('Burger cheddar', '13,90', [me]),
    item('Burger bacon', '13,90', [basile]),
    item('Menu poulet', '15,50', menu),
    item('Wrap', '11,90', wrap),
    item('Frites', '4,50', [me, basile]),
    item('Service', '2,49', four, fee),
    item('Livraison', '2,99', four, fee),
  );
const amountsLeft = () => apply(expense('60'), ...typed([me, '14,90'], [basile, '17,90'], [firmin, '12,50'], [isidore, '10']));

describe('what is asked before an expense is added', () => {
  it('asks of the dishes nobody took, saved to complete with an identifier each and the fees marked', () => {
    const question = adding(burgers());
    expect(question).toMatchObject({ kind: 'dishes', count: 2, missing: [firmin, isidore] });
    expect(question?.shared).toBeUndefined();
    const entry = entryOf(question?.waiting);
    expect(entry).toMatchObject({ version: 3, total: 6_518, participants: four, lines: [] });
    const items = 'items' in entry ? (entry.items ?? []) : [];
    expect(items.map((one) => one.common)).toStrictEqual([undefined, undefined, undefined, undefined, undefined, true, true]);
    expect(new Set(items.map((one) => itemIdSchema.parse(one.id))).size).toBe(7);
  });

  it('gives an identifier to each separate amount of an expense added complete, its fees marked', () => {
    const entry = entryOf(burgers([isidore], [firmin]));
    const items = entry.version === 2 ? (entry.items ?? []) : [];
    expect(new Set(items.map((one) => one.id)).size).toBe(7);
    expect(items.filter((one) => one.common === true).map((one) => one.label)).toStrictEqual(['Service', 'Livraison']);
    expect(adding(burgers([isidore], [firmin]))).toBeUndefined();
  });

  it('asks of the members without an amount: what is left shared equally as before, or left to them', () => {
    const state = apply(expense('60'), ...typed([me, '14,90']));
    const question = adding(state);
    expect(question).toMatchObject({ kind: 'people', members: [basile, firmin, isidore], amount: 4_510 });
    expect(question?.shared).toBe(state);
    expect(Object.values(sharesOf(question?.shared)).toSorted()).toStrictEqual([1_490, 1_503, 1_503, 1_504]);
    expect(entryOf(question?.waiting)).toMatchObject({ version: 3, lines: [{ member: me, amount: 1_490 }] });
    expect(question?.waiting && completionIn(question.waiting)?.missing).toStrictEqual([basile, firmin, isidore]);
  });

  it('gives what is left to the only member without an amount', () => {
    const question = adding(apply(expense('60'), ...typed([me, '14,90'], [basile, '17,90'], [firmin, '12,50'])));
    expect(question).toMatchObject({ kind: 'people', members: [isidore], amount: 1_470 });
    expect(sharesOf(question?.shared)).toStrictEqual({ [me]: 1_490, [basile]: 1_790, [firmin]: 1_250, [isidore]: 1_470 });
  });

  it('asks of what is left once everyone has an amount: shared between all, or to complete though nobody misses', () => {
    const question = adding(amountsLeft());
    expect(question).toMatchObject({ kind: 'rest', amount: 470, typed: true });
    const shares = sharesOf(question?.shared);
    const typedOnes = { [me]: 1_490, [basile]: 1_790, [firmin]: 1_250, [isidore]: 1_000 };
    expect(four.map((member) => (shares[member] ?? 0) - (typedOnes[member] ?? 0)).toSorted()).toStrictEqual([117, 117, 118, 118]);
    expect(question?.waiting && completionIn(question.waiting)).toMatchObject({ missing: [], looseRest: 470, complete: false });
  });

  it('asks of a split opened and left as it was on its own step only, never with a single member', () => {
    expect(adding(expense('60'))).toMatchObject({ kind: 'people', members: four, amount: 6_000 });
    expect(sharesOf(adding(expense('60'))?.shared)).toStrictEqual({ [me]: 1_500, [basile]: 1_500, [firmin]: 1_500, [isidore]: 1_500 });
    expect(adding(expense('60'), false)).toBeUndefined();
    expect(adding(expense('60', [me]))).toBeUndefined();
    expect(adding({ ...expense('60'), mode: 'equal' })).toBeUndefined();
  });

  it('asks nothing when the rest goes to everyone beside separate amounts', () => {
    expect(adding(apply(expense('86', [me, basile, firmin]), item('Vin', '24', [me, basile])))).toBeUndefined();
    expect(adding(apply(expense('60'), item('Promo', '5', four, { discount: true })))).toBeUndefined();
  });

  it('asks of who has nothing but fees, once everything is given', () => {
    const state = burgers([firmin], [firmin]);
    const question = adding(state);
    expect(question).toMatchObject({ kind: 'nothing', members: [isidore], fees: true });
    expect(question?.shared).toBe(state);
    expect(adding(apply(expense('4'), item('Livraison', '4', four, fee)))).toBeUndefined();
  });

  it('leaves to the form the error of a member who gets nothing, and what cannot be read', () => {
    expect(adding(apply(expense('30'), ...typed([me, '20'], [basile, '10'])))).toBeUndefined();
    expect(adding(apply(expense(''), ...typed([me, '20'])))).toBeUndefined();
    // A cent left for two: it cannot be shared, only left to complete.
    const cent = adding(apply(expense('30,01'), ...typed([me, '20'], [basile, '10'])));
    expect(cent?.kind).toBe('people');
    expect(cent?.shared).toBeUndefined();
  });

  it('asks of a discount for nobody, after the dishes', () => {
    const promo = apply(expense('60'), item('Promo', '5', [], { discount: true }));
    expect(adding(promo)).toMatchObject({ kind: 'discounts', count: 1, amount: '5', missing: four });
    expect(adding(apply(promo, item('Reine', '12', [])))).toMatchObject({ kind: 'dishes', count: 1 });
  });

  it('only shares them in a split by shares, which cannot wait', () => {
    const shares: FormAction = { type: 'tab', mode: 'weights' };
    const question = adding(apply(expense('60'), item('Vin', '20', []), item('Promo', '5', [], { discount: true }), shares));
    // The discount is given with the dish, which the question says.
    expect(question).toMatchObject({ kind: 'dishes', count: 1, missing: [], discounts: true });
    expect(question?.waiting).toBeUndefined();
    expect(sharesOf(question?.shared)).toStrictEqual({ [me]: 1_375, [basile]: 1_375, [firmin]: 1_375, [isidore]: 1_375 });
    expect(adding(apply(expense('60'), shares))).toBeUndefined();
  });

  it('never asks of an income or a reimbursement', () => {
    expect(adding({ ...amountsLeft(), kind: 'income' })).toBeUndefined();
    expect(adding({ ...amountsLeft(), kind: 'reimbursement' })).toBeUndefined();
  });
});

describe('what is asked before a saved expense is modified', () => {
  const opened = apply(expense('60'), ...typed([me, '14,90']));
  const changing = (state: FormState, from = opened) => restQuestion(state, { opened: from, saved: true, onSplit: true });

  it('never for a title nor a total whose rest is shared, only once the split changed', () => {
    expect(changing(apply(opened, { type: 'title', value: 'Pub' }))).toBeUndefined();
    expect(changing(apply(opened, { type: 'amount', value: '62' }))).toBeUndefined();
    expect(changing(apply(opened, ...typed([basile, '10'])))).toMatchObject({ kind: 'people', members: [firmin, isidore], amount: 3_510 });
  });

  it('never for the name of a separate amount', () => {
    const wine = apply(expense('60'), item('Vin', '20', [me, basile]), ...typed([me, '10']));
    const named = { ...wine, items: wine.items.map((one) => ({ ...one, label: 'Vin rouge', description: 'Côtes du Rhône' })) };
    expect(changing(named, wine)).toBeUndefined();
    expect(changing({ ...named, items: named.items.map((one) => ({ ...one, amount: '21' })) }, wine)?.kind).toBe('people');
  });

  it('always for what could not be saved: a total raised over amounts all typed', () => {
    const full = apply(expense('60'), ...typed([me, '15'], [basile, '15'], [firmin, '15'], [isidore, '15']));
    expect(changing(apply(full, { type: 'amount', value: '62' }), full)).toMatchObject({ kind: 'rest', amount: 200 });
  });

  it('never on an expense to complete, unless an answer waiting here had completed it', () => {
    const waiting: FormState = { ...amountsLeft(), toComplete: true };
    expect(changing(waiting, waiting)).toBeUndefined();
    const complete = apply(waiting, { type: 'amount', value: '55,30' });
    expect(changing(complete, complete)).toBeUndefined();
    const raised = changing(waiting, complete);
    expect(raised).toMatchObject({ kind: 'rest', amount: 470 });
    expect(raised?.waiting).toBe(waiting);
    expect(entryOf(raised?.shared).version).toBe(2);
    const one = changing(apply(complete, { type: 'release', member: isidore }), complete);
    expect(one).toMatchObject({ kind: 'people', members: [isidore], amount: 1_000 });
    expect(sharesOf(one?.shared)[isidore]).toBe(1_000);
    const two = changing(apply(complete, { type: 'release', member: isidore }, { type: 'release', member: firmin }), complete);
    expect(two).toMatchObject({ kind: 'people', members: [firmin, isidore], amount: 2_250 });
    expect(two?.shared).toBeUndefined();
    const none = changing(apply(complete, { type: 'release', member: isidore }, ...typed([firmin, '22,50'])), complete);
    expect(none).toMatchObject({ kind: 'nothing', members: [isidore], fees: false });
    expect(none?.shared).toBeUndefined();
  });
});

describe('a dish typed for nobody', () => {
  it('is out of what the others share, and given to all by « Partager » once someone has one', () => {
    const state = apply(expense('60'), item('Reine', '12', []));
    expect(dishesHeading(state)).toStrictEqual({ kind: 'toAssign', count: 1, shareWith: undefined });
    const served = apply(state, item('Calzone', '13', [me]));
    expect(dishesHeading(served)).toStrictEqual({ kind: 'toAssign', count: 1, shareWith: 4 });
    const given = ticketReducer(served, { type: 'assignAll' });
    expect(given.items[0]?.members).toStrictEqual(four);
    expect(dishesHeading(given)).toBeUndefined();
  });
});

const amount = fc.constantFrom('', '', '0', '0,01', '3', '4,5', '12,34', 'abc', '20');
const members = fc.subarray([...four]);
const states = fc
  .record({
    total: fc.constantFrom('', '0,02', '10', '47,31', '60', '100'),
    checked: members,
    mode: fc.constantFrom<FormState['mode'][]>('equal', 'amounts', 'amounts', 'amounts', 'weights'),
    amounts: fc.tuple(amount, amount, amount, amount),
    items: fc.array(fc.record({ amount, members, discount: fc.boolean(), common: fc.boolean() }), { maxLength: 4 }),
    weights: fc.tuple(...four.map(() => fc.constantFrom('1', '1', '2', '1,5', '0'))),
    coPayer: fc.constantFrom(undefined, undefined, '5'),
  })
  .map(({ total, checked, mode, amounts, items, weights, coPayer }): FormState => ({
    ...blank,
    title: 'Bar',
    amount: total,
    checked,
    mode,
    amounts: mode === 'equal' ? {} : Object.fromEntries(four.map((member, rank) => [member, amounts[rank] ?? ''])),
    weights: Object.fromEntries(four.map((member, rank) => [member, weights[rank] ?? '1'])),
    items:
      mode === 'equal'
        ? []
        : items.map((one) => ({
            label: '',
            amount: one.amount,
            members: one.members.filter((member) => checked.includes(member)),
            ...(one.discount ? { discount: true } : one.common ? fee : {}),
          })),
    coPayers: coPayer === undefined ? [] : [{ member: basile, amount: coPayer }],
  }));

describe('whatever is typed', () => {
  it('saves to complete only through the answer that says so, the other one leaving nothing out', () => {
    fc.assert(
      fc.property(states, fc.boolean(), (state, onSplit) => {
        const ordinary = readEntry(state);
        expect(ordinary.ok && ordinary.value.version === 3).toBe(false);
        const question = adding(state, onSplit);
        const shared = question?.shared && readEntry(question.shared);
        expect(shared === undefined || (shared.ok && shared.value.version !== 3)).toBe(true);
        const waiting = question?.waiting && readEntry(question.waiting);
        expect(waiting?.ok !== true || waiting.value.version === 3).toBe(true);
        // An expense that could be added before still can, to the same cent.
        expect(!ordinary.ok || question === undefined || question.shared === state).toBe(true);
      }),
      { numRuns: 2_000 },
    );
  });
});
