import {
  changeSchema,
  computeEffect,
  type Effect,
  entrySchema,
  type MemberId,
  memberIdSchema,
  operationEffect,
  operationIdSchema,
  revisionIdSchema,
} from '@la-pince/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { liveOperations } from './group.ts';
import { centsToInput } from './money.ts';
import {
  discountsSum,
  editForm,
  type FormAction,
  formReducer,
  type FormState,
  hasChanged,
  isCustomized,
  itemsSum,
  newExpense,
  onlySplitErrors,
  payersTotal,
  provisionalEffect,
  reachedByDiscounts,
  readEntry,
  readForm,
  typedSum,
  unassignedRest,
} from './operationForm.ts';
import { itemEach, splitHeading, splitSummary } from './split.ts';

const alice = memberIdSchema.parse('alice');
const bob = memberIdSchema.parse('bob');
const carol = memberIdSchema.parse('carol');
const dave = memberIdSchema.parse('dave');
const four = [alice, bob, carol, dave] as const;
const apply = (state: FormState, ...actions: FormAction[]) => actions.reduce(formReducer, state);
const expense = (id = 'op-1', me: MemberId = dave) =>
  apply(newExpense({ id: operationIdSchema.parse(id), me, today: '2026-11-29' }), { type: 'title', value: 'Resto' });
/** An expense of `total` for the four, on a tab of the split's step. */
const forFour = (total: string, mode: 'amounts' | 'weights' = 'amounts', id = 'op-1', payer: MemberId = dave) =>
  apply(
    expense(id, payer),
    { type: 'checkAll', members: four },
    { type: 'title', value: 'Resto' },
    { type: 'amount', value: total },
    { type: 'tab', mode },
  );
const item = (amount: string, members: readonly MemberId[], label = ''): FormAction => ({
  type: 'item',
  index: undefined,
  item: { label, amount, members },
});
const typed = (...values: [MemberId, string][]) => values.map(([member, value]): FormAction => ({ type: 'memberAmount', member, value }));
const weighed = (...values: [MemberId, string][]) => values.map(([member, value]): FormAction => ({ type: 'memberWeight', member, value }));
const send = { revisionId: revisionIdSchema.parse('rev-1'), author: dave };
/** Effect of the revision the form would send, computed as the server and every phone will. */
const saved = (state: FormState) => {
  const read = readForm(state, send);
  return read.ok ? operationEffect(read.value) : undefined;
};
const sharesOf = (effect: Effect | undefined) => Object.fromEntries((effect?.shares ?? []).map((share) => [share.member, share.amount]));
const entryOf = (state: FormState) => {
  const read = readEntry(state);
  if (!read.ok) {
    throw new Error(`the form does not read: ${JSON.stringify(read.errors)}`);
  }
  return read.value;
};

/** The identifier drawn for a separate amount that had none. */
const drawnId: unknown = expect.any(String);

describe('the version an expense is written in', () => {
  it('stays the version 1 for equal shares, amounts and whole shares, which every phone reads', () => {
    expect(entryOf(forFour('40'))).toMatchObject({ version: 1 });
    expect(entryOf(apply(forFour('40'), ...typed([alice, '4'])))).toMatchObject({ version: 1 });
    expect(entryOf(apply(forFour('40', 'weights'), { type: 'weight', member: alice, step: 1 }))).toMatchObject({ version: 1 });
    // « 2,00 » shares are whole: weight 2.
    expect(entryOf(apply(forFour('40', 'weights'), ...weighed([alice, '2,00'])))).toMatchObject({
      version: 1,
      lines: [{ member: alice, weight: 2 }, { weight: 1 }, { weight: 1 }, { weight: 1 }],
    });
  });

  it('becomes the version 2 for a separate amount, a share with decimals, or « Partager à N »', () => {
    expect(entryOf(apply(forFour('40'), item('10', [alice, bob])))).toMatchObject({ version: 2 });
    expect(entryOf(apply(forFour('40', 'weights'), ...weighed([alice, '1,5'])))).toMatchObject({ version: 2 });
    expect(entryOf(apply(forFour('50'), ...typed([alice, '10'], [bob, '15'], [carol, '20'], [dave, '1']), { type: 'shareRest' }))).toMatchObject({
      version: 2,
    });
  });
});

describe('a separate amount', () => {
  // The restaurant of the mock-up: 124,00 €, a bottle of 28,00 for alice, bob and carol, the rest to the four.
  const resto = () => apply(forFour('124'), item('28', [alice, bob, carol], ' Bouteille '));

  it('writes the version 2: the label trimmed, the total, one share each in hundredths, the separate amount taken out first', () => {
    const state = resto();
    expect(isCustomized(state)).toBe(true);
    expect(readEntry(state)).toStrictEqual({
      ok: true,
      value: {
        version: 2,
        kind: 'expense',
        payer: dave,
        total: 12_400,
        lines: four.map((member) => ({ member, weightHundredths: 100 })),
        items: [{ id: drawnId, label: 'Bouteille', amount: 2_800, members: [alice, bob, carol] }],
      },
    });
    // Exact shares 33,333 for the three and 24,00 for dave: one of the three pays the cent left, each within a cent of their exact share.
    const shares = sharesOf(saved(state));
    expect(shares[dave]).toBe(2_400);
    expect([shares[alice], shares[bob], shares[carol]].toSorted()).toStrictEqual([3_333, 3_333, 3_334]);
    expect(provisionalEffect(state)).toStrictEqual(saved(state));
  });

  it('says the rest and each one’s part of it, the total beside the lines, and in the card its label, amount and members', () => {
    const state = resto();
    expect(splitHeading(state)).toStrictEqual({ kind: 'left', amount: 9_600, count: 4, each: 2_400 });
    expect(itemEach('28', 3)).toBe(933);
    expect(itemEach('28,', 3)).toBeUndefined();
    expect(itemEach('28', 0)).toBeUndefined();
    expect(splitSummary(state)).toStrictEqual({
      items: { kind: 'one', label: 'Bouteille', amount: '28,00', count: 3, discount: false },
      lines: { kind: 'amounts', typed: 0, rest: true },
    });
    expect(splitSummary(apply(state, item('5', [dave])))).toMatchObject({ items: { kind: 'several', count: 2, discounts: 0 } });
    expect(splitSummary(apply(forFour('124'), item('28', [alice])))).toMatchObject({ items: { kind: 'one', label: undefined } });
    // Every line typed and making the total with it: each their own amount.
    expect(splitHeading(apply(state, ...typed([alice, '24'], [bob, '24'], [carol, '24'], [dave, '24'])))).toStrictEqual({ kind: 'eachOwn' });
  });

  it('keeps an empty or blank label out of the entry', () => {
    for (const label of ['', '   ']) {
      const entry = entryOf(apply(forFour('40'), item('10', [alice, bob], label)));
      expect(entry.version === 2 ? entry.items : undefined).toStrictEqual([{ id: drawnId, amount: 1_000, members: [alice, bob] }]);
    }
  });

  it('saves the description trimmed, keeps an empty or blank one out, and counts a description touched as a change', () => {
    const described = (description: string): FormAction => ({
      type: 'item',
      index: undefined,
      item: { label: 'Burger', description, amount: '10', members: [alice] },
    });
    const entry = entryOf(apply(forFour('40'), described(' Cheddar, Frites ×2 ')));
    expect(entry.version === 2 ? entry.items : undefined).toStrictEqual([
      { id: drawnId, label: 'Burger', description: 'Cheddar, Frites ×2', amount: 1_000, members: [alice] },
    ]);
    for (const description of ['', '   ']) {
      const blank = entryOf(apply(forFour('40'), described(description)));
      expect(blank.version === 2 ? blank.items : undefined).toStrictEqual([{ id: drawnId, label: 'Burger', amount: 1_000, members: [alice] }]);
    }
    const initial = apply(forFour('40'), described('Cheddar'));
    expect(
      hasChanged(
        initial,
        apply(initial, { type: 'item', index: 0, item: { label: 'Burger', description: ' Cheddar ', amount: '10', members: [alice] } }),
      ),
    ).toBe(false);
    expect(
      hasChanged(
        initial,
        apply(initial, { type: 'item', index: 0, item: { label: 'Burger', description: 'Bacon', amount: '10', members: [alice] } }),
      ),
    ).toBe(true);
    // Taking a description away is a change; a blank one says the same as none.
    expect(hasChanged(initial, apply(initial, { type: 'item', index: 0, item: { label: 'Burger', amount: '10', members: [alice] } }))).toBe(true);
    const none = apply(forFour('40'), item('10', [alice], 'Burger'));
    expect(
      hasChanged(none, apply(none, { type: 'item', index: 0, item: { label: 'Burger', description: ' ', amount: '10', members: [alice] } })),
    ).toBe(false);
  });

  it('keeps its rank when opened again, goes to the end when added, and the others move up when one is taken away', () => {
    const three = apply(forFour('100'), item('10', [alice], 'A'), item('20', [bob], 'B'), item('30', [carol], 'C'));
    const edited = apply(three, { type: 'item', index: 1, item: { label: 'B2', amount: '25', members: [bob, dave] } });
    expect(edited.items.map((draft) => draft.label)).toStrictEqual(['A', 'B2', 'C']);
    expect(apply(edited, { type: 'removeItem', index: 0 }).items.map((draft) => draft.label)).toStrictEqual(['B2', 'C']);
    expect(entryOf(edited)).toMatchObject({ items: [{ label: 'A' }, { label: 'B2', amount: 2_500, members: [bob, dave] }, { label: 'C' }] });
  });

  it('is common to both tabs, each keeping its lines', () => {
    const state = apply(resto(), ...typed([alice, '30']), { type: 'tab', mode: 'weights' }, ...weighed([bob, '2']));
    expect(entryOf(state)).toMatchObject({
      version: 2,
      lines: [
        { member: alice, weightHundredths: 100 },
        { member: bob, weightHundredths: 200 },
        { member: carol, weightHundredths: 100 },
        { member: dave, weightHundredths: 100 },
      ],
      items: [{ label: 'Bouteille' }],
    });
    // The rest by shares: 96,00 in 5 shares, 19,20 each.
    expect(splitHeading(state)).toStrictEqual({ kind: 'weights', weights: '5', perShare: 1_920, rest: 9_600 });
    expect(splitSummary(state)).toMatchObject({ lines: { kind: 'weights', weights: '5' } });
    expect(entryOf(apply(state, { type: 'tab', mode: 'amounts' }))).toMatchObject({ lines: [{ member: alice, amount: 3_000 }, {}, {}, {}] });
  });

  it('goes over the total with the typed amounts, by amounts as by shares', () => {
    const over = apply(forFour('50'), item('60', [alice]));
    expect(readEntry(over)).toStrictEqual({ ok: false, errors: { split: 'over' } });
    expect(splitHeading(over)).toStrictEqual({ kind: 'over', amount: 1_000 });
    expect(splitHeading(apply(over, { type: 'tab', mode: 'weights' }))).toStrictEqual({ kind: 'over', amount: 1_000 });
    expect(readEntry(apply(over, { type: 'tab', mode: 'weights' }))).toStrictEqual({ ok: false, errors: { split: 'over' } });
    const typedOver = apply(forFour('50'), item('20', [alice]), ...typed([bob, '35']));
    expect(readEntry(typedOver)).toStrictEqual({ ok: false, errors: { split: 'over' } });
    expect(onlySplitErrors({ split: 'over', items: { 0: 'empty' } })).toBe(true);
  });

  it('without a total, needs every line typed, the total written being the sum', () => {
    const state = apply(forFour(''), item('28', [alice, bob]), ...typed([alice, '10'], [bob, '10'], [carol, '5'], [dave, '5']));
    expect(entryOf(state)).toMatchObject({ version: 2, total: 5_800, lines: four.map((member) => ({ member })) });
    expect(typedSum(state)).toBe(5_800);
    expect(sharesOf(provisionalEffect(state))).toStrictEqual(sharesOf(saved(state)));
    expect(readEntry(apply(state, { type: 'release', member: dave }))).toStrictEqual({ ok: false, errors: { lines: { [dave]: 'missing' } } });
  });

  it('taking the whole total, leaves out the lines of its members and says the share of 0 of the others (« Part à 0 » on what each one pays)', () => {
    // 30,00 for alice, bob and carol, all four checked: dave alone pays nothing.
    const state = apply(forFour('30'), item('30', [alice, bob, carol]));
    expect(readEntry(state)).toStrictEqual({ ok: false, errors: { lines: { [dave]: 'zero' } } });
    expect(entryOf(apply(state, { type: 'toggle', member: dave }))).toStrictEqual({
      version: 2,
      kind: 'expense',
      payer: dave,
      total: 3_000,
      lines: [],
      items: [{ id: drawnId, amount: 3_000, members: [alice, bob, carol] }],
    });
    // The same by shares.
    expect(readEntry(apply(state, { type: 'tab', mode: 'weights' }))).toStrictEqual({ ok: false, errors: { lines: { [dave]: 'zero' } } });
    // A separate amount under a cent each leaves a member checked with nothing at all: a share at 0, never left out silently.
    const tiny = apply(
      expense(),
      { type: 'checkAll', members: [alice, bob, carol] },
      { type: 'amount', value: '0,02' },
      { type: 'tab', mode: 'amounts' },
    );
    const tinyRead = readEntry(apply(tiny, item('0,02', [alice, bob, carol])));
    expect(tinyRead.ok ? undefined : Object.values(tinyRead.errors.lines ?? {})).toStrictEqual(['zero']);
  });

  it('says the share of 0 of a member outside it, whose line rounds down to nothing', () => {
    // 0,03 € in all: 0,02 for alice and bob, the cent left for the four lines: three of them get nothing.
    const state = apply(forFour('0,03'), item('0,02', [alice, bob]));
    const read = readEntry(state);
    expect(read.ok ? {} : read.errors.lines).toSatisfy((lines: object) => Object.keys(lines).every((member) => member === carol || member === dave));
    expect(read.ok).toBe(false);
  });

  it('follows the members checked: one unchecked leaves it, and one left without anyone stays, in error', () => {
    const state = apply(resto(), { type: 'toggle', member: bob });
    expect(state.items[0]?.members).toStrictEqual([alice, carol]);
    const emptied = apply(forFour('40'), item('10', [alice]), { type: 'toggle', member: alice });
    expect(emptied.items).toHaveLength(1);
    expect(readEntry(emptied)).toStrictEqual({ ok: false, errors: { items: { 0: 'empty' } } });
    expect(apply(resto(), { type: 'uncheckAll' }).items).toStrictEqual([{ label: ' Bouteille ', amount: '28', members: [] }]);
    // An amount that cannot be read, which the sheet never gives.
    expect(readEntry({ ...forFour('40'), items: [{ label: '', amount: '1,234', members: [alice] }] })).toStrictEqual({
      ok: false,
      errors: { items: { 0: 'invalid' } },
    });
  });

  it('counts nowhere an amount that cannot be read, which the sheet never gives', () => {
    const state: FormState = { ...forFour('40'), items: [{ label: 'Pain', amount: '3,', members: [alice] }] };
    expect(typedSum(state)).toBe(0);
    expect(sharesOf(provisionalEffect(state))).toStrictEqual({ [alice]: 1_000, [bob]: 1_000, [carol]: 1_000, [dave]: 1_000 });
    expect(splitSummary(state)).toMatchObject({ items: { kind: 'one', label: 'Pain', amount: '0,00' } });
    expect(splitSummary(apply(state, { type: 'tab', mode: 'weights' }, ...weighed([alice, '1,'], [bob, '2'])))).toMatchObject({
      lines: { kind: 'weights', weights: '4' },
    });
  });

  it('refuses without a total a sum above the largest total', () => {
    const state = apply(forFour(''), item('99 999 999,99', [alice]), ...typed([alice, '1'], [bob, '1'], [carol, '1'], [dave, '1']));
    expect(readEntry(state)).toStrictEqual({ ok: false, errors: { split: 'too_large' } });
  });

  it('goes with the rest of the customized split back to equal shares', () => {
    expect(apply(resto(), ...typed([alice, '30']), { type: 'equalize' })).toMatchObject({ mode: 'equal', items: [], amounts: {}, weights: {} });
  });

  it('is a change worth asking before leaving, its members compared in any order', () => {
    const state = resto();
    expect(hasChanged(forFour('124'), state)).toBe(true);
    const reordered = apply(state, { type: 'item', index: 0, item: { label: 'Bouteille', amount: '28', members: [carol, bob, alice] } });
    expect(hasChanged(state, reordered)).toBe(false);
  });
});

describe('« Partager à N »', () => {
  // The burgers of the mock-up: 65,50 €, each typed, 4,80 left to nobody.
  const burgers = () => apply(forFour('65,50'), ...typed([alice, '14,90'], [bob, '17,90'], [carol, '12,50'], [dave, '15,40']));

  it('shares what every typed amount leaves to nobody as a separate amount without a name for every member checked', () => {
    const state = burgers();
    expect(unassignedRest(state)).toBe(480);
    expect(readEntry(state)).toStrictEqual({ ok: false, errors: { split: 'unassigned' } });
    const shared = apply(state, { type: 'shareRest' });
    expect(shared.items).toStrictEqual([{ common: true, label: '', amount: '4,80', members: [...four] }]);
    expect(splitHeading(shared)).toStrictEqual({ kind: 'eachOwn' });
    // 1,20 more for each: 16,10 / 19,10 / 13,70 / 16,60, as the mock-up says.
    expect(sharesOf(saved(shared))).toStrictEqual({ [alice]: 1_610, [bob]: 1_910, [carol]: 1_370, [dave]: 1_660 });
    expect(splitSummary(shared)).toMatchObject({
      items: { kind: 'one', label: undefined, amount: '4,80', count: 4 },
      lines: { kind: 'amounts', rest: false },
    });
  });

  it('does nothing while a line shares the rest, nothing is left, or the total cannot be read', () => {
    expect(unassignedRest(apply(burgers(), { type: 'release', member: dave }))).toBeUndefined();
    expect(unassignedRest(apply(burgers(), { type: 'amount', value: '60,70' }))).toBeUndefined();
    expect(unassignedRest(apply(burgers(), { type: 'amount', value: '' }))).toBeUndefined();
    expect(unassignedRest(apply(burgers(), { type: 'tab', mode: 'weights' }))).toBeUndefined();
    expect(unassignedRest(apply(forFour('10'), { type: 'uncheckAll' }))).toBeUndefined();
    const state = apply(burgers(), { type: 'release', member: dave });
    expect(apply(state, { type: 'shareRest' })).toBe(state);
  });
});

describe('shares with decimals', () => {
  // The shopping of the mock-up: 90,00 € by 1 / 2 / 1,5.
  const shopping = () =>
    apply(
      expense(),
      { type: 'checkAll', members: [alice, bob, carol] },
      { type: 'amount', value: '90' },
      { type: 'tab', mode: 'weights' },
      ...weighed([bob, '2'], [carol, '1,5']),
    );

  it('writes each number of shares in hundredths, as typed, never rounded', () => {
    expect(readEntry(shopping())).toStrictEqual({
      ok: true,
      value: {
        version: 2,
        kind: 'expense',
        payer: dave,
        total: 9_000,
        lines: [
          { member: alice, weightHundredths: 100 },
          { member: bob, weightHundredths: 200 },
          { member: carol, weightHundredths: 150 },
        ],
      },
    });
    expect(sharesOf(saved(shopping()))).toStrictEqual({ [alice]: 2_000, [bob]: 4_000, [carol]: 3_000 });
    expect(splitHeading(shopping())).toStrictEqual({ kind: 'weights', weights: '4,5', perShare: 2_000, rest: undefined });
  });

  it('refuses a number that cannot be read or has three decimals, 0 and more than 1 000 shares, a split’s step error each', () => {
    const errorOf = (text: string) => {
      const read = readEntry(apply(shopping(), ...weighed([alice, text])));
      return read.ok ? undefined : read.errors;
    };
    expect(errorOf('1,333')).toStrictEqual({ lines: { [alice]: 'invalid' } });
    expect(errorOf('1,')).toStrictEqual({ lines: { [alice]: 'invalid' } });
    expect(errorOf('0')).toStrictEqual({ lines: { [alice]: 'zero' } });
    expect(errorOf('1000,01')).toStrictEqual({ lines: { [alice]: 'too_large' } });
    expect(errorOf('1000')).toBeUndefined();
    expect(errorOf('0,5')).toBeUndefined();
    expect(onlySplitErrors(errorOf('1,333') ?? {})).toBe(true);
    // The line being typed is left out of what the others show.
    expect(sharesOf(provisionalEffect(apply(shopping(), ...weighed([alice, '1,']))))).toStrictEqual({ [bob]: 5_143, [carol]: 3_857 });
  });

  it('tells a number typed again the same, written otherwise, from a change', () => {
    expect(hasChanged(shopping(), apply(shopping(), ...weighed([carol, '1,50'])))).toBe(false);
    expect(hasChanged(shopping(), apply(shopping(), ...weighed([carol, '1,25'])))).toBe(true);
    expect(isCustomized(apply(shopping(), ...weighed([alice, '2'], [carol, '2,0'])))).toBe(false);
  });

  it('tells a member whose separate amount gives them no cent, with nothing else, from a share at 0', () => {
    const state = apply(
      forFour('0,01', 'amounts', 'tiny'),
      { type: 'toggle', member: carol },
      { type: 'toggle', member: dave },
      item('0,01', [alice, bob]),
    );
    const read = readEntry(state);
    expect(read.ok ? undefined : Object.values(read.errors.lines ?? {})).toStrictEqual(['zero']);
  });

  it('never saves as equal shares a number of shares that cannot be saved, typed the same for everyone', () => {
    const errorsOf = (text: string) => {
      const read = readEntry(apply(shopping(), ...weighed([alice, text], [bob, text], [carol, text])));
      return read.ok ? undefined : read.errors;
    };
    expect(errorsOf('0')).toStrictEqual({ lines: { [alice]: 'zero', [bob]: 'zero', [carol]: 'zero' } });
    expect(errorsOf('1,333')).toStrictEqual({ lines: { [alice]: 'invalid', [bob]: 'invalid', [carol]: 'invalid' } });
    expect(errorsOf('1000,01')).toStrictEqual({ lines: { [alice]: 'too_large', [bob]: 'too_large', [carol]: 'too_large' } });
    expect(errorsOf('')).toStrictEqual({ lines: { [alice]: 'invalid', [bob]: 'invalid', [carol]: 'invalid' } });
  });
});

/** The cases of the version 2's decision, entered through the form and compared to the cent. */
describe('the examples of the version 2, entered in the form', () => {
  it('e1: a bottle of 25,00 for three of four, the cent left to the largest remainder', () => {
    const state = apply(forFour('100', 'amounts', 'e1'), item('25', [alice, bob, carol]));
    expect(sharesOf(saved(state))).toStrictEqual({ [alice]: 2_709, [bob]: 2_708, [carol]: 2_708, [dave]: 1_875 });
  });

  it('e2: shares of one and a half, as whole shares 3 / 3 / 2 in the version 1', () => {
    const state = apply(
      expense('e2', carol),
      { type: 'checkAll', members: [alice, bob, carol] },
      { type: 'amount', value: '10,01' },
      { type: 'tab', mode: 'weights' },
      ...weighed([alice, '1,5'], [bob, '1,5']),
    );
    expect(sharesOf(saved(state))).toStrictEqual({ [alice]: 375, [bob]: 376, [carol]: 250 });
  });

  it('e3: wine and dessert for three, each their exact share', () => {
    const state = apply(forFour('70', 'amounts', 'e3'), item('10', [alice, bob, carol], 'Vin'), item('5', [alice, bob, carol], 'Dessert'));
    expect(sharesOf(saved(state))).toStrictEqual({ [alice]: 1_875, [bob]: 1_875, [carol]: 1_875, [dave]: 1_375 });
  });

  it('e5: a fixed amount, a delivery for four and the rest to three', () => {
    const state = apply(forFour('80', 'amounts', 'e5', bob), item('5', [...four], 'Livraison'), ...typed([dave, '12']));
    expect(sharesOf(saved(state))).toStrictEqual({ [alice]: 2_225, [bob]: 2_225, [carol]: 2_225, [dave]: 1_325 });
  });
});

const operationOf = (id: string, entry: object) => {
  const [operation] = liveOperations([
    changeSchema.parse({ id, revisionId: 'r', title: 'Courses', date: '2026-11-01', seq: 3, createdSeq: 1, entry }),
  ]);
  if (operation === undefined) {
    throw new Error('the operation has no form');
  }
  return operation;
};
/** What saving the form opened on an operation sends, unchanged and renamed. */
const keepsShares = (operation: ReturnType<typeof operationOf>) => {
  expect(saved(editForm(operation))?.shares).toStrictEqual(operation.effect.shares);
  expect(saved(apply(editForm(operation), { type: 'title', value: 'Renamed' }))?.shares).toStrictEqual(operation.effect.shares);
};

describe('editForm on a version 2', () => {
  const v2 = (fields: object) => operationOf('op-v2', { version: 2, kind: 'expense', payer: 'dave', ...fields });

  describe('the identifier and the mark of common costs of a separate amount', () => {
    const delivery = { id: 'line-1', label: 'Livraison', amount: 400, members: ['alice', 'bob'], common: true };
    const opened = () =>
      editForm(v2({ total: 1_000, lines: [{ member: 'dave', amount: 300 }], items: [delivery, { amount: 300, members: ['bob'] }] }));
    const itemsSaved = (state: FormState) => {
      const read = readEntry(state);
      return read.ok && read.value.version === 2 ? read.value.items : undefined;
    };

    it('are saved as they were opened, a separate amount without an identifier and one added given theirs, without the mark', () => {
      const state = apply(opened(), { type: 'amount', value: '12,00' }, item('2,00', [dave]));
      expect(itemsSaved(state)).toStrictEqual([
        delivery,
        { id: drawnId, amount: 300, members: ['bob'] },
        { id: drawnId, amount: 200, members: ['dave'] },
      ]);
    });

    it('follow a separate amount whose label, price or members change, the mark leaving one that becomes a discount', () => {
      const [first] = opened().items;
      if (first === undefined) {
        throw new Error('the delivery is there');
      }
      const changed = (fields: object) =>
        itemsSaved(
          apply(opened(), { type: 'memberAmount', member: dave, value: '' }, { type: 'item', index: 0, item: { ...first, ...fields } }),
        )?.[0];
      expect(changed({ label: 'Port', amount: '3,50', members: [alice] })).toStrictEqual({
        ...delivery,
        label: 'Port',
        amount: 350,
        members: ['alice'],
      });
      expect(changed({ discount: true })).toStrictEqual({ id: 'line-1', label: 'Livraison', amount: -400, members: ['alice', 'bob'] });
    });

    it('are no change of the form on their own', () => {
      expect(
        hasChanged(
          opened(),
          editForm(
            v2({
              total: 1_000,
              lines: [{ member: 'dave', amount: 300 }],
              items: [
                { ...delivery, id: 'line-9' },
                { amount: 300, members: ['bob'] },
              ],
            }),
          ),
        ),
      ).toBe(false);
    });
  });

  it('opens an expense entered to be completed and that misses nothing, and saves it in version 2', () => {
    const operation = operationOf('op-v3', {
      version: 3,
      kind: 'expense',
      payer: 'dave',
      total: 1_000,
      participants: ['alice', 'bob'],
      lines: [{ member: 'alice', amount: 600 }],
      items: [{ id: 'line-1', label: 'Calzone', amount: 400, members: ['bob'] }],
    });
    keepsShares(operation);
    const read = readEntry(editForm(operation));
    expect(read.ok ? read.value : undefined).toMatchObject({ version: 2, items: [{ id: 'line-1', label: 'Calzone' }] });
  });

  it('opens separate amounts in their order, the lines of equal shares on the amounts tab, nothing typed', () => {
    const operation = v2({
      total: 12_400,
      lines: four.map((member) => ({ member, weightHundredths: 150 })),
      items: [
        { label: 'Bouteille', amount: 2_800, members: ['alice', 'bob', 'carol'] },
        { amount: 500, members: ['dave', 'alice'] },
      ],
    });
    expect(editForm(operation)).toMatchObject({
      mode: 'amounts',
      checked: [...four],
      amounts: {},
      items: [
        { label: 'Bouteille', amount: '28,00', members: [alice, bob, carol] },
        { label: '', amount: '5,00', members: [dave, alice] },
      ],
    });
    keepsShares(operation);
  });

  it('opens separate amounts that make the total, without lines, their members checked', () => {
    const operation = v2({ total: 3_000, lines: [], items: [{ amount: 3_000, members: ['bob', 'alice'] }] });
    expect(editForm(operation)).toMatchObject({ mode: 'amounts', checked: [bob, alice], amounts: {} });
    keepsShares(operation);
  });

  it('opens unequal shares with decimals on the shares tab, as typed', () => {
    const operation = v2({
      total: 9_000,
      lines: [
        { member: 'alice', weightHundredths: 100 },
        { member: 'bob', weightHundredths: 200 },
        { member: 'carol', weightHundredths: 150 },
      ],
      items: [{ label: 'Vin', amount: 1_800, members: ['alice', 'bob'] }],
    });
    expect(editForm(operation)).toMatchObject({ mode: 'weights', weights: { alice: '1', bob: '2', carol: '1,5' }, items: [{ label: 'Vin' }] });
    keepsShares(operation);
  });

  it('opens the description of a separate amount and saves it back, none when it had none', () => {
    const operation = v2({
      total: 3_000,
      lines: [],
      items: [
        { label: 'Burger', description: 'Cheddar, Frites ×2', amount: 2_000, members: ['alice'] },
        { amount: 1_000, members: ['bob'] },
      ],
    });
    const form = editForm(operation);
    expect(form.items).toStrictEqual([
      { label: 'Burger', description: 'Cheddar, Frites ×2', amount: '20,00', members: [alice] },
      { label: '', amount: '10,00', members: [bob] },
    ]);
    const entry = entryOf(form);
    expect(entry.version === 2 ? entry.items : undefined).toStrictEqual([
      { id: drawnId, label: 'Burger', description: 'Cheddar, Frites ×2', amount: 2_000, members: [alice] },
      { id: drawnId, amount: 1_000, members: [bob] },
    ]);
  });

  it('opens fixed amounts with separate amounts typed, a member of a separate amount alone left free', () => {
    const operation = v2({
      total: 5_000,
      lines: [
        { member: 'alice', amount: 1_000 },
        { member: 'bob', amount: 3_000 },
      ],
      items: [{ amount: 1_000, members: ['bob', 'carol'] }],
    });
    expect(editForm(operation)).toMatchObject({ mode: 'amounts', checked: [alice, bob, carol], amounts: { alice: '10,00', bob: '30,00' } });
    keepsShares(operation);
  });

  it('opens a version 2 that the version 1 says as an equal split, saved back in version 1', () => {
    const operation = v2({ total: 1_001, lines: [alice, bob, carol].map((member) => ({ member, weightHundredths: 250 })) });
    expect(editForm(operation)).toMatchObject({ mode: 'equal', items: [] });
    expect(entryOf(editForm(operation))).toMatchObject({ version: 1 });
    keepsShares(operation);
  });

  it('opens with every share typed what no tab says: a member of a separate amount without a line beside weights, fixed amounts mixed with unequal weights', () => {
    for (const operation of [
      v2({
        total: 6_000,
        lines: [
          { member: 'alice', weightHundredths: 100 },
          { member: 'bob', weightHundredths: 100 },
        ],
        items: [{ amount: 1_000, members: ['carol', 'alice'] }],
      }),
      v2({
        total: 6_000,
        lines: [
          { member: 'alice', amount: 1_000 },
          { member: 'bob', weightHundredths: 100 },
          { member: 'carol', weightHundredths: 250 },
        ],
        items: [{ amount: 1_000, members: ['carol'] }],
      }),
    ]) {
      expect(editForm(operation)).toMatchObject({ mode: 'amounts', items: [], checked: operation.effect.shares.map((share) => share.member) });
      keepsShares(operation);
    }
  });
});

describe('a discount', () => {
  const v2 = (fields: object) => operationOf('op-r', { version: 2, kind: 'expense', payer: 'dave', ...fields });
  // 20,00 € of pizzas for four, a promo code of 15,00 €, 5,00 € paid by Dave (docs/decisions/import-de-ticket.md, points 13 and 14).
  const pizzas = (members: readonly string[], fields: object = {}) =>
    v2({
      total: 2_000,
      lines: four.map((member) => ({ member, weightHundredths: 100 })),
      items: [{ id: 'promo', label: 'Code promo', amount: -1_500, members }],
      ...fields,
    });
  const discount = (amount: string, members: readonly MemberId[], label = ''): FormAction => ({
    type: 'item',
    index: undefined,
    item: { label, amount, members, discount: true },
  });

  it('opens a discount for everyone above zero, the amount entered before it, and saves back the same entry', () => {
    const operation = pizzas(four);
    expect(operation.effect.shares.map((share) => share.amount)).toStrictEqual([125, 125, 125, 125]);
    expect(editForm(operation)).toMatchObject({
      amount: '20,00',
      mode: 'amounts',
      checked: [...four],
      amounts: {},
      items: [{ id: 'promo', label: 'Code promo', amount: '15,00', members: [...four], discount: true }],
    });
    expect(entryOf(editForm(operation))).toStrictEqual(operation.entry);
    expect(saved(editForm(operation))?.payments).toStrictEqual([{ member: dave, amount: 500 }]);
    keepsShares(operation);
  });

  it('opens a discount that outweighs a share, the expense owing its member 10,00 €', () => {
    const operation = pizzas([carol]);
    expect(Object.fromEntries(operation.effect.shares.map((share) => [share.member, share.amount]))).toStrictEqual({
      alice: 500,
      bob: 500,
      carol: -1_000,
      dave: 500,
    });
    expect(editForm(operation)).toMatchObject({ amount: '20,00', items: [{ amount: '15,00', members: [carol], discount: true }] });
    expect(entryOf(editForm(operation))).toStrictEqual(operation.entry);
    keepsShares(operation);
  });

  it('opens a discount that brings a share to 0 exactly, its member kept checked and their line no error', () => {
    const operation = v2({
      total: 2_000,
      lines: four.map((member) => ({ member, weightHundredths: 100 })),
      items: [{ amount: -500, members: ['dave'] }],
    });
    expect(operation.effect.shares.map((share) => share.member)).toStrictEqual([alice, bob, carol]);
    expect(editForm(operation)).toMatchObject({ checked: [...four], items: [{ amount: '5,00', members: [dave], discount: true }] });
    keepsShares(operation);
  });

  it('opens a discount beside co-payers, the payer paying what they leave of what was paid', () => {
    const operation = pizzas(four, { coPayers: [{ member: 'bob', amount: 300 }] });
    const form = editForm(operation);
    expect(form).toMatchObject({ amount: '20,00', coPayers: [{ member: bob, amount: '3,00' }] });
    expect(payersTotal(form)).toBe(500);
    expect(saved(form)?.payments).toStrictEqual(operation.effect.payments);
    keepsShares(operation);
  });

  it('opens with every share typed an entry only the API writes, a share below zero becoming a discount of its member alone', () => {
    // Alice's fixed 10,00 € and 40,00 € off, beside unequal weights: no tab says it.
    const operation = v2({
      total: 6_000,
      lines: [
        { member: 'alice', amount: 1_000 },
        { member: 'bob', weightHundredths: 100 },
        { member: 'carol', weightHundredths: 250 },
      ],
      items: [
        { amount: 1_000, members: ['carol'] },
        { amount: -4_000, members: ['alice'] },
      ],
    });
    expect(operation.effect.total).toBe(2_000);
    expect(operation.effect.shares.find((share) => share.member === alice)?.amount).toBe(-3_000);
    const form = editForm(operation);
    expect(form).toMatchObject({
      amount: '50,00',
      mode: 'amounts',
      items: [{ label: '', amount: '30,00', members: [alice], discount: true }],
    });
    expect(Object.keys(form.amounts).toSorted()).toStrictEqual([bob, carol]);
    expect(saved(form)?.payments).toStrictEqual(operation.effect.payments);
    keepsShares(operation);
  });

  it('is saved below zero in the version 2, never taken from the total: the rest is shared as before it, what was paid is less', () => {
    const state = apply(forFour('20'), discount('15', four, 'Code promo'));
    expect(entryOf(state)).toStrictEqual({
      version: 2,
      kind: 'expense',
      payer: dave,
      total: 2_000,
      lines: four.map((member) => ({ member, weightHundredths: 100 })),
      items: [{ id: drawnId, label: 'Code promo', amount: -1_500, members: [...four] }],
    });
    expect(sharesOf(saved(state))).toStrictEqual({ alice: 125, bob: 125, carol: 125, dave: 125 });
    expect(sharesOf(provisionalEffect(state))).toStrictEqual({ alice: 125, bob: 125, carol: 125, dave: 125 });
    expect([itemsSum(state), discountsSum(state), payersTotal(state)]).toStrictEqual([0, 1_500, 500]);
    // A discount for nobody, or one that cannot be read, takes nothing off what was paid.
    expect(discountsSum(apply(forFour('20'), discount('15', []), discount('quinze', [alice])))).toBe(0);
    expect(splitHeading(state)).toStrictEqual({ kind: 'left', amount: 2_000, count: 4, each: 500 });
  });

  it('counts without a total only the amounts to pay in the total, the discount off what was paid', () => {
    const state = apply(forFour(''), ...typed([alice, '5'], [bob, '5'], [carol, '5'], [dave, '5']), discount('4', [alice]));
    expect(entryOf(state)).toMatchObject({ version: 2, total: 2_000, items: [{ amount: -400, members: [alice] }] });
    expect(payersTotal(state)).toBe(1_600);
    expect(sharesOf(saved(state))).toStrictEqual({ alice: 100, bob: 500, carol: 500, dave: 500 });
  });

  it('leaves the payer nothing once co-payers pay what was paid, not the total', () => {
    const state = apply(
      forFour('20'),
      discount('15', four),
      { type: 'togglePayer', member: bob },
      { type: 'coPayerAmount', member: bob, value: '5' },
    );
    expect(readEntry(state)).toStrictEqual({ ok: false, errors: { payer: 'nothing_left' } });
    expect(readEntry(apply(state, { type: 'coPayerAmount', member: bob, value: '4,99' })).ok).toBe(true);
  });

  it('gives no « Part à 0 » to a member whose discount brings their share to 0, unlike a member left nothing', () => {
    const state = apply(forFour('20'), discount('5', [dave]));
    expect(readEntry(state).ok).toBe(true);
    expect(sharesOf(saved(state))).toStrictEqual({ alice: 500, bob: 500, carol: 500 });
  });

  it('is a change once it becomes an amount to pay', () => {
    const state = apply(forFour('20'), discount('5', [dave]));
    expect(hasChanged(state, apply(state, { type: 'item', index: 0, item: { label: '', amount: '5', members: [dave] } }))).toBe(true);
    expect(hasChanged(state, state)).toBe(false);
  });

  it('of one member only beyond their share: 20,00 € for four, 15,00 € off for Carol, 5,00 € paid and the expense owing her 10,00 €', () => {
    const state = apply(forFour('20'), discount('15', [carol], 'Code 15 € offerts'));
    expect(sharesOf(saved(state))).toStrictEqual({ alice: 500, bob: 500, carol: -1_000, dave: 500 });
    expect(saved(state)?.payments).toStrictEqual([{ member: dave, amount: 500 }]);
    expect(payersTotal(state)).toBe(500);
    expect(splitHeading(state)).toStrictEqual({ kind: 'left', amount: 2_000, count: 4, each: 500 });
  });

  it('is refused once the discounts reach the amount entered, one alone or several, before the entry is written', () => {
    const reach = (...actions: FormAction[]) => apply(forFour('20'), ...actions);
    for (const state of [reach(discount('20', four)), reach(discount('25', [alice])), reach(discount('10', four), discount('10', [bob]))]) {
      expect(readEntry(state)).toStrictEqual({ ok: false, errors: { split: 'discounts_reach_total' } });
      expect(reachedByDiscounts(state)).toBe(2_000);
      expect(splitHeading(state)).toStrictEqual({ kind: 'discounts', amount: 2_000 });
    }
    // One cent under the amount: 1 cent paid, saved.
    const under = reach(discount('19,99', four));
    expect(reachedByDiscounts(under)).toBeUndefined();
    expect(payersTotal(under)).toBe(1);
    expect(readEntry(under).ok).toBe(true);
    // Said on the split's step, where the discounts are, whatever the tab.
    expect(onlySplitErrors({ split: 'discounts_reach_total' })).toBe(true);
    expect(splitHeading(apply(reach(discount('20', four)), { type: 'tab', mode: 'weights' }))).toStrictEqual({ kind: 'discounts', amount: 2_000 });
  });

  it('is refused without a total once the discounts reach the sum of the amounts, the co-payers then told nothing of their own', () => {
    const summed = apply(forFour(''), ...typed([alice, '5'], [bob, '5'], [carol, '5'], [dave, '5']), discount('20', [alice]));
    expect(readEntry(summed)).toStrictEqual({ ok: false, errors: { split: 'discounts_reach_total' } });
    expect(reachedByDiscounts(summed)).toBe(2_000);
    const withCoPayer = apply(
      forFour('20'),
      discount('20', four),
      { type: 'togglePayer', member: bob },
      { type: 'coPayerAmount', member: bob, value: '5' },
    );
    expect(readEntry(withCoPayer)).toStrictEqual({ ok: false, errors: { split: 'discounts_reach_total' } });
    // One for nobody too, which an expense saved to complete counts; nothing reaches a total not typed.
    expect(reachedByDiscounts(apply(forFour('20'), discount('20', [])))).toBe(2_000);
    // What was paid counts it as well, so that the payers are judged as the expense is saved to complete.
    expect(payersTotal(apply(forFour('60'), discount('5', [])))).toBe(5_500);
    expect(reachedByDiscounts(apply(forFour(''), discount('20', four)))).toBeUndefined();
  });

  it('stays with its members when a member is checked after it, as any separate amount', () => {
    const state = apply(expense(), { type: 'checkAll', members: [alice, dave] }, { type: 'amount', value: '20' }, discount('4', [alice, dave]));
    const checked = apply(state, { type: 'toggle', member: bob });
    expect(checked.checked).toStrictEqual([alice, dave, bob]);
    expect(checked.items).toStrictEqual([{ label: '', amount: '4', members: [alice, dave], discount: true }]);
  });

  it('is said as a discount in the card of the split, alone or among several', () => {
    const promo = apply(forFour('20'), discount('15', four, 'Code promo'));
    expect(splitSummary(promo)).toStrictEqual({
      items: { kind: 'one', label: 'Code promo', amount: '15,00', count: 4, discount: true },
      lines: { kind: 'amounts', typed: 0, rest: true },
    });
    expect(splitSummary(apply(promo, discount('1', [alice])))).toMatchObject({ items: { kind: 'several', count: 2, discounts: 2 } });
    expect(splitSummary(apply(promo, item('3', [alice])))).toMatchObject({ items: { kind: 'several', count: 2, discounts: 1 } });
  });
});

// Entries of an expense, with a single payer or co-payers, drawn at random and kept when the entry schema accepts them; small amounts make equal
// remainders, and so the rotation, frequent.
const memberPool = ['alice', 'bob', 'carol', 'dave', 'eve'];
const lineOf = fc.oneof(fc.record({ amount: fc.integer({ min: 1, max: 3_000 }) }), fc.record({ weightHundredths: fc.integer({ min: 1, max: 600 }) }));
const randomV2 = fc
  .record({
    lines: fc.uniqueArray(fc.record({ member: fc.constantFrom(...memberPool), share: lineOf }), { maxLength: 5, selector: (line) => line.member }),
    items: fc.array(
      fc.record({
        label: fc.option(fc.constantFrom('Vin', 'Pain', 'Frais'), { nil: undefined }),
        amount: fc.integer({ min: 1, max: 3_000 }),
        members: fc.uniqueArray(fc.constantFrom(...memberPool), { minLength: 1, maxLength: 5 }),
      }),
      { maxLength: 3 },
    ),
    // Discounts, in thousandths of the total, so that something is most often left paid.
    discounts: fc.array(
      fc.record({
        part: fc.integer({ min: 1, max: 600 }),
        members: fc.uniqueArray(fc.constantFrom(...memberPool), { minLength: 1, maxLength: 5 }),
      }),
      { maxLength: 2 },
    ),
    extra: fc.integer({ min: 0, max: 5_000 }),
    payer: fc.constantFrom(...memberPool),
    coPayers: fc.uniqueArray(fc.record({ member: fc.constantFrom(...memberPool), amount: fc.integer({ min: 1, max: 2_000 }) }), {
      maxLength: 2,
      selector: (coPayer) => coPayer.member,
    }),
    id: fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g'),
  })
  .map(({ lines, items, discounts, extra, payer, coPayers, id }) => {
    const written = lines.map(({ member, share }) => ({ member, ...share }));
    const taken = items.reduce((sum, drawn) => sum + drawn.amount, 0) + written.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
    const weighted = written.some((line) => 'weightHundredths' in line);
    const total = weighted ? taken + extra + 1 : taken;
    const all = [
      ...items,
      ...discounts.map(({ part, members }) => ({ label: undefined, amount: -Math.floor((total * part) / 1_000), members })),
    ].filter((drawn) => drawn.amount !== 0);
    return {
      id,
      entry: {
        version: 2,
        kind: 'expense',
        payer,
        ...(coPayers.length === 0 ? {} : { coPayers }),
        total,
        lines: written,
        ...(all.length === 0
          ? {}
          : { items: all.map((drawn) => (drawn.label === undefined ? { amount: drawn.amount, members: drawn.members } : drawn)) }),
      },
    };
  })
  .filter(({ entry }) => entrySchema.safeParse(entry).success);

describe('the form opened on any version 2', () => {
  // 2,000 draws, most of them filtered out by the schema, come close to the default 5 s on a CI runner and went over it twice.
  it('saves back the same shares and payments unchanged, and keeps its separate amounts whenever a tab says the lines', () => {
    fc.assert(
      fc.property(randomV2, ({ id, entry }) => {
        const operation = operationOf(id, entry);
        const form = editForm(operation);
        expect(saved(form)?.shares).toStrictEqual(operation.effect.shares);
        expect(saved(form)?.payments).toStrictEqual(operation.effect.payments);
        expect(hasChanged(form, form)).toBe(false);
        // A tab says the lines when they are fixed amounts, weights alone, or fixed amounts beside equal weights; a member of a separate amount needs a
        // line when something is left for the weights; and every member must have a share other than 0.
        const parsed = entrySchema.parse(entry);
        if (parsed.version !== 2 || parsed.items === undefined) {
          return;
        }
        const weights = parsed.lines.flatMap((line) => ('weightHundredths' in line ? [line.weightHundredths] : []));
        const fixed = parsed.lines.some((line) => 'amount' in line);
        const lineMembers = new Set(parsed.lines.map((line) => line.member));
        const itemMembers = new Set(parsed.items.flatMap((drawn) => drawn.members));
        const sayable =
          (weights.length === 0 || !fixed || new Set(weights).size === 1) &&
          (weights.length === 0 || [...itemMembers].every((member) => lineMembers.has(member))) &&
          [...lineMembers, ...itemMembers].every((member) => operation.effect.shares.some((share) => share.member === member));
        expect(!sayable || form.items.length === parsed.items.length).toBe(true);
      }),
      { numRuns: 2_000 },
    );
  }, 30_000);
});

describe('a separate amount drawn at random, entered in the form', () => {
  it('saves the shares the core computes for the entry it writes, each within a cent of the exact share', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            amount: fc.integer({ min: 1, max: 5_000 }),
            members: fc.uniqueArray(fc.constantFrom(...four), { minLength: 1, maxLength: 4 }),
          }),
          { minLength: 1, maxLength: 3 },
        ),
        fc.integer({ min: 4, max: 10_000 }),
        fc.constantFrom('x', 'y', 'z'),
        (drawn, rest, id) => {
          const total = drawn.reduce((sum, entry) => sum + entry.amount, 0) + rest;
          const state = apply(
            forFour(centsToInput(total), 'amounts', id),
            ...drawn.map((entry): FormAction => item(centsToInput(entry.amount), entry.members)),
          );
          const effect = saved(state);
          const entry = entryOf(state);
          expect(effect).toStrictEqual(computeEffect(operationIdSchema.parse(id), entry));
          for (const member of four) {
            // Exact share in hundredths of a cent: the rest by four, each separate amount by its members.
            const exact =
              (rest * 100) / 4 +
              drawn.reduce((sum, part) => sum + (part.members.includes(member) ? (part.amount * 100) / part.members.length : 0), 0);
            expect(Math.abs((sharesOf(effect)[member] ?? 0) * 100 - exact)).toBeLessThan(100);
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
