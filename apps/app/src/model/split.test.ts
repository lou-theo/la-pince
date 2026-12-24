import { memberIdSchema, operationIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { eachShare, type FormAction, formReducer, type FormState, newExpense } from './operationForm.ts';
import { perShare, splitGap, splitHeading } from './split.ts';

const alice = memberIdSchema.parse('m1');
const bruno = memberIdSchema.parse('m2');
const chloe = memberIdSchema.parse('m3');
const apply = (state: FormState, ...actions: FormAction[]) => actions.reduce(formReducer, state);
const expense = (total: string, mode: 'amounts' | 'weights') =>
  apply(
    newExpense({ id: operationIdSchema.parse('op-1'), me: bruno, today: '2026-11-05' }),
    { type: 'checkAll', members: [alice, bruno, chloe] },
    { type: 'amount', value: total },
    { type: 'tab', mode },
  );
const typed = (state: FormState, ...values: [string, string][]) =>
  apply(state, ...values.map(([member, value]) => ({ type: 'memberAmount', member: memberIdSchema.parse(member), value }) as const));

describe('splitHeading', () => {
  it('by amounts: equal for now, what is left to the others, over the total, left to nobody, or the total made', () => {
    const state = expense('60', 'amounts');
    expect(splitHeading(state)).toStrictEqual({ kind: 'equalForNow' });
    expect(splitHeading(typed(state, ['m1', '6']))).toStrictEqual({ kind: 'left', amount: 5_400, count: 2, each: undefined });
    expect(splitHeading(typed(state, ['m1', '30'], ['m2', '37']))).toStrictEqual({ kind: 'over', amount: 700 });
    expect(splitHeading(typed(state, ['m1', '30'], ['m2', '20'], ['m3', '5']))).toStrictEqual({ kind: 'unassigned', amount: 500 });
    expect(splitHeading(typed(state, ['m1', '30'], ['m2', '20'], ['m3', '10']))).toStrictEqual({ kind: 'matches' });
    // An amount being typed counts once it reads.
    expect(splitHeading(typed(state, ['m1', '6,']))).toStrictEqual({ kind: 'left', amount: 6_000, count: 2, each: undefined });
  });

  it('by amounts without a total: each to type; none while the total cannot be read', () => {
    expect(splitHeading(expense('', 'amounts'))).toStrictEqual({ kind: 'typeEach' });
    expect(splitHeading(expense('abc', 'amounts'))).toBeUndefined();
    expect(splitHeading(expense('0', 'amounts'))).toBeUndefined();
  });

  it('by shares: their number and the amount of one, when there is a total', () => {
    const state = apply(expense('90', 'weights'), { type: 'weight', member: bruno, step: 1 });
    expect(splitHeading(state)).toStrictEqual({ kind: 'weights', weights: '4', perShare: 2_250, rest: undefined });
    expect(splitHeading(apply(state, { type: 'amount', value: '' }))).toStrictEqual({
      kind: 'weights',
      weights: '4',
      perShare: undefined,
      rest: undefined,
    });
    expect(splitHeading(apply(state, { type: 'uncheckAll', members: [alice, bruno, chloe] }))).toStrictEqual({
      kind: 'weights',
      weights: '0',
      perShare: undefined,
      rest: undefined,
    });
    // A number of shares with decimals counts as typed; one that cannot be read counts for nothing.
    const half = apply(state, { type: 'memberWeight', member: alice, value: '0,5' });
    expect(splitHeading(half)).toStrictEqual({ kind: 'weights', weights: '3,5', perShare: 2_571, rest: undefined });
    expect(splitHeading(apply(half, { type: 'memberWeight', member: alice, value: '0,' }))).toMatchObject({ weights: '3' });
  });
});

describe('perShare', () => {
  it('rounds the amount of one share to the nearest cent, in whole numbers', () => {
    expect(perShare(1_000, 3)).toBe(333);
    expect(perShare(2_000, 3)).toBe(667);
    expect(perShare(5, 2)).toBe(3);
    expect(perShare(9_000, 4)).toBe(2_250);
  });
});

describe('splitGap', () => {
  it('says to the cent what the amounts miss of the total or take beyond it, nothing while the split makes it', () => {
    const amounts = expense('60', 'amounts');
    const full = typed(amounts, ['m1', '30'], ['m2', '20'], ['m3', '10']);
    expect(splitGap(amounts)).toBeUndefined();
    expect(splitGap(full)).toBeUndefined();
    expect(splitGap(typed(amounts, ['m1', '6']))).toBeUndefined();
    expect(splitGap(apply(full, { type: 'amount', value: '64,61' }))).toStrictEqual({ kind: 'unassigned', amount: 461 });
    expect(splitGap(apply(full, { type: 'amount', value: '44,61' }))).toStrictEqual({ kind: 'over', amount: 1_539 });
  });

  it('says nothing by shares, without anyone checked, nor of an expense to complete, which keeps what is missing to its step', () => {
    const missing = typed(expense('60', 'amounts'), ['m1', '30'], ['m2', '20'], ['m3', '5']);
    expect(splitGap(apply(missing, { type: 'tab', mode: 'weights' }))).toBeUndefined();
    expect(splitGap(apply(missing, { type: 'uncheckAll', members: [alice, bruno, chloe] }))).toBeUndefined();
    expect(splitGap({ ...missing, toComplete: true })).toBeUndefined();
  });
});

describe('eachShare', () => {
  it('leaves the share of each to an equal split only', () => {
    expect(eachShare(expense('60', 'amounts'))).toStrictEqual({ low: 2_000, high: 2_000 });
    expect(eachShare(typed(expense('60', 'amounts'), ['m1', '6']))).toBeUndefined();
  });
});
