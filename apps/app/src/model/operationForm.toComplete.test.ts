import {
  changeSchema,
  compareRevisions,
  completionOf,
  computeEffect,
  type Entry,
  entrySchema,
  entryV3Schema,
  itemIdSchema,
  type MemberId,
  memberIdSchema,
  operationIdSchema,
  revisionIdSchema,
  sameContent,
} from '@la-pince/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { isToComplete, splitOperations, type WaitingExpense } from './group.ts';
import {
  amountEntered,
  completionIn,
  discountsSum,
  eachShare,
  editForm,
  editWaiting,
  type FormAction,
  formReducer,
  type FormState,
  hasChanged,
  isCustomized,
  itemChanged,
  itemsSum,
  newExpense,
  previewShares,
  provisionalEffect,
  readEntry,
  readForm,
  restTaker,
  unassignedRest,
  withItemIds,
} from './operationForm.ts';
import { restQuestion } from './restQuestion.ts';
import { splitHeading, takesItems } from './split.ts';
import { dishesHeading, ticketReducer } from './ticketImport.ts';

const me = memberIdSchema.parse('me');
const basile = memberIdSchema.parse('basile');
const firmin = memberIdSchema.parse('firmin');
const isidore = memberIdSchema.parse('isidore');
const four = [me, basile, firmin, isidore] as const;
const opId = operationIdSchema.parse('op-1');

const changeOf = (entry: object, fields: object = {}) =>
  changeSchema.parse({
    id: 'op-1',
    revisionId: 'rev-1',
    author: 'basile',
    recordedAt: '2026-12-08T20:00:00Z',
    seq: 1,
    createdSeq: 1,
    title: 'Bar',
    date: '2026-12-08',
    entry,
    ...fields,
  });
const waiting = (entry: object, fields: object = {}): WaitingExpense => {
  const change = changeOf(entry, fields);
  const [expense] = splitOperations([change]).waiting;
  if (expense === undefined || !isToComplete(expense)) {
    throw new Error('the expense misses nothing');
  }
  return expense;
};
/** An expense to complete in version 3, for the four, paid by Firmin unless `fields` says otherwise. */
const v3 = (total: number, fields: object = {}) => ({
  version: 3,
  kind: 'expense',
  payer: firmin,
  total,
  participants: [...four],
  lines: [],
  ...fields,
});
const lines = (amounts: readonly (readonly [MemberId, number])[]) => amounts.map(([member, amount]) => ({ member, amount }));
const opened = (entry: object, fields: object = {}) => editWaiting(waiting(entry, fields));
const apply = (state: FormState, ...actions: FormAction[]) => actions.reduce(formReducer, state);
const typed = (member: MemberId, value: string): FormAction => ({ type: 'memberAmount', member, value });
const entryOf = (state: FormState): Entry => {
  const read = readEntry(state);
  if (!read.ok) {
    throw new Error(`the form does not read: ${JSON.stringify(read.errors)}`);
  }
  return read.value;
};
const effectOf = (state: FormState) => computeEffect(opId, entryOf(state));
const sharesOf = (state: FormState) => Object.fromEntries((effectOf(state)?.shares ?? []).map((share) => [share.member, share.amount]));
const give = (state: FormState, index: number, ...members: MemberId[]): FormState => {
  const item = state.items[index];
  if (item === undefined) {
    throw new Error('no such separate amount');
  }
  return apply(state, { type: 'item', index, item: { ...item, members } });
};

const DELIVERY = 5;
/** Pizzas of 61,00 paid by Basile: his and Firmin's taken, three dishes left to give, the delivery common to the four. */
const pizzas = () =>
  v3(6_100, {
    payer: basile,
    items: [
      { id: 'i1', label: 'Reine', amount: 1_300, members: [basile] },
      { id: 'i2', label: 'Calzone', amount: 1_250, members: [firmin] },
      { id: 'i3', label: 'Margherita', amount: 1_100, members: [] },
      { id: 'i4', label: 'Quatre fromages', amount: 1_400, members: [] },
      { id: 'i5', label: 'Tiramisu', amount: 650, members: [] },
      { id: 'i6', label: 'Frais de livraison', amount: 400, members: [...four], common: true },
    ],
  });
/** A bar of 60,00 paid by Firmin, everyone's amount known but Isidore's. */
const bar = () =>
  v3(6_000, {
    lines: lines([
      [me, 1_490],
      [basile, 1_790],
      [firmin, 1_250],
    ]),
  });

describe('an expense to complete opened', () => {
  it('opens by amounts, with its members, its amounts and its separate amounts as they are', () => {
    const form = opened(pizzas(), { emoji: '🍕', captures: undefined });
    expect(form).toMatchObject({ toComplete: true, mode: 'amounts', amount: '61,00', checked: [...four], amounts: {}, emoji: '🍕' });
    expect(form.items[2]).toStrictEqual({ id: 'i3', label: 'Margherita', amount: '11,00', members: [] });
    expect(form.items[DELIVERY]).toStrictEqual({ id: 'i6', common: true, label: 'Frais de livraison', amount: '4,00', members: [...four] });
    expect(opened(bar()).amounts).toStrictEqual({ me: '14,90', basile: '17,90', firmin: '12,50' });
  });

  it('gives nothing to who has nothing: correcting its title or its amount leaves it to complete', () => {
    const form = apply(opened(v3(6_000)), { type: 'title', value: 'Bar du port' });
    expect(entryOf(form)).toStrictEqual(entryV3Schema.parse(v3(6_000)));
    expect(effectOf(form)).toBeUndefined();
    expect(isCustomized(form)).toBe(true);
    expect(eachShare(form)).toBeUndefined();
    expect(previewShares(form)).toBeUndefined();
    expect(entryOf(apply(form, { type: 'amount', value: '70' }))).toMatchObject({ version: 3, total: 7_000, lines: [] });
  });

  it('keeps its split by amounts: neither the shares nor « Remettre à parts égales »', () => {
    const form = opened(bar());
    expect(apply(form, { type: 'tab', mode: 'weights' })).toBe(form);
    expect(apply(form, { type: 'equalize' })).toBe(form);
  });

  it('asks for its amount rather than making it of those given yet', () => {
    const form = apply(opened(bar()), { type: 'amount', value: '' });
    expect(amountEntered(form)).toBeUndefined();
    expect(completionIn(form)).toBeUndefined();
    expect(splitHeading(form)).toBeUndefined();
    const read = readEntry(form);
    expect(read.ok ? undefined : read.errors.amount).toBeDefined();
  });
});

describe('what an expense to complete counts', () => {
  it('counts the separate amounts for nobody: above the total, the form says so rather than the entry', () => {
    const form = apply(
      opened(pizzas()),
      { type: 'item', index: undefined, item: { label: 'Cola', amount: '3', members: [] } },
      { type: 'item', index: undefined, item: { label: 'Avoir', amount: '1', members: [], discount: true } },
    );
    expect(itemsSum(form)).toBe(6_400);
    expect(discountsSum(form)).toBe(100);
    expect(readEntry(form)).toStrictEqual({ ok: false, errors: { split: 'over' } });
    expect(splitHeading(form)).toStrictEqual({ kind: 'over', amount: 300 });
    expect(completionIn(form)).toBeUndefined();
    expect(restTaker(form)).toBeUndefined();
  });

  it('still refuses an amount that does not read or is 0, and discounts that reach the total', () => {
    expect(readEntry(apply(opened(bar()), typed(isidore, '1,234')))).toMatchObject({ ok: false, errors: { lines: { isidore: 'invalid' } } });
    expect(completionIn(apply(opened(bar()), typed(isidore, '0')))?.missing).toStrictEqual([isidore]);
    const off: FormAction = { type: 'item', index: undefined, item: { label: '', amount: '60', members: [], discount: true } };
    expect(readEntry(apply(opened(bar()), off))).toMatchObject({ ok: false, errors: { split: 'discounts_reach_total' } });
  });

  it('refuses no one checked, and says nothing of what is missing then', () => {
    const form = apply(opened(v3(6_000)), { type: 'uncheckAll', members: four });
    expect(readEntry(form)).toMatchObject({ ok: false });
    expect(splitHeading(form)).toBeUndefined();
  });

  it('says what is missing before the form reads: an amount being typed counts for nothing yet, whoever paid', () => {
    const typing = opened(v3(6_000, { items: [{ id: 'i1', label: 'Vin', amount: 1_000, members: [me] }] }));
    const unpaid = { ...typing, payer: undefined, items: typing.items.map((item) => ({ ...item, amount: '10,123' })) };
    expect(completionIn(unpaid)).toMatchObject({ looseRest: 6_000, missing: [...four] });
  });

  it('shows each one’s part in what is given yet, and nothing for who has nothing', () => {
    const shares = provisionalEffect(opened(bar()))?.shares ?? [];
    expect(Object.fromEntries(shares.map((share) => [share.member, share.amount]))).toStrictEqual({ me: 1_490, basile: 1_790, firmin: 1_250 });
    expect(provisionalEffect(opened(v3(6_000)))).toBeUndefined();
    const parts = { me: 100, basile: 1_400, firmin: 1_350, isidore: 100 };
    const partsOf = (form: FormState) => Object.fromEntries((provisionalEffect(form)?.shares ?? []).map((share) => [share.member, share.amount]));
    expect(partsOf(opened(pizzas()))).toStrictEqual(parts);
    // A discount that reaches what is given yet is left out, for the parts to show.
    const off: FormAction = { type: 'item', index: undefined, item: { label: 'Promo', amount: '35', members: [...four], discount: true } };
    expect(partsOf(apply(opened(pizzas()), off))).toStrictEqual(parts);
  });
});

describe('the pizzas, dish by dish', () => {
  const mine = () => give(give(opened(pizzas()), 3, me), 4, me);

  it('stays to complete while Isidore has nothing: a common cost is nobody’s own', () => {
    const entry = entryOf(mine());
    expect(entry).toMatchObject({ version: 3 });
    expect(completionIn(mine())).toMatchObject({ complete: false, left: 1_100, looseRest: 0, missing: [isidore] });
    expect(dishesHeading(opened(pizzas()))).toStrictEqual({ kind: 'toAssign', count: 3, shareWith: 4 });
    expect(dishesHeading(mine())).toStrictEqual({ kind: 'toAssign', count: 1, shareWith: 4 });
    expect(splitHeading(mine())).toBeUndefined();
    // Isidore is not offered what is left: a dish is left to give.
    expect(restTaker(mine())).toBeUndefined();
  });

  it('is complete once the last dish is given, to the cent, its identifiers and its mark kept', () => {
    const form = give(mine(), 2, isidore);
    expect(entryOf(form)).toMatchObject({
      version: 2,
      items: [{ id: 'i1' }, { id: 'i2' }, { id: 'i3' }, { id: 'i4' }, { id: 'i5' }, { id: 'i6', common: true }],
    });
    expect(sharesOf(form)).toStrictEqual({ me: 2_150, basile: 1_400, firmin: 1_350, isidore: 1_200 });
    expect(effectOf(form)?.payments).toStrictEqual([{ member: basile, amount: 6_100 }]);
    expect(dishesHeading(form)).toStrictEqual({ kind: 'allAssigned' });
    expect(splitHeading(form)).toBeUndefined();
  });

  it('says who has nothing once everything is given, not that all is assigned', () => {
    const form = give(mine(), 2, me);
    expect(dishesHeading(form)).toBeUndefined();
    expect(splitHeading(form)).toStrictEqual({ kind: 'withoutAnything', members: [isidore] });
    expect(entryOf(form)).toMatchObject({ version: 3 });
  });

  it('shares between everyone checked every separate amount left, read or typed, none marked as common', () => {
    const shared = ticketReducer(mine(), { type: 'assignAll' });
    expect(shared.items[2]).toStrictEqual({ id: 'i3', label: 'Margherita', amount: '11,00', members: [...four] });
    expect(entryOf(shared)).toMatchObject({ version: 2 });
    // 11,00 in four, 2,75 each, over what each had.
    expect(sharesOf(shared)).toStrictEqual({ me: 2_425, basile: 1_675, firmin: 1_625, isidore: 375 });
  });

  it('offers no one to share with while nobody has anything of their own', () => {
    const items = [{ id: 'i1', label: 'Pizza', amount: 1_000, members: [] }];
    expect(dishesHeading(opened(v3(6_000, { items })))).toStrictEqual({ kind: 'toAssign', count: 1, shareWith: undefined });
  });

  it('says the discounts nobody took, the last thing missing', () => {
    const form = apply(give(mine(), 2, isidore), {
      type: 'item',
      index: undefined,
      item: { label: 'Avoir', amount: '1', members: [], discount: true },
    });
    expect(splitHeading(form)).toStrictEqual({ kind: 'discountsToGive', count: 1 });
    expect(entryOf(form)).toMatchObject({ version: 3 });
  });

  it('gives its dishes back when a member is unchecked, the common costs keeping the others', () => {
    const form = apply(mine(), { type: 'toggle', member: me });
    expect(form.items.map((item) => item.members.length)).toStrictEqual([1, 1, 0, 0, 0, 3]);
    expect(form.items[DELIVERY]?.common).toBe(true);
  });

  it('shares the common costs with who is checked again, unless they were for some only', () => {
    const without = apply(opened(pizzas()), { type: 'toggle', member: isidore });
    expect(apply(without, { type: 'toggle', member: isidore }).items[DELIVERY]?.members).toStrictEqual([...four]);
    expect(apply(without, { type: 'checkAll', members: four }).items[DELIVERY]?.members).toStrictEqual([...four]);
    const some = give(without, DELIVERY, me, basile);
    expect(apply(some, { type: 'toggle', member: isidore }).items[DELIVERY]?.members).toStrictEqual([me, basile]);
  });

  it('writes common costs left without anyone unmarked, which the entry refuses, the mark coming back with someone', () => {
    const emptied = give(opened(pizzas()), DELIVERY);
    const entry = entryOf(emptied);
    expect(entry.version === 3 ? entry.items?.[DELIVERY] : undefined).toStrictEqual({
      id: 'i6',
      label: 'Frais de livraison',
      amount: 400,
      members: [],
    });
    // Emptied then given to everyone again, the delivery is still nobody's own: the expense says the same as when it opened.
    const again = give(emptied, DELIVERY, ...four);
    expect(hasChanged(opened(pizzas()), again)).toBe(false);
    expect(entryOf(again)).toStrictEqual(entryV3Schema.parse(pizzas()));
  });

  it('leaves common costs to give once nobody is checked, whoever is checked again', () => {
    for (const sharers of [four, [me, basile]]) {
      const form = apply(give(opened(pizzas()), DELIVERY, ...sharers), { type: 'uncheckAll', members: four }, { type: 'checkAll', members: four });
      expect(form.items[DELIVERY]?.members).toStrictEqual([]);
    }
  });

  it('leaves common costs changed to a discount to those they were for', () => {
    const form = apply(opened(pizzas()), { type: 'toggle', member: isidore });
    const item = form.items[DELIVERY];
    const off = apply(form, { type: 'item', index: DELIVERY, item: { label: '', amount: '4', members: [], ...item, discount: true } });
    expect(apply(off, { type: 'toggle', member: isidore }).items[DELIVERY]?.members).toStrictEqual([me, basile, firmin]);
  });
});

describe('what is left of the bar', () => {
  it('gives it to the only one who has nothing, to the cent', () => {
    const form = opened(bar());
    expect(restTaker(form)).toStrictEqual({ member: isidore, amount: 1_470 });
    expect(splitHeading(form)).toStrictEqual({ kind: 'toComplete', amount: 1_470, taker: isidore });
    const given = apply(form, { type: 'giveRest' });
    expect(given.amounts).toMatchObject({ isidore: '14,70' });
    expect(entryOf(given)).toMatchObject({ version: 2 });
    expect(sharesOf(given)).toStrictEqual({ me: 1_490, basile: 1_790, firmin: 1_250, isidore: 1_470 });
    expect(splitHeading(given)).toStrictEqual({ kind: 'matches' });
  });

  it('gives it to no one while two have nothing', () => {
    const form = apply(opened(bar()), typed(me, ''));
    expect(splitHeading(form)).toStrictEqual({ kind: 'toComplete', amount: 2_960, taker: undefined });
    expect(apply(form, { type: 'giveRest' })).toBe(form);
  });

  it('shares it as common costs between everyone once nobody misses', () => {
    const form = apply(opened(bar()), typed(isidore, '10'));
    expect(unassignedRest(form)).toBe(470);
    expect(splitHeading(form)).toStrictEqual({ kind: 'unassigned', amount: 470 });
    expect(entryOf(form)).toMatchObject({ version: 3 });
    const shared = apply(form, { type: 'shareRest' });
    expect(entryOf(shared)).toMatchObject({ version: 2, items: [{ amount: 470, members: [...four], common: true }] });
    const parts = [1_490, 1_790, 1_250, 1_000].map((fixed, index) => (sharesOf(shared)[four[index] ?? ''] ?? 0) - fixed);
    expect(parts.toSorted()).toStrictEqual([117, 117, 118, 118]);
  });

  it('shares it as what someone who has nothing takes, which completes the expense', () => {
    const shared = apply(opened(bar()), { type: 'shareRest' });
    expect(shared.items[0]).not.toHaveProperty('common');
    expect(entryOf(shared)).toMatchObject({ version: 2 });
    expect(Object.values(sharesOf(shared)).reduce((sum, amount) => sum + amount, 0)).toBe(6_000);
  });

  it('shares it the same whether a dish is given before or after, as what those who have nothing take', () => {
    const form = opened(v3(6_000, { items: [{ id: 'i1', amount: 1_000, members: [] }] }));
    expect(splitHeading(form)).toStrictEqual({ kind: 'unassigned', amount: 5_000 });
    const sharedFirst = give(apply(form, { type: 'shareRest' }), 0, me);
    const givenFirst = apply(give(form, 0, me), { type: 'shareRest' });
    for (const done of [sharedFirst, givenFirst]) {
      expect(entryOf(done)).toMatchObject({ version: 2 });
      expect(done.items[1]).not.toHaveProperty('common');
      expect(sharesOf(done)).toStrictEqual({ me: 2_250, basile: 1_250, firmin: 1_250, isidore: 1_250 });
    }
  });

  it('gives it to nobody while a dish is left to give too', () => {
    const form = opened({ ...bar(), items: [{ id: 'i1', amount: 500, members: [] }] });
    expect(completionIn(form)).toMatchObject({ looseRest: 970, missing: [isidore] });
    expect(restTaker(form)).toBeUndefined();
  });

  it('says a share that comes out at 0 instead of saving an expense that leaves someone out', () => {
    expect(readEntry(apply(opened(v3(1)), { type: 'shareRest' }))).toMatchObject({ ok: false, errors: { lines: {} } });
  });

  it('has nothing to give nor to share once the amounts make the total', () => {
    const form = apply(opened(bar()), typed(isidore, '14,70'));
    expect(apply(form, { type: 'shareRest' })).toBe(form);
    expect(apply(form, { type: 'giveRest' })).toBe(form);
  });
});

describe('who takes the separate amounts', () => {
  it('folds the members’ amounts when there are some besides common costs and nobody typed theirs', () => {
    const form = opened(pizzas());
    expect(takesItems(form, form)).toBe(true);
    expect(takesItems(form, apply(form, typed(me, '3')))).toBe(true);
    expect(takesItems(opened(bar()), opened(bar()))).toBe(false);
    const common = opened(v3(6_000, { items: [{ id: 'i1', amount: 400, members: [me], common: true }] }));
    expect(takesItems(common, common)).toBe(false);
  });

  it('tells those changed since the form opened, whatever their order', () => {
    const form = opened(pizzas());
    const taken = give(form, 3, me);
    expect(taken.items.map((item) => itemChanged(form, item))).toStrictEqual([false, false, false, true, false, false]);
    expect(itemChanged(form, { label: 'Cola', amount: '3', members: [] })).toBe(true);
  });
});

describe('the identifier of a separate amount added', () => {
  const ordinary = () =>
    apply(
      newExpense({ id: opId, me, today: '2026-12-08' }),
      { type: 'title', value: 'Bar' },
      { type: 'amount', value: '60' },
      { type: 'checkAll', members: four },
      { type: 'item', index: undefined, item: { common: true, label: 'Frais', amount: '4', members: [...four] } },
      { type: 'item', index: undefined, item: { label: 'Vin', amount: '10', members: [me] } },
    );

  it('is written on an expense to complete, once each, with the mark', () => {
    const form = apply(opened(bar()), typed(isidore, '10'), { type: 'shareRest' });
    const entry = entryOf(form);
    expect(itemIdSchema.safeParse(entry.version === 1 ? undefined : entry.items?.[0]?.id).success).toBe(true);
    // The form holds none: one is drawn at each save.
    expect(form.items[0]).not.toHaveProperty('id');
  });

  it('is written on an expense complete at once, with the mark', () => {
    const entry = entryOf(ordinary());
    const items = entry.version === 2 ? (entry.items ?? []) : [];
    expect(items.map((item) => itemIdSchema.safeParse(item.id).success)).toStrictEqual([true, true]);
    expect(items[0]).toMatchObject({ common: true });
    expect(items[1]).not.toHaveProperty('common');
    expect(new Set(items.map((item) => item.id)).size).toBe(2);
  });

  it('keeps the fees of an expense complete at once from being a dish: one taken from its member later, only they are waited for', () => {
    const burgers = apply(
      newExpense({ id: opId, me, today: '2026-12-08' }),
      { type: 'title', value: 'Burgers' },
      { type: 'amount', value: '30,80' },
      { type: 'checkAll', members: [me, basile] },
      { type: 'item', index: undefined, item: { label: 'Cheddar', amount: '13,90', members: [me] } },
      { type: 'item', index: undefined, item: { label: 'Bacon', amount: '13,90', members: [basile] } },
      { type: 'item', index: undefined, item: { label: 'Livraison', amount: '3', members: [me, basile], common: true } },
    );
    const [saved] = splitOperations([changeOf(entryOf(burgers))]).operations;
    if (saved === undefined) {
      throw new Error('the expense counts');
    }
    const form = editForm(saved);
    const question = restQuestion(give(form, 0), { opened: form, saved: true, onSplit: true });
    expect(question).toMatchObject({ kind: 'dishes', count: 1, missing: [me] });
    // Given to Basile instead, the expense waits for who has the delivery alone.
    expect(restQuestion(give(form, 0, basile), { opened: form, saved: true, onSplit: true })).toMatchObject({
      kind: 'nothing',
      members: [me],
      fees: true,
    });
  });

  it('stays what it was on a saved one, and is never drawn for an income', () => {
    const saved = withItemIds(give(opened(pizzas()), 2, me));
    expect(saved.items.map((item) => item.id)).toStrictEqual(['i1', 'i2', 'i3', 'i4', 'i5', 'i6']);
    expect(withItemIds({ ...ordinary(), kind: 'income' }).items.every((item) => item.id === undefined)).toBe(true);
  });

  it('is written on no income, nor the mark once « Partager à N » shares what its amounts leave', () => {
    const income: FormState = {
      ...apply(
        newExpense({ id: opId, me, today: '2026-12-08' }),
        { type: 'amount', value: '30' },
        { type: 'checkAll', members: [me, basile] },
        { type: 'tab', mode: 'amounts' },
        typed(me, '10'),
        typed(basile, '10'),
      ),
      kind: 'income',
    };
    const entry = entryOf(apply(income, { type: 'shareRest' }));
    expect(entry).toMatchObject({ version: 2, kind: 'income' });
    expect(entry.version === 2 ? entry.items : undefined).toStrictEqual([{ amount: 1_000, members: [me, basile] }]);
  });
});

const participants = ['me', 'basile', 'firmin', 'isidore', 'octave'];
const some = fc.uniqueArray(fc.constantFrom(...participants), { minLength: 1 });
const randomV3 = fc
  .record({
    participants: some,
    fixed: fc.array(fc.option(fc.integer({ min: 1, max: 3_000 }), { nil: undefined }), { minLength: 5, maxLength: 5 }),
    items: fc.array(
      fc.record({
        label: fc.option(fc.constantFrom('Vin', 'Pain', 'Frais'), { nil: undefined }),
        description: fc.option(fc.constantFrom('rouge', 'sans gluten'), { nil: undefined }),
        amount: fc.oneof(fc.integer({ min: 1, max: 3_000 }), fc.integer({ min: -300, max: -1 })),
        members: fc.oneof(fc.constant<string[]>([]), some),
        common: fc.boolean(),
      }),
      { maxLength: 5 },
    ),
    coPayers: fc.uniqueArray(fc.record({ member: fc.constantFrom(...participants), amount: fc.integer({ min: 1, max: 2_000 }) }), {
      maxLength: 2,
      selector: (coPayer) => coPayer.member,
    }),
    payer: fc.constantFrom(...participants),
    extra: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 5_000 })),
  })
  .map(({ participants: checked, fixed, items, coPayers, payer, extra }) => {
    const given = checked.flatMap((member, index) => {
      const amount = fixed[index];
      return amount === undefined ? [] : [{ member, amount }];
    });
    const kept = items
      .map((item, index) => ({ ...item, id: `i${String(index)}`, members: item.members.filter((member) => checked.includes(member)) }))
      .map(({ common, label, description, ...item }) => ({
        ...item,
        ...(label === undefined ? {} : { label }),
        ...(description === undefined ? {} : { description }),
        ...(common && item.amount > 0 && item.members.length > 0 ? { common: true } : {}),
      }));
    const taken = [...given, ...kept].reduce((sum, { amount }) => sum + Math.max(amount, 0), 0);
    return {
      version: 3,
      kind: 'expense',
      payer,
      ...(coPayers.length === 0 ? {} : { coPayers }),
      total: taken + extra,
      participants: checked,
      lines: given,
      ...(kept.length === 0 ? {} : { items: kept }),
    };
  })
  .filter((entry) => {
    const parsed = entryV3Schema.safeParse(entry);
    return parsed.success && !completionOf(parsed.data).complete;
  });

describe('the form opened on any expense to complete', () => {
  it('saves back the same thing unchanged, its separate amounts under their identifiers', () => {
    fc.assert(
      fc.property(randomV3, (entry) => {
        const fields = { emoji: '🍻', tags: ['t-bar'] };
        const before = changeOf(entry, fields);
        const form = opened(entry, fields);
        const read = readForm(form, { revisionId: revisionIdSchema.parse('rev-2'), author: me });
        expect(read.ok).toBe(true);
        if (!read.ok || !('entry' in read.value)) {
          return;
        }
        expect(read.value.entry).toStrictEqual(entrySchema.parse(entry));
        expect(sameContent(before, read.value)).toBe(true);
        expect(compareRevisions(before, read.value, me).changes).toStrictEqual([]);
      }),
      { numRuns: 1_000 },
    );
  }, 30_000);

  it('says what is missing as the core will once saved, and gives the rest to the cent', () => {
    fc.assert(
      fc.property(randomV3, (entry) => {
        const form = opened(entry);
        // Who is waited for counts the co-payers, which a step of the split leaves out.
        const { waitingFor, ...missing } = completionOf(entryV3Schema.parse(entry));
        expect(waitingFor.length).toBeGreaterThan(0);
        expect(completionIn(form)).toMatchObject(missing);
        const given = apply(form, { type: 'giveRest' });
        expect(given === form).toBe(restTaker(form) === undefined);
        const after = given === form ? undefined : completionIn(given);
        expect([after?.missing ?? [], after?.looseRest ?? 0]).toStrictEqual([[], 0]);
        const shared = apply(form, { type: 'shareRest' });
        expect(completionIn(shared)?.looseRest).toBe(0);
        expect(hasChanged(form, shared)).toBe(shared !== form);
      }),
      { numRuns: 1_000 },
    );
  }, 30_000);
});

describe('an expense completed, opened again', () => {
  it('opens as any other, its identifiers and its mark written again', () => {
    const complete = entryOf(apply(opened(bar()), typed(isidore, '10'), { type: 'shareRest' }));
    const [operation] = splitOperations([changeOf(complete)]).operations;
    if (operation === undefined) {
      throw new Error('the expense does not count');
    }
    const form = editForm(operation);
    expect(form.toComplete).toBeUndefined();
    expect(entryOf(form)).toStrictEqual(complete);
  });
});
