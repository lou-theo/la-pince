import {
  type Cents,
  type Change,
  computeBalances,
  entrySchema,
  type MemberId,
  memberIdSchema,
  operationIdSchema,
  revisionIdSchema,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { liveOperations, type OperationView } from './group.ts';
import {
  addedEqually,
  amountCarried,
  carriedFields,
  chosenExpense,
  editIncome,
  incomeActions,
  losesByCarrying,
  newIncome,
  type OperationFormAction,
  operationFormReducer,
  readCarried,
  refundFields,
  resolveIncome,
  resolveRefund,
  withCarried,
} from './incomeForm.ts';
import { eachShare, type FormState, hasChanged, isCustomized, newExpense, newReimbursement, readForm } from './operationForm.ts';

const [alice, bruno, chloe] = ['m1', 'm2', 'm3'].map((member) => memberIdSchema.parse(member)) as [MemberId, MemberId, MemberId];
const id = operationIdSchema.parse('op-income');
const today = '2026-12-16';
const blank = () => newIncome({ id, me: bruno, today });

const thirds = (amount: number) => [alice, bruno, chloe].map((member) => [member, amount] as const);
const chalet = change({ id: 'op-chalet', title: 'Chalet', date: '2026-12-01', payer: alice, lines: thirds(4000) });
const train = change({
  id: 'op-train',
  title: 'Train',
  date: '2026-12-02',
  payer: chloe,
  lines: [
    [chloe, 1000],
    [bruno, 3000],
  ],
});
// 20,00 of pizzas for the three, 5,00 paid with a code of 15,00 for Alice: her share is below zero.
const pizzas: Change = {
  ...change({ id: 'op-pizzas', title: 'Pizzas', date: '2026-12-03', payer: bruno, lines: thirds(1) }),
  entry: entrySchema.parse({
    version: 2,
    kind: 'expense',
    payer: bruno,
    total: 2000,
    lines: [alice, bruno, chloe].map((member) => ({ member, weightHundredths: 100 })),
    items: [{ amount: -1500, members: [alice] }],
  }),
};
type Fields = Parameters<typeof change>[0];
/** An income of 30,00 given back on the chalet; a field at `undefined` is left out. */
const refund = (fields: { readonly [Key in keyof Fields]?: Fields[Key] | undefined }) =>
  change({
    id,
    kind: 'income',
    title: 'Geste',
    date: '2026-12-04',
    author: bruno,
    payer: alice,
    refundOf: 'op-chalet',
    lines: thirds(1000),
    ...fields,
  } as Fields);

/** A form over a group, its actions dispatched as the screen does, each from what it shows. */
function form(changes: readonly Change[], initial: (operations: readonly OperationView[]) => FormState = blank) {
  let operations = liveOperations(changes);
  const opened = initial(operations);
  let held = opened;
  const shown = () => resolveIncome(held, operations);
  const act = (...actions: OperationFormAction[]) => {
    for (const action of actions) {
      held = incomeActions(shown(), action).reduce(operationFormReducer, held);
    }
    return shown();
  };
  const operation = (title: string) => {
    const found = operations.find((candidate) => candidate.title === title);
    if (found === undefined) {
      throw new Error(`no ${title}`);
    }
    return found;
  };
  return {
    act,
    shown,
    link: (title: string) => act({ type: 'link', expense: chosenExpense(operations, operation(title), id, bruno) }),
    regroup: (next: readonly Change[]) => {
      operations = liveOperations(next);
    },
    changed: () => hasChanged(opened, shown()),
    saved: () => {
      const read = readForm(shown(), { revisionId: revisionIdSchema.parse('rev'), author: bruno });
      if (!read.ok) {
        throw new Error(JSON.stringify(read.errors));
      }
      return read.value;
    },
    /** The balances once saved, the members at zero left out. */
    balances: () => {
      const read = readForm(shown(), { revisionId: revisionIdSchema.parse('rev'), author: bruno });
      const income = read.ok ? liveOperations([{ ...read.value, seq: 99, createdSeq: 99 }]) : [];
      const all = [...operations.filter((candidate) => candidate.id !== id), ...income];
      return Object.fromEntries([...computeBalances(all.map(({ effect }) => effect))].filter(([, balance]) => balance !== 0));
    },
  };
}
const sharesOf = (state: FormState) => Object.fromEntries((state.shares ?? []).map(({ member, amount }) => [member, amount]));
const amount = (value: string) => ({ type: 'amount', value }) as const;
const title = (value: string) => ({ type: 'title', value }) as const;

describe('a new income', () => {
  it('is received by who I am, for me alone', () => {
    expect(blank()).toMatchObject({ kind: 'income', title: '', payer: bruno, checked: [bruno], mode: 'equal' });
    const { act, saved, balances } = form([]);
    act(title('Vide-grenier'), amount('12'));
    expect(saved()).toMatchObject({
      title: 'Vide-grenier',
      entry: { version: 1, kind: 'income', payer: bruno, total: 1200, lines: [{ member: bruno }] },
    });
    expect(saved()).not.toHaveProperty('refundOf');
    expect(balances()).toStrictEqual({});
  });

  it('splits as any expense, without an expense to give back', () => {
    const { act, saved } = form([]);
    act(title('Vente'), amount('12'), { type: 'checkAll', members: [alice, bruno, chloe] }, { type: 'tab', mode: 'amounts' });
    act({ type: 'memberAmount', member: alice, value: '10' });
    expect(saved()).toMatchObject({
      entry: {
        version: 1,
        lines: [
          { member: alice, amount: 1000 },
          { member: bruno, weight: 1 },
          { member: chloe, weight: 1 },
        ],
      },
    });
  });
});

describe('what the first step adds', () => {
  const three = { type: 'checkAll', members: [alice, bruno, chloe] } as const;
  const wine = (discount: boolean) =>
    ({ type: 'item', index: undefined, item: { label: 'Vin', amount: '4', members: [alice], ...(discount ? { discount } : {}) } }) as const;
  const typed = (value: string) => ({ type: 'memberAmount', member: alice, value }) as const;
  const start = (kind: 'expense' | 'income', ...actions: OperationFormAction[]) =>
    actions.reduce(operationFormReducer, kind === 'income' ? blank() : newExpense({ id, me: bruno, today }));
  const written = (state: FormState) => {
    const read = readForm(state, { revisionId: revisionIdSchema.parse('rev'), author: bruno });
    if (!read.ok) {
      throw new Error(JSON.stringify(read.errors));
    }
    return read.value;
  };

  it.each(['expense', 'income'] as const)(
    'is equal shares to the cent, %s, whatever the split’s step holds, as if it had never been opened',
    (kind) => {
      const plain = start(kind, title('Bar'), amount('10,01'), three);
      const precised: readonly (readonly OperationFormAction[])[] = [
        [{ type: 'tab', mode: 'amounts' }, typed('4')],
        [{ type: 'tab', mode: 'amounts' }, typed('40')],
        [
          { type: 'tab', mode: 'weights' },
          { type: 'weight', member: alice, step: 1 },
        ],
        [{ type: 'tab', mode: 'amounts' }, wine(false), typed('1')],
      ];
      for (const actions of precised) {
        const held = actions.reduce(operationFormReducer, plain);
        expect(written(addedEqually(held))).toStrictEqual(written(plain));
        expect(eachShare(addedEqually(held))).toStrictEqual({ low: 333, high: 334 });
        // The form keeps the split: nothing of it is lost for who goes back to it.
        expect(isCustomized(held)).toBe(true);
      }
    },
  );

  it('leaves a discount out, the whole amount typed being shared', () => {
    const steps = [title('Pizzas'), amount('20'), three, { type: 'tab', mode: 'amounts' }, wine(true)] as const;
    expect(written(addedEqually(start('expense', ...steps)))).toMatchObject({ entry: { version: 1, total: 2_000 } });
    expect(written(addedEqually(start('income', ...steps)))).toMatchObject({ entry: { version: 1, total: 2_000 } });
    // Typed again at the discount or under it, the amount is still the one typed.
    for (const [typedAgain, total] of [
      ['30', 3_000],
      ['4', 400],
      ['3', 300],
    ] as const) {
      expect(written(addedEqually(start('income', ...steps, amount(typedAgain))))).toMatchObject({ entry: { version: 1, total } });
    }
  });

  it('adds what was received when a share below zero raised the amount, until another is typed', () => {
    const { act, link } = form([pizzas]);
    act(amount('5'));
    link('Pizzas');
    const raised = act({ type: 'memberAmount', member: bruno, value: '6,66' });
    expect(raised.amount).toBe('13,33');
    expect(written(addedEqually(raised))).toMatchObject({ entry: { version: 1, total: 500 } });
    // The same amount again too, once typed.
    for (const [typedAgain, total] of [
      ['6', 600],
      ['13,33', 1_333],
    ] as const) {
      expect(written(addedEqually(act(amount(typedAgain))))).toMatchObject({ entry: { version: 1, total } });
    }
  });

  it('shares the sum of the amounts typed for all while the amount is left empty, and waits for one otherwise', () => {
    const partly = start('expense', title('Bar'), three, { type: 'tab', mode: 'amounts' }, typed('4'));
    expect(() => written(addedEqually(partly))).toThrow(/"amount":"required"/);
    const rest = [bruno, chloe].map((member) => ({ type: 'memberAmount', member, value: '2,75' }) as const);
    expect(written(addedEqually(rest.reduce(operationFormReducer, partly)))).toMatchObject({
      entry: { total: 950, lines: [{ weight: 1 }, { weight: 1 }, { weight: 1 }] },
    });
  });

  it('keeps the split of the expense an income follows, and what everyone answered on an expense to complete', () => {
    const { link, act } = form([chalet]);
    link('Chalet');
    const following = act(amount('60'));
    expect(addedEqually(following)).toBe(following);
    const waiting: FormState = { ...start('expense', amount('30'), three), toComplete: true };
    expect(addedEqually(waiting)).toBe(waiting);
  });
});

describe('choosing the expense', () => {
  it('fills the title, who received it and the split, never the amount nor the day', () => {
    const { link, act, saved, balances, changed } = form([chalet]);
    expect(link('Chalet')).toMatchObject({ title: 'Chalet', payer: alice, amount: '', date: today, checked: [alice, bruno, chloe] });
    expect(changed()).toBe(true);
    const state = act(amount('60'));
    expect(sharesOf(state)).toStrictEqual({ m1: 2000, m2: 2000, m3: 2000 });
    expect(eachShare(state)).toStrictEqual({ low: 2000, high: 2000 });
    expect(saved()).toMatchObject({ refundOf: 'op-chalet', entry: { version: 1, payer: alice } });
    act(amount('120'));
    expect(balances()).toStrictEqual({});
  });

  it('waits for an amount that reads, and says so as any form', () => {
    const { link, act, shown } = form([chalet]);
    link('Chalet');
    for (const typed of ['', '12,', '0']) {
      act(amount(typed));
      expect(shown()).not.toHaveProperty('shares');
      expect(readForm(shown(), { revisionId: revisionIdSchema.parse('rev'), author: bruno })).toMatchObject({
        ok: false,
        errors: { amount: expect.any(String) as string },
      });
    }
  });

  it('overwrites nothing the person filled', () => {
    const { link, act } = form([chalet]);
    act(title('Geste'), { type: 'payer', member: bruno }, { type: 'toggle', member: chloe }, amount('30'));
    const state = link('Chalet');
    expect(state).toMatchObject({ title: 'Geste', payer: bruno, checked: [bruno, chloe], amount: '30', income: { follows: false } });
    expect(sharesOf(act({ type: 'follow' }))).toStrictEqual({ m1: 1000, m2: 1000, m3: 1000 });
  });

  it.each([
    ['cha', 'Chalet'],
    [' CHÂ ', 'Chalet'],
    ['halet', 'halet'],
    ['chalet', 'chalet'],
    ['Chalet annulé', 'Chalet annulé'],
  ])('completes a title which is only the start of the expense’s: “%s” gives “%s”', (typed, expected) => {
    const { link, act } = form([chalet]);
    act(title(typed));
    expect(link('Chalet').title).toBe(expected);
  });

  it('gives back the start of a title once the expense that completed it is taken off, through another expense too', () => {
    const { link, act } = form([chalet, train]);
    act(title('Cha'));
    link('Chalet');
    expect(link('Train').title).toBe('Train');
    expect(act({ type: 'unlink' }).title).toBe('Cha');
    link('Chalet');
    act(title('Caution'));
    expect(act({ type: 'unlink' }).title).toBe('Caution');
  });

  it('replaces what another expense filled, and empties it once taken off', () => {
    const { link, act, changed } = form([chalet, train]);
    link('Chalet');
    expect(link('Train')).toMatchObject({ title: 'Train', payer: chloe, checked: [bruno, chloe] });
    act(amount('40'));
    expect(sharesOf(act(amount('20')))).toStrictEqual({ m2: 1500, m3: 500 });
    const off = act({ type: 'unlink' });
    expect(off).toMatchObject({ title: '', payer: bruno, checked: [bruno], amount: '20' });
    expect(off.refundOf).toBeUndefined();
    act(amount(''));
    expect(changed()).toBe(false);
  });

  it('keeps what the person filled once the expense is taken off', () => {
    const { link, act } = form([chalet]);
    link('Chalet');
    act(title('Caution'), { type: 'togglePayer', member: bruno }, { type: 'toggle', member: alice });
    expect(act({ type: 'unlink' })).toMatchObject({ title: 'Caution', payer: alice, coPayers: [{ member: bruno }], checked: [bruno, chloe] });
  });

  it('leaves the split of the expense at a touch on the avatars, equally between those shown', () => {
    const { link, act } = form([train]);
    link('Train');
    act(amount('20'));
    expect(act({ type: 'toggle', member: alice })).toMatchObject({
      mode: 'equal',
      checked: [bruno, chloe, alice],
      income: { follows: false, splitTouched: true },
    });
    act({ type: 'follow' });
    expect(act({ type: 'equalize' })).toMatchObject({ mode: 'equal', checked: [bruno, chloe], items: [] });
  });

  it('starts the split in amounts from the shares shown, opening the step changing nothing', () => {
    const { link, act, balances } = form([pizzas]);
    link('Pizzas');
    act(amount('5'));
    expect(act({ type: 'tab', mode: 'amounts' }).income?.follows).toBe(true);
    expect(balances()).toStrictEqual({});
    const typed = act({ type: 'memberAmount', member: chloe, value: '6,67' });
    // 5,00 received are 13,33 shared out, 8,33 taken back from Alice.
    expect(typed).toMatchObject({
      amount: '13,33',
      mode: 'amounts',
      amounts: { m2: '6,66', m3: '6,67' },
      items: [{ amount: '8,33', members: [alice], discount: true }],
    });
    expect(balances()).toStrictEqual({});
    act({ type: 'follow' }, amount(''));
    expect(act({ type: 'tab', mode: 'weights' })).toMatchObject({ mode: 'weights', checked: [alice, bruno, chloe], amounts: {} });
  });

  it('says uneven shares out of the equal ones, and writes a share below zero as a discount', () => {
    const { link, act, saved } = form([pizzas]);
    link('Pizzas');
    const state = act(amount('5'));
    expect(sharesOf(state)).toMatchObject({ m1: -833 });
    expect(eachShare(state)).toBeUndefined();
    expect(isCustomized(state)).toBe(false);
    expect(saved()).toMatchObject({ entry: { version: 2, total: 1333, items: [{ amount: -833, members: [alice] }] } });
  });

  it('reads the group as it is while the form is open, and the expense as it was once it left', () => {
    const { link, act, shown, regroup } = form([chalet]);
    link('Chalet');
    act(amount('90'));
    regroup([chalet, refund({ id: 'op-other', lines: [[chloe, 3000]] })]);
    expect(sharesOf(shown())).toStrictEqual({ m1: 4000, m2: 4000, m3: 1000 });
    regroup([]);
    expect(sharesOf(shown())).toStrictEqual({ m1: 3000, m2: 3000, m3: 3000 });
  });

  it('forgets the split typed before the expense was followed, its sum kept as the amount, once the expense is taken off', () => {
    const { act, link, saved } = form([chalet]);
    act(title('Geste'), { type: 'checkAll', members: [bruno, chloe] }, { type: 'tab', mode: 'amounts' });
    act({ type: 'memberAmount', member: bruno, value: '60' }, { type: 'memberAmount', member: chloe, value: '40' });
    link('Chalet');
    expect(sharesOf(act({ type: 'follow' }))).toMatchObject({ m1: expect.any(Number) as number });
    expect(act({ type: 'unlink' })).toMatchObject({ amount: '100,00', mode: 'equal', checked: [bruno], amounts: {}, items: [] });
    expect(saved()).toMatchObject({ entry: { total: 10_000, lines: [{ member: bruno }] } });
  });

  it('keeps what was received when a share below zero goes, following the expense again or sharing equally', () => {
    for (const action of [{ type: 'follow' }, { type: 'equalize' }] as const) {
      const { act, link, saved } = form([pizzas]);
      act(amount('5'));
      link('Pizzas');
      const typed = act({ type: 'memberAmount', member: bruno, value: '6,66' }, { type: 'memberAmount', member: bruno, value: '6,67' });
      expect(typed).toMatchObject({ amount: '13,33', items: [{ amount: '8,33', members: [alice], discount: true }] });
      expect(carriedFields(typed).amount).toBe('5,00');
      expect(act(action).amount).toBe('5,00');
      expect(saved()).toMatchObject({ refundOf: 'op-pizzas' });
    }
  });

  it('checks everyone who gets a share beyond what was left, one wholly given back included', () => {
    const two = change({
      id: 'op-hotel',
      title: 'Hôtel',
      date: '2026-12-01',
      payer: alice,
      lines: [
        [alice, 1000],
        [bruno, 3000],
      ],
    });
    const back = refund({ id: 'op-other', refundOf: 'op-hotel', lines: [[bruno, 3000]] });
    const { act, link } = form([two, back]);
    expect(link('Hôtel').checked).toStrictEqual([alice]);
    const state = act(amount('30'));
    expect(sharesOf(state)).toStrictEqual({ m1: 1500, m2: 1500 });
    expect(state.checked).toStrictEqual([alice, bruno]);
  });

  it('does nothing on the form of an expense', () => {
    const expense = newExpense({ id, me: bruno, today });
    expect(operationFormReducer(expense, { type: 'unlink' })).toBe(expense);
    expect(incomeActions(expense, { type: 'equalize' })).toStrictEqual([{ type: 'equalize' }]);
    expect(operationFormReducer(expense, title('Chalet'))).toMatchObject({ title: 'Chalet' });
  });
});

describe('modifying an income', () => {
  const edit = (changes: readonly Change[]) =>
    form(changes, (operations) => {
      const income = operations.find((operation) => operation.id === id);
      if (income === undefined) {
        throw new Error('no income');
      }
      return editIncome(income, operations, bruno);
    });

  it('saves it unchanged with the same shares and the same expense, known or not', () => {
    const uneven = refund({
      lines: [
        [alice, 1001],
        [bruno, 1000],
        [chloe, 999],
      ],
    });
    for (const changes of [
      [chalet, refund({})],
      [chalet, uneven],
      [refund({})],
      [chalet, refund({ lines: [[chloe, 3000]] })],
      [refund({ refundOf: undefined })],
    ]) {
      const [income] = changes.slice(-1);
      const { saved, changed } = edit(changes);
      expect(changed()).toBe(false);
      const after = saved();
      expect('refundOf' in after ? after.refundOf : undefined).toBe(income !== undefined && 'refundOf' in income ? income.refundOf : undefined);
      expect(liveOperations([{ ...after, seq: 1, createdSeq: 1 }])[0]?.effect).toStrictEqual(
        liveOperations(income === undefined ? [] : [income])[0]?.effect,
      );
    }
  });

  it('shares a new amount out again, itself left out of what was given back, and comes back to the saved shares with the amount', () => {
    const uneven = refund({
      lines: [
        [alice, 1001],
        [bruno, 1000],
        [chloe, 999],
      ],
    });
    const { act, balances } = edit([chalet, uneven, refund({ id: 'op-other', lines: thirds(1000) })]);
    expect(sharesOf(act(amount('90')))).toStrictEqual({ m1: 3000, m2: 3000, m3: 3000 });
    expect(balances()).toStrictEqual({});
    expect(sharesOf(act(amount('30')))).toStrictEqual({ m1: 1001, m2: 1000, m3: 999 });
  });

  it('keeps the shares saved when the expense changes on another phone while the form is open, until the amount does', () => {
    const { act, regroup, saved, shown } = edit([chalet, refund({})]);
    regroup([change({ id: 'op-chalet', title: 'Chalet', date: '2026-12-01', payer: alice, lines: [[alice, 12_000]] }), refund({})]);
    expect(sharesOf(shown())).toStrictEqual({ m1: 1000, m2: 1000, m3: 1000 });
    expect(shown()).toMatchObject({ checked: [alice, bruno, chloe], income: { apart: true } });
    act(title('Geste commercial'));
    expect(saved()).toMatchObject({ refundOf: 'op-chalet', entry: { lines: thirds(1000).map(([member, cents]) => ({ member, amount: cents })) } });
    expect(sharesOf(act(amount('40')))).toStrictEqual({ m1: 4000 });
  });

  it('follows the expense changed meanwhile on demand, what was received kept with a share below zero, and says it changed', () => {
    const entry = entrySchema.parse({
      version: 2,
      kind: 'income',
      payer: bruno,
      total: 1333,
      lines: [
        { member: bruno, amount: 667 },
        { member: chloe, amount: 666 },
      ],
      items: [{ amount: -833, members: [alice] }],
    });
    const back = { ...refund({ refundOf: 'op-pizzas', payer: bruno }), entry } as Change;
    const { act, changed, regroup, shown } = edit([pizzas, back]);
    expect(shown()).toMatchObject({ amount: '5,00', income: { follows: true, apart: false } });
    regroup([change({ id: 'op-pizzas', title: 'Pizzas', date: '2026-12-03', payer: bruno, lines: thirds(100) }), back]);
    expect(shown()).toMatchObject({ amount: '5,00', income: { apart: true } });
    expect(changed()).toBe(false);
    expect(act({ type: 'follow' })).toMatchObject({ amount: '5,00', income: { apart: false } });
    expect(Object.values(sharesOf(shown())).toSorted((a, b) => a - b)).toStrictEqual([166, 167, 167]);
    expect(changed()).toBe(true);
  });

  it('keeps a discount of its own, its name and the amount entered', () => {
    const entry = entrySchema.parse({
      version: 2,
      kind: 'income',
      payer: alice,
      total: 2000,
      lines: [alice, bruno].map((member) => ({ member, weightHundredths: 100 })),
      items: [{ label: 'Frais', amount: -500, members: [alice] }],
    });
    const { act, shown, saved } = edit([chalet, { ...refund({}), entry }]);
    expect(shown()).toMatchObject({ amount: '20,00', items: [{ label: 'Frais', amount: '5,00', discount: true }] });
    act(title('Geste commercial'));
    expect(saved()).toMatchObject({ entry });
    expect(act({ type: 'follow' }).amount).toBe('15,00');
  });

  it('keeps the discount of its author alone, and what was received, when an expense is chosen', () => {
    const entry = entrySchema.parse({
      version: 2,
      kind: 'income',
      payer: bruno,
      total: 2000,
      lines: [{ member: bruno, weightHundredths: 100 }],
      items: [{ label: 'Frais', amount: -500, members: [bruno] }],
    });
    const { link, saved, shown } = edit([chalet, { ...refund({ refundOf: undefined, payer: bruno }), entry }]);
    link('Chalet');
    expect(shown()).toMatchObject({ amount: '20,00', items: [{ label: 'Frais', amount: '5,00' }], income: { follows: false } });
    expect(saved()).toMatchObject({ refundOf: 'op-chalet', entry });
  });

  it('keeps a split typed otherwise than the rule writes it, even when it gives the same shares', () => {
    const lines = [alice, bruno, chloe].map((member) => ({ member, weightHundredths: 100 }));
    const deposit = { amount: 1500, members: [alice, bruno, chloe] };
    const weighted = [
      { member: bruno, weightHundredths: 300 },
      { member: chloe, weightHundredths: 100 },
    ];
    for (const [expense, split] of [
      [chalet, { lines, items: [{ ...deposit, label: 'Caution', description: 'Rendue en deux fois' }] }],
      [chalet, { lines, items: [deposit] }],
      [train, { lines: weighted }],
    ] as const) {
      const entry = entrySchema.parse({
        version: 2,
        kind: 'income',
        payer: alice,
        coPayers: [{ member: bruno, amount: 1000 }],
        total: 3000,
        ...split,
      });
      const { saved, shown, changed } = edit([expense, { ...refund({ refundOf: expense.id }), entry }]);
      expect(shown().income).toMatchObject({ follows: false, splitTouched: true });
      expect(changed()).toBe(false);
      expect(liveOperations([{ ...saved(), seq: 9, createdSeq: 9 }])[0]?.effect).toStrictEqual(liveOperations([{ ...refund({}), entry }])[0]?.effect);
      expect(saved()).toMatchObject({ entry: 'items' in split ? { items: split.items } : { lines: weighted } });
    }
  });

  it('follows the expense again on demand, once it was split anew', () => {
    const { shown, act } = edit([
      change({
        id: 'op-chalet',
        title: 'Chalet',
        date: '2026-12-01',
        payer: alice,
        lines: [
          [alice, 6000],
          [bruno, 6000],
        ],
      }),
      refund({}),
    ]);
    expect(shown().income?.follows).toBe(false);
    expect(sharesOf(act({ type: 'follow' }))).toStrictEqual({ m1: 1500, m2: 1500 });
  });

  it('takes the expense off without moving the amount, the split nor who received it', () => {
    const { act, changed, saved } = edit([chalet, refund({})]);
    expect(act({ type: 'unlink' })).toMatchObject({ title: 'Geste', amount: '30,00', payer: alice, mode: 'equal', checked: [alice, bruno, chloe] });
    expect(changed()).toBe(true);
    expect(saved()).not.toMatchObject({ refundOf: 'op-chalet' });
    const pizzasBack = edit([pizzas, refund({ refundOf: 'op-pizzas', payer: bruno, lines: thirds(1) })]);
    pizzasBack.act({ type: 'follow' }, amount('5'));
    expect(pizzasBack.act({ type: 'unlink' })).toMatchObject({ mode: 'amounts', amount: '13,33', items: [{ amount: '8,33', discount: true }] });
    const noAmount = edit([chalet, refund({})]);
    expect(noAmount.act(amount(''), { type: 'unlink' })).toMatchObject({ mode: 'equal', checked: [alice, bruno, chloe] });
  });

  it('takes who received it for the person’s own, and its members unless they are those the form gives', () => {
    const touched = (changes: readonly Change[]) => {
      const { income } = edit(changes).shown();
      return [income?.payerTouched, income?.splitTouched];
    };
    expect(touched([chalet, refund({})])).toStrictEqual([true, false]);
    expect(touched([chalet, refund({ payer: bruno, lines: [[chloe, 3000]] })])).toStrictEqual([true, true]);
    expect(touched([refund({ refundOf: undefined, payer: bruno, lines: [[bruno, 3000]] })])).toStrictEqual([true, false]);
    expect(touched([refund({ refundOf: undefined, author: undefined, payer: bruno, lines: [[alice, 3000]] })])).toStrictEqual([true, true]);
  });

  it('keeps who received it when an expense someone else paid is chosen, only its split following', () => {
    const alone = edit([chalet, refund({ refundOf: undefined, payer: bruno, lines: [[bruno, 3000]] })]);
    expect(alone.link('Chalet')).toMatchObject({ title: 'Geste', payer: bruno, income: { follows: true } });
    expect(alone.saved()).toMatchObject({
      refundOf: 'op-chalet',
      entry: { payer: bruno, lines: thirds(1000).map(([member]) => ({ member, amount: 1000 })) },
    });
    const linked = edit([chalet, train, refund({})]);
    expect(linked.link('Train')).toMatchObject({ payer: alice, income: { follows: true } });
  });

  it('changes the title with the expense when it was the expense’s', () => {
    const { link } = edit([chalet, train, refund({ title: 'Chalet' })]);
    expect(link('Train').title).toBe('Train');
  });

  it('gives the title saved back once the expense that completed it is taken off', () => {
    const { link, act } = edit([chalet, refund({ title: 'Cha', refundOf: undefined })]);
    expect(link('Chalet').title).toBe('Chalet');
    expect(act({ type: 'unlink' }).title).toBe('Cha');
  });
});

describe('changing the type', () => {
  it('passes the fields both types have', () => {
    const expense = withCarried(newExpense({ id, me: bruno, today }), {
      title: 'Chalet',
      date: '2026-12-01',
      amount: '40',
      payer: alice,
      coPayers: [{ member: bruno, amount: '10' }],
      checked: [alice, chloe],
    });
    const carried = readCarried({ carried: carriedFields(expense) });
    const income = newIncome({ id, me: bruno, today }, carried);
    expect(income).toMatchObject({
      kind: 'income',
      title: 'Chalet',
      amount: '40',
      payer: alice,
      coPayers: [{ member: bruno, amount: '10' }],
      checked: [alice, chloe],
    });
    expect(income.income).toMatchObject({ payerTouched: true, splitTouched: true });
    expect(newIncome({ id, me: bruno, today }, carriedFields(newExpense({ id, me: bruno, today }))).income).toMatchObject({
      payerTouched: false,
      splitTouched: false,
    });
  });

  it('passes the sum of the amounts typed for a total left empty, and nobody when nobody paid', () => {
    const typed: FormState = { ...blank(), mode: 'amounts', payer: undefined, amounts: { [bruno]: '12,50' } };
    const carried = carriedFields(typed);
    expect(carried.amount).toBe('12,50');
    expect(withCarried(blank(), readCarried({ carried })).payer).toBeUndefined();
  });

  it('passes from a reimbursement its amount alone, the other fields those of a new expense of who I am', () => {
    const reimbursement = newReimbursement({ id, title: 'Remboursement', today: '2026-12-01', from: alice, to: chloe, amount: 1_840 });
    const expense = { title: '', date: today, payer: bruno, coPayers: [], checked: [bruno] };
    expect(amountCarried(reimbursement, { me: bruno, today })).toStrictEqual({ ...expense, amount: '18,40' });
    expect(amountCarried({ ...reimbursement, amount: '18,4' }, { me: bruno, today }).amount).toBe('18,40');
    for (const typed of ['', 'abc', '0']) {
      expect(amountCarried({ ...reimbursement, amount: typed }, { me: bruno, today })).toStrictEqual({ ...expense, amount: '' });
    }
  });

  it('reads nothing from an entry of the history that is not its own', () => {
    for (const value of [null, undefined, { splitFrom: '/nouveau-revenu' }, { carried: { title: 3 } }]) {
      expect(readCarried(value)).toBeUndefined();
    }
    expect(withCarried(blank(), undefined)).toStrictEqual(blank());
  });

  it('loses a split said in amounts, an emoji or the expense chosen, never the fields passed', () => {
    const opened = blank();
    const { act, link } = form([chalet]);
    expect(losesByCarrying(act(title('Geste'), amount('40'), { type: 'toggle', member: alice }, { type: 'payer', member: alice }), opened)).toBe(
      false,
    );
    expect(losesByCarrying(act({ type: 'tab', mode: 'amounts' }, { type: 'memberAmount', member: alice, value: '30' }), opened)).toBe(true);
    expect(losesByCarrying(act({ type: 'equalize' }, { type: 'emoji', emoji: { kind: 'standard', value: '🏠' } as never }), opened)).toBe(true);
    const other = form([chalet]);
    expect(losesByCarrying(other.link('Chalet'), opened)).toBe(true);
    expect(link('Chalet').refundOf).toBe('op-chalet');
  });
});

const cents = (value: number) => value as Cents;
it('names the largest payer of an expense paid by several', () => {
  const several: Change = {
    ...chalet,
    entry: entrySchema.parse({
      version: 2,
      kind: 'expense',
      payer: alice,
      coPayers: [{ member: chloe, amount: cents(7000) }],
      total: 12_000,
      lines: [{ member: bruno, weightHundredths: 100 }],
    }),
  };
  expect(form([several]).link('Chalet')).toMatchObject({ payer: chloe, coPayers: [] });
});

describe('the sheet of an expense', () => {
  /** The sheet over a group that may change while it is open, on the expense of this id. */
  const sheet = (changes: readonly Change[], expenseId = 'op-chalet') => {
    let operations = liveOperations(changes);
    let held = blank();
    let whole = true;
    const expense = () => {
      const found = operations.find((operation) => operation.id === expenseId);
      if (found === undefined) {
        throw new Error(`no ${expenseId}`);
      }
      return found;
    };
    const shown = () => resolveRefund(held, operations, { expense: expense(), me: bruno, whole });
    const read = () => readForm(shown(), { revisionId: revisionIdSchema.parse('rev'), author: bruno });
    return {
      shown,
      read,
      fields: () => refundFields(shown(), expense().id, bruno),
      operations: () => operations,
      part: (value: string) => {
        whole = false;
        held = operationFormReducer(held, amount(value));
      },
      act: (action: OperationFormAction) => {
        const link = { type: 'link', expense: chosenExpense(operations, expense(), id, bruno) } as const;
        held = [link, action].reduce(operationFormReducer, held);
      },
      regroup: (next: readonly Change[]) => {
        operations = liveOperations(next);
      },
      /** The balances once saved, the members at zero left out. */
      balances: () => {
        const income = read();
        const added = income.ok ? liveOperations([{ ...income.value, seq: 99, createdSeq: 99 }]) : [];
        const all = computeBalances([...operations, ...added].map(({ effect }) => effect));
        return Object.fromEntries([...all].filter(([, balance]) => balance !== 0));
      },
    };
  };
  const other = (fields: Parameters<typeof refund>[0]) => refund({ id: 'op-other', ...fields });
  const entryOf = (fields: object) => entrySchema.parse({ kind: 'expense', payer: alice, ...fields });

  it.each([
    ['nothing given back yet', [chalet], 'op-chalet', '120,00'],
    ['a part given back', [chalet, other({ lines: thirds(1333) })], 'op-chalet', '80,01'],
    ['a part given back to one alone', [chalet, other({ lines: [[chloe, 4000]] })], 'op-chalet', '80,00'],
    ['a share below zero', [pizzas], 'op-pizzas', '5,00'],
  ])('brings the balances back to before the expense: %s', (_, changes, expense, left) => {
    const { shown, balances } = sheet(changes, expense);
    expect(shown().amount).toBe(left);
    expect(balances()).toStrictEqual({});
  });

  it('gives an expense paid by several back to who paid the most, who owes the others their part', () => {
    const lines = [alice, bruno, chloe].map((member) => ({ member, weightHundredths: 100 }));
    const entry = entryOf({ version: 2, coPayers: [{ member: chloe, amount: 5000 }], total: 12_000, lines });
    const { shown, balances } = sheet([{ ...chalet, entry }]);
    expect(shown()).toMatchObject({ payer: alice, coPayers: [] });
    expect(balances()).toStrictEqual({ [alice]: -5000, [chloe]: 5000 });
  });

  it('shares a part as what is left, and what goes beyond as the expense', () => {
    const { part, shown, read } = sheet([chalet]);
    part('40,01');
    expect(Object.values(sharesOf(shown())).toSorted()).toStrictEqual([1333, 1334, 1334]);
    part('150');
    expect(sharesOf(shown())).toStrictEqual({ [alice]: 5000, [bruno]: 5000, [chloe]: 5000 });
    expect(read()).toMatchObject({ ok: true, value: { title: 'Chalet', refundOf: 'op-chalet', entry: { kind: 'income', payer: alice } } });
    part('');
    expect(read()).toMatchObject({ ok: false, errors: { amount: 'required' } });
  });

  it('follows the expense and the incomes another phone changes, who received it kept once touched', () => {
    const { shown, regroup, act, read } = sheet([chalet]);
    const lines = thirds(4000).map(([member, share]) => ({ member, amount: share }));
    const renamed = { ...chalet, title: 'Grand chalet', entry: entryOf({ version: 1, payer: chloe, lines }) } as Change;
    regroup([renamed, other({ payer: chloe })]);
    expect(shown()).toMatchObject({ title: 'Grand chalet', amount: '90,00', payer: chloe });
    act({ type: 'payer', member: bruno });
    regroup([chalet, other({})]);
    expect(shown()).toMatchObject({ title: 'Chalet', amount: '90,00', payer: bruno });
    // All of it given back meanwhile: nothing is left to save.
    regroup([chalet, other({ lines: thirds(4000) })]);
    expect(shown().amount).toBe('');
    expect(read().ok).toBe(false);
  });

  it('does not count the income itself, already in the group while it is being saved', () => {
    const { shown, regroup, read } = sheet([chalet]);
    const income = read();
    if (!income.ok) {
      throw new Error(JSON.stringify(income.errors));
    }
    regroup([chalet, { ...income.value, seq: 99, createdSeq: 99 }]);
    expect(shown().amount).toBe('120,00');
  });

  it('passes its expense, amount, day and receiver to the form of an income, split as the expense there', () => {
    const { part, act, fields, operations } = sheet([chalet]);
    const opened = () => {
      const carried = readCarried({ carried: fields() });
      return resolveIncome(newIncome({ id, me: bruno, today }, carried, operations()), operations());
    };
    part('40');
    act({ type: 'date', value: '2026-12-10' });
    expect(opened()).toMatchObject({ title: 'Chalet', amount: '40', date: '2026-12-10', payer: alice, refundOf: 'op-chalet' });
    expect(opened().income).toMatchObject({ follows: true, payerTouched: false });
    expect(Object.values(sharesOf(opened())).toSorted()).toStrictEqual([1333, 1333, 1334]);
    // Chosen on purpose, I stay who received it.
    act({ type: 'payer', member: bruno });
    expect(opened()).toMatchObject({ payer: bruno, income: { payerTouched: true } });
  });

  it('keeps the expense of the sheet when it is deleted before the form opens', () => {
    const opened = newIncome({ id, me: bruno, today }, sheet([chalet]).fields(), []);
    expect(opened).toMatchObject({ refundOf: 'op-chalet', amount: '120,00', payer: alice, income: { follows: false } });
  });
});
