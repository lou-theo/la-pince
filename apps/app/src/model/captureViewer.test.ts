import {
  captureVersionSchema,
  changeSchema,
  memberIdSchema,
  operationEffect,
  operationIdSchema,
  readReceiptOrder,
  type ReceiptCaptureRead,
  receiptCaptureReadSchema,
  type ReceiptReading,
  type ReceiptRow,
  revisionIdSchema,
} from '@la-pince/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  addedNote,
  captureAbsence,
  captureAdding,
  captureRemovable,
  captureRemoval,
  capturesKept,
  captureView,
  keptAfterAdding,
  type KeptCapture,
  keptTicket,
  reopened,
  type SavedReceiptAction,
  savedReceiptReducer,
  withAdded,
  withSavedReading,
} from './captureViewer.ts';
import { liveOperations } from './group.ts';
import { centsToInput } from './money.ts';
import { editForm, type FormState, hasChanged, type ItemDraft, newExpense, payersTotal, readForm } from './operationForm.ts';
import { capturesReducer, noCaptures, readyToSplit, ticketBand } from './ticketCaptures.ts';
import { type TicketAction, ticketReducer, totalBanner, withReading } from './ticketImport.ts';

// Every restaurant, dish and amount below is invented.

const alice = memberIdSchema.parse('alice');
const bob = memberIdSchema.parse('bob');
const carol = memberIdSchema.parse('carol');
const dave = memberIdSchema.parse('dave');
const four = [alice, bob, carol, dave] as const;
const TODAY = '2026-12-06';

type Row = Omit<ReceiptRow, 'box' | 'amount' | 'otherReading'> & { readonly amount?: number; readonly otherReading?: number };
/** A capture as the reader gives it and as it is kept, its rows one under the other. */
const capture = (...rows: Row[]): ReceiptCaptureRead =>
  receiptCaptureReadSchema.parse({
    status: 'read',
    platform: 'deliveroo',
    rows: rows.map((row, index) => ({ ...row, box: { x0: 10, y0: 40 * index, x1: 700, y1: 40 * index + 30 } })),
  });
const dish = (text: string, amount: number, more: Partial<Row> = {}): Row => ({ role: 'dish', text, amount, ...more });
const number: Row = { role: 'orderNumber', text: '4821' };

/** The top of an order of 65,18 € before a promo of 5,00 €: the header and four dishes, the last one seen again at the top of `B`. */
const A = capture(
  number,
  { role: 'title', text: 'Le Comptoir Inventé' },
  { role: 'date', text: 'Livrée le 4 déc. à 20:41', day: '2026-12-04' },
  dish('Burger maison', 1390, { options: ['Cheddar'] }),
  dish('Burger maison', 1390, { options: ['Bacon'] }),
  dish('Poulet croustillant', 1550),
  dish('Wrap du jardin', 1190),
);
/** The bottom of the same order, under the fixed header that repeats its number. */
const B = capture(
  number,
  dish('Wrap du jardin', 1190),
  dish('Tarte fine', 450),
  { role: 'subtotal', text: 'Sous-total', amount: 5970 },
  { role: 'fee', text: 'Frais de service', amount: 249 },
  { role: 'fee', text: 'Frais de livraison', amount: 299 },
  { role: 'discount', text: 'Code promo', amount: 500 },
  { role: 'total', text: 'Total', amount: 6018 },
);
/** Another order on one capture: a dish ordered twice, at 6,50 € each. */
const G = capture(
  { role: 'title', text: 'Nouilles Inventées' },
  dish('Ramen miso', 1450),
  dish('Gyoza', 1300, { quantity: 2 }),
  { role: 'fee', text: 'Frais de livraison', amount: 199 },
  { role: 'total', text: 'Total', amount: 2949 },
);

const expense = (): FormState =>
  apply(newExpense({ id: operationIdSchema.parse('op-1'), me: dave, today: TODAY }), { type: 'checkAll', members: four });
const apply = (state: FormState, ...actions: TicketAction[]) => actions.reduce(ticketReducer, state);
const lineAt = (state: FormState, index: number): ItemDraft => {
  const item = state.items[index];
  if (item === undefined) {
    throw new RangeError(`no line ${String(index)}`);
  }
  return item;
};
const retype = (state: FormState, index: number, change: Partial<ItemDraft>) =>
  apply(state, { type: 'item', index, item: { ...lineAt(state, index), ...change } });
const labels = (state: FormState) => state.items.map((item) => item.label);

const AB = readReceiptOrder([A, B]);
/** The order of `A` and `B` read during an import, every dish given to all four. */
const imported = (reading: ReceiptReading = AB, captures = ['a', 'b']) =>
  apply(withReading(expense(), reading, { captures, today: TODAY }).state, { type: 'assignAll' });

/** The form saved, then opened again as « Modifier la dépense » opens it. */
function reopen(state: FormState): FormState {
  const read = readForm(state, { revisionId: revisionIdSchema.parse('rev-1'), author: dave });
  if (!read.ok) {
    throw new Error(JSON.stringify(read.errors));
  }
  const [operation] = liveOperations([changeSchema.parse({ ...read.value, seq: 1, createdSeq: 1 })]);
  if (operation === undefined) {
    throw new Error('not saved');
  }
  return editForm(operation);
}
const shares = (state: FormState) => {
  const read = readForm(state, { revisionId: revisionIdSchema.parse('rev-2'), author: dave });
  return read.ok ? operationEffect(read.value)?.shares : undefined;
};

describe('captureView', () => {
  it('frames the header and the dishes of a capture, and lists the restaurant, the number and the day first (« 7 lignes »)', () => {
    const state = imported();
    const view = captureView(state, AB, { captures: ['a', 'b'], capture: 0 });
    expect(view.frames.map((frame) => frame.kind)).toStrictEqual(['info', 'info', 'info', 'dish', 'dish', 'dish', 'dish']);
    expect(view.frames[3]?.box).toStrictEqual({ x0: 10, y0: 120, x1: 700, y1: 150 });
    expect(view.lines.map(({ role, label, amount, items }) => [role, label, amount, items])).toStrictEqual([
      ['title', 'Le Comptoir Inventé', undefined, []],
      ['orderNumber', '4821', undefined, []],
      ['date', 'Livrée le 4 déc. à 20:41', undefined, []],
      ['dish', 'Burger maison', 1390, [0]],
      ['dish', 'Burger maison', 1390, [1]],
      ['dish', 'Poulet croustillant', 1550, [2]],
      ['dish', 'Wrap du jardin', 1190, [3]],
    ]);
    expect(view.lines[2]?.day).toBe('2026-12-04');
    expect(view.check).toStrictEqual({ state: 'checked' });
  });

  it('gives a dish its description under its label: the one of the form, retyped or cleared, or its choices read once taken out', () => {
    const descriptions = (state: FormState, rank = 0) =>
      captureView(state, AB, { captures: ['a', 'b'], capture: rank })
        .lines.filter((line) => line.role === 'dish' || line.role === 'fee')
        .map((line) => line.description);
    expect(descriptions(imported())).toStrictEqual(['Cheddar', 'Bacon', undefined, undefined]);
    const retouched = retype(retype(imported(), 0, { description: ' Sans oignons ' }), 1, { description: ' ' });
    expect(descriptions(retouched)).toStrictEqual(['Sans oignons', undefined, undefined, undefined]);
    // Taken out by hand: the burger with cheddar, the chicken without choices and a fee.
    const removed = apply(imported(), { type: 'removeItem', index: 5 }, { type: 'removeItem', index: 2 }, { type: 'removeItem', index: 0 });
    expect(descriptions(removed)).toStrictEqual(['Cheddar', 'Bacon', undefined, undefined]);
    expect(descriptions(removed, 1)).toStrictEqual([undefined, undefined, undefined, undefined]);
    // A fee's description, typed in its sheet, stays out of the viewer.
    expect(descriptions(retype(imported(), 6, { description: 'Pourboire compris' }), 1)).toStrictEqual([undefined, undefined, undefined, undefined]);
  });

  it('frames « Déjà lu » the line counted on the capture before, and neither frames nor lists the header it repeats', () => {
    const view = captureView(imported(), AB, { captures: ['a', 'b'], capture: 1 });
    expect(view.frames.map((frame) => [frame.row, frame.kind])).toStrictEqual([
      [1, 'alreadyRead'],
      [2, 'dish'],
      [3, 'sum'],
      [4, 'fee'],
      [5, 'fee'],
      [6, 'discount'],
      [7, 'sum'],
    ]);
    expect(view.lines.map(({ label, alreadyRead, amount, items }) => [label, alreadyRead, amount, items])).toStrictEqual([
      ['Wrap du jardin', true, 1190, [3]],
      ['Tarte fine', false, 450, [4]],
      ['Sous-total', false, 5970, []],
      ['Frais de service', false, 249, [5]],
      ['Frais de livraison', false, 299, [6]],
      ['Code promo', false, 500, [7]],
      ['Total', false, 6018, []],
    ]);
  });

  it('shows a header that says something else than the captures before, or that only a useless capture showed', () => {
    const other = capture({ role: 'orderNumber', text: '4822' }, dish('Wrap du jardin', 1190));
    const [useless, ...rest] = readReceiptOrder([A, B]).captures;
    const read: ReceiptReading = { ...AB, captures: [...(useless === undefined ? [] : [{ ...useless, useless: true }]), ...rest] };
    expect(captureView(imported(), read, { captures: ['a', 'b'], capture: 1 }).frames[0]).toMatchObject({ row: 0, kind: 'info' });
    const withOther = readReceiptOrder([A, other]);
    expect(captureView(imported(withOther), withOther, { captures: ['a', 'o'], capture: 1 }).lines[0]).toMatchObject({
      role: 'orderNumber',
      label: '4822',
    });
  });

  it('gives a sum at the amount the order retained, its other reading when that one makes the lines land on it', () => {
    const misread = readReceiptOrder([capture(dish('Wrap du jardin', 1000), { role: 'total', text: 'Total', amount: 1500, otherReading: 1000 })]);
    const view = captureView(imported(misread, ['m']), misread, { captures: ['m'], capture: 0 });
    expect(view.lines.map((line) => [line.role, line.amount])).toStrictEqual([
      ['dish', 1000],
      ['total', 1000],
    ]);
    expect(view.check).toStrictEqual({ state: 'checked' });
  });

  it('lists what the form says of a line, a price corrected by hand included, and the gap with the total (« 6,00 € de trop »)', () => {
    const state = retype(imported(), 2, { label: 'Poulet frit', amount: '21,50' });
    expect(captureView(state, AB, { captures: ['a', 'b'], capture: 0 }).lines[5]).toMatchObject({ label: 'Poulet frit', amount: 2150, items: [2] });
    expect(captureView(state, AB, { captures: ['a', 'b'], capture: 0 }).check).toStrictEqual({ state: 'excess', cents: 600 });
  });

  it('gives a dish ordered twice once, with its two separate amounts (« Gyoza 2 × 6,50 € »), and their sum once one is retouched', () => {
    const reading = readReceiptOrder([G]);
    const state = imported(reading, ['g']);
    const gyoza = (form: FormState) => captureView(form, reading, { captures: ['g'], capture: 0 }).lines.find((line) => line.label === 'Gyoza');
    expect(gyoza(state)).toMatchObject({ amount: 1300, units: { count: 2, each: 650 }, items: [1, 2] });
    expect(gyoza(retype(state, 2, { amount: '6,00' }))).toMatchObject({ amount: 1250, units: { count: 2, each: undefined } });
    // An amount cleared in its sheet counts for nothing, as in the total.
    expect(gyoza(retype(state, 2, { amount: '' }))).toMatchObject({ amount: 650, units: { count: 2, each: undefined } });
  });

  it('keeps a line taken out by hand in the list, at its label read, without an amount nor a separate amount', () => {
    const state = apply(imported(), { type: 'removeItem', index: 4 });
    const tarte = captureView(state, AB, { captures: ['a', 'b'], capture: 1 }).lines[1];
    expect(tarte).toStrictEqual({ row: 2, role: 'dish', label: 'Tarte fine', alreadyRead: false, items: [] });
  });

  it('shows the rows of a capture outside an order read, and nothing of a capture the reading lacks', () => {
    const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    const reading: ReceiptReading = {
      kind: 'nothing',
      captures: [{ status: 'read', platform: 'unknown', useless: true, rows: [{ role: 'total', text: 'Total', box, alreadyRead: false }] }],
    };
    expect(captureView(expense(), reading, { captures: ['x', 'y'], capture: 0 })).toStrictEqual({
      frames: [{ row: 0, box, kind: 'sum' }],
      lines: [{ row: 0, role: 'total', label: 'Total', alreadyRead: false, items: [] }],
      check: undefined,
    });
    expect(captureView(expense(), reading, { captures: ['x', 'y'], capture: 1 })).toStrictEqual({ frames: [], lines: [], check: undefined });
    expect(() => captureView(expense(), reading, { captures: ['x'], capture: 2 })).toThrow(RangeError);
  });
});

describe('captureRemoval', () => {
  it('lists the lines read on that capture alone, each once, the amounts that go to the rest and the discounts apart', () => {
    const removal = captureRemoval(retype(imported(), 5, { amount: '3,00' }), 'b');
    expect(removal.lines.map(({ list, label, amount, items }) => [list, label, amount, items])).toStrictEqual([
      ['dishes', 'Tarte fine', 450, [4]],
      ['fees', 'Frais de service', 300, [5]],
      ['fees', 'Frais de livraison', 299, [6]],
      ['discounts', 'Code promo', 500, [7]],
    ]);
    expect([removal.toRest, removal.discounts]).toStrictEqual([1049, 500]);
    expect(captureRemoval(imported(), 'a').lines.map((line) => line.label)).toStrictEqual(['Burger maison', 'Burger maison', 'Poulet croustillant']);
  });

  it('gives a dish ordered twice as one line, at the sum of its two separate amounts', () => {
    const state = apply(imported(readReceiptOrder([G]), ['g']), {
      type: 'item',
      index: undefined,
      item: { label: 'Bière', amount: '4,00', members: [bob] },
    });
    expect(captureRemoval(state, 'g')).toStrictEqual({
      lines: [
        { list: 'dishes', label: 'Ramen miso', amount: 1450, items: [0] },
        { list: 'dishes', label: 'Gyoza', amount: 1300, items: [1, 2] },
        { list: 'fees', label: 'Frais de livraison', amount: 199, items: [3] },
      ],
      toRest: 2949,
      discounts: 0,
    });
  });
});

describe('reopened', () => {
  it('matches every separate amount of an expense saved after an import with its line read, retouched, the form unchanged', () => {
    const saved = reopen(imported());
    const state = reopened(saved, AB, ['a', 'b']);
    expect(state.items.map((item) => item.read)).toStrictEqual(imported().items.map((item) => item.read && { ...item.read, touched: true }));
    expect(state.receipt).toStrictEqual({ orderAmount: 6518, amount: '65,18', dismissed: [] });
    expect(hasChanged(saved, state)).toBe(false);
    expect(reopened(state, AB, ['a', 'b'])).toBe(state);
    // Retouched, a fee no longer follows the members checked.
    expect(apply(state, { type: 'toggle', member: alice }).items[5]?.members).toStrictEqual([bob, carol, dave]);
    expect(apply(state, { type: 'toggle', member: alice }, { type: 'toggle', member: alice }).items[5]?.members).toStrictEqual([bob, carol, dave]);
  });

  it('takes a line read and not found as taken out by hand, the promo out of the amount read, and leaves a label retyped as typed', () => {
    const removed = apply(imported(), { type: 'removeItem', index: 7 }, { type: 'amount', value: '65,18' });
    const state = reopened(reopen(retype(removed, 2, { label: 'Poulet frit' })), AB, ['a', 'b']);
    expect(state.items[2]).toStrictEqual({ id: expect.any(String) as unknown, label: 'Poulet frit', amount: '15,50', members: [...four] });
    expect(state.receipt?.dismissed.map((mark) => [mark.list, mark.sources, mark.touched])).toStrictEqual([
      ['dishes', [{ capture: 'a', row: 5 }], false],
      ['discounts', [{ capture: 'b', row: 6 }], false],
    ]);
    expect(state.receipt?.orderAmount).toBe(6018);
  });

  it('keeps what was paid when a read discount leaves a reopened expense, by hand or with its capture', () => {
    const state = reopened(reopen(imported()), AB, ['a', 'b']);
    expect(payersTotal(state)).toBe(6018);
    expect(payersTotal(apply(state, { type: 'removeItem', index: 7 }))).toBe(6018);
    const withoutB = withSavedReading(state, readReceiptOrder([A]), ['a']).state;
    expect([withoutB.amount, payersTotal(withoutB)]).toStrictEqual(['60,18', 6018]);
  });

  describe('with a voucher, which the total printed is before', () => {
    const P = capture({ role: 'title', text: 'Cantine Imaginaire' }, dish('Plat du jour', 2800), { role: 'total', text: 'Total', amount: 2800 });
    const voucher = (amount: number) => capture({ role: 'discount', text: 'Payé avec bon', amount, voucher: true });
    const PQ = readReceiptOrder([P, voucher(800)]);

    it('goes back to the total printed once the capture of the voucher leaves, the order read without it', () => {
      const first = imported(PQ, ['p', 'q']);
      expect([first.amount, payersTotal(first)]).toStrictEqual(['28,00', 2000]);
      const state = reopened(reopen(first), PQ, ['p', 'q']);
      expect([state.amount, payersTotal(state), state.receipt?.amount]).toStrictEqual(['28,00', 2000, '28,00']);
      const withoutQ = withSavedReading(state, readReceiptOrder([P]), ['p']).state;
      expect([withoutQ.amount, payersTotal(withoutQ)]).toStrictEqual(['28,00', 2800]);
    });

    it("takes a saved amount that is what was paid, less a discount, for the import's own", () => {
      // The dish brought down to the amount, so that the expense saves.
      const saved = retype(apply(imported(PQ, ['p', 'q']), { type: 'amount', value: '20,00' }), 0, { amount: '20,00' });
      const state = reopened(reopen(saved), PQ, ['p', 'q']);
      expect(state.receipt).toStrictEqual({ orderAmount: 2800, ownAmount: '20,00', dismissed: [] });
    });

    it('shows the voucher as a discount on its capture, none when it pays the whole order', () => {
      const partly = captureView(imported(PQ, ['p', 'q']), PQ, { captures: ['p', 'q'], capture: 1 });
      expect(partly.lines).toMatchObject([{ role: 'discount', label: 'Payé avec bon', amount: 800 }]);
      const whole = readReceiptOrder([P, voucher(2800)]);
      const view = captureView(imported(whole, ['p', 'q']), whole, { captures: ['p', 'q'], capture: 1 });
      expect([view.frames, view.lines]).toStrictEqual([[], []]);
    });
  });

  it('keeps what was paid when a read discount changed by hand leaves a reopened expense, the total read on another capture', () => {
    const P = capture({ role: 'title', text: 'Cantine Imaginaire' }, dish('Plat du jour', 2500), { role: 'total', text: 'Total', amount: 2000 });
    const Q = capture({ role: 'discount', text: 'Code promo', amount: 500 });
    const PQ = readReceiptOrder([P, Q]);
    const first = imported(PQ, ['p', 'q']);
    const index = first.items.findIndex((item) => item.discount === true);
    const state = reopened(reopen(retype(first, index, { amount: '3,00' })), PQ, ['p', 'q']);
    expect([state.amount, payersTotal(state), state.receipt?.amount]).toStrictEqual(['25,00', 2200, '25,00']);
    const withoutQ = withSavedReading(state, readReceiptOrder([P]), ['p']).state;
    expect([withoutQ.amount, payersTotal(withoutQ), withoutQ.receipt?.amount]).toStrictEqual(['22,00', 2200, undefined]);
    expect(payersTotal(apply(state, { type: 'removeItem', index }))).toBe(2200);
  });

  it('keeps a saved amount that discounts take something off, though it is the total printed', () => {
    // 27,00 € with promos of 5,00 € and 2,00 € (20,00 € printed); the first changed to 7,00 € then taken out: 20,00 € less 2,00 €, 18,00 € paid.
    const P = capture({ role: 'title', text: 'Cantine Imaginaire' }, dish('Plat du jour', 2700), { role: 'total', text: 'Total', amount: 2000 });
    const Q = capture({ role: 'discount', text: 'Code promo', amount: 500 });
    const R = capture({ role: 'discount', text: 'Remise fidélité', amount: 200 });
    const first = imported(readReceiptOrder([P, Q, R]), ['p', 'q', 'r']);
    const index = first.items.findIndex((item) => item.label === 'Code promo');
    const left = apply(retype(first, index, { amount: '7,00' }), { type: 'removeItem', index });
    expect([left.amount, payersTotal(left)]).toStrictEqual(['20,00', 1800]);
    // The dish brought down to the amount, so that the expense saves.
    const fitted = retype(left, 0, { amount: '20,00' });
    const PR = readReceiptOrder([P, R]);
    const again = withSavedReading(reopened(reopen(fitted), PR, ['p', 'r']), PR, ['p', 'r']).state;
    expect([again.amount, payersTotal(again)]).toStrictEqual(['20,00', 1800]);
  });

  it('tells two separate amounts of the same label apart by their amount, the one of each article', () => {
    const reading = readReceiptOrder([capture(dish('Gyoza', 1001, { quantity: 2 }), { role: 'total', text: 'Total', amount: 1001 })]);
    const saved = { ...expense(), mode: 'amounts' as const, amount: '10,01' };
    const typed = apply(
      saved,
      { type: 'item', index: undefined, item: { label: 'Gyoza', amount: '5,00', members: [alice] } },
      { type: 'item', index: undefined, item: { label: 'Gyoza ', amount: '5,01', members: [bob] } },
    );
    expect(reopened(typed, reading, ['g']).items.map((item) => item.read?.unit)).toStrictEqual([1, 0]);
  });

  it('tells two dishes of the same name and amount apart by their description, one retyped matching no other line', () => {
    // The burger with cheddar taken out by hand: the one with bacon left keeps its own line, not the first of the same name and amount.
    const state = reopened(reopen(apply(imported(), { type: 'removeItem', index: 0 })), AB, ['a', 'b']);
    expect(state.items[0]?.read?.sources).toStrictEqual([{ capture: 'a', row: 4 }]);
    expect(state.receipt?.dismissed.map((mark) => mark.sources)).toStrictEqual([[{ capture: 'a', row: 3 }]]);
    // The one with bacon left, the capture of the other alone read (the second one not loaded yet): it does not take its line.
    const cheddarAlone = readReceiptOrder([
      capture({ role: 'title', text: 'Le Comptoir Inventé' }, dish('Burger maison', 1390, { options: ['Cheddar'] })),
    ]);
    expect(reopened(reopen(apply(imported(), { type: 'removeItem', index: 0 })), cheddarAlone, ['c']).items[0]?.read).toBeUndefined();
    // A description retyped, as a label retyped: the separate amount stays typed, its line taken out by hand, the other keeping its own.
    const retyped = reopened(reopen(retype(imported(), 1, { description: 'Bacon, sans oignons' })), AB, ['a', 'b']);
    expect(retyped.items.map((item) => item.read?.sources[0]).slice(0, 2)).toStrictEqual([{ capture: 'a', row: 3 }, undefined]);
    expect(retyped.receipt?.dismissed.map((mark) => mark.sources)).toStrictEqual([[{ capture: 'a', row: 4 }]]);
    // The one with bacon left at another price: its description still finds its line, before any of the same label.
    const repriced = reopened(reopen(retype(apply(imported(), { type: 'removeItem', index: 0 }), 0, { amount: '14,00' })), AB, ['a', 'b']);
    expect(repriced.items[0]?.read?.sources).toStrictEqual([{ capture: 'a', row: 4 }]);
    // A dish with choices taken out, the one of the same name without choices at another price: it keeps its own line, not the other's.
    const P = capture({ role: 'title', text: 'Pizzeria Inventée' }, dish('Pizza', 1500, { options: ['Grande'] }), dish('Pizza', 1200), {
      role: 'total',
      text: 'Total',
      amount: 2700,
    });
    const pizzas = readReceiptOrder([P]);
    const repricedPizza = retype(apply(imported(pizzas, ['p']), { type: 'removeItem', index: 0 }), 0, { amount: '13,00' });
    const left = reopened(reopen(repricedPizza), pizzas, ['p']);
    expect(left.items[0]?.read?.sources).toStrictEqual([{ capture: 'p', row: 2 }]);
    expect(left.receipt?.dismissed.map((mark) => mark.sources)).toStrictEqual([[{ capture: 'p', row: 1 }]]);
    // A dish without description does not take the line of one with choices, of the same name and price.
    const plain = apply(expense(), { type: 'item', index: undefined, item: { label: 'Burger maison', amount: '13,90', members: [alice] } });
    expect(reopened(plain, cheddarAlone, ['c']).items[0]?.read).toBeUndefined();
  });

  it('matches a discount with a discount only, and reads nothing outside an order', () => {
    const reading = readReceiptOrder([capture(dish('Code promo', 500), { role: 'discount', text: 'Code promo', amount: 500 })]);
    const typed = apply(expense(), { type: 'item', index: undefined, item: { label: 'Code promo', amount: '5,00', members: [alice] } });
    const state = reopened(typed, reading, ['p']);
    expect(state.items[0]?.read?.list).toBe('dishes');
    expect(state.receipt?.dismissed.map((mark) => mark.list)).toStrictEqual(['discounts']);
    expect(state.receipt?.orderAmount).toBeUndefined();
    expect(reopened(typed, { kind: 'nothing', captures: [] }, [])).toStrictEqual({ ...typed, receipt: { dismissed: [] } });
  });
});

describe('withSavedReading', () => {
  /** Saved with capture `A` alone, on a day chosen, then reopened. */
  const savedOnA = (state = imported(readReceiptOrder([A]), ['a'])) =>
    reopened(reopen(apply(state, { type: 'date', value: TODAY }, { type: 'amount', value: '59,70' })), readReceiptOrder([A]), ['a']);

  it('brings, from a capture added, its new lines only, and keeps the lines saved and the day chosen', () => {
    const saved = savedOnA();
    const { state, addedDishes, removedDishes } = withSavedReading(saved, AB, ['a', 'b']);
    expect(state.items.map(({ label, members }) => [label, members.length])).toStrictEqual([
      ['Burger maison', 4],
      ['Burger maison', 4],
      ['Poulet croustillant', 4],
      ['Wrap du jardin', 4],
      ['Tarte fine', 0],
      ['Frais de service', 4],
      ['Frais de livraison', 4],
      ['Code promo', 4],
    ]);
    expect([addedDishes, removedDishes]).toStrictEqual([1, 0]);
    expect([state.date, state.title, state.amount]).toStrictEqual([TODAY, 'Le Comptoir Inventé', '59,70']);
    expect(state.receipt?.orderAmount).toBe(6518);
  });

  it('takes a line typed by hand of the same label and amount as a new one, and brings a new one beside a typed line of another amount', () => {
    const typed = (amount: string, description?: string) =>
      apply(imported(readReceiptOrder([A]), ['a']), {
        type: 'item',
        index: undefined,
        item: { label: 'Tarte fine', ...(description === undefined ? {} : { description }), amount, members: [carol] },
      });
    const same = withSavedReading(savedOnA(typed('4,50')), AB, ['a', 'b']);
    expect(labels(same.state).filter((label) => label === 'Tarte fine')).toHaveLength(1);
    // A description typed does not keep the line read from taking it: the same dish, not twice.
    const described = withSavedReading(savedOnA(typed('4,50', 'Sans sucre')), AB, ['a', 'b']);
    expect(described.state.items.filter((item) => item.label === 'Tarte fine').map((item) => item.description)).toStrictEqual(['Sans sucre']);
    expect(same.state.items.find((item) => item.label === 'Tarte fine')).toMatchObject({ members: [carol], read: { touched: true } });
    const other = withSavedReading(savedOnA(typed('4,00')), AB, ['a', 'b']);
    expect(other.state.items.filter((item) => item.label === 'Tarte fine').map((item) => item.amount)).toStrictEqual(['4,50', '4,00']);
  });

  it('takes out the lines read on a capture taken out, their amount going to the rest, and brings back none taken out by hand', () => {
    const saved = reopened(reopen(apply(imported(), { type: 'removeItem', index: 4 })), AB, ['a', 'b']);
    expect(withSavedReading(saved, AB, ['a', 'b'])).toMatchObject({ addedDishes: 0, removedDishes: 0, removedCharges: 0 });
    const { state, removedDishes, removedCharges } = withSavedReading(saved, readReceiptOrder([A]), ['a']);
    expect(labels(state)).toStrictEqual(['Burger maison', 'Burger maison', 'Poulet croustillant', 'Wrap du jardin']);
    expect([removedDishes, removedCharges]).toStrictEqual([0, 3]);
  });

  it('keeps a split by shares, its rest shared by the shares saved', () => {
    const weighted = apply(
      imported(readReceiptOrder([A]), ['a']),
      { type: 'amount', value: '70,00' },
      { type: 'tab', mode: 'weights' },
      { type: 'memberWeight', member: alice, value: '2' },
    );
    const saved = reopened(reopen(weighted), readReceiptOrder([A]), ['a']);
    expect(saved.mode).toBe('weights');
    const { state } = withSavedReading(saved, readReceiptOrder([A]), ['a']);
    expect(state.mode).toBe('weights');
    expect(shares(state)).toStrictEqual(shares(weighted));
  });

  it('reads nothing new outside an order, on a form never matched with a reading', () => {
    const plain = expense();
    expect(withSavedReading(plain, { kind: 'nothing', captures: [] }, [])).toMatchObject({ addedDishes: 0, state: plain });
  });

  it('keeps every share and what was paid to the cent when the captures are read again unchanged, whoever the dishes were given to', () => {
    const subset = fc.subarray([...four], { minLength: 1 });
    const split = fc.record({ rest: fc.integer({ min: 0, max: 2000 }), weight: fc.integer({ min: 1, max: 3 }) });
    fc.assert(
      fc.property(
        fc.array(subset, { minLength: 5, maxLength: 5 }),
        fc.subarray([...four], { minLength: 1 }),
        split,
        (given, checked, { rest, weight }) => {
          const dished = given.reduce(
            (state, members, index) => {
              const kept = members.filter((member) => checked.includes(member));
              return retype(state, index, { members: kept.length === 0 ? checked : kept });
            },
            apply(
              withReading(expense(), AB, { captures: ['a', 'b'], today: TODAY }).state,
              ...four.filter((member) => !checked.includes(member)).map((member): TicketAction => ({ type: 'toggle', member })),
              { type: 'assignAll' },
            ),
          );
          // A rest above the lines, shared equally or by shares.
          const [first] = checked;
          const assigned =
            rest === 0 || first === undefined
              ? dished
              : apply(
                  dished,
                  { type: 'amount', value: centsToInput(6518 + rest) },
                  { type: 'tab', mode: 'weights' },
                  { type: 'memberWeight', member: first, value: String(weight) },
                );
          const before = shares(assigned);
          const again = withSavedReading(reopened(reopen(assigned), AB, ['a', 'b']), AB, ['a', 'b']);
          expect(again.addedDishes).toBe(0);
          expect(shares(again.state)).toStrictEqual(before);
          expect(payersTotal(again.state)).toBe(6018 + rest);
          expect(before?.reduce((sum, share) => sum + share.amount, 0)).toBe(6018 + rest);
        },
      ),
    );
  });
});

describe('capturesKept', () => {
  it('keeps the captures that bring a line, those kept before first, and drops one that brings nothing', () => {
    const again = capture(number, dish('Burger maison', 1390, { options: ['Cheddar'] }), dish('Burger maison', 1390, { options: ['Bacon'] }));
    expect(capturesKept({ stored: ['a', 'b'], reading: readReceiptOrder([A, B, again]), captures: ['a', 'b', 'c'] })).toStrictEqual({
      kept: ['a', 'b'],
      leaving: [],
      useful: 2,
      overCap: 0,
    });
  });

  it('drops a capture kept before that a capture added makes useless, and keeps one whose reading is missing', () => {
    const top = capture(dish('Burger maison', 1390, { options: ['Cheddar'] }), dish('Burger maison', 1390, { options: ['Bacon'] }));
    expect(capturesKept({ stored: ['lost', 't'], reading: readReceiptOrder([top, A]), captures: ['t', 'a'] })).toStrictEqual({
      kept: ['lost', 'a'],
      leaving: ['t'],
      useful: 2,
      overCap: 0,
    });
  });

  it('keeps ten captures at most, those kept before first', () => {
    const many: ReceiptReading = {
      kind: 'nothing',
      captures: Array.from({ length: 12 }, () => ({ status: 'read' as const, platform: 'unknown' as const, rows: [], useless: false })),
    };
    const keys = Array.from({ length: 12 }, (_, index) => `k${String(index)}`);
    const kept = capturesKept({ stored: ['k11'], reading: many, captures: keys });
    expect(kept.kept).toStrictEqual(['k11', ...keys.slice(0, 9)]);
    expect([kept.leaving, kept.useful, kept.overCap]).toStrictEqual([[], 12, 2]);
  });

  it('keeps every capture kept before past ten useful, a useless one too: the capture that shows its lines may be left out', () => {
    const keys = Array.from({ length: 12 }, (_, index) => `k${String(index)}`);
    // The tenth kept made useless by the last one added, which the cap leaves out.
    const many: ReceiptReading = {
      kind: 'nothing',
      captures: keys.map((key) => ({ status: 'read' as const, platform: 'unknown' as const, rows: [], useless: key === 'k9' })),
    };
    expect(capturesKept({ stored: keys.slice(0, 10), reading: many, captures: keys })).toStrictEqual({
      kept: keys.slice(0, 10),
      leaving: [],
      useful: 11,
      overCap: 2,
    });
  });
});

describe('captureAbsence and captureAdding', () => {
  const missingSince = Date.parse('2026-12-06T10:00:00.000Z');
  const at = (minutes: number) => missingSince + minutes * 60_000;

  it('says a capture missing offline, or not found for less than ten minutes, missing for a while', () => {
    expect(captureAbsence('offline', { missingSince, now: at(60) })).toBe('passing');
    expect(captureAbsence('notFound', { missingSince, now: at(0) })).toBe('passing');
    expect(captureAbsence('notFound', { missingSince, now: at(9) })).toBe('passing');
  });

  it('says a capture not found for ten minutes or more, or unreadable, missing for good', () => {
    expect(captureAbsence('notFound', { missingSince, now: at(10) })).toBe('lasting');
    expect(captureAbsence('unreadable', { missingSince, now: at(0) })).toBe('lasting');
  });

  it('refuses an addition while a capture is not loaded yet or missing for a while, and allows it otherwise, naming those lost for good', () => {
    const loaded = new Map<string, KeptCapture>([
      ['a', {}],
      ['b', {}],
      ['c', {}],
      ['d', {}],
    ]);
    const why = (absences: Record<string, 'passing' | 'lasting'>) => (key: string) => {
      const absence = absences[key];
      return absence === undefined ? undefined : { absence };
    };
    expect(captureAdding(['a', 'b', 'c'], loaded, why({ b: 'lasting', c: 'passing' }))).toStrictEqual({ kind: 'refused' });
    expect(captureAdding(['a', 'e'], loaded, why({}))).toStrictEqual({ kind: 'refused' });
    expect(captureAdding(['a', 'b', 'c', 'd'], loaded, why({ b: 'lasting', d: 'lasting' }))).toStrictEqual({ kind: 'allowed', lost: ['b', 'd'] });
    expect(captureAdding([], loaded, why({}))).toStrictEqual({ kind: 'allowed', lost: [] });
  });
});

describe('keptTicket', () => {
  const size = { width: 720, height: 1280 };

  it('gives the captures cited in their order, each read once its picture is there, and the order read on the readings this phone has', () => {
    const kept = new Map<string, KeptCapture>([
      ['b', { reading: B, size }],
      ['a', { reading: A }],
    ]);
    const ticket = keptTicket(['a', 'b', 'c'], kept);
    expect(ticket.captures.map((one) => [one.key, one.ocr?.width, one.ocr?.height])).toStrictEqual([
      ['a', undefined, undefined],
      ['b', 720, 1280],
      ['c', undefined, undefined],
    ]);
    expect(ticket.captures[1]?.ocr?.page.area).toStrictEqual({ x0: 0, y0: 0, x1: 720, y1: 1280 });
    expect(ticket.readingKeys).toStrictEqual(['a', 'b']);
    expect(ticket.reading).toStrictEqual(AB);
  });

  it('reads no order without a reading', () => {
    const ticket = keptTicket(['a'], new Map([['a', { size }]]));
    expect(ticket.reading).toBeUndefined();
    expect(ticket.readingKeys).toStrictEqual([]);
  });
});

describe('captures added to a saved expense', () => {
  const size = { width: 720, height: 1280 };
  const ocr = { width: 1440, height: 2560, page: { area: { x0: 0, y0: 0, x1: 1440, y1: 2560 }, lines: [] }, prices: null };
  /** The captures added, `keys`, read into `reading` after those kept, `kept`. */
  const added = (keys: readonly string[], reading: ReceiptReading, kept: readonly string[]) =>
    [
      { type: 'add', keys } as const,
      ...keys.map((key) => ({ type: 'read', key, ocr }) as const),
      { type: 'reading', reading, keys: [...kept, ...keys], kept } as const,
    ].reduce(capturesReducer, noCaptures);
  /** Saved with capture `A` alone, its amount typed, the total being on `B`; reopened. */
  const savedOnA = () =>
    reopened(reopen(apply(imported(readReceiptOrder([A]), ['a']), { type: 'amount', value: '59,70' })), readReceiptOrder([A]), ['a']);

  it('shows those kept first, then those added, with the order read on them all once an added one is read', () => {
    const kept = keptTicket(['a'], new Map([['a', { reading: A, size }]]));
    const waiting = withAdded(kept, capturesReducer(noCaptures, { type: 'add', keys: ['b'] }));
    expect([waiting.captures.map((one) => one.key), waiting.kept, waiting.readingKeys]).toStrictEqual([['a', 'b'], ['a'], ['a']]);
    expect(waiting.reading).toStrictEqual(kept.reading);
    expect([ticketBand(waiting), readyToSplit(waiting)]).toStrictEqual([{ kind: 'reading', current: 2, total: 2 }, false]);
    const both = withAdded(kept, added(['b'], AB, ['a']));
    expect([both.readingKeys, both.reading, ticketBand(both), readyToSplit(both)]).toStrictEqual([['a', 'b'], AB, { kind: 'read', count: 2 }, true]);
    // Without any reading, those kept alone, still waiting for the one added.
    expect(withAdded(keptTicket(['a'], new Map()), capturesReducer(noCaptures, { type: 'add', keys: ['b'] })).reading).toBeUndefined();
  });

  it('brings the new lines of a capture added, says them, keeps the amount typed and offers the one of the ticket', () => {
    const saved = savedOnA();
    const shown = withAdded(keptTicket(['a'], new Map([['a', { reading: A, size }]])), added(['b'], AB, ['a']));
    const state = savedReceiptReducer(saved, { type: 'addedReading', reading: AB, captures: ['a', 'b'] });
    expect(state).toStrictEqual(withSavedReading(saved, AB, ['a', 'b']).state);
    // Tarte fine to assign, both fees and the promo for the members checked: four lines, read on capture 2 alone.
    expect(addedNote(state, shown)).toStrictEqual({ ranks: [2], lines: 4 });
    expect(keptAfterAdding(shown)).toStrictEqual({ kind: 'kept', kept: 2, useless: [], overCap: 0 });
    expect(state.amount).toBe('59,70');
    expect(totalBanner(state)?.amount).toStrictEqual({ kind: 'differs', typed: 5970, read: 6518 });
    expect(savedReceiptReducer(state, { type: 'takeReceiptAmount' }).amount).toBe('65,18');
    // The captures added taken out: the order read on those kept alone takes their lines out.
    const back = savedReceiptReducer(state, { type: 'addedReading', reading: readReceiptOrder([A]), captures: ['a'] });
    expect([labels(back), back.amount, back.receipt]).toStrictEqual([labels(saved), '59,70', saved.receipt]);
  });

  it('gives back, typed in its place, a line typed that a capture added took, once the captures added all leave', () => {
    const typed = apply(
      savedOnA(),
      { type: 'item', index: undefined, item: { label: 'Tarte fine', amount: '4,50', members: [carol] } },
      { type: 'item', index: undefined, item: { label: 'Boisson', amount: '3,00', members: [alice] } },
    );
    const adopting = savedReceiptReducer(typed, { type: 'addedReading', reading: AB, captures: ['a', 'b'] });
    // Taken as the line of the capture added, not twice.
    expect(adopting.items.filter((item) => item.label === 'Tarte fine').map((item) => [item.members, item.read?.adopted])).toStrictEqual([
      [[carol], true],
    ]);
    // Not new: the capture added brings the fees and the promo, the tart being typed already.
    const shown = withAdded(keptTicket(['a'], new Map([['a', { reading: A, size }]])), added(['b'], AB, ['a']));
    expect(addedNote(adopting, shown)).toStrictEqual({ ranks: [2], lines: 3 });
    const alone = { type: 'addedReading', reading: readReceiptOrder([A]), captures: ['a'] } as const;
    const back = savedReceiptReducer(adopting, alone);
    expect([back.items, back.amount, back.receipt]).toStrictEqual([typed.items, '59,70', typed.receipt]);
    expect(shares(back)).toStrictEqual(shares(typed));
    // The ticket's amount taken, then the captures added gone with their promo: what was paid stays, as when an import's capture leaves.
    const taken = savedReceiptReducer(savedReceiptReducer(adopting, { type: 'takeReceiptAmount' }), alone);
    expect([taken.items, taken.amount, payersTotal(taken)]).toStrictEqual([typed.items, '60,18', 6018]);
  });

  it('says a capture added that brings nothing new, and one kept before that an added one makes useless', () => {
    const again = capture(number, dish('Burger maison', 1390, { options: ['Cheddar'] }), dish('Burger maison', 1390, { options: ['Bacon'] }));
    const kept = keptTicket(['a'], new Map([['a', { reading: A, size }]]));
    const nothing = withAdded(kept, added(['c'], readReceiptOrder([A, again]), ['a']));
    expect(keptAfterAdding(nothing)).toStrictEqual({ kind: 'kept', kept: 1, useless: [2], overCap: 0 });
    const state = savedReceiptReducer(savedOnA(), { type: 'addedReading', reading: readReceiptOrder([A, again]), captures: ['a', 'c'] });
    expect(addedNote(state, nothing)).toStrictEqual({ ranks: [2], lines: 0 });
    // A capture kept with the two burgers only, then the whole top added: the one kept leaves.
    const top = capture(dish('Burger maison', 1390, { options: ['Cheddar'] }), dish('Burger maison', 1390, { options: ['Bacon'] }));
    const leaving = withAdded(keptTicket(['t'], new Map([['t', { reading: top, size }]])), added(['a'], readReceiptOrder([top, A]), ['t']));
    expect(keptAfterAdding(leaving)).toStrictEqual({ kind: 'kept', kept: 1, useless: [1], overCap: 0 });
  });

  it('says nothing while no capture is added: those kept are kept already', () => {
    const kept = keptTicket(
      ['a', 'b'],
      new Map([
        ['a', { reading: A, size }],
        ['b', { reading: B, size }],
      ]),
    );
    expect([keptAfterAdding(kept), addedNote(savedOnA(), kept)]).toStrictEqual([undefined, undefined]);
    expect(keptAfterAdding(withAdded(keptTicket(['a'], new Map()), capturesReducer(noCaptures, { type: 'add', keys: ['b'] })))).toBeUndefined();
    expect(addedNote(savedOnA(), { ...noCaptures, captures: [{ key: 'a' }] })).toBeUndefined();
  });
});

describe('savedReceiptReducer', () => {
  const [va, vb] = [captureVersionSchema.parse('a'.repeat(22)), captureVersionSchema.parse('b'.repeat(22))];
  const keys = [va, vb];
  const readAB = readReceiptOrder([A, B]);
  /** An expense saved after an import of `A` and `B`, citing both, as « Modifier la dépense » opens it. */
  const saved = (state = imported(readAB, keys)) => ({ ...reopen(state), captures: [{ version: va }, { version: vb }] });
  /** Imported from `A` alone, its amount typed, the total being on `B`. */
  const onlyA = () => apply(imported(readReceiptOrder([A]), [va]), { type: 'amount', value: '59,70' });
  const run = (state: FormState, ...actions: SavedReceiptAction[]) => actions.reduce(savedReceiptReducer, state);
  const remove = (key: string, kept: readonly ReceiptCaptureRead[], left: readonly string[]): SavedReceiptAction => ({
    type: 'removeCapture',
    capture: key,
    reading: kept.length === 0 ? undefined : readReceiptOrder(kept),
    captures: left,
  });

  it('matches the form with its reading, and again from its lines alone when a reading comes later', () => {
    const opened = saved();
    const once = run(opened, { type: 'reopen', reading: readReceiptOrder([A]), captures: [va] });
    expect(once.receipt?.dismissed).toStrictEqual([]);
    const again = run(once, { type: 'reopen', reading: readAB, captures: keys });
    expect(again).toStrictEqual(reopened(opened, readAB, keys));
    expect(hasChanged(opened, again)).toBe(false);
    // Any other action is the import's.
    expect(run(again, { type: 'title', value: 'Livraison' }).title).toBe('Livraison');
  });

  it('takes out a capture: the lines read on it alone leave, their amount to the rest, and the next version cites the others only', () => {
    const opened = run(saved(), { type: 'reopen', reading: readAB, captures: keys });
    const state = run(opened, remove(vb, [A], [va]));
    expect(labels(state)).toStrictEqual(['Burger maison', 'Burger maison', 'Poulet croustillant', 'Wrap du jardin']);
    // The promo left with its capture: the amount read loses it, what was paid stays.
    expect([state.amount, payersTotal(state)]).toStrictEqual(['60,18', 6018]);
    expect(state.captures).toStrictEqual([{ version: va }]);
    expect(hasChanged(opened, state)).toBe(true);
    const read = readForm(state, { revisionId: revisionIdSchema.parse('rev-3'), author: dave });
    expect(read.ok && 'captures' in read.value ? read.value.captures : undefined).toStrictEqual([{ version: va }]);
  });

  it('takes out the lines of a capture whose reading is the only one, the others not read on this phone', () => {
    const opened = run(saved(onlyA()), { type: 'reopen', reading: readReceiptOrder([A]), captures: [va] });
    const state = run(opened, remove(va, [], []));
    expect(state.items).toStrictEqual([]);
    expect(state.captures).toStrictEqual([{ version: vb }]);
  });

  it('makes the expense a plain one once its last capture is out, its read lines gone with it', () => {
    const one = { ...reopen(onlyA()), captures: [{ version: va }] };
    const opened = run(one, { type: 'reopen', reading: readReceiptOrder([A]), captures: [va] });
    const state = run(opened, remove(va, [], []));
    expect(state.items).toStrictEqual([]);
    expect(state).not.toHaveProperty('captures');
    expect(state).not.toHaveProperty('receipt');
    // A capture lost for good, never read: nothing leaves with it.
    const lost = run(one, remove(va, [], []));
    expect(lost.items).toStrictEqual(one.items);
    expect(lost).not.toHaveProperty('captures');
  });

  it('keeps the lines already read as they are when the reading of more captures comes, a line renamed since included', () => {
    const once = run(saved(), { type: 'reopen', reading: readReceiptOrder([A]), captures: [va] });
    const renamed = retype(once, 0, { label: 'Burger du chef' });
    const again = run(renamed, { type: 'reopen', reading: readAB, captures: keys });
    expect(lineAt(again, 0).read?.sources.map((source) => source.capture)).toStrictEqual([va]);
    // Still read on its capture: it leaves with it.
    expect(labels(run(again, remove(va, [B], [vb])))).not.toContain('Burger du chef');
    // The same reading again changes nothing, a line taken out by hand staying out.
    const removed = run(again, { type: 'removeItem', index: 1 });
    expect(run(removed, { type: 'reopen', reading: readAB, captures: keys })).toStrictEqual(removed);
  });

  it('keeps its marks whatever reading comes after, the amount read less the discounts taken out by hand', () => {
    const opened = run(saved(), { type: 'reopen', reading: readAB, captures: keys });
    expect(run(opened, { type: 'reopen', reading: { kind: 'nothing', captures: [] }, captures: [] })).toStrictEqual(opened);
    // The promo taken out by hand: it stays out, and off the amount read, whatever comes after.
    const promo = opened.items.findIndex((item) => item.discount === true);
    const removed = run(opened, { type: 'removeItem', index: promo });
    const again = run(removed, { type: 'reopen', reading: readAB, captures: keys });
    expect(again.receipt).toStrictEqual(removed.receipt);
    expect(payersTotal(again)).toBe(payersTotal(removed));
    // A reading of fewer captures, without the total: the marks stay as they were.
    const partial = run(removed, { type: 'reopen', reading: readReceiptOrder([A]), captures: [va] });
    expect(partial.items).toStrictEqual(removed.items);
    expect(partial.receipt?.dismissed).toStrictEqual(removed.receipt?.dismissed);
  });

  it('takes the amount typed for the one read only when they are the same, once the total comes with a later reading', () => {
    const typed = (amount: string) => {
      const state = { ...reopen(apply(onlyA(), { type: 'amount', value: amount })), captures: [{ version: va }, { version: vb }] };
      return run(state, { type: 'reopen', reading: readReceiptOrder([A]), captures: [va] }, { type: 'reopen', reading: readAB, captures: keys });
    };
    expect(typed('59,70').receipt).not.toHaveProperty('amount');
    // The promo, read on `B` and in no line, taken out by hand: off the amount read.
    expect(typed('60,18').receipt?.amount).toBe('60,18');
  });

  it('keeps what was paid when the capture of a discount changed by hand is taken out, before or after the expense is saved again', () => {
    const opened = run(saved(), { type: 'reopen', reading: readAB, captures: keys });
    const promo = opened.items.findIndex((item) => item.discount === true);
    const corrected = retype(opened, promo, { amount: '3,00' });
    const paid = payersTotal(corrected);
    expect(paid).toBe(6218);
    expect(payersTotal(run(corrected, remove(vb, [A], [va])))).toBe(paid);
    // Saved with the discount changed, opened again, then the capture taken out.
    const again = run(saved(corrected), { type: 'reopen', reading: readAB, captures: keys });
    expect(payersTotal(again)).toBe(paid);
    expect(payersTotal(run(again, remove(vb, [A], [va])))).toBe(paid);
    // The reading of the second capture coming after the first.
    const late = run(
      saved(corrected),
      { type: 'reopen', reading: readReceiptOrder([A]), captures: [va] },
      { type: 'reopen', reading: readAB, captures: keys },
    );
    expect(payersTotal(run(late, remove(vb, [A], [va])))).toBe(paid);
  });

  it('takes the total printed for the own amount of the import as `reopened` does, the reading of its total coming late or not', () => {
    // 27,00 € with promos of 5,00 € and 2,00 € (20,00 € printed), the first changed then taken out, the dish brought down to the amount.
    const P = capture({ role: 'title', text: 'Cantine Imaginaire' }, dish('Plat du jour', 2700), { role: 'total', text: 'Total', amount: 2000 });
    const Q = capture({ role: 'discount', text: 'Code promo', amount: 500 });
    const R = capture({ role: 'discount', text: 'Remise fidélité', amount: 200 });
    const [pv, qv, rv] = [
      captureVersionSchema.parse('p'.repeat(22)),
      captureVersionSchema.parse('q'.repeat(22)),
      captureVersionSchema.parse('r'.repeat(22)),
    ];
    const first = imported(readReceiptOrder([P, Q, R]), [pv, qv, rv]);
    const index = first.items.findIndex((item) => item.label === 'Code promo');
    const fitted = retype(apply(retype(first, index, { amount: '7,00' }), { type: 'removeItem', index }), 0, { amount: '20,00' });
    const PR = readReceiptOrder([P, R]);
    const direct = reopened(reopen(fitted), PR, [pv, rv]);
    expect(direct.receipt?.ownAmount).toBe('20,00');
    const late = run(
      reopen(fitted),
      { type: 'reopen', reading: readReceiptOrder([R]), captures: [rv] },
      { type: 'reopen', reading: PR, captures: [pv, rv] },
    );
    expect([late.amount, late.receipt?.ownAmount, payersTotal(late)]).toStrictEqual(['20,00', '20,00', 1800]);
    expect(run(late, { type: 'reopen', reading: PR, captures: [pv, rv] }).receipt?.ownAmount).toBe('20,00');
    // The capture of the discount reloaded without its reading, then taken out: the total read alone does not take the place of what was paid.
    const alone = run(late, { type: 'reopen', reading: readReceiptOrder([P]), captures: [pv] });
    expect([alone.receipt?.amount, alone.receipt?.ownAmount]).toStrictEqual([undefined, '20,00']);
    const aloneWithoutR = run(
      { ...alone, captures: [{ version: pv }, { version: rv }] },
      { type: 'removeCapture', capture: rv, reading: readReceiptOrder([P]), captures: [pv] },
    );
    expect(payersTotal(aloneWithoutR)).toBe(1800);
    // The total read first, alone: the amount it read is no longer the one of the order once the discount comes.
    const totalFirst = run(
      reopen(fitted),
      { type: 'reopen', reading: readReceiptOrder([P]), captures: [pv] },
      { type: 'reopen', reading: PR, captures: [pv, rv] },
    );
    expect([totalFirst.receipt?.amount, totalFirst.receipt?.ownAmount]).toStrictEqual([undefined, '20,00']);
    const withoutR = run(
      { ...totalFirst, captures: [{ version: pv }, { version: rv }] },
      { type: 'removeCapture', capture: rv, reading: readReceiptOrder([P]), captures: [pv] },
    );
    expect(payersTotal(withoutR)).toBe(1800);
  });

  it('keeps the amount read and the discounts taken out when a reading of fewer captures comes after a fuller one', () => {
    // 22,00 € of dish, 20,00 € printed, a discount of 2,00 € on its own capture.
    const P = capture({ role: 'title', text: 'Cantine Imaginaire' }, dish('Plat du jour', 2200), { role: 'total', text: 'Total', amount: 2000 });
    const R = capture({ role: 'discount', text: 'Remise fidélité', amount: 200 });
    const [pv, rv] = [captureVersionSchema.parse('p'.repeat(22)), captureVersionSchema.parse('r'.repeat(22))];
    const PR = readReceiptOrder([P, R]);
    const fuller = run(reopen(imported(PR, [pv, rv])), { type: 'reopen', reading: PR, captures: [pv, rv] });
    const paid = payersTotal(fuller);
    const fewer = run(fuller, { type: 'reopen', reading: readReceiptOrder([P]), captures: [pv] });
    expect(fewer.receipt?.amount).toBe(fuller.receipt?.amount);
    const withoutR = run(
      { ...fewer, captures: [{ version: pv }, { version: rv }] },
      { type: 'removeCapture', capture: rv, reading: readReceiptOrder([P]), captures: [pv] },
    );
    expect(payersTotal(withoutR)).toBe(paid);
    // The discount taken out by hand, the dish brought down to the amount: the reading of the dish alone says the amount as reopening on it does.
    const first = imported(PR, [pv, rv]);
    const index = first.items.findIndex((item) => item.label === 'Remise fidélité');
    const fitted = retype(apply(first, { type: 'removeItem', index }), 0, { amount: '20,00' });
    const opened = run(reopen(fitted), { type: 'reopen', reading: PR, captures: [pv, rv] });
    const alone = run(opened, { type: 'reopen', reading: readReceiptOrder([P]), captures: [pv] });
    expect(reopened(reopen(fitted), readReceiptOrder([P]), [pv]).receipt?.orderAmount).toBe(2000);
    expect([alone.receipt?.orderAmount, alone.receipt?.amount]).toStrictEqual([2000, '20,00']);
  });

  it('keeps what was paid, every share summing to it and the lines read elsewhere, whichever capture is taken out and whoever the dishes were given to', () => {
    fc.assert(
      fc.property(fc.array(fc.subarray([...four], { minLength: 1 }), { minLength: 5, maxLength: 5 }), fc.constantFrom(va, vb), (given, out) => {
        const dished = given.reduce((state, members, index) => retype(state, index, { members }), imported(readAB, keys));
        const opened = run(saved(dished), { type: 'reopen', reading: readAB, captures: keys });
        const state = run(opened, out === va ? remove(va, [B], [vb]) : remove(vb, [A], [va]));
        const paid = payersTotal(state);
        expect(paid).toBe(payersTotal(opened));
        expect(shares(state)?.reduce((sum, share) => sum + share.amount, 0)).toBe(paid);
        // What stays is what was read on the other capture too, with its members and its amount.
        const stays = opened.items.filter((item) => item.read?.sources.some((source) => source.capture !== out) ?? true);
        expect(state.items.map(({ label, amount, members }) => [label, amount, members])).toStrictEqual(
          stays.map(({ label, amount, members }) => [label, amount, members]),
        );
      }),
    );
  });
});

describe('captureRemovable', () => {
  const read: KeptCapture = { reading: A };
  const offline = (key: string) => (key === 'b' ? { absence: 'passing' as const } : undefined);

  it('lets a capture out once every capture cited has brought its reading, or is lost for good', () => {
    expect(
      captureRemovable(
        ['a', 'b'],
        new Map([
          ['a', read],
          ['b', read],
        ]),
        () => undefined,
      ),
    ).toBe(true);
    // Offline, its reading already on the phone.
    expect(
      captureRemovable(
        ['a', 'b'],
        new Map([
          ['a', read],
          ['b', read],
        ]),
        offline,
      ),
    ).toBe(true);
    expect(
      captureRemovable(
        ['a', 'b'],
        new Map([
          ['a', read],
          ['b', {}],
        ]),
        () => ({ absence: 'lasting' }),
      ),
    ).toBe(true);
  });

  it('holds every capture back while one may still bring its reading', () => {
    // Not loaded yet.
    expect(captureRemovable(['a', 'b'], new Map([['a', read]]), () => undefined)).toBe(false);
    expect(
      captureRemovable(
        ['a', 'b'],
        new Map([
          ['a', read],
          ['b', {}],
        ]),
        offline,
      ),
    ).toBe(false);
  });
});
