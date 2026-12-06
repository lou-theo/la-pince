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
  editForm,
  type FormAction,
  formReducer,
  type FormState,
  hasChanged,
  isCustomized,
  newExpense,
  onlySplitErrors,
  provisionalEffect,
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
        items: [{ label: 'Bouteille', amount: 2_800, members: [alice, bob, carol] }],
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
      items: { kind: 'one', label: 'Bouteille', amount: '28,00', count: 3 },
      lines: { kind: 'amounts', typed: 0, rest: true },
    });
    expect(splitSummary(apply(state, item('5', [dave])))).toMatchObject({ items: { kind: 'several', count: 2 } });
    expect(splitSummary(apply(forFour('124'), item('28', [alice])))).toMatchObject({ items: { kind: 'one', label: undefined } });
    // Every line typed and making the total with it: each their own amount.
    expect(splitHeading(apply(state, ...typed([alice, '24'], [bob, '24'], [carol, '24'], [dave, '24'])))).toStrictEqual({ kind: 'eachOwn' });
  });

  it('keeps an empty or blank label out of the entry', () => {
    for (const label of ['', '   ']) {
      const entry = entryOf(apply(forFour('40'), item('10', [alice, bob], label)));
      expect(entry.version === 2 ? entry.items : undefined).toStrictEqual([{ amount: 1_000, members: [alice, bob] }]);
    }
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
    expect(entryOf(apply(state, { type: 'toggle', member: dave }))).toStrictEqual(
      entrySchema.parse({
        version: 2,
        kind: 'expense',
        payer: dave,
        total: 3_000,
        lines: [],
        items: [{ amount: 3_000, members: [alice, bob, carol] }],
      }),
    );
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
    expect(shared.items).toStrictEqual([{ label: '', amount: '4,80', members: [...four] }]);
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
    extra: fc.integer({ min: 0, max: 5_000 }),
    payer: fc.constantFrom(...memberPool),
    coPayers: fc.uniqueArray(fc.record({ member: fc.constantFrom(...memberPool), amount: fc.integer({ min: 1, max: 2_000 }) }), {
      maxLength: 2,
      selector: (coPayer) => coPayer.member,
    }),
    id: fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g'),
  })
  .map(({ lines, items, extra, payer, coPayers, id }) => {
    const written = lines.map(({ member, share }) => ({ member, ...share }));
    const taken = items.reduce((sum, drawn) => sum + drawn.amount, 0) + written.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
    const weighted = written.some((line) => 'weightHundredths' in line);
    return {
      id,
      entry: {
        version: 2,
        kind: 'expense',
        payer,
        ...(coPayers.length === 0 ? {} : { coPayers }),
        total: weighted ? taken + extra + 1 : taken,
        lines: written,
        ...(items.length === 0
          ? {}
          : { items: items.map((drawn) => (drawn.label === undefined ? { amount: drawn.amount, members: drawn.members } : drawn)) }),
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
        // line when something is left for the weights; and every member must pay something.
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
