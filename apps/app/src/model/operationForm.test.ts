import {
  captureVersionSchema,
  type Change,
  changeSchema,
  convertTricount,
  emojiSchema,
  MAX_WEIGHT,
  type MemberId,
  memberIdSchema,
  operationEffect,
  operationIdSchema,
  revisionIdSchema,
} from '@la-pince/core';
import corpus from '@la-pince/core/fixtures/tricount-demo.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { liveOperations } from './group.ts';
import {
  deletionOf,
  eachShare,
  editForm,
  type FormAction,
  formReducer,
  type FormState,
  hasChanged,
  isCustomized,
  newExpense,
  newReimbursement,
  onlySplitErrors,
  previewEffect,
  provisionalEffect,
  readEntry,
  readForm,
  savedMode,
  shareOf,
  typedSum,
  typedTotal,
  weightOf,
} from './operationForm.ts';
import type { TagChoices } from './tagForm.ts';

const alice = memberIdSchema.parse('m1');
const bruno = memberIdSchema.parse('m2');
const chloe = memberIdSchema.parse('m3');
const id = operationIdSchema.parse('op-1');
const tagChoices = (record: Record<string, string | null>): TagChoices => record as TagChoices;
const send = { revisionId: revisionIdSchema.parse('rev-1'), author: bruno };
const apply = (state: FormState, ...actions: FormAction[]) => actions.reduce(formReducer, state);
const expense = () => newExpense({ id, me: bruno, today: '2026-11-05' });
const everyone = { type: 'checkAll', members: [alice, bruno, chloe] } as const;
/** Effect of the revision the form would send, computed as the server and every phone will. */
const saved = (state: FormState) => {
  const read = readForm(state, send);
  return read.ok ? operationEffect(read.value) : undefined;
};
const view = (value: Change) => {
  const [operation] = liveOperations([value]);
  if (operation === undefined) {
    throw new Error('a deleted operation has no form');
  }
  return operation;
};

describe('a new expense', () => {
  it('is paid by who I am, on the day, for me alone', () => {
    expect(expense()).toStrictEqual({
      id,
      kind: 'expense',
      title: '',
      date: '2026-11-05',
      amount: '',
      payer: bruno,
      coPayers: [],
      mode: 'equal',
      checked: [bruno],
      amounts: {},
      weights: {},
      items: [],
    });
  });

  it('becomes the revision to send, equal weights on the total, author who I am', () => {
    const state = apply(
      expense(),
      everyone,
      { type: 'title', value: '  Courses ' },
      { type: 'amount', value: '10' },
      { type: 'payer', member: alice },
    );
    expect(readForm(state, send)).toStrictEqual({
      ok: true,
      value: {
        id,
        revisionId: 'rev-1',
        title: 'Courses',
        date: '2026-11-05',
        author: bruno,
        entry: { version: 1, kind: 'expense', payer: alice, total: 1_000, lines: [alice, bruno, chloe].map((member) => ({ member, weight: 1 })) },
      },
    });
  });

  it('previews each share as it will be saved, the leftover cent included', () => {
    const state = apply(expense(), everyone, { type: 'title', value: 'Courses' }, { type: 'amount', value: '10' });
    const preview = previewEffect(state);
    expect(preview?.shares.map((share) => share.amount).toSorted()).toStrictEqual([333, 333, 334]);
    // The member who gets the leftover cent in the preview is the one charged by what is saved, whatever the operation id.
    for (const other of ['op-2', 'op-3', 'op-4', 'op-5', 'op-6']) {
      const withId = { ...state, id: operationIdSchema.parse(other) };
      expect(previewEffect(withId)).toStrictEqual(saved(withId));
    }
    expect(preview).toStrictEqual(saved(state));
    expect(previewEffect(apply(state, { type: 'uncheckAll', members: everyone.members }))).toBeUndefined();
  });

  it('checks and unchecks members one by one or all at once', () => {
    const state = apply(
      expense(),
      { type: 'uncheckAll', members: everyone.members },
      { type: 'toggle', member: chloe },
      { type: 'toggle', member: alice },
      { type: 'toggle', member: chloe },
    );
    expect(state.checked).toStrictEqual([alice]);
    expect(apply(state, { type: 'checkAll', members: [chloe, alice, bruno] }).checked).toStrictEqual([chloe, alice, bruno]);
  });

  it('checks and unchecks a group of members, those out of it keeping their place, amounts, shares and separate amounts', () => {
    const state = apply(
      expense(),
      everyone,
      { type: 'amount', value: '30' },
      { type: 'tab', mode: 'amounts' },
      { type: 'memberAmount', member: alice, value: '5' },
      { type: 'memberAmount', member: chloe, value: '7' },
      { type: 'weight', member: alice, step: 1 },
      { type: 'weight', member: chloe, step: 1 },
      { type: 'item', index: undefined, item: { label: 'Vin', amount: '6', members: [alice, chloe] } },
    );
    const without = apply(state, { type: 'uncheckAll', members: [chloe] });
    expect(without).toMatchObject({ checked: [alice, bruno], amounts: { [alice]: '5' }, items: [{ members: [alice] }] });
    expect([Object.keys(without.amounts), Object.keys(without.weights)]).toStrictEqual([[alice], [alice]]);
    // Back with an empty line, the others as they were.
    const back = apply(without, { type: 'checkAll', members: [chloe] });
    expect(back).toStrictEqual({ ...without, checked: [alice, bruno, chloe] });
    expect(apply(state, { type: 'checkAll', members: [alice, chloe] })).toStrictEqual({ ...state, checked: [bruno, alice, chloe] });
  });

  it('tells each field that keeps it from being saved', () => {
    expect(readForm(apply(expense(), { type: 'uncheckAll', members: everyone.members }, { type: 'date', value: '' }), send)).toStrictEqual({
      ok: false,
      errors: { amount: 'required', split: 'none_checked', title: 'required', date: 'invalid' },
    });
    expect(
      readForm(
        apply(expense(), { type: 'title', value: 'x'.repeat(101) }, { type: 'amount', value: '12,345' }, { type: 'date', value: '2026-02-30' }),
        send,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { amount: 'invalid', title: 'too_long', date: 'invalid' },
    });
    expect(readEntry(apply(expense(), { type: 'amount', value: '0,00' }))).toStrictEqual({ ok: false, errors: { amount: 'zero' } });
    expect(readForm(apply(expense(), { type: 'amount', value: '5' }), send)).toStrictEqual({ ok: false, errors: { title: 'required' } });
  });

  it('says each equal share, or the two shares a leftover cent makes', () => {
    expect(eachShare(apply(expense(), everyone, { type: 'amount', value: '9' }))).toStrictEqual({ low: 300, high: 300 });
    expect(eachShare(apply(expense(), everyone, { type: 'amount', value: '10' }))).toStrictEqual({ low: 333, high: 334 });
    expect(eachShare(apply(expense(), { type: 'amount', value: 'abc' }))).toBeUndefined();
    // 0,02 € for three: one member's share is 0.
    expect(eachShare(apply(expense(), everyone, { type: 'amount', value: '0,02' }))).toStrictEqual({ low: 0, high: 1 });
  });
});

describe('an expense split by amounts', () => {
  const byAmounts = (total = '10') =>
    apply(expense(), everyone, { type: 'title', value: 'Restaurant' }, { type: 'amount', value: total }, { type: 'tab', mode: 'amounts' });

  it('saves as an equal split while no amount is typed', () => {
    const state = byAmounts();
    expect(isCustomized(state)).toBe(false);
    expect(savedMode(state)).toBe('equal');
    expect(readEntry(state)).toStrictEqual(readEntry(apply(state, { type: 'equalize' })));
    // Nothing typed and no total: the total is asked for, as on an equal split.
    expect(readEntry(byAmounts(''))).toStrictEqual({ ok: false, errors: { amount: 'required' } });
  });

  it('fixes each amount typed, the others sharing what is left, each provisional share being the cent that is saved', () => {
    const state = apply(byAmounts(), { type: 'memberAmount', member: alice, value: '4' });
    expect(isCustomized(state)).toBe(true);
    expect(readEntry(state)).toStrictEqual({
      ok: true,
      value: {
        version: 1,
        kind: 'expense',
        payer: bruno,
        total: 1_000,
        lines: [
          { member: alice, amount: 400 },
          { member: bruno, weight: 1 },
          { member: chloe, weight: 1 },
        ],
      },
    });
    expect([shareOf(provisionalEffect(state), bruno), shareOf(provisionalEffect(state), chloe)]).toStrictEqual([300, 300]);
    // 6,67 € left to two: the member charged the leftover cent beside their line is the one charged by what is saved, whatever the operation id.
    const leftover = apply(state, { type: 'memberAmount', member: alice, value: '3,33' });
    for (const other of ['op-1', 'op-2', 'op-3', 'op-4', 'op-5', 'op-6']) {
      const withId = { ...leftover, id: operationIdSchema.parse(other) };
      expect(provisionalEffect(withId)).toStrictEqual(saved(withId));
      expect(previewEffect(withId)).toStrictEqual(saved(withId));
    }
    expect([bruno, chloe].map((member) => shareOf(provisionalEffect(leftover), member)).toSorted()).toStrictEqual([333, 334]);
  });

  it('keeps typed amounts when the total or the members change, the others recomputed, a member unchecked losing theirs', () => {
    const state = apply(byAmounts(), { type: 'memberAmount', member: alice, value: '4' }, { type: 'amount', value: '16' });
    expect(state.amounts).toStrictEqual({ [alice]: '4' });
    expect(shareOf(provisionalEffect(state), chloe)).toBe(600);
    const unchecked = apply(state, { type: 'toggle', member: alice });
    expect(unchecked.amounts).toStrictEqual({});
    expect(shareOf(provisionalEffect(unchecked), chloe)).toBe(800);
    // Back in the split, with an empty line: their share is computed.
    expect([533, 534]).toContain(shareOf(provisionalEffect(apply(unchecked, { type: 'toggle', member: alice })), alice));
    expect(apply(state, { type: 'release', member: alice }).amounts).toStrictEqual({});
    expect(apply(state, { type: 'uncheckAll', members: everyone.members })).toMatchObject({ checked: [], amounts: {}, weights: {} });
  });

  it('says when typed amounts go over the total, leave a part of it to nobody, or leave a share of 0', () => {
    const typed = (...values: [MemberId, string][]) =>
      apply(byAmounts(), ...values.map(([member, value]) => ({ type: 'memberAmount', member, value }) as const));
    expect(readEntry(typed([alice, '12']))).toStrictEqual({ ok: false, errors: { split: 'over' } });
    expect(readEntry(typed([alice, '8'], [bruno, '3']))).toStrictEqual({ ok: false, errors: { split: 'over' } });
    expect(readEntry(typed([alice, '4'], [bruno, '3'], [chloe, '2']))).toStrictEqual({ ok: false, errors: { split: 'unassigned' } });
    expect(readEntry(typed([alice, '4'], [bruno, '3'], [chloe, '4']))).toStrictEqual({ ok: false, errors: { split: 'over' } });
    // Every line typed and making the total: fixed amounts alone, the total being their sum.
    expect(readEntry(typed([alice, '5'], [bruno, '3'], [chloe, '2']))).toStrictEqual({
      ok: true,
      value: {
        version: 1,
        kind: 'expense',
        payer: bruno,
        lines: [
          { member: alice, amount: 500 },
          { member: bruno, amount: 300 },
          { member: chloe, amount: 200 },
        ],
      },
    });
    // Typed amounts making the total leave nothing to the line left empty.
    expect(readEntry(typed([alice, '6'], [bruno, '4']))).toStrictEqual({ ok: false, errors: { lines: { [chloe]: 'zero' } } });
    expect(provisionalEffect(typed([alice, '6'], [bruno, '4']))).toBeUndefined();
    // 1 cent left to two: one of them gets 0.
    const cent = apply(typed([alice, '0,01']), { type: 'amount', value: '0,02' });
    const read = readEntry(cent);
    expect(read.ok ? [] : Object.values(read.errors.lines ?? {})).toStrictEqual(['zero']);
    // A line at 0 or unreadable is in error, and left out of the shares of the others meanwhile.
    expect(readEntry(typed([alice, '0'], [bruno, '1,234']))).toStrictEqual({ ok: false, errors: { lines: { [alice]: 'zero', [bruno]: 'invalid' } } });
    expect(shareOf(provisionalEffect(typed([alice, '12,'])), chloe)).toBe(500);
    expect(readEntry(typed([alice, 'abc'], [bruno, '5'], [chloe, '5']))).toStrictEqual({ ok: false, errors: { lines: { [alice]: 'invalid' } } });
  });

  it('without a total, needs every line typed, their sum making the total', () => {
    const state = apply(byAmounts(''), { type: 'memberAmount', member: alice, value: '4' });
    expect(readForm(state, send)).toStrictEqual({ ok: false, errors: { lines: { [bruno]: 'missing', [chloe]: 'missing' } } });
    expect(provisionalEffect(state)).toBeUndefined();
    expect(typedSum(state)).toBe(400);
    const all = apply(state, { type: 'memberAmount', member: bruno, value: '3' }, { type: 'memberAmount', member: chloe, value: '2' });
    expect(readEntry(all)).toMatchObject({ ok: true, value: { lines: [{ amount: 400 }, { amount: 300 }, { amount: 200 }] } });
    expect(previewEffect(all)?.total).toBe(900);
    // A total in error says nothing yet of the empty lines.
    expect(readEntry(apply(state, { type: 'amount', value: 'abc' }))).toStrictEqual({ ok: false, errors: { amount: 'invalid' } });
    expect(readEntry(apply(state, { type: 'amount', value: '0' }))).toStrictEqual({ ok: false, errors: { amount: 'zero' } });
  });

  it('refuses a sum above the largest total, and a split without anyone', () => {
    const state = apply(
      byAmounts(''),
      { type: 'toggle', member: bruno },
      { type: 'memberAmount', member: alice, value: '99999999' },
      { type: 'memberAmount', member: chloe, value: '99999999' },
    );
    expect(readEntry(state)).toStrictEqual({ ok: false, errors: { split: 'too_large' } });
    expect(readEntry(apply(state, { type: 'uncheckAll', members: everyone.members }))).toStrictEqual({
      ok: false,
      errors: { amount: 'required', split: 'none_checked' },
    });
  });

  it('keeps the values of each tab, saving only those of the active one', () => {
    const amounts = apply(byAmounts(), { type: 'memberAmount', member: alice, value: '4' });
    const shares = apply(amounts, { type: 'tab', mode: 'weights' }, { type: 'weight', member: chloe, step: 1 });
    expect(shares).toMatchObject({ mode: 'weights', amounts: { [alice]: '4' }, weights: { [chloe]: '2' } });
    expect(readEntry(shares)).toMatchObject({ ok: true, value: { lines: [{ weight: 1 }, { weight: 1 }, { weight: 2 }] } });
    expect(readEntry(apply(shares, { type: 'tab', mode: 'amounts' }))).toStrictEqual(readEntry(amounts));
    expect(apply(shares, { type: 'equalize' })).toMatchObject({ mode: 'equal', amounts: {}, weights: {}, items: [] });
  });
});

describe('an expense split by shares', () => {
  const byShares = () =>
    apply(expense(), everyone, { type: 'title', value: 'Courses' }, { type: 'amount', value: '90' }, { type: 'tab', mode: 'weights' });

  it('saves each weight, the total shared by them', () => {
    const state = apply(byShares(), { type: 'weight', member: bruno, step: 1 }, { type: 'weight', member: bruno, step: 1 });
    expect(weightOf(state, bruno)).toBe('3');
    expect(readEntry(state)).toStrictEqual({
      ok: true,
      value: {
        version: 1,
        kind: 'expense',
        payer: bruno,
        total: 9_000,
        lines: [
          { member: alice, weight: 1 },
          { member: bruno, weight: 3 },
          { member: chloe, weight: 1 },
        ],
      },
    });
    expect(saved(state)?.shares.map((share) => share.amount)).toStrictEqual([1_800, 5_400, 1_800]);
    expect(provisionalEffect(state)).toStrictEqual(saved(state));
  });

  it('stops the minus at one share and the plus at the cap of the entry', () => {
    expect(weightOf(apply(byShares(), { type: 'weight', member: alice, step: -1 }), alice)).toBe('1');
    const capped = { ...byShares(), weights: { [alice]: String(MAX_WEIGHT) } };
    expect(weightOf(apply(capped, { type: 'weight', member: alice, step: 1 }), alice)).toBe('1000');
    // A number of shares with decimals goes down to one share, and up by one.
    const half = { ...byShares(), weights: { [alice]: '1,5' } };
    expect(weightOf(apply(half, { type: 'weight', member: alice, step: -1 }), alice)).toBe('1');
    expect(weightOf(apply(half, { type: 'weight', member: alice, step: 1 }), alice)).toBe('2,5');
    // One that cannot be read starts again from one share.
    expect(weightOf(apply({ ...byShares(), weights: { [alice]: '1,' } }, { type: 'weight', member: alice, step: 1 }), alice)).toBe('2');
  });

  it('saves as an equal split when every weight is the same', () => {
    const state = apply(byShares(), ...[alice, bruno, chloe].map((member) => ({ type: 'weight', member, step: 1 }) as const));
    expect(isCustomized(state)).toBe(false);
    expect(readEntry(state)).toMatchObject({ ok: true, value: { lines: [{ weight: 1 }, { weight: 1 }, { weight: 1 }] } });
  });

  it('needs a total, and says which share comes out at 0', () => {
    const state = apply(byShares(), { type: 'weight', member: alice, step: 1 });
    expect(readEntry(apply(state, { type: 'amount', value: '' }))).toStrictEqual({ ok: false, errors: { amount: 'required' } });
    const read = readEntry(apply(state, { type: 'amount', value: '0,02' }));
    expect(read.ok ? [] : Object.keys(read.errors.lines ?? {}).length).toBe(1);
  });
});

describe('the errors of the split’s step', () => {
  it('are told apart from those of the expense itself', () => {
    expect(onlySplitErrors({ split: 'over' })).toBe(true);
    expect(onlySplitErrors({ split: 'unassigned', lines: { [alice]: 'zero' } })).toBe(true);
    expect(onlySplitErrors({ lines: { [alice]: 'zero' }, title: 'required' })).toBe(false);
    expect(onlySplitErrors({ split: 'none_checked' })).toBe(false);
    expect(onlySplitErrors({})).toBe(false);
    expect(onlySplitErrors({ split: 'too_many_items' })).toBe(true);
  });

  it('refuses more separate amounts than an entry holds, said as such rather than as a total too large', () => {
    const item = { label: 'Plat', amount: '1', members: [alice] };
    const full = apply(expense(), everyone, { type: 'amount', value: '200' }, { type: 'tab', mode: 'amounts' });
    const hundred = Array.from({ length: 100 }, () => item);
    expect(readEntry({ ...full, items: hundred }).ok).toBe(true);
    expect(readEntry({ ...full, items: [...hundred, item] })).toStrictEqual({ ok: false, errors: { split: 'too_many_items' } });
  });

  it('reads the total only when it is more than 0, and a share as 0 when the effect leaves the member out', () => {
    expect(typedTotal(apply(expense(), { type: 'amount', value: '0' }))).toBeUndefined();
    expect(typedTotal(apply(expense(), { type: 'amount', value: '1' }))).toBe(100);
    expect(shareOf(undefined, alice)).toBeUndefined();
    const reimbursement = newReimbursement({ id, title: 'R', today: '2026-11-05', from: undefined, to: undefined, amount: 500 });
    expect(provisionalEffect(reimbursement)).toBeUndefined();
  });
});

describe('a reimbursement', () => {
  const prefilled = () => newReimbursement({ id, title: 'Remboursement', today: '2026-11-05', from: bruno, to: alice, amount: 1_250 });

  it('opens prefilled from a suggested transfer', () => {
    expect(prefilled()).toMatchObject({ kind: 'reimbursement', title: 'Remboursement', amount: '12,50', payer: bruno, checked: [alice] });
    expect(newReimbursement({ id, title: 'Remboursement', today: '2026-11-05', from: bruno, to: undefined, amount: undefined })).toMatchObject({
      amount: '',
      checked: [],
    });
  });

  it('becomes one line for the member who receives it', () => {
    expect(readEntry(apply(prefilled(), { type: 'receiver', member: chloe }))).toStrictEqual({
      ok: true,
      value: { version: 1, kind: 'reimbursement', payer: bruno, lines: [{ member: chloe, amount: 1_250 }] },
    });
  });

  it('refuses one total for several receivers, which would move the money of all but one', () => {
    expect(readEntry(apply(prefilled(), { type: 'toggle', member: chloe }))).toStrictEqual({ ok: false, errors: { split: 'several_receivers' } });
  });

  it('needs someone to receive it other than who pays it', () => {
    expect(readEntry(apply(prefilled(), { type: 'receiver', member: bruno }))).toStrictEqual({ ok: false, errors: { split: 'same_member' } });
    expect(readEntry(newReimbursement({ id, title: 'R', today: '2026-11-05', from: bruno, to: undefined, amount: undefined }))).toStrictEqual({
      ok: false,
      errors: { amount: 'required', split: 'none_checked' },
    });
  });

  it('opens from who receives it with nobody to give it, who must be chosen', () => {
    const fromReceiver = newReimbursement({ id, title: 'R', today: '2026-11-05', from: undefined, to: alice, amount: undefined });
    expect(readEntry(apply(fromReceiver, { type: 'amount', value: '5' }))).toStrictEqual({ ok: false, errors: { payer: 'required' } });
    expect(readEntry(apply(fromReceiver, { type: 'amount', value: '5' }, { type: 'payer', member: bruno }))).toMatchObject({ ok: true });
  });
});

describe('editForm', () => {
  const parse = (entry: object) =>
    changeSchema.parse({ id: 'op-9', revisionId: 'r', title: 'Courses', date: '2026-11-01', seq: 3, createdSeq: 1, entry: { version: 1, ...entry } });
  /** Saving the form opened on an operation, renamed only, charges every member the same cents. */
  const keepsShares = (current: ReturnType<typeof view>) => {
    expect(saved(editForm(current))?.shares).toStrictEqual(current.effect.shares);
    expect(saved(apply(editForm(current), { type: 'title', value: 'Renamed' }))?.shares).toStrictEqual(current.effect.shares);
  };

  it('saves back the emoji of the operation it opened, and none when it had none', () => {
    const entry = { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm1', amount: 500 }] };
    const fields = { id: 'op-9', revisionId: 'r', title: 'Pizza', date: '2026-11-01', seq: 3, createdSeq: 1, entry };
    const sent = (emoji: object) => {
      const read = readForm(apply(editForm(view(changeSchema.parse({ ...fields, ...emoji }))), { type: 'title', value: 'Pizzas' }), send);
      return read.ok ? read.value : undefined;
    };
    expect(sent({ emoji: '🍕' })).toMatchObject({ title: 'Pizzas', emoji: '🍕' });
    expect(sent({ emoji: { group: 'raclette' } })).toMatchObject({ emoji: { group: 'raclette' } });
    expect(sent({})).not.toHaveProperty('emoji');
  });

  it('saves back the captures of the operation it opened, in their order, and none when it had none', () => {
    const entry = { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm1', amount: 500 }] };
    const fields = { id: 'op-9', revisionId: 'r', title: 'Pizza', date: '2026-11-01', seq: 3, createdSeq: 1, entry };
    const captures = [{ version: 'b'.repeat(22) }, { version: 'a'.repeat(22) }];
    const sent = (more: object) => {
      const read = readForm(apply(editForm(view(changeSchema.parse({ ...fields, ...more }))), { type: 'amount', value: '6' }), send);
      return read.ok ? read.value : undefined;
    };
    expect(sent({ captures })).toMatchObject({ captures });
    expect(sent({})).not.toHaveProperty('captures');
  });

  it('opens an entry of equal weights as an equal split, which saves back unchanged', () => {
    const current = view(
      parse({
        kind: 'expense',
        payer: 'm1',
        total: 1_000,
        lines: [
          { member: 'm1', weight: 2 },
          { member: 'm3', weight: 2 },
        ],
      }),
    );
    expect(editForm(current)).toMatchObject({
      id: 'op-9',
      title: 'Courses',
      date: '2026-11-01',
      amount: '10,00',
      payer: 'm1',
      mode: 'equal',
      checked: ['m1', 'm3'],
    });
    expect(readEntry(editForm(current))).toMatchObject({
      ok: true,
      value: {
        total: 1_000,
        lines: [
          { member: 'm1', weight: 1 },
          { member: 'm3', weight: 1 },
        ],
      },
    });
    keepsShares(current);
  });

  it('opens fixed amounts as an equal split when an equal split gives them back to the cent, leftover cent included', () => {
    const equal = view(parse({ kind: 'expense', payer: 'm1', total: 1_000, lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weight: 1 })) }));
    const imported = view(parse({ kind: 'expense', payer: 'm1', lines: equal.effect.shares.map(({ member, amount }) => ({ member, amount })) }));
    expect(editForm(imported)).toMatchObject({ mode: 'equal', checked: ['m1', 'm2', 'm3'], amount: '10,00' });
    keepsShares(imported);
    // The leftover cent on another member than the equal split's: the amounts stay typed.
    const amounts = equal.effect.shares.map((share) => share.amount);
    const moved = view(
      parse({ kind: 'expense', payer: 'm1', lines: equal.effect.shares.map(({ member }, index) => ({ member, amount: amounts.at(index - 1) })) }),
    );
    expect(moved.effect.shares).not.toStrictEqual(equal.effect.shares);
    expect(editForm(moved)).toMatchObject({ mode: 'amounts', checked: ['m1', 'm2', 'm3'] });
    keepsShares(moved);
  });

  it('opens fixed amounts that are not equal shares typed, each the amount of its member', () => {
    const current = view(
      parse({
        kind: 'expense',
        payer: 'm1',
        total: 4_500,
        lines: [
          { member: 'm1', amount: 1_000 },
          { member: 'm2', amount: 2_000 },
          { member: 'm3', amount: 1_500 },
        ],
      }),
    );
    expect(editForm(current)).toMatchObject({ mode: 'amounts', amounts: { m1: '10,00', m2: '20,00', m3: '15,00' } });
    expect(isCustomized(editForm(current))).toBe(true);
    keepsShares(current);
  });

  it('opens unequal weights as a split by shares, as they are', () => {
    const current = view(
      parse({
        kind: 'expense',
        payer: 'm2',
        total: 1_001,
        lines: [
          { member: 'm1', weight: 1 },
          { member: 'm2', weight: 1 },
          { member: 'm3', weight: 3 },
        ],
      }),
    );
    expect(editForm(current)).toMatchObject({ mode: 'weights', checked: ['m1', 'm2', 'm3'], weights: { m1: '1', m2: '1', m3: '3' } });
    keepsShares(current);
  });

  it('opens fixed amounts with equal weights as typed amounts, the others sharing what is left', () => {
    const current = view(
      parse({
        kind: 'expense',
        payer: 'm1',
        total: 1_000,
        lines: [
          { member: 'm1', amount: 100 },
          { member: 'm2', weight: 2 },
          { member: 'm3', weight: 2 },
        ],
      }),
    );
    expect(editForm(current)).toMatchObject({ mode: 'amounts', checked: ['m1', 'm2', 'm3'], amounts: { m1: '1,00' } });
    keepsShares(current);
  });

  it('opens a mix with unequal weights, or any share at 0, as every share typed', () => {
    for (const entry of [
      {
        kind: 'expense',
        payer: 'm1',
        total: 1_000,
        lines: [
          { member: 'm1', amount: 100 },
          { member: 'm2', weight: 1 },
          { member: 'm3', weight: 2 },
        ],
      },
      {
        kind: 'expense',
        payer: 'm1',
        total: 1_000,
        lines: [
          { member: 'm1', amount: 999 },
          { member: 'm2', weight: 1 },
          { member: 'm3', weight: 1 },
        ],
      },
      {
        kind: 'expense',
        payer: 'm1',
        total: 1,
        lines: [
          { member: 'm1', weight: 1 },
          { member: 'm3', weight: 2 },
        ],
      },
    ]) {
      const current = view(parse(entry));
      expect(editForm(current)).toMatchObject({
        mode: 'amounts',
        checked: current.effect.shares.map((share) => share.member),
        amounts: Object.fromEntries(current.effect.shares.map((share) => [share.member, expect.any(String)])),
      });
      keepsShares(current);
    }
  });

  it('keeps every share of every expense of the corpus saved unchanged, those of one member opening as equal splits', () => {
    const { operations } = convertTricount(corpus);
    const modes = { alone: new Set<string>(), several: new Set<string>() };
    for (const operation of operations) {
      const current = view(changeSchema.parse({ ...operation, revisionId: 'r', seq: 1, createdSeq: 1 }));
      if (current.kind === 'reimbursement') {
        continue;
      }
      keepsShares(current);
      modes[current.effect.shares.length === 1 ? 'alone' : 'several'].add(editForm(current).mode);
    }
    // The import writes fixed amounts: an expense of one member is always equal, and those of several open as equal or typed.
    expect(modes).toStrictEqual({ alone: new Set(['equal']), several: new Set(['equal', 'amounts']) });
  });

  it('opens a reimbursement on the member who received it', () => {
    const current = change({ id: 'r', date: '2026-11-02', kind: 'reimbursement', payer: 'm2', lines: [['m1', 500]] });
    expect(editForm(view(current))).toMatchObject({ kind: 'reimbursement', amount: '5,00', payer: 'm2', checked: ['m1'] });
  });
});

describe('hasChanged', () => {
  it('tells a form that says something new from one only reordered, or changed where it does not count', () => {
    const initial = apply(expense(), everyone, { type: 'amount', value: '10' });
    expect(hasChanged(initial, initial)).toBe(false);
    expect(hasChanged(initial, apply(initial, { type: 'title', value: 'Courses' }))).toBe(true);
    expect(hasChanged(initial, apply(initial, { type: 'toggle', member: alice }))).toBe(true);
    expect(hasChanged(initial, apply(initial, { type: 'emoji', emoji: emojiSchema.parse('🍕') }))).toBe(true);
    // The same members checked in another order, and a tab opened without precising anything, say the same thing.
    expect(hasChanged(initial, apply(initial, { type: 'toggle', member: alice }, { type: 'toggle', member: alice }))).toBe(false);
    expect(hasChanged(initial, apply(initial, { type: 'tab', mode: 'amounts' }))).toBe(false);
    expect(hasChanged(initial, apply(initial, { type: 'tab', mode: 'amounts' }, { type: 'memberAmount', member: alice, value: ' ' }))).toBe(false);
    expect(hasChanged(initial, apply(initial, { type: 'tab', mode: 'amounts' }, { type: 'memberAmount', member: alice, value: '4' }))).toBe(true);
    expect(hasChanged(initial, apply(initial, { type: 'tab', mode: 'weights' }, { type: 'weight', member: alice, step: 1 }))).toBe(true);
    // Amounts typed in a tab left for the other do not count.
    expect(
      hasChanged(
        initial,
        apply(
          initial,
          { type: 'memberAmount', member: alice, value: '4' },
          { type: 'tab', mode: 'weights' },
          { type: 'weight', member: alice, step: -1 },
        ),
      ),
    ).toBe(false);
    const reimbursement = newReimbursement({ id, title: 'R', today: '2026-11-05', from: bruno, to: alice, amount: 500 });
    expect(hasChanged(reimbursement, apply(reimbursement, { type: 'receiver', member: chloe }))).toBe(true);
  });

  it('counts the captures a saved expense cites: one taken out is a change, the same ones are not', () => {
    const [first, second] = [{ version: captureVersionSchema.parse('a'.repeat(22)) }, { version: captureVersionSchema.parse('b'.repeat(22)) }];
    const initial: FormState = { ...apply(expense(), everyone, { type: 'amount', value: '10' }), captures: [first, second] };
    expect(hasChanged(initial, { ...initial, captures: [first, second] })).toBe(false);
    expect(hasChanged(initial, { ...initial, captures: [first] })).toBe(true);
    const { captures = [], ...without } = initial;
    expect(hasChanged(without, { ...without, captures })).toBe(true);
    // Tags and captures counted side by side: either one touched is a change.
    const tagged = apply(initial, { type: 'tags', tags: tagChoices({ category: 'transport' }) });
    expect(hasChanged(tagged, { ...tagged, captures: [first] })).toBe(true);
    expect(hasChanged(tagged, apply(tagged, { type: 'tags', tags: tagChoices({ category: null }) }))).toBe(true);
    expect(hasChanged(tagged, { ...tagged, captures: [first, second] })).toBe(false);
  });

  it('counts a tag touched, whatever the order of the types, and not a preselection, which the form never keeps', () => {
    const initial = apply(expense(), { type: 'tags', tags: tagChoices({ category: 'transport', place: 'lake' }) });
    expect(hasChanged(initial, apply(initial, { type: 'tags', tags: tagChoices({ place: 'lake', category: 'transport' }) }))).toBe(false);
    expect(hasChanged(initial, apply(initial, { type: 'tags', tags: tagChoices({ category: null, place: 'lake' }) }))).toBe(true);
    expect(hasChanged(expense(), apply(expense(), { type: 'tags', tags: tagChoices({ category: 'transport' }) }))).toBe(true);
  });
});

describe('the tags of the revision', () => {
  it('writes the tags chosen, and none for a type whose tag was taken out', () => {
    const form = apply(expense(), { type: 'title', value: 'Péage' }, { type: 'amount', value: '10' });
    const read = readForm(apply(form, { type: 'tags', tags: tagChoices({ category: 'transport', place: null }) }), send);
    expect(read.ok && 'tags' in read.value && read.value.tags).toStrictEqual({ category: 'transport' });
    const none = readForm(apply(form, { type: 'tags', tags: tagChoices({ place: null }) }), send);
    expect(none.ok && 'tags' in none.value).toBe(false);
  });

  it('writes no tag on a reimbursement, which the schema would refuse', () => {
    const reimbursement = newReimbursement({ id, title: 'R', today: '2026-11-05', from: bruno, to: alice, amount: 500 });
    const read = readForm(apply(reimbursement, { type: 'tags', tags: tagChoices({ category: 'transport' }) }), send);
    expect(read.ok && 'tags' in read.value).toBe(false);
  });

  it('opens a change with the tags of its revision as written, those the group does not know included, and saves them again', () => {
    const entry = { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm1', amount: 500 }] };
    const tagged = changeSchema.parse({
      id: 'op-9',
      revisionId: 'r',
      title: 'Péage',
      date: '2026-11-01',
      seq: 3,
      createdSeq: 1,
      entry,
      tags: { category: 'transport', gone: 'old' },
    });
    const [operation] = liveOperations([tagged], new Set(), { tagTypes: [], tags: [] });
    expect(operation?.tags).toStrictEqual({});
    const form = operation === undefined ? undefined : editForm(operation);
    expect(form?.tags).toStrictEqual({ category: 'transport', gone: 'old' });
    const read = form === undefined ? undefined : readForm(form, send);
    expect(read?.ok === true && 'tags' in read.value && read.value.tags).toStrictEqual({ category: 'transport', gone: 'old' });
    expect(editForm(view(change({ id: 'op-2', date: '2026-11-01' }))).tags).toBeUndefined();
  });
});

describe('deletionOf', () => {
  it('marks the operation deleted, keeping its title and day', () => {
    const current = change({ id: 'op-3', date: '2026-11-02', title: 'Péage' });
    expect(deletionOf(current, send)).toStrictEqual({
      id: 'op-3',
      revisionId: 'rev-1',
      title: 'Péage',
      date: '2026-11-02',
      author: bruno,
      deleted: true,
    });
  });
});
