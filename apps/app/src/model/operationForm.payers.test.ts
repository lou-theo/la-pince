import {
  changeSchema,
  computeEffect,
  type Effect,
  type MemberId,
  memberIdSchema,
  operationEffect,
  operationIdSchema,
  revisionIdSchema,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { liveOperations } from './group.ts';
import {
  eachShare,
  editForm,
  type FormAction,
  formReducer,
  type FormState,
  hasChanged,
  newExpense,
  newReimbursement,
  onlySplitErrors,
  payerRest,
  payersOf,
  payersTotal,
  previewShares,
  provisionalEffect,
  readEntry,
  readForm,
} from './operationForm.ts';

const alice = memberIdSchema.parse('alice');
const bob = memberIdSchema.parse('bob');
const carol = memberIdSchema.parse('carol');
const dave = memberIdSchema.parse('dave');
const three = [alice, bob, dave] as const;
const apply = (state: FormState, ...actions: FormAction[]) => actions.reduce(formReducer, state);
/** An expense of `total` paid by dave (who I am), for alice, bob and dave. */
const forThree = (total: string, id = 'e4') =>
  apply(
    newExpense({ id: operationIdSchema.parse(id), me: dave, today: '2026-11-29' }),
    { type: 'title', value: 'Courses' },
    { type: 'checkAll', members: three },
    { type: 'amount', value: total },
  );
const togglePayer = (member: MemberId): FormAction => ({ type: 'togglePayer', member });
const paid = (member: MemberId, value: string): FormAction => ({ type: 'coPayerAmount', member, value });
const send = { revisionId: revisionIdSchema.parse('rev-1'), author: dave };
const saved = (state: FormState) => {
  const read = readForm(state, send);
  return read.ok ? operationEffect(read.value) : undefined;
};
const paymentsOf = (effect: Effect | undefined) => Object.fromEntries((effect?.payments ?? []).map((payment) => [payment.member, payment.amount]));

describe('several payers', () => {
  it('e4: bob pays 40,00 of 100,00 beside dave, who pays the rest; the version 2 is written with weights of one share, even split equally', () => {
    const state = apply(forThree('100'), togglePayer(bob), paid(bob, '40'));
    expect(payersOf(state)).toStrictEqual([dave, bob]);
    const read = readEntry(state);
    expect(read).toStrictEqual({
      ok: true,
      value: {
        version: 2,
        kind: 'expense',
        payer: dave,
        coPayers: [{ member: bob, amount: 4_000 }],
        total: 10_000,
        lines: three.map((member) => ({ member, weightHundredths: 100 })),
      },
    });
    const effect = saved(state);
    expect(paymentsOf(effect)).toStrictEqual({ [bob]: 4_000, [dave]: 6_000 });
    // The same shares as the version 1 of the same split: the co-payers change who paid, never a share.
    expect(effect?.shares).toStrictEqual(saved(forThree('100'))?.shares);
    expect(read.ok ? effect : undefined).toStrictEqual(read.ok ? computeEffect(operationIdSchema.parse('e4'), read.value) : undefined);
  });

  it('says the total of the payers and what the first pays: the rest of what the others typed, unreadable amounts counting for nothing', () => {
    const state = apply(forThree('124'), togglePayer(alice), paid(alice, '30'), togglePayer(bob), paid(bob, '2,'));
    expect(payersTotal(state)).toBe(12_400);
    expect(payerRest(state)).toBe(9_400);
    expect(payerRest(apply(state, paid(bob, '4')))).toBe(9_000);
    // Without a total, or with one unreadable, nothing to take from.
    expect(payerRest(apply(state, { type: 'amount', value: '' }))).toBeUndefined();
    expect(payerRest(apply(state, { type: 'amount', value: 'abc' }))).toBeUndefined();
    // Every amount typed without a total: their sum is the total.
    const typed = apply(
      state,
      { type: 'amount', value: '' },
      { type: 'tab', mode: 'amounts' },
      ...three.map((member): FormAction => ({ type: 'memberAmount', member, value: '20' })),
    );
    expect(payersTotal(typed)).toBe(6_000);
  });

  it('adds payers in the order touched, a touch again taking one away; the first taken away hands the rest to the next, whose amount is dropped', () => {
    const state = apply(forThree('124'), togglePayer(alice), paid(alice, '30'), togglePayer(bob), paid(bob, '10'));
    expect(state.payer).toBe(dave);
    expect(state.coPayers).toStrictEqual([
      { member: alice, amount: '30' },
      { member: bob, amount: '10' },
    ]);
    expect(apply(state, togglePayer(alice)).coPayers).toStrictEqual([{ member: bob, amount: '10' }]);
    const handed = apply(state, togglePayer(dave));
    expect(handed.payer).toBe(alice);
    expect(handed.coPayers).toStrictEqual([{ member: bob, amount: '10' }]);
    expect(payerRest(handed)).toBe(11_400);
  });

  it('goes back to a single payer, written in version 1, when every other is taken away', () => {
    const state = apply(forThree('100'), togglePayer(bob), paid(bob, '40'), togglePayer(dave));
    expect(state.payer).toBe(bob);
    expect(state.coPayers).toStrictEqual([]);
    expect(readEntry(state)).toMatchObject({ ok: true, value: { version: 1, payer: bob } });
    expect(readEntry(apply(forThree('100'), togglePayer(bob), paid(bob, '40'), togglePayer(bob)))).toMatchObject({
      ok: true,
      value: { version: 1, payer: dave },
    });
  });

  it('leaves nobody once the last payer is taken away, until one is touched, which makes them the payer', () => {
    const nobody = apply(forThree('100'), togglePayer(dave));
    expect(nobody.payer).toBeUndefined();
    expect(payersOf(nobody)).toStrictEqual([]);
    expect(readEntry(nobody)).toStrictEqual({ ok: false, errors: { payer: 'required' } });
    expect(onlySplitErrors({ payer: 'required' })).toBe(false);
    expect(apply(nobody, togglePayer(carol))).toMatchObject({ payer: carol, coPayers: [] });
  });

  it('chooses a single payer again, which drops the co-payers', () => {
    expect(apply(forThree('100'), togglePayer(bob), paid(bob, '40'), { type: 'payer', member: alice })).toMatchObject({ payer: alice, coPayers: [] });
  });

  it('keeps an amount of a co-payer that is empty, unreadable or at 0 from being saved, told by co-payer, never a split error', () => {
    const state = apply(forThree('100'), togglePayer(alice), togglePayer(bob), paid(bob, '1,234'), togglePayer(carol), paid(carol, '0'));
    const read = readEntry(state);
    expect(read).toStrictEqual({ ok: false, errors: { coPayers: { [alice]: 'missing', [bob]: 'invalid', [carol]: 'zero' } } });
    expect(read.ok ? true : onlySplitErrors(read.errors)).toBe(false);
    // Spaces around an amount are no error.
    expect(readEntry(apply(forThree('100'), togglePayer(alice), paid(alice, ' 12 ')))).toMatchObject({
      ok: true,
      value: { coPayers: [{ member: alice, amount: 1_200 }] },
    });
  });

  it('keeps co-payers who pay the whole total or more from being saved: the first would pay nothing', () => {
    for (const amount of ['100', '60']) {
      const state = apply(forThree('100'), togglePayer(alice), paid(alice, '40'), togglePayer(bob), paid(bob, amount));
      expect(readEntry(state)).toStrictEqual({ ok: false, errors: { payer: 'nothing_left' } });
    }
    expect(readEntry(apply(forThree('100'), togglePayer(alice), paid(alice, '99,99')))).toMatchObject({ ok: true });
    // Against the sum of the amounts when the total is left empty.
    const typed = (value: string) =>
      apply(
        forThree(''),
        { type: 'tab', mode: 'amounts' },
        ...three.map((member): FormAction => ({ type: 'memberAmount', member, value: '10' })),
        togglePayer(alice),
        paid(alice, value),
      );
    expect(readEntry(typed('30'))).toStrictEqual({ ok: false, errors: { payer: 'nothing_left' } });
    expect(readEntry(typed('29'))).toMatchObject({ ok: true, value: { version: 2, total: 3_000, coPayers: [{ member: alice, amount: 2_900 }] } });
    // A line left empty, or unreadable, leaves the total unknown: no error on the payers, as nothing in the sheet says one.
    for (const value of ['', 'abc']) {
      const partial = apply(typed('30'), { type: 'memberAmount', member: bob, value });
      expect(payersTotal(partial)).toBeUndefined();
      const read = readEntry(partial);
      expect(read).toMatchObject({ ok: false, errors: { lines: { [bob]: value === '' ? 'missing' : 'invalid' } } });
      expect(read.ok ? {} : read.errors).not.toHaveProperty('payer');
    }
    // A separate amount without anyone, or nobody checked, leaves it unknown too.
    const lonely = apply(typed('30'), { type: 'item', index: undefined, item: { label: '', amount: '5', members: [] } });
    expect(payersTotal(lonely)).toBeUndefined();
    const nobody = apply(forThree(''), { type: 'uncheckAll', members: three }, togglePayer(alice), paid(alice, '30'));
    expect(payersTotal(nobody)).toBeUndefined();
    expect(readEntry(nobody)).toStrictEqual({ ok: false, errors: { amount: 'required', split: 'none_checked' } });
    // A total in error says nothing of what the payers share.
    expect(readEntry(apply(forThree('abc'), togglePayer(alice), paid(alice, '200')))).toStrictEqual({ ok: false, errors: { amount: 'invalid' } });
  });

  it('shows the shares while the amounts of the payers are typed, whatever they are', () => {
    const state = apply(forThree('100'), togglePayer(alice));
    expect(readEntry(state).ok).toBe(false);
    expect(previewShares(state)).toStrictEqual(saved(forThree('100'))?.shares);
    expect(eachShare(state)).toStrictEqual({ low: 3_333, high: 3_334 });
    expect(provisionalEffect(apply(state, paid(alice, '500')))?.shares).toStrictEqual(saved(forThree('100'))?.shares);
  });

  it('keeps the payers when the split goes back to equal shares, then written in version 2 with one share each', () => {
    const state = apply(
      forThree('90'),
      togglePayer(bob),
      paid(bob, '30'),
      { type: 'tab', mode: 'weights' },
      { type: 'memberWeight', member: alice, value: '1,5' },
      { type: 'item', index: undefined, item: { label: 'Vin', amount: '12', members: [alice, bob] } },
      { type: 'equalize' },
    );
    expect(state).toMatchObject({ mode: 'equal', items: [], weights: {}, payer: dave, coPayers: [{ member: bob, amount: '30' }] });
    expect(readEntry(state)).toMatchObject({
      ok: true,
      value: { version: 2, coPayers: [{ member: bob, amount: 3_000 }], lines: three.map((member) => ({ member, weightHundredths: 100 })) },
    });
  });

  it('counts a change of payers or of their amounts as a change, spaces aside', () => {
    const state = apply(forThree('100'), togglePayer(bob), paid(bob, '40'));
    expect(hasChanged(forThree('100'), state)).toBe(true);
    expect(hasChanged(state, apply(state, paid(bob, ' 40 ')))).toBe(false);
    expect(hasChanged(state, apply(state, paid(bob, '41')))).toBe(true);
  });

  it('never gives a reimbursement co-payers', () => {
    const reimbursement = newReimbursement({
      id: operationIdSchema.parse('r'),
      title: 'Remboursement',
      today: '2026-11-29',
      from: dave,
      to: bob,
      amount: 500,
    });
    expect(reimbursement.coPayers).toStrictEqual([]);
  });
});

describe('editForm on an expense paid by several', () => {
  const operationOf = (entry: object) => {
    const [operation] = liveOperations([
      changeSchema.parse({ id: 'e4', revisionId: 'r', title: 'Courses', date: '2026-11-01', seq: 3, createdSeq: 1, entry }),
    ]);
    if (operation === undefined) {
      throw new Error('the operation has no form');
    }
    return operation;
  };

  it('opens its payer and co-payers as they are, in their order, and saves back the same entry', () => {
    const entry = {
      version: 2,
      kind: 'expense',
      payer: 'dave',
      coPayers: [
        { member: 'carol', amount: 1_250 },
        { member: 'alice', amount: 4_000 },
      ],
      total: 10_000,
      lines: three.map((member) => ({ member, weightHundredths: 100 })),
    };
    const operation = operationOf(entry);
    const form = editForm(operation);
    expect(form).toMatchObject({
      payer: dave,
      coPayers: [
        { member: carol, amount: '12,50' },
        { member: alice, amount: '40,00' },
      ],
      mode: 'equal',
    });
    expect(readEntry(form)).toStrictEqual({ ok: true, value: entry });
    expect(saved(form)?.payments).toStrictEqual(operation.effect.payments);
    expect(hasChanged(form, form)).toBe(false);
  });

  it('keeps the payers when every share must be typed', () => {
    // Fixed amounts mixed with unequal weights: no tab says them.
    const operation = operationOf({
      version: 2,
      kind: 'expense',
      payer: 'alice',
      coPayers: [{ member: 'bob', amount: 2_000 }],
      total: 6_000,
      lines: [
        { member: 'alice', amount: 1_000 },
        { member: 'bob', weightHundredths: 100 },
        { member: 'carol', weightHundredths: 250 },
      ],
    });
    const form = editForm(operation);
    expect(form).toMatchObject({ mode: 'amounts', payer: alice, coPayers: [{ member: bob, amount: '20,00' }] });
    expect(saved(form)?.shares).toStrictEqual(operation.effect.shares);
    expect(saved(form)?.payments).toStrictEqual(operation.effect.payments);
  });
});
