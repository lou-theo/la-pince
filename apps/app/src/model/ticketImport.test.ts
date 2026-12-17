import {
  type Cents,
  centsSchema,
  computeEffect,
  memberIdSchema,
  operationIdSchema,
  type ReceiptCaptureReading,
  type ReceiptOrder,
  type ReceiptReading,
  type ReceiptSource,
} from '@la-pince/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { centsToInput } from './money.ts';
import { type FormAction, formReducer, type FormState, newExpense, payersTotal, readEntry } from './operationForm.ts';
import {
  capturesToKeep,
  dishesHeading,
  keptNote,
  paidLine,
  readLines,
  readLinesOn,
  sheetCheck,
  type TicketAction,
  ticketReducer,
  totalBanner,
  withoutReceipt,
  withReading,
} from './ticketImport.ts';

// Every restaurant, dish and amount below is invented.

const alice = memberIdSchema.parse('alice');
const bob = memberIdSchema.parse('bob');
const carol = memberIdSchema.parse('carol');
const dave = memberIdSchema.parse('dave');
const four = [alice, bob, carol, dave] as const;
const TODAY = '2026-12-06';
const cents = (amount: number): Cents => centsSchema.parse(amount);
const at = (capture: number, row: number): ReceiptSource => ({ capture, row });

/** A new expense, paid by Dave for Dave alone, as the « + » opens it. */
const expense = (): FormState => newExpense({ id: operationIdSchema.parse('op-1'), me: dave, today: TODAY });
const apply = (state: FormState, ...actions: TicketAction[]) => actions.reduce(ticketReducer, state);
const lineAt = (state: FormState, index: number) => {
  const item = state.items[index];
  if (item === undefined) {
    throw new RangeError(`no line ${String(index)}`);
  }
  return item;
};

const capture = (useless = false): ReceiptCaptureReading => ({ status: 'read', platform: 'deliveroo', rows: [], useless });
const dish = (label: string, amounts: readonly number[], sources: readonly ReceiptSource[]) => ({
  label,
  quantity: amounts.length,
  amounts: amounts.map(cents),
  sources,
});
const charge = (label: string, amount: number, sources: readonly ReceiptSource[]) => ({ label, amount: cents(amount), sources });
const reading = (order: Partial<ReceiptOrder>, captures = 1): ReceiptReading => ({
  kind: 'order',
  order: { platform: 'deliveroo', dishes: [], fees: [], discounts: [], check: { state: 'unchecked' }, ...order },
  captures: Array.from({ length: captures }, () => capture()),
});

/**
 * An order of 65,18 € before a promo of 8,00 € (57,18 € paid), on two captures A and B: the header and three dishes on A, the burger seen on both,
 * a dessert, the fees, the promo and the total on B.
 */
const order: Partial<ReceiptOrder> = {
  title: 'Le Comptoir Inventé',
  date: '2026-12-04',
  dishes: [
    dish('Burger maison', [1390, 1390], [at(0, 2)]),
    dish('Salade du jardin', [1450], [at(0, 3)]),
    dish('Pâtes au pesto', [1290], [at(0, 4), at(1, 0)]),
    dish('Tarte fine', [450], [at(1, 1)]),
  ],
  fees: [charge('Frais de service', 249, [at(1, 2)]), charge('Frais de livraison', 299, [at(1, 3)])],
  discounts: [charge('Code promo', 800, [at(1, 4)])],
  total: cents(5718),
  amount: cents(6518),
  check: { state: 'checked' },
};
const both = reading(order, 2);
const AB = ['a', 'b'];
/** The first three dishes, as capture A alone shows them. */
const onA = reading({
  dishes: (order.dishes ?? []).slice(0, 3).map((line) => ({ ...line, sources: line.sources.filter((source) => source.capture === 0) })),
});
const imported = (state = expense(), read = both, captures = AB) => withReading(state, read, { captures, today: TODAY });

describe('withReading', () => {
  it('gives a dish ordered N times N lines to assign at the same label, fees and the promo to the members checked', () => {
    const { state, addedDishes, removedDishes, removedCharges } = imported();
    expect(state.items.map(({ label, amount, members, discount }) => ({ label, amount, members, discount }))).toStrictEqual([
      { label: 'Burger maison', amount: '13,90', members: [], discount: undefined },
      { label: 'Burger maison', amount: '13,90', members: [], discount: undefined },
      { label: 'Salade du jardin', amount: '14,50', members: [], discount: undefined },
      { label: 'Pâtes au pesto', amount: '12,90', members: [], discount: undefined },
      { label: 'Tarte fine', amount: '4,50', members: [], discount: undefined },
      { label: 'Frais de service', amount: '2,49', members: [dave], discount: undefined },
      { label: 'Frais de livraison', amount: '2,99', members: [dave], discount: undefined },
      { label: 'Code promo', amount: '8,00', members: [dave], discount: true },
    ]);
    expect(state.items[3]?.read).toStrictEqual({
      list: 'dishes',
      sources: [
        { capture: 'a', row: 4 },
        { capture: 'b', row: 0 },
      ],
      unit: 0,
      amount: 1290,
      touched: false,
    });
    expect([addedDishes, removedDishes, removedCharges]).toStrictEqual([5, 0, 0]);
    expect(state.mode).toBe('amounts');
  });

  it('gives a dish its choices as description, joined by commas and cut at a comma within 200 characters, and none to fees and discounts', () => {
    const long = (word: string) => `${word} `.repeat(9).trim();
    const options = [long('Oignons'), long('Cornichons'), long('Tomates')];
    const read = reading({
      dishes: [
        { ...dish('Burger maison', [1390, 1390], [at(0, 0)]), options: ['Cheddar', 'Curry ×2'] },
        { ...dish('Tacos', [990], [at(0, 1)]), options },
      ],
      fees: [charge('Frais de service', 249, [at(0, 2)])],
      discounts: [charge('Code promo', 300, [at(0, 3)])],
    });
    const { state } = imported(expense(), read, ['a']);
    expect(state.items.map((item) => item.description)).toStrictEqual([
      'Cheddar, Curry ×2',
      'Cheddar, Curry ×2',
      `${long('Oignons')}, ${long('Cornichons')}`,
      undefined,
      undefined,
    ]);
    expect(`${long('Oignons')}, ${long('Cornichons')}, ${long('Tomates')}`.length).toBeGreaterThan(200);
    // 200 characters exactly are kept, one more cuts the last choice.
    const fitting = (first: number) => reading({ dishes: [{ ...dish('Tacos', [990], [at(0, 0)]), options: ['a'.repeat(first), 'b'.repeat(99)] }] });
    const described = (first: number) => imported(expense(), fitting(first), ['a']).state.items[0]?.description;
    expect([described(99)?.length, described(100)]).toStrictEqual([200, 'a'.repeat(100)]);
  });

  it('gives a dish never retouched the description of a later reading, a dish retouched keeping its own', () => {
    const burgers = (options: readonly string[]) => reading({ dishes: [{ ...dish('Burger maison', [1390, 1390], [at(0, 0)]), options }] });
    const first = imported(expense(), burgers(['Cheddar']), ['a']).state;
    const retouched = apply(first, { type: 'item', index: 0, item: { ...lineAt(first, 0), description: 'Sans oignons' } });
    const { state } = imported(retouched, burgers(['Cheddar', 'Oignons']), ['a']);
    expect(state.items.map((item) => item.description)).toStrictEqual(['Sans oignons', 'Cheddar, Oignons']);
    expect(imported(state, burgers([]), ['a']).state.items.map((item) => item.description)).toStrictEqual(['Sans oignons', undefined]);
  });

  it('fills an empty title, the day of today and an empty amount with what was read, the amount before the promo', () => {
    const { state } = imported();
    expect([state.title, state.date, state.amount]).toStrictEqual(['Le Comptoir Inventé', '2026-12-04', '65,18']);
    expect(state.receipt).toStrictEqual({ title: 'Le Comptoir Inventé', date: '2026-12-04', amount: '65,18', orderAmount: 6518, dismissed: [] });
  });

  it('keeps a title, a day and an amount typed before', () => {
    const typed = apply(expense(), { type: 'title', value: 'Dîner' }, { type: 'date', value: '2026-12-01' }, { type: 'amount', value: '60' });
    const { state } = imported(typed);
    expect([state.title, state.date, state.amount]).toStrictEqual(['Dîner', '2026-12-01', '60']);
    expect(state.receipt).toStrictEqual({ orderAmount: 6518, dismissed: [] });
  });

  it('replaces the amount typed when it is the total paid after the promo, by the amount before it', () => {
    const { state } = imported(apply(expense(), { type: 'amount', value: '57,18' }));
    expect(state.amount).toBe('65,18');
    expect(paidLine(state)).toStrictEqual({ paid: 5718, discounts: 800 });
    // An amount the discounts reach pays nothing: no line, the split's step says it.
    expect(paidLine(apply(state, { type: 'amount', value: '8,00' }))).toBeUndefined();
  });

  it('gives a voucher to the members checked as a discount, the amount the total printed, which is before it', () => {
    const voucher = reading({
      dishes: [dish('Kebab', [1500], [at(0, 0)]), dish('Galette', [1300], [at(0, 1)])],
      discounts: [charge('Payé avec crédit ou bon', 800, [at(0, 3)])],
      total: cents(2800),
      amount: cents(2800),
    });
    // Left empty, or typed as a bank account shows it.
    for (const typed of ['', '20,00']) {
      const { state } = imported(apply(expense(), { type: 'toggle', member: alice }, { type: 'amount', value: typed }), voucher, ['a']);
      expect(state.amount).toBe('28,00');
      expect(state.items.at(-1)).toMatchObject({ label: 'Payé avec crédit ou bon', amount: '8,00', discount: true });
      expect(state.items.at(-1)?.members).toStrictEqual(state.checked);
      expect(state.checked).toHaveLength(2);
      expect(paidLine(state)).toStrictEqual({ paid: 2000, discounts: 800 });
      expect(totalBanner(state)?.check).toStrictEqual({ state: 'checked' });
    }
  });

  it('corrects, from a later reading, the fields an earlier one filled, never one typed since', () => {
    const first = imported(expense(), reading({ title: 'Le Comptoir Inventif', date: '2026-12-03', amount: cents(6000) }), ['a']).state;
    const corrected = imported(first).state;
    expect([corrected.title, corrected.date, corrected.amount]).toStrictEqual(['Le Comptoir Inventé', '2026-12-04', '65,18']);
    const typed = apply(first, { type: 'title', value: 'Dîner' }, { type: 'date', value: '2026-12-02' }, { type: 'amount', value: '70' });
    const kept = imported(typed).state;
    expect([kept.title, kept.date, kept.amount]).toStrictEqual(['Dîner', '2026-12-02', '70']);
    expect(kept.receipt).toMatchObject({ title: 'Le Comptoir Inventif', date: '2026-12-03', amount: '60,00' });
  });

  it('leaves the amount and the title alone when the order has none, and fills nothing outside an order read', () => {
    const { state } = imported(expense(), reading({ dishes: order.dishes ?? [] }, 2));
    expect([state.title, state.date, state.amount]).toStrictEqual(['', TODAY, '']);
    expect(state.receipt).toStrictEqual({ dismissed: [] });
    expect(totalBanner(state)?.amount).toStrictEqual({ kind: 'entered' });
    expect(apply(state, { type: 'removeItem', index: 0 }).receipt).toStrictEqual({ dismissed: [state.items[0]?.read] });
  });

  it('brings, on a capture added, the new dishes only, keeping attributions and retouches', () => {
    const first = imported(expense(), onA, ['a']).state;
    expect(first.items).toHaveLength(4);
    const attributed = apply(
      first,
      { type: 'checkAll', members: four },
      { type: 'item', index: 0, item: { ...lineAt(first, 0), members: [alice] } },
      { type: 'item', index: 2, item: { ...lineAt(first, 2), label: 'Grande salade', amount: '15,00', members: [bob] } },
      { type: 'assignAll' },
    );
    const { state, addedDishes } = imported(attributed);
    expect(addedDishes).toBe(1);
    expect(state.items.map(({ label, amount, members }) => [label, amount, members])).toStrictEqual([
      ['Burger maison', '13,90', [alice]],
      ['Burger maison', '13,90', four],
      ['Grande salade', '15,00', [bob]],
      ['Pâtes au pesto', '12,90', four],
      ['Tarte fine', '4,50', []],
      ['Frais de service', '2,49', four],
      ['Frais de livraison', '2,99', four],
      ['Code promo', '8,00', four],
    ]);
  });

  it('takes, on a line never retouched, the price a later reading corrects; a retouched one keeps its own', () => {
    const misread = reading({ dishes: [dish('Burger maison', [1790], [at(0, 2)]), dish('Tarte fine', [750], [at(0, 3)])] });
    const first = imported(expense(), misread, ['a']).state;
    const retouched = apply(first, { type: 'openItem', index: 1 });
    const right = reading({ dishes: [dish('Burger maison', [790], [at(0, 2)]), dish('Tarte fine', [450], [at(0, 3)])] });
    const { state } = imported(retouched, right, ['a']);
    expect(state.items.map((item) => item.amount)).toStrictEqual(['7,90', '7,50']);
  });

  it('takes out, with a capture, the lines read on it alone, attributed or retouched, and says how many', () => {
    const attributed = apply(imported().state, { type: 'checkAll', members: four }, { type: 'assignAll' }, { type: 'openItem', index: 4 });
    const { state, removedDishes, removedCharges } = imported(attributed, onA, ['a']);
    expect(state.items.map((item) => item.label)).toStrictEqual(['Burger maison', 'Burger maison', 'Salade du jardin', 'Pâtes au pesto']);
    expect(state.items.every((item) => item.members.length === 4)).toBe(true);
    expect([removedDishes, removedCharges]).toStrictEqual([1, 3]);
  });

  it('keeps out a read line taken out by hand, one of the dishes ordered twice included', () => {
    const first = imported().state;
    const removed = apply(first, { type: 'removeItem', index: 1 }, { type: 'removeItem', index: 4 });
    expect(removed.receipt?.dismissed.map((mark) => mark.list)).toStrictEqual(['dishes', 'fees']);
    const { state, addedDishes } = imported(removed);
    expect(state.items.map((item) => item.label)).toStrictEqual([
      'Burger maison',
      'Salade du jardin',
      'Pâtes au pesto',
      'Tarte fine',
      'Frais de livraison',
      'Code promo',
    ]);
    expect(addedDishes).toBe(0);
    expect(state.receipt?.dismissed).toHaveLength(2);
    // Their capture taken out, the lines dismissed are forgotten.
    expect(imported(state, reading({}, 1), ['c']).state.receipt?.dismissed).toStrictEqual([]);
  });

  it('keeps every read line out after « Remettre à parts égales », and a typed line after the read ones', () => {
    const withTyped = apply(imported().state, { type: 'item', index: undefined, item: { label: 'Boissons', amount: '6', members: [dave] } });
    const equalized = apply(withTyped, { type: 'equalize' });
    expect(equalized.items).toStrictEqual([]);
    // The promo gone, the amount the reading wrote loses it: 57,18 € paid as before.
    expect(equalized.amount).toBe('57,18');
    const again = imported(equalized).state;
    expect(again.items).toStrictEqual([]);
    expect(again.amount).toBe('57,18');
    const reread = imported(withTyped).state;
    expect(reread.items.at(-1)?.label).toBe('Boissons');
    expect(reread.items).toHaveLength(9);
  });

  it('changes nothing while the captures show several orders, and takes out every read line when nothing is read', () => {
    const first = imported().state;
    const several: ReceiptReading = {
      kind: 'severalOrders',
      orders: [{ title: 'Le Comptoir Inventé' }, { title: 'Pizza Imaginaire' }],
      captures: [capture(), capture()],
    };
    expect(imported(first, several).state).toBe(first);
    const nothing = imported(first, { kind: 'nothing', captures: [] }, []);
    expect(nothing.state.items).toStrictEqual([]);
    expect([nothing.removedDishes, nothing.removedCharges]).toStrictEqual([5, 3]);
    expect(nothing.state.mode).toBe('amounts');
  });

  it("keeps what was paid when the promo read leaves with its capture or by hand, the amount being the reading's", () => {
    const first = imported().state;
    const withoutB = imported(first, onA, ['a']);
    expect([withoutB.state.amount, withoutB.removedDishes, withoutB.removedCharges]).toStrictEqual(['57,18', 1, 3]);
    const byHand = apply(first, { type: 'removeItem', index: 7 });
    expect(byHand.amount).toBe('57,18');
    expect(paidLine(byHand)).toBeUndefined();
    // The amount read loses it too: nothing offers to take back 65,18 €.
    expect(totalBanner(byHand)?.amount).toStrictEqual({ kind: 'receipt' });
    expect(apply(byHand, { type: 'takeReceiptAmount' }).amount).toBe('57,18');
    expect(totalBanner(apply(first, { type: 'equalize' }))?.amount).toStrictEqual({ kind: 'receipt' });
    // A promo nobody has took nothing off; one that cannot be read either; nor does one when the amount is empty or not above it.
    expect(apply(first, { type: 'uncheckAll' }, { type: 'removeItem', index: 7 }).amount).toBe('65,18');
    const unreadable = apply(first, { type: 'item', index: 7, item: { ...lineAt(first, 7), amount: '8x' } });
    expect(
      apply({ ...unreadable, receipt: { ...unreadable.receipt, dismissed: [], amount: '65,18' } }, { type: 'removeItem', index: 7 }).amount,
    ).toBe('65,18');
    expect(withoutReceipt(apply(first, { type: 'amount', value: '' })).amount).toBe('');
    const small = imported(expense(), reading({ discounts: [charge('Code promo', 800, [at(0, 0)])], total: cents(500), amount: cents(500) }), ['a']);
    expect(withoutReceipt(small.state).amount).toBe('5,00');
    // An amount typed stays as typed.
    const typed = apply(imported(apply(expense(), { type: 'amount', value: '60' })).state, { type: 'removeItem', index: 7 });
    expect(typed.amount).toBe('60');
  });

  it('keeps, when the reading joins two lines into one, the one retouched or given to someone, and says nothing was taken out', () => {
    const apart = reading({ dishes: [dish('Pâtes au pesto', [1290], [at(0, 4)]), dish('Pâtes au pesto', [1290], [at(1, 0)])] }, 2);
    const first = imported(expense(), apart).state;
    const given = apply(first, { type: 'item', index: 1, item: { ...lineAt(first, 1), members: [bob] } });
    const joined = imported(given, reading({ dishes: [dish('Pâtes au pesto', [1290], [at(0, 4), at(1, 0)])] }, 2));
    expect(joined.state.items.map((item) => item.members)).toStrictEqual([[bob]]);
    expect([joined.addedDishes, joined.removedDishes, joined.removedCharges]).toStrictEqual([0, 0, 0]);
    // Shared by « Partager », never opened: still given to someone, kept.
    const shared = apply(first, { type: 'checkAll', members: four }, { type: 'assignAll' });
    const sharedJoined = imported(shared, reading({ dishes: [dish('Pâtes au pesto', [1290], [at(0, 4), at(1, 0)])] }, 2));
    expect(sharedJoined.state.items.map((item) => item.members)).toStrictEqual([four]);
    // One of the two taken out by hand: the dish read once stays, the one in the form outweighing the one dismissed.
    const oneLeft = imported(
      apply(first, { type: 'removeItem', index: 0 }),
      reading({ dishes: [dish('Pâtes au pesto', [1290], [at(0, 4), at(1, 0)])] }, 2),
    );
    expect(oneLeft.state.items.map((item) => item.label)).toStrictEqual(['Pâtes au pesto']);
    // A quantity read lower takes a line out without its capture going: not counted either.
    const two = imported(expense(), reading({ dishes: [dish('Menu duo', [900, 900], [at(0, 0)])] }), ['a']).state;
    const lower = imported(two, reading({ dishes: [dish('Menu duo', [900], [at(0, 0)])] }), ['a']);
    expect([lower.state.items.length, lower.removedDishes]).toStrictEqual([1, 0]);
    const secondGiven = apply(two, { type: 'item', index: 1, item: { ...lineAt(two, 1), members: [bob] } });
    const keptGiven = imported(secondGiven, reading({ dishes: [dish('Menu duo', [900], [at(0, 0)])] }), ['a']).state;
    expect(keptGiven.items.map((item) => item.members)).toStrictEqual([[bob]]);
    // One dismissed by hand, the other given: the one given stays.
    const dismissedGiven = apply(secondGiven, { type: 'removeItem', index: 0 });
    expect(
      imported(dismissedGiven, reading({ dishes: [dish('Menu duo', [900], [at(0, 0)])] }), ['a']).state.items.map((item) => item.members),
    ).toStrictEqual([[bob]]);
    // Both given to someone, one of them has to go.
    const bothGiven = apply(secondGiven, { type: 'item', index: 0, item: { ...lineAt(secondGiven, 0), members: [alice] } });
    expect(
      imported(bothGiven, reading({ dishes: [dish('Menu duo', [900], [at(0, 0)])] }), ['a']).state.items.map((item) => item.members),
    ).toStrictEqual([[alice]]);
  });

  it('keeps the cents of each article of a dish when one is taken out and the reading comes again, given to someone or not', () => {
    const twice = reading({ dishes: [dish('Menu duo', [501, 500], [at(0, 0)])] });
    const first = imported(expense(), twice, ['a']).state;
    for (const [removed, left] of [
      [0, '5,00'],
      [1, '5,01'],
    ] as const) {
      const pristine = apply(first, { type: 'removeItem', index: removed });
      // Given by « Partager », never opened: the survivor takes the cents of its rank, not those of the article taken out.
      const given = apply(pristine, { type: 'checkAll', members: four }, { type: 'assignAll' });
      for (const kept of [pristine, given]) {
        expect(imported(kept, twice, ['a']).state.items.map((item) => item.amount)).toStrictEqual([left]);
      }
    }
  });

  it('fills an emptied day, never one chosen after a reading, today included', () => {
    expect(imported(apply(expense(), { type: 'date', value: '' })).state.date).toBe('2026-12-04');
    const chosen = apply(imported().state, { type: 'date', value: TODAY });
    expect(imported(chosen).state.date).toBe(TODAY);
  });

  it('refuses a reading without a key for each of its captures', () => {
    expect(() => imported(expense(), both, ['a'])).toThrow(RangeError);
  });
});

/**
 * An order of 25,00 € before a promo of 5,00 € (20,00 € paid), on the captures of `keys` among P, Q and R: the main dish on P, the promo on Q, a
 * tart on R, the total on P or on Q.
 */
const promoReading = (keys: readonly string[], totalOn: 'p' | 'q' = 'p'): ReceiptReading => {
  const on = (key: string, row: number) => (keys.includes(key) ? [at(keys.indexOf(key), row)] : undefined);
  const where = { main: on('p', 0), promo: on('q', 0), tart: on('r', 0) };
  const total = keys.includes(totalOn) ? { total: cents(2000), amount: cents(where.promo === undefined ? 2000 : 2500) } : {};
  return reading(
    {
      dishes: [
        ...(where.main === undefined ? [] : [dish('Plat du jour', [2000], where.main)]),
        ...(where.tart === undefined ? [] : [dish('Tarte fine', [500], where.tart)]),
      ],
      discounts: where.promo === undefined ? [] : [charge('Code promo', 500, where.promo)],
      ...total,
    },
    keys.length,
  );
};
const PQR = ['p', 'q', 'r'];
/** The order on P, Q and R, the promo read 5,00 € and changed by hand to `promo`. */
const promoChanged = (promo = '3', totalOn: 'p' | 'q' = 'p') => {
  const first = imported(expense(), promoReading(PQR, totalOn), PQR).state;
  const index = first.items.findIndex((item) => item.discount === true);
  return { state: apply(first, { type: 'openItem', index }, { type: 'item', index, item: { ...lineAt(first, index), amount: promo } }), index };
};
const readAgain = (state: FormState, keys: readonly string[], totalOn: 'p' | 'q' = 'p') =>
  withReading(state, promoReading(keys, totalOn), { captures: keys, today: TODAY });

describe('a read discount changed by hand (decision of the import, point 13)', () => {
  it('stays, with what was paid, when another capture leaves', () => {
    const { state } = promoChanged();
    expect([state.amount, payersTotal(state)]).toStrictEqual(['25,00', 2200]);
    const withoutR = readAgain(state, ['p', 'q']).state;
    expect([withoutR.amount, payersTotal(withoutR), withoutR.receipt?.amount]).toStrictEqual(['25,00', 2200, '25,00']);
    expect(paidLine(withoutR)).toStrictEqual({ paid: 2200, discounts: 300 });
  });

  it("leaves with its capture, what was paid kept and the amount no longer the reading's, the total read on another capture", () => {
    const { state } = promoChanged();
    const withoutQ = readAgain(state, ['p', 'r']);
    expect([withoutQ.state.amount, payersTotal(withoutQ.state), withoutQ.removedCharges]).toStrictEqual(['22,00', 2200, 1]);
    expect(withoutQ.state.receipt).toStrictEqual({ orderAmount: 2000, ownAmount: '22,00', dismissed: [] });
    expect(totalBanner(withoutQ.state)?.amount).toStrictEqual({ kind: 'differs', typed: 2200, read: 2000 });
    // A later reading leaves the amount alone; « Prendre » takes the receipt's, which a later reading may then correct again.
    const again = readAgain(withoutQ.state, ['p']).state;
    expect([again.amount, payersTotal(again)]).toStrictEqual(['22,00', 2200]);
    const taken = apply(again, { type: 'takeReceiptAmount' });
    expect([taken.amount, payersTotal(taken), totalBanner(taken)?.amount]).toStrictEqual(['20,00', 2000, { kind: 'receipt' }]);
    expect(readAgain(taken, ['p', 'r']).state.amount).toBe('20,00');
  });

  it('leaves with its capture and the total, what was paid kept, and a total read later leaves the amount alone', () => {
    const { state } = promoChanged('3', 'q');
    const withoutQ = readAgain(state, ['p', 'r'], 'q').state;
    expect([withoutQ.amount, payersTotal(withoutQ), withoutQ.receipt?.amount]).toStrictEqual(['22,00', 2200, undefined]);
    expect(totalBanner(withoutQ)?.amount).toStrictEqual({ kind: 'entered' });
    const totalLater = readAgain(withoutQ, ['p', 'r']).state;
    expect([totalLater.amount, payersTotal(totalLater)]).toStrictEqual(['22,00', 2200]);
    expect(totalBanner(totalLater)?.amount).toStrictEqual({ kind: 'differs', typed: 2200, read: 2000 });
  });

  it("taken out by hand, keeps what was paid, the receipt's offered, and no later reading replaces it", () => {
    const { state, index } = promoChanged();
    const removed = apply(state, { type: 'removeItem', index });
    expect([removed.amount, payersTotal(removed)]).toStrictEqual(['22,00', 2200]);
    expect(removed.receipt?.orderAmount).toBe(2000);
    expect(removed.receipt?.amount).toBeUndefined();
    expect(totalBanner(removed)?.amount).toStrictEqual({ kind: 'differs', typed: 2200, read: 2000 });
    for (const keys of [PQR, ['p', 'q']]) {
      const later = readAgain(removed, keys).state;
      expect([later.amount, payersTotal(later), later.receipt?.orderAmount]).toStrictEqual(['22,00', 2200, 2000]);
    }
    expect(apply(removed, { type: 'takeReceiptAmount' }).amount).toBe('20,00');
  });

  it('keeps what was paid on « Remettre à parts égales » and back to a plain expense', () => {
    const { state } = promoChanged();
    const equalized = apply(state, { type: 'equalize' });
    expect([equalized.amount, equalized.receipt?.amount, equalized.receipt?.orderAmount]).toStrictEqual(['22,00', undefined, 2000]);
    expect(readAgain(equalized, PQR).state.amount).toBe('22,00');
    expect(withoutReceipt(state).amount).toBe('22,00');
  });

  it("leaves the amount the reading's when the promo was only opened, or changed for nobody", () => {
    const first = imported(expense(), promoReading(PQR), PQR).state;
    const index = first.items.findIndex((item) => item.discount === true);
    const opened = readAgain(apply(first, { type: 'openItem', index }), ['p', 'r']).state;
    expect([opened.amount, payersTotal(opened), opened.receipt?.amount]).toStrictEqual(['20,00', 2000, '20,00']);
    // For nobody, it took nothing off what was paid: the amount stays the reading's, as for a promo never changed.
    const nobody = apply(promoChanged().state, { type: 'uncheckAll' });
    expect(readAgain(nobody, ['p', 'r']).state.receipt?.amount).toBe('20,00');
  });

  it("leaves the amount as it is, the import's own, when the promo changed reached it", () => {
    // A promo of 30,00 € on 25,00 € left nothing to pay, which the entry refuses: no amount keeps that.
    const { state, index } = promoChanged('30');
    for (const left of [readAgain(state, ['p', 'r']).state, apply(state, { type: 'removeItem', index })]) {
      expect([left.amount, left.receipt?.ownAmount]).toStrictEqual(['25,00', '25,00']);
    }
    // An amount of 0 the reading wrote, which does not read as a total: nothing to keep either.
    const zero: FormState = { ...state, amount: '0,00', receipt: { ...state.receipt, amount: '0,00', dismissed: [] } };
    expect(apply(zero, { type: 'removeItem', index }).amount).toBe('0,00');
  });

  it('moves its own amount by the read discounts only, a discount typed by hand moving what was paid as on any amount', () => {
    const own = readAgain(promoChanged().state, ['p', 'r']).state;
    const typed = apply(own, { type: 'item', index: undefined, item: { label: 'Bon', amount: '1', members: [dave], discount: true } });
    expect([typed.amount, payersTotal(typed)]).toStrictEqual(['22,00', 2100]);
    const back = apply(typed, { type: 'removeItem', index: typed.items.length - 1 });
    expect([back.amount, payersTotal(back), back.receipt?.ownAmount]).toStrictEqual(['22,00', 2200, '22,00']);
  });

  it('still takes a total paid typed before the import for one, the promo read on a capture before the total', () => {
    const typed = apply(expense(), { type: 'amount', value: '20' });
    const promoFirst = withReading(typed, promoReading(['q']), { captures: ['q'], today: TODAY }).state;
    const totalRead = withReading(promoFirst, promoReading(['q', 'p']), { captures: ['q', 'p'], today: TODAY }).state;
    expect([totalRead.amount, payersTotal(totalRead)]).toStrictEqual(['25,00', 2000]);
  });

  it('keeps what was paid when the capture of the promo comes back, the promo at its amount read', () => {
    const withoutQ = readAgain(promoChanged().state, ['p', 'r']).state;
    const back = readAgain(withoutQ, PQR).state;
    expect([back.amount, payersTotal(back), back.receipt?.ownAmount]).toStrictEqual(['27,00', 2200, '27,00']);
    expect(totalBanner(back)?.amount).toStrictEqual({ kind: 'differs', typed: 2700, read: 2500 });
  });

  /** The order of 27,00 € (20,00 € paid) on P, Q and R: the dish and the total on P, a promo of 5,00 € on Q, another of 2,00 € on R. */
  const twoPromos = (keys: readonly string[]): ReceiptReading => {
    const promos = [
      ...(keys.includes('q') ? [charge('Code promo', 500, [at(keys.indexOf('q'), 0)])] : []),
      ...(keys.includes('r') ? [charge('Remise fidélité', 200, [at(keys.indexOf('r'), 0)])] : []),
    ];
    const off = promos.reduce((sum, promo) => sum + promo.amount, 0);
    return reading(
      { dishes: [dish('Plat du jour', [2700], [at(0, 0)])], discounts: promos, total: cents(2000), amount: cents(2000 + off) },
      keys.length,
    );
  };
  const changedOf = (promo: string) => {
    const first = withReading(expense(), twoPromos(PQR), { captures: PQR, today: TODAY }).state;
    return apply(first, { type: 'openItem', index: 1 }, { type: 'item', index: 1, item: { ...lineAt(first, 1), amount: promo } });
  };
  const without = (state: FormState, keys: readonly string[]) => withReading(state, twoPromos(keys), { captures: keys, today: TODAY }).state;

  it('keeps the amount it set when it happens to be the total printed, which a later reading never takes for a total paid typed', () => {
    // 27,00 € less the promo changed to 7,00 € and the other of 2,00 €: 18,00 € paid; without the promo changed, 20,00 €, the total printed.
    const changed = changedOf('7');
    for (const left of [without(changed, ['p', 'r']), apply(changed, { type: 'removeItem', index: 1 })]) {
      expect([left.amount, payersTotal(left)]).toStrictEqual(['20,00', 1800]);
      const later = without(left, ['p', 'r']);
      expect([later.amount, payersTotal(later), totalBanner(later)?.amount]).toStrictEqual([
        '20,00',
        1800,
        { kind: 'differs', typed: 2000, read: 2200 },
      ]);
    }
  });

  it('keeps what was paid whatever the order in which the promos leave, by hand or with their capture', () => {
    const changed = changedOf('3');
    expect(payersTotal(changed)).toBe(2200);
    const promoFirst = without(without(changed, ['p', 'r']), ['p']);
    const otherFirst = without(without(changed, ['p', 'q']), ['p']);
    const byHand = apply(changed, { type: 'removeItem', index: 1 }, { type: 'removeItem', index: 1 });
    const byHandOtherFirst = apply(changed, { type: 'removeItem', index: 2 }, { type: 'removeItem', index: 1 });
    for (const left of [promoFirst, otherFirst, byHand, byHandOtherFirst, withoutReceipt(without(changed, ['p', 'r']))]) {
      expect([left.amount, payersTotal(left)]).toStrictEqual(['22,00', 2200]);
    }
  });

  it('keeps what was paid to the cent, whatever the promo is changed to and however it leaves', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2499 }), fc.constantFrom('p' as const, 'q' as const), (promo, totalOn) => {
        const { state, index } = promoChanged(centsToInput(promo), totalOn);
        const paid = 2500 - promo;
        expect(payersTotal(state)).toBe(paid);
        for (const left of [
          readAgain(state, ['p', 'r'], totalOn).state,
          apply(state, { type: 'removeItem', index }),
          apply(state, { type: 'equalize' }),
          withoutReceipt(state),
        ]) {
          expect(payersTotal(left)).toBe(paid);
          expect(payersTotal(readAgain(left, ['p', 'r']).state)).toBe(paid);
        }
      }),
    );
  });
});

describe('ticketReducer', () => {
  it('lets fees and promo read follow the members checked, adding and taking out, until opened or changed', () => {
    const first = imported().state;
    const all = apply(first, { type: 'toggle', member: alice }, { type: 'toggle', member: bob });
    expect(all.items.slice(5).map((item) => item.members)).toStrictEqual([
      [dave, alice, bob],
      [dave, alice, bob],
      [dave, alice, bob],
    ]);
    const opened = apply(all, { type: 'openItem', index: 5 }, { type: 'item', index: 7, item: { ...lineAt(all, 7), amount: '9' } });
    const fewer = apply(opened, { type: 'toggle', member: alice }, { type: 'toggle', member: carol });
    // Unchecking a member still takes them out of a retouched line, as in any split.
    expect(fewer.items.slice(5).map((item) => item.members)).toStrictEqual([
      [dave, bob],
      [dave, bob, carol],
      [dave, bob],
    ]);
    expect(fewer.items[7]?.read?.touched).toBe(true);
  });

  it('marks the fees as common costs, and saves the mark on no ordinary expense', () => {
    const marked = (state: FormState) => state.items.filter((item) => item.common === true).map((item) => item.label);
    const fees = ['Frais de service', 'Frais de livraison'];
    const all = apply(imported().state, { type: 'checkAll', members: four });
    expect(marked(all)).toStrictEqual(fees);
    const read = readEntry(apply(all, { type: 'assignAll' }));
    expect(read.ok).toBe(true);
    expect(JSON.stringify(read)).not.toMatch(/common|"id"/);
  });

  it('leaves the dishes read on an expense to complete to give, its fees common, each with an identifier', () => {
    const waiting: FormState = { ...apply(expense(), { type: 'checkAll', members: four }), title: 'Resto', toComplete: true, mode: 'amounts' };
    const form = imported(waiting).state;
    expect(form).toMatchObject({ toComplete: true, mode: 'amounts' });
    const read = readEntry(form);
    const items = read.ok && read.value.version === 3 ? (read.value.items ?? []) : [];
    expect(items.filter((item) => item.common === true).map((item) => item.label)).toStrictEqual(['Frais de service', 'Frais de livraison']);
    expect(items.filter((item) => item.members.length === 0)).not.toHaveLength(0);
    expect(new Set(items.map((item) => item.id)).size).toBe(form.items.length);
    const shared = readEntry(apply(form, { type: 'assignAll' }));
    expect(shared.ok ? shared.value.version : undefined).toBe(2);
  });

  it('marks nothing on a line typed by hand, opened, replaced or taken out', () => {
    const typed: FormAction = { type: 'item', index: undefined, item: { label: 'Boissons', amount: '6', members: [dave] } };
    const state = apply(
      imported().state,
      typed,
      { type: 'openItem', index: 8 },
      { type: 'item', index: 8, item: { label: 'Vin', amount: '7', members: [dave] } },
    );
    expect(state.items[8]).toStrictEqual({ label: 'Vin', amount: '7', members: [dave] });
    expect(apply(state, { type: 'removeItem', index: 8 }).receipt?.dismissed).toStrictEqual([]);
    // Outside an import, a line taken out is only taken out.
    const plain = apply(expense(), typed, { type: 'removeItem', index: 0 });
    expect(plain).toStrictEqual(formReducer(formReducer(expense(), typed), { type: 'removeItem', index: 0 }));
  });

  it('takes the amount read on « Prendre Y », which a later reading may correct again', () => {
    const typed = imported(apply(expense(), { type: 'amount', value: '60' })).state;
    expect(totalBanner(typed)?.amount).toStrictEqual({ kind: 'differs', typed: 6000, read: 6518 });
    const taken = apply(typed, { type: 'takeReceiptAmount' });
    expect(taken.amount).toBe('65,18');
    expect(totalBanner(taken)?.amount).toStrictEqual({ kind: 'receipt' });
    expect(imported(taken, reading({ ...order, amount: cents(6600) }, 2)).state.amount).toBe('66,00');
    // Without a total read, or outside an import, nothing to take.
    const unread = imported(expense(), reading({}), ['a']).state;
    expect(apply(unread, { type: 'takeReceiptAmount' })).toStrictEqual(unread);
    expect(apply(expense(), { type: 'takeReceiptAmount' })).toStrictEqual(expense());
  });
});

describe('dishesHeading', () => {
  it('counts the dishes without anyone, offers to share them once some has someone, then says all is assigned', () => {
    expect(dishesHeading(expense())).toBeUndefined();
    const first = apply(imported().state, { type: 'checkAll', members: four });
    expect(dishesHeading(first)).toStrictEqual({ kind: 'toAssign', count: 5, shareWith: undefined });
    const one = apply(first, { type: 'item', index: 0, item: { ...lineAt(first, 0), members: [alice] } });
    expect(dishesHeading(one)).toStrictEqual({ kind: 'toAssign', count: 4, shareWith: 4 });
    const shared = apply(one, { type: 'assignAll' });
    expect(dishesHeading(shared)).toStrictEqual({ kind: 'allAssigned' });
    expect(shared.items[0]?.members).toStrictEqual([alice]);
    expect(readEntry({ ...shared, title: 'x' }).ok).toBe(true);
  });
});

describe('totalBanner', () => {
  it('checks every line to pay, with or without someone, against the amount typed', () => {
    expect(totalBanner(expense())).toBeUndefined();
    const first = imported().state;
    expect(totalBanner(first)).toStrictEqual({ check: { state: 'checked' }, toPay: 6518, typed: 6518, amount: { kind: 'receipt' } });
    const over = apply(first, { type: 'item', index: 4, item: { ...lineAt(first, 4), amount: '5,50' } });
    expect(totalBanner(over)?.check).toStrictEqual({ state: 'excess', cents: 100 });
    const under = apply(first, { type: 'removeItem', index: 0 });
    expect(totalBanner(under)?.check).toStrictEqual({ state: 'missing', cents: 1390 });
    // A price being typed counts for nothing until it reads.
    const typing = apply(first, { type: 'item', index: 4, item: { ...lineAt(first, 4), amount: '4,5x' } });
    expect(totalBanner(typing)?.check).toStrictEqual({ state: 'missing', cents: 450 });
    // An amount typed for a member counts, as the form does.
    const forDave = apply(first, { type: 'memberAmount', member: dave, value: '5' });
    expect(totalBanner(forDave)?.check).toStrictEqual({ state: 'excess', cents: 500 });
    expect(totalBanner(apply(forDave, { type: 'tab', mode: 'weights' }))?.check).toStrictEqual({ state: 'checked' });
    const emptied = apply(first, { type: 'amount', value: '' });
    expect(totalBanner(emptied)).toStrictEqual({
      check: { state: 'unchecked' },
      toPay: 6518,
      typed: undefined,
      amount: { kind: 'differs', typed: undefined, read: 6518 },
    });
  });
});

describe('sheetCheck', () => {
  it('tells the total with the amount of the sheet, when the form is over it or the amount changes', () => {
    const first = imported().state;
    const fries = lineAt(first, 4);
    expect(sheetCheck(expense(), undefined, { label: '', amount: '5', members: [] })).toBeUndefined();
    // The line as it is, on a total checked: nothing to tell.
    expect(sheetCheck(first, 4, fries)).toBeUndefined();
    expect(sheetCheck(first, 4, { ...fries, amount: '5,50' })).toStrictEqual({ state: 'excess', cents: 100 });
    expect(sheetCheck(first, undefined, { label: 'Café', amount: '2', members: [] })).toStrictEqual({ state: 'excess', cents: 200 });
    // Over the total, the line as it is tells the gap, and its right price that the lines make the total.
    const over = apply(first, { type: 'item', index: 4, item: { ...fries, amount: '10,50' } });
    expect(sheetCheck(over, 4, lineAt(over, 4))).toStrictEqual({ state: 'excess', cents: 600 });
    expect(sheetCheck(over, 4, { ...lineAt(over, 4), amount: '4,50' })).toStrictEqual({ state: 'checked' });
    expect(sheetCheck(over, 4, { ...lineAt(over, 4), amount: '4' })).toStrictEqual({ state: 'missing', cents: 50 });
    // An amount that does not read, a discount, a total not typed: nothing.
    expect(sheetCheck(over, 4, { ...lineAt(over, 4), amount: '4,5x' })).toBeUndefined();
    expect(sheetCheck(first, 7, lineAt(first, 7))).toBeUndefined();
    expect(sheetCheck(apply(first, { type: 'amount', value: '' }), 4, { ...fries, amount: '5' })).toBeUndefined();
    // A discount turned into an amount to pay is a change of amount.
    const promo = lineAt(first, 7);
    expect(sheetCheck(first, 7, { label: promo.label, amount: promo.amount, members: promo.members })).toStrictEqual({ state: 'excess', cents: 800 });
  });
});

describe('paidLine', () => {
  it('counts a discount left for nobody, as the split’s step and the payers do', () => {
    const { state } = imported();
    const left = apply(state, { type: 'item', index: 7, item: { ...lineAt(state, 7), members: [] } });
    expect(paidLine(left)).toStrictEqual({ paid: 5718, discounts: 800 });
    expect(payersTotal(left)).toBe(5718);
  });

  it('says what was paid and the discounts, only with a discount and an amount', () => {
    expect(paidLine(imported().state)).toStrictEqual({ paid: 5718, discounts: 800 });
    expect(paidLine(imported(expense(), reading({ ...order, discounts: [] }, 2)).state)).toBeUndefined();
    expect(paidLine(apply(imported().state, { type: 'amount', value: '' }))).toBeUndefined();
  });
});

describe('capturesToKeep', () => {
  it('keeps the useful captures, ten at most, and counts them all', () => {
    const twelve: ReceiptReading = { kind: 'nothing', captures: Array.from({ length: 12 }, (_, index) => capture(index === 1)) };
    expect(capturesToKeep(twelve)).toStrictEqual({ kept: [0, 2, 3, 4, 5, 6, 7, 8, 9, 10], useful: 11 });
    expect(capturesToKeep(both)).toStrictEqual({ kept: [0, 1], useful: 2 });
  });
});

describe('keptNote', () => {
  it('says nothing kept on an instance without images, else how many, those of nothing new and those past ten', () => {
    const twelve: ReceiptReading = { kind: 'nothing', captures: Array.from({ length: 12 }, (_, index) => capture(index === 1)) };
    expect(keptNote(twelve, false)).toStrictEqual({ kind: 'disabled', count: 12 });
    expect(keptNote(twelve, true)).toStrictEqual({ kind: 'kept', kept: 10, useless: [2], overCap: 1 });
    expect(keptNote(both, true)).toStrictEqual({ kind: 'kept', kept: 2, useless: [], overCap: 0 });
  });
});

describe('readLinesOn', () => {
  it('counts the read lines seen on that capture only', () => {
    const state = imported().state;
    // On A only: the two burgers and the salad; on B only: the tart, both fees and the promo; the pasta is on both.
    expect([readLinesOn(state, 'a'), readLinesOn(state, 'b'), readLinesOn(expense(), 'a')]).toStrictEqual([3, 4, 0]);
  });
});

describe('ticketReducer, reading and back to a plain expense', () => {
  it('applies a reading as `withReading` does, and goes back to a plain expense as `withoutReceipt` does', () => {
    const read = apply(expense(), { type: 'reading', reading: both, captures: AB, today: TODAY });
    expect(read).toStrictEqual(imported().state);
    expect(apply(read, { type: 'plain' })).toStrictEqual(withoutReceipt(read));
  });
});

describe('withoutReceipt', () => {
  it('takes out the read lines and keeps the title, amount, day, payer, members checked and lines typed', () => {
    const typed: TicketAction = { type: 'item', index: undefined, item: { label: 'Boissons', amount: '6', members: [dave] } };
    const state = apply(imported().state, { type: 'checkAll', members: four }, typed);
    expect(readLines(state)).toBe(8);
    const plain = withoutReceipt(state);
    const { receipt, ...kept } = state;
    expect(receipt).toBeDefined();
    // The amount the reading wrote loses the promo read, so that 57,18 € are still paid.
    expect(plain).toStrictEqual({ ...kept, amount: '57,18', items: [{ label: 'Boissons', amount: '6', members: [dave] }] });
    expect(readLines(plain)).toBe(0);
    // Nothing left to split by amounts: an equal split, as before the import; an amount typed stays.
    const typedAmount = apply(imported(apply(expense(), { type: 'amount', value: '60' })).state, { type: 'checkAll', members: four });
    expect([withoutReceipt(typedAmount).mode, withoutReceipt(typedAmount).amount]).toStrictEqual(['equal', '60']);
    const plainExpense = expense();
    expect(withoutReceipt(plainExpense)).toBe(plainExpense);
  });
});

// Orders of invented amounts: dishes of one to three articles, fees, discounts below the cheapest line, so below what the lines to pay add up to.
// At least 1 € a line: shared by four, it leaves no member a share of 0, which the form refuses.
const amountArb = fc.integer({ min: 100, max: 20_000 });
const orderArb = fc
  .record({
    dishes: fc.array(fc.array(amountArb, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 8 }),
    fees: fc.array(amountArb, { maxLength: 3 }),
    discounts: fc.array(fc.integer({ min: 1, max: 49 }), { maxLength: 2 }),
  })
  .map(({ dishes, fees, discounts }) => {
    let row = 0;
    const next = () => [at(0, row++)];
    const toPay = dishes.flat().reduce((sum, amount) => sum + amount, 0) + fees.reduce((sum, amount) => sum + amount, 0);
    const off = discounts.reduce((sum, amount) => sum + amount, 0);
    return {
      toPay,
      off,
      reading: reading({
        title: 'Cantine Imaginaire',
        dishes: dishes.map((amounts, index) => dish(`Plat ${String(index + 1)}`, amounts, next())),
        fees: fees.map((amount, index) => charge(`Frais ${String(index + 1)}`, amount, next())),
        discounts: discounts.map((amount) => charge('Promo', amount, next())),
        total: cents(toPay - off),
        amount: cents(toPay),
      }),
    };
  });

describe('properties', () => {
  it('imports every cent: the lines to pay make the amount, the shares what was paid, once every dish is shared', () => {
    fc.assert(
      fc.property(orderArb, fc.subarray([...four], { minLength: 1 }), ({ toPay, off, reading: read }, checked) => {
        const start: FormState = { ...expense(), title: 'Cantine', checked };
        const state = apply(withReading(start, read, { captures: ['a'], today: TODAY }).state, { type: 'assignAll' });
        expect(totalBanner(state)?.check).toStrictEqual({ state: 'checked' });
        const entry = readEntry(state);
        expect(entry.ok).toBe(true);
        const effect = entry.ok ? computeEffect(state.id, entry.value) : undefined;
        expect(effect?.total).toBe(toPay - off);
        expect(effect?.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(toPay - off);
      }),
    );
  });

  it('applies the same reading twice as once', () => {
    fc.assert(
      fc.property(orderArb, ({ reading: read }) => {
        const once = withReading(expense(), read, { captures: ['a'], today: TODAY });
        const twice = withReading(once.state, read, { captures: ['a'], today: TODAY });
        expect(twice.state).toStrictEqual(once.state);
        expect([twice.addedDishes, twice.removedDishes, twice.removedCharges]).toStrictEqual([0, 0, 0]);
      }),
    );
  });

  it('keeps fees and discounts never retouched for exactly the members checked, whatever is checked and unchecked', () => {
    const first = imported().state;
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...four), { maxLength: 12 }), (toggled) => {
        const state = apply(first, ...toggled.map((member): TicketAction => ({ type: 'toggle', member })));
        for (const item of state.items.filter((line) => line.read?.list !== 'dishes')) {
          expect(item.members).toStrictEqual(state.checked);
        }
      }),
    );
  });
});
