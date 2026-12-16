import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { Cents } from './amount.ts';
import type { ReceiptCaptureRead, ReceiptRow } from './receiptCapture.ts';
import { deliverooDish, fixtureCapture, type FixtureOptions, type FixtureRow, uberEatsDish } from './receiptFixtures.ts';
import type { ReceiptCaptureOcr } from './receiptOcr.ts';
import { readReceipt, readReceiptOrder, totalCheck } from './receiptOrder.ts';
import type { ReceiptOrder, ReceiptReading } from './receiptReading.ts';

const today = { today: '2026-12-06' };
const cents = (amount: number) => amount as Cents;
const capture = (rows: readonly FixtureRow[], options?: FixtureOptions) => fixtureCapture(rows, options);
const read = (...captures: readonly ReceiptCaptureOcr[]) => readReceipt(captures, today);

function orderOf(reading: ReceiptReading): ReceiptOrder {
  if (reading.kind !== 'order') {
    throw new Error(`expected an order, got ${reading.kind}`);
  }
  return reading.order;
}

/** What a dish or a charge amounts to, without where it was read. */
const dishes = (order: ReceiptOrder) =>
  order.dishes.map(({ label, quantity, amounts, options }) => ({ label, quantity, amounts, ...(options === undefined ? {} : { options }) }));
const charges = (list: ReceiptOrder['fees']) => list.map(({ label, amount }) => ({ label, amount }));

// Every name, number and amount below is invented, those of the mock-ups of the import.
const pauletteHeader: FixtureRow[] = [
  { text: '20:43', size: 0.7 },
  { text: '< Commande n° 4821' },
  { text: 'Commande livrée' },
  { text: 'Bon appétit !' },
  { text: 'Chez Paulette Burgers' },
  { text: 'Livrée le 4 déc. à 20:41' },
  { text: 'Votre commande (5 produits)' },
];
const burgers = [...deliverooDish(1, 'Burger classique', '13,90 €', ['Cheddar']), ...deliverooDish(1, 'Burger classique', '13,90 €', ['Bacon'])];
/** The menu, as Deliveroo shows it, its price read as `price` says. */
const menu = (price: Partial<FixtureRow> = {}): FixtureRow[] => [
  { text: '1 x Menu poulet croustillant', price: '15,50 €', ...price },
  { text: 'Sauce barbecue', indent: 3, size: 0.75, space: 0.4 },
];
const wrap = deliverooDish(1, 'Wrap végétarien', '11,90 €');
const fries = deliverooDish(1, 'Frites patates douces', '4,50 €');
const pauletteFooter: FixtureRow[] = [
  { text: 'Sous-total', price: '59,70 €' },
  { text: 'Frais de service', price: '2,49 €' },
  { text: 'Frais de livraison', price: '2,99 €' },
  { text: 'Total', price: '65,18 €' },
  { text: 'Informations de livraison' },
];
const pauletteTop = (price?: Partial<FixtureRow>) => capture([...pauletteHeader, ...burgers, ...menu(price), ...wrap]);
const pauletteBottom = (withFries = true) =>
  capture([{ text: '20:43', size: 0.7 }, { text: '< Commande n° 4821' }, ...wrap, ...(withFries ? fries : []), ...pauletteFooter]);

const pauletteDishes = (menuCents = 1550) => [
  { label: 'Burger classique', quantity: 1, amounts: [cents(1390)], options: ['Cheddar'] },
  { label: 'Burger classique', quantity: 1, amounts: [cents(1390)], options: ['Bacon'] },
  { label: 'Menu poulet croustillant', quantity: 1, amounts: [cents(menuCents)], options: ['Sauce barbecue'] },
  { label: 'Wrap végétarien', quantity: 1, amounts: [cents(1190)] },
  { label: 'Frites patates douces', quantity: 1, amounts: [cents(450)] },
];
const pauletteFees = [
  { label: 'Frais de service', amount: cents(249) },
  { label: 'Frais de livraison', amount: cents(299) },
];

const nouilles = capture([
  { text: '13:12', size: 0.7 },
  { text: '< Commande n° 7315' },
  { text: 'Aide' },
  { text: 'Votre commande' },
  { text: 'Le Comptoir à Nouilles' },
  { text: 'livrée le 2 déc. à 13:05' },
  ...uberEatsDish(1, 'Ramen au miso', '14,50 €', ['Afficher plus']),
  ...uberEatsDish(2, 'Gyoza', '13,00 €', ['Afficher plus']),
  { text: 'Frais de livraison', price: '1,99 €' },
  { text: 'Total :', price: '29,49 €' },
]);

describe('readReceipt on an order cut in two captures', () => {
  it('reads the order once: what it says of itself, its dishes with labels told apart by their option, its fees and its total, checked', () => {
    const order = orderOf(read(pauletteTop(), pauletteBottom()));
    expect(order).toMatchObject({
      platform: 'deliveroo',
      title: 'Chez Paulette Burgers',
      date: '2026-12-04',
      orderNumber: '4821',
      subtotal: cents(5970),
      total: cents(6518),
      amount: cents(6518),
      check: { state: 'checked' },
      discounts: [],
    });
    expect(dishes(order)).toStrictEqual(pauletteDishes());
    expect(charges(order.fees)).toStrictEqual(pauletteFees);
  });

  it('counts once the line both captures show, read on the first one, « Déjà lu » on the second, each row tied to its line', () => {
    const reading = read(pauletteTop(), pauletteBottom());
    const order = orderOf(reading);
    expect(order.dishes[3]?.sources).toStrictEqual([
      { capture: 0, row: 6 },
      { capture: 1, row: 1 },
    ]);
    const [, bottom] = reading.captures;
    expect(bottom?.rows.map(({ role, alreadyRead, line }) => ({ role, alreadyRead, ...(line === undefined ? {} : { line }) }))).toStrictEqual([
      { role: 'orderNumber', alreadyRead: false },
      { role: 'dish', alreadyRead: true, line: { list: 'dishes', index: 3 } },
      { role: 'dish', alreadyRead: false, line: { list: 'dishes', index: 4 } },
      { role: 'subtotal', alreadyRead: false },
      { role: 'fee', alreadyRead: false, line: { list: 'fees', index: 0 } },
      { role: 'fee', alreadyRead: false, line: { list: 'fees', index: 1 } },
      { role: 'total', alreadyRead: false },
    ]);
    expect(reading.captures.map((one) => one.useless)).toStrictEqual([false, false]);
  });

  it('puts the captures back in order when the bottom one is given first, « Déjà lu » following the order of the receipt', () => {
    const reading = read(pauletteBottom(), pauletteTop());
    expect(dishes(orderOf(reading))).toStrictEqual(pauletteDishes());
    expect(reading.captures[0]?.rows.filter((row) => row.alreadyRead).map((row) => row.text)).toStrictEqual(['Wrap végétarien']);
    expect(reading.captures[1]?.rows.some((row) => row.alreadyRead)).toBe(false);
  });

  it('retains the other reading of a misread price when it alone lands on the total', () => {
    const order = orderOf(read(pauletteTop({ bandReads: '21,50 €' }), pauletteBottom()));
    expect(dishes(order)).toStrictEqual(pauletteDishes());
    expect(order.check).toStrictEqual({ state: 'checked' });
  });

  it('shows the excess when both readings misread a price', () => {
    const order = orderOf(read(pauletteTop({ price: '21,50 €' }), pauletteBottom()));
    expect(dishes(order)).toStrictEqual(pauletteDishes(2150));
    expect(order.check).toStrictEqual({ state: 'excess', cents: cents(600) });
  });

  it('shows what is missing when a dish is on no capture', () => {
    const order = orderOf(read(pauletteTop(), pauletteBottom(false)));
    expect(order.dishes.map((dish) => dish.label)).not.toContain('Frites patates douces');
    expect(order.check).toStrictEqual({ state: 'missing', cents: cents(450) });
  });

  it('counts a line first on a capture kept, a useless one given first leaving no row « Déjà lu » on the captures kept', () => {
    const again = capture([...pauletteHeader, ...burgers]);
    const reading = read(again, pauletteTop(), pauletteBottom());
    expect(reading.captures.map((one) => one.useless)).toStrictEqual([true, false, false]);
    expect(reading.captures[1]?.rows.some((row) => row.alreadyRead)).toBe(false);
    expect(orderOf(reading).dishes[0]?.sources).toStrictEqual([
      { capture: 1, row: 3 },
      { capture: 0, row: 3 },
    ]);
  });

  it('marks useless a capture whose every line another capture shows, its rows « Déjà lu »', () => {
    const again = capture([...pauletteHeader, ...burgers, ...menu()]);
    const reading = read(pauletteTop(), pauletteBottom(), again);
    expect(dishes(orderOf(reading))).toStrictEqual(pauletteDishes());
    expect(reading.captures.map((one) => one.useless)).toStrictEqual([false, false, true]);
    expect(reading.captures[2]?.rows.filter((row) => row.role === 'dish').every((row) => row.alreadyRead)).toBe(true);
  });

  it('keeps of two identical captures the first one', () => {
    const reading = read(pauletteTop(), pauletteTop(), pauletteBottom());
    expect(reading.captures.map((one) => one.useless)).toStrictEqual([false, true, false]);
    expect(dishes(orderOf(reading))).toStrictEqual(pauletteDishes());
  });

  it('places a capture showing one of two identical dishes on the lower one, which it adds nothing to', () => {
    const tart = deliverooDish(1, 'Tarte au citron', '5,00 €');
    const reading = read(capture([...tart, ...tart]), capture(tart));
    expect(orderOf(reading).dishes.map((dish) => dish.sources)).toStrictEqual([
      [{ capture: 0, row: 0 }],
      [
        { capture: 0, row: 1 },
        { capture: 1, row: 0 },
      ],
    ]);
    expect(reading.captures.map((one) => one.useless)).toStrictEqual([false, true]);
  });

  it('keeps the longer name of a dish cut at the bottom of a capture', () => {
    const top = capture([...pauletteHeader, ...deliverooDish(1, 'Burger maison', '13,90 €')]);
    const bottom = capture([{ text: '1 x Burger maison', price: '13,90 €' }, { text: '(et ses frites)', indent: 2.5, space: 0.3 }, ...fries]);
    expect(orderOf(read(top, bottom)).dishes.map((dish) => dish.label)).toStrictEqual(['Burger maison (et ses frites)', 'Frites patates douces']);
  });

  it('reads the choices of an Uber Eats dish whose sentence the bottom of a capture cuts on the next capture, in any order', () => {
    const line = (text: string, space = 0.4): FixtureRow => ({ text, indent: 2, size: 0.75, space });
    const reçu = { text: '€ Reçu' };
    const menuBurger = uberEatsDish(1, 'Menu burger', '15,50 €');
    const top = capture([reçu, ...uberEatsDish(1, 'Salade', '9,90 €'), ...menuBurger, line('Burger simple, Frites de', 1)]);
    const bottom = capture([
      reçu,
      ...menuBurger,
      line('Burger simple, Frites de', 1),
      line('patates douces'),
      { text: 'Sous-total', price: '25,40 €' },
    ]);
    const expected = [
      { label: 'Salade', quantity: 1, amounts: [cents(990)] },
      { label: 'Menu burger', quantity: 1, amounts: [cents(1550)], options: ['Burger simple', 'Frites de patates douces'] },
    ];
    expect(dishes(orderOf(read(top, bottom)))).toStrictEqual(expected);
    expect(dishes(orderOf(read(bottom, top)))).toStrictEqual(expected);
    const whole = [...menuBurger, line('Burger simple, Frites de', 1), line('patates douces')];
    // A capture that shows the whole order, the cut one wholly within it.
    const all = capture([reçu, ...uberEatsDish(1, 'Salade', '9,90 €'), ...whole, { text: 'Sous-total', price: '25,40 €' }]);
    expect(dishes(orderOf(read(all, top)))).toStrictEqual(expected);
    // Only the last option of the dish the cut ends on; elsewhere than on Uber Eats, each line is a choice, which a cut takes whole.
    const notLast = capture([reçu, ...menuBurger, line('Burger simple, Frites de', 1), ...uberEatsDish(1, 'Salade', '9,90 €')]);
    expect(orderOf(read(notLast, capture([reçu, ...whole]))).dishes).toHaveLength(3);
    expect(dishes(orderOf(read(capture([...menuBurger, line('Burger simple, Frites de', 1)]), capture(whole))))).toStrictEqual([
      { label: 'Menu burger', quantity: 1, amounts: [cents(1550)], options: ['Burger simple', 'Frites de', 'patates douces'] },
    ]);
  });

  it('reads the answers of an Uber Eats dish whose question the bottom of a capture cuts from them, in any order', () => {
    const reçu = { text: '€ Reçu' };
    const tacos = uberEatsDish(1, 'Tacos', '9,70 €');
    const question = { text: 'Sauces au choix', indent: 3.5, size: 0.75, space: 1 };
    const answer = (text: string): FixtureRow => ({ text: `${text} 0,00 €`, indent: 2, size: 0.75, space: 1 });
    const top = capture([reçu, ...uberEatsDish(1, 'Burger', '12,00 €'), ...tacos, question]);
    const bottom = capture([reçu, ...tacos, question, answer('Curry'), answer('Poivre'), ...uberEatsDish(1, 'Frites', '3,00 €')]);
    const expected = [
      { label: 'Burger', quantity: 1, amounts: [cents(1200)] },
      { label: 'Tacos', quantity: 1, amounts: [cents(970)], options: ['Curry', 'Poivre'] },
      { label: 'Frites', quantity: 1, amounts: [cents(300)] },
    ];
    expect(dishes(orderOf(read(top, bottom)))).toStrictEqual(expected);
    expect(dishes(orderOf(read(bottom, top)))).toStrictEqual(expected);
  });

  it('keeps apart two Uber Eats dishes of the same name and price on two captures that share no line, a cut one included', () => {
    const line = (text: string): FixtureRow => ({ text, indent: 2, size: 0.75, space: 1 });
    const reçu = { text: '€ Reçu' };
    const top = capture([
      reçu,
      { text: 'Total', price: '8,00 €' },
      ...uberEatsDish(1, 'Pizza', '3,00 €'),
      ...uberEatsDish(1, 'Coca', '2,50 €'),
      line('Zero'),
    ]);
    const bottom = capture([reçu, ...uberEatsDish(1, 'Coca', '2,50 €'), line('Normal'), { text: 'Sous-total', price: '8,00 €' }]);
    expect(orderOf(read(top, bottom)).check).toStrictEqual({ state: 'checked' });
    expect(orderOf(read(bottom, top)).check).toStrictEqual({ state: 'checked' });
  });

  it('keeps apart two dishes of the same name and price on two captures whose last choices differ, the one a start of the other', () => {
    const top = capture([...pauletteHeader, ...deliverooDish(1, 'Boisson', '2,50 €', ['Coca'])]);
    const bottom = capture([...deliverooDish(1, 'Boisson', '2,50 €', ['Coca Zero']), { text: 'Total', price: '5,00 €' }]);
    expect(orderOf(read(top, bottom)).check).toStrictEqual({ state: 'checked' });
  });

  it('marks useless a capture of the header alone and one where nothing was read, and still reads what the header says', () => {
    const header = capture(pauletteHeader);
    const nothing = capture([{ text: '20:43', size: 0.7 }]);
    const reading = read(header, nothing, pauletteBottom());
    expect(reading.captures.map((one) => [one.status, one.useless])).toStrictEqual([
      ['read', true],
      ['unrecognized', true],
      ['read', false],
    ]);
    expect(orderOf(reading)).toMatchObject({ title: 'Chez Paulette Burgers', date: '2026-12-04', orderNumber: '4821' });
  });
});

describe('readReceipt on lines seen twice', () => {
  // The wrap's label misread on the second capture: the captures do not join, the wrap is counted twice.
  const top = capture([...pauletteHeader, ...burgers, ...menu(), ...wrap]);
  const misread = [{ text: '1 x Wnap vcgetaricn', price: '11,90 €' }, ...fries];

  it('takes off once a line seen on two captures when the excess is its price', () => {
    const reading = read(top, capture([...misread, ...pauletteFooter]));
    const order = orderOf(reading);
    expect(dishes(order)).toStrictEqual(pauletteDishes());
    expect(order.dishes[3]?.sources).toStrictEqual([
      { capture: 0, row: 6 },
      { capture: 1, row: 0 },
    ]);
    expect(reading.captures[1]?.rows[0]).toMatchObject({ alreadyRead: true, line: { list: 'dishes', index: 3 } });
  });

  it('takes off a line seen twice though its second reading differs', () => {
    const order = orderOf(read(top, capture([{ text: '1 x Wnap vcgetaricn', price: '11,90 €', pageReads: '12,90 €' }, ...fries, ...pauletteFooter])));
    expect(dishes(order)).toStrictEqual(pauletteDishes());
  });

  it('settles on the subtotal when no total was read', () => {
    const order = orderOf(read(top, capture([...misread, { text: 'Sous-total', price: '59,70 €' }])));
    expect(dishes(order)).toStrictEqual(pauletteDishes());
    expect(order.check).toStrictEqual({ state: 'unchecked' });
  });

  it('keeps both without a total nor a subtotal: the captures joined, nothing more', () => {
    const order = orderOf(read(top, capture(misread)));
    expect(order.dishes.map((dish) => dish.amounts)).toHaveLength(6);
    expect(order.check).toStrictEqual({ state: 'unchecked' });
  });
});

describe('readReceipt settling against the total', () => {
  const header: FixtureRow[] = [{ text: 'Le Comptoir Imaginaire' }, { text: 'Livrée 4 décembre 2026' }, { text: 'Votre commande (3 produits)' }];

  it('leaves the order as read when two corrections land on the total', () => {
    const order = orderOf(
      read(
        capture([
          ...header,
          { text: '1 x Pizza reine', price: '15,00 €', pageReads: '10,00 €' },
          { text: '1 x Pizza royale', price: '20,00 €', pageReads: '15,00 €' },
          { text: 'Total', price: '30,00 €' },
        ]),
      ),
    );
    expect(order.dishes.map((dish) => dish.amounts)).toStrictEqual([[cents(1500)], [cents(2000)]]);
    expect(order.check).toStrictEqual({ state: 'excess', cents: cents(500) });
  });

  it('gives up at once on dozens of lines read two ways', () => {
    const rows = Array.from({ length: 40 }, (_, index): FixtureRow => ({ text: `1 x Plat ${String(index)}`, price: '1,00 €', pageReads: '2,00 €' }));
    const order = orderOf(read(capture([...header, ...rows, { text: 'Total', price: '41,00 €' }])));
    expect(order.check).toStrictEqual({ state: 'missing', cents: cents(100) });
  });

  it('tries no correction past 64 combinations', () => {
    // Seven lines read two ways, 128 combinations, of which one only lands: the first line's other reading.
    const rows = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf'].map((name, index): FixtureRow => ({
      text: `1 x ${name}`,
      price: '10,00 €',
      pageReads: `10,${String(2 ** index).padStart(2, '0')} €`,
    }));
    const order = orderOf(read(capture([...header, ...rows, { text: 'Total', price: '70,01 €' }])));
    expect(order.dishes.every((dish) => dish.amounts[0] === cents(1000))).toBe(true);
    expect(order.check).toStrictEqual({ state: 'missing', cents: cents(1) });
  });

  it('corrects the total by its other reading', () => {
    const order = orderOf(
      read(capture([...header, ...deliverooDish(1, 'Pizza reine', '12,00 €'), { text: 'Total', price: '21,00 €', pageReads: '12,00 €' }])),
    );
    expect(order.total).toBe(cents(1200));
    expect(order.check).toStrictEqual({ state: 'checked' });
  });

  it('takes the price of a dish ordered several times as the price of one when that alone lands on the total, outside Deliveroo', () => {
    const order = orderOf(
      read(
        capture([
          { text: 'Reçu' },
          { text: 'Total', price: '23,90 €' },
          ...uberEatsDish(2, 'Gyoza', '6,50 €'),
          ...uberEatsDish(1, 'Ramen', '10,90 €'),
        ]),
      ),
    );
    expect(order).toMatchObject({ platform: 'uberEats', title: 'Uber Eats', check: { state: 'checked' } });
    expect(dishes(order)).toStrictEqual([
      { label: 'Gyoza', quantity: 2, amounts: [cents(650), cents(650)] },
      { label: 'Ramen', quantity: 1, amounts: [cents(1090)] },
    ]);
  });

  it('takes the total off the discounts: the amount of the expense is before them', () => {
    const order = orderOf(
      read(
        capture([
          ...header,
          ...deliverooDish(1, 'Pizza reine', '13,90 €'),
          { text: 'Frais de service', price: '2,49 €' },
          { text: 'Code promo', price: '-5,00 €' },
          { text: 'Total', price: '11,39 €' },
        ]),
      ),
    );
    expect(order).toMatchObject({ total: cents(1139), amount: cents(1639), check: { state: 'checked' } });
    expect(charges(order.discounts)).toStrictEqual([{ label: 'Code promo', amount: cents(500) }]);
  });

  const voucherOrder = (voucher: string, ...before: FixtureRow[]) => [
    ...header,
    ...deliverooDish(1, 'Pizza reine', '13,90 €'),
    { text: 'Frais de service', price: '2,49 €' },
    ...before,
    { text: 'Total', price: before.length === 0 ? '16,39 €' : '11,39 €' },
    { text: 'Payé avec crédit ou bon', price: voucher },
    { text: 'Payé avec carte', price: '5,39 €' },
  ];

  it('takes a voucher as a discount the total is before, beside one it is after', () => {
    const order = orderOf(read(capture(voucherOrder('6,00 €'))));
    expect(order).toMatchObject({ total: cents(1639), amount: cents(1639), check: { state: 'checked' } });
    expect(charges(order.discounts)).toStrictEqual([{ label: 'Payé avec crédit ou bon', amount: cents(600) }]);
    const both = orderOf(read(capture(voucherOrder('6,00 €', { text: 'Code promo', price: '-5,00 €' }))));
    expect(both).toMatchObject({ total: cents(1139), amount: cents(1639), check: { state: 'checked' } });
    expect(both.discounts.map(({ amount }) => amount)).toStrictEqual([cents(500), cents(600)]);
  });

  it('leaves a voucher that pays the whole order a payment', () => {
    const order = orderOf(read(capture(voucherOrder('16,39 €'))));
    expect(order).toMatchObject({ amount: cents(1639), discounts: [], check: { state: 'checked' } });
    const two = orderOf(read(capture([...voucherOrder('6,00 €'), { text: 'Payé avec bon', price: '10,39 €' }])));
    expect(two.discounts).toStrictEqual([]);
  });

  it('counts each of two vouchers on one capture, of the same amount too', () => {
    for (const second of ['4,00 €', '6,00 €']) {
      const order = orderOf(read(capture([...voucherOrder('6,00 €'), { text: 'Payé avec bon', price: second }])));
      expect(order.discounts.map(({ amount }) => amount)).toStrictEqual([cents(600), cents(second === '4,00 €' ? 400 : 600)]);
    }
  });

  it('counts once a voucher read on two captures that share no run of lines', () => {
    const voucher = { text: 'Payé avec bon', price: '6,00 €' };
    const order = orderOf(
      read(
        capture([...header, ...deliverooDish(1, 'Pizza reine', '13,90 €'), { text: 'Total', price: '13,90 €' }, voucher]),
        capture([...deliverooDish(1, 'Pizza relue', '13,90 €'), { text: 'Total', price: '13,90 €' }, voucher]),
      ),
    );
    expect(charges(order.discounts)).toStrictEqual([{ label: 'Payé avec bon', amount: cents(600) }]);
  });

  it('corrects a price misread by the total, whatever the voucher', () => {
    const rows = voucherOrder('6,00 €').map((row): FixtureRow => (row.text.includes('Pizza') ? { ...row, bandReads: '18,90 €' } : row));
    const order = orderOf(read(capture(rows)));
    expect(order.dishes[0]?.amounts).toStrictEqual([cents(1390)]);
    expect(order.check).toStrictEqual({ state: 'checked' });
  });

  it('counts once a total read on two captures that share no line', () => {
    const reading = read(
      capture([{ text: 'Reçu' }, { text: 'Total', price: '24,90 €' }, ...uberEatsDish(1, 'Gyoza', '13,00 €')]),
      capture([...uberEatsDish(1, 'Ramen', '10,90 €'), { text: 'Total', price: '24,90 €' }, { text: 'Frais de service', price: '1,00 €' }]),
    );
    expect(orderOf(reading)).toMatchObject({ total: cents(2490), check: { state: 'checked' } });
    expect(reading.captures[1]?.rows[1]).toMatchObject({ role: 'total', alreadyRead: true });
  });
});

describe('readReceipt on captures that share no line', () => {
  const header = capture([{ text: 'Le Comptoir Imaginaire' }, { text: 'Livrée 4 décembre 2026' }, ...deliverooDish(1, 'Pizza reine', '12,00 €')]);
  const middle = capture(deliverooDish(1, 'Tiramisu', '6,00 €'));
  const footer = capture([...deliverooDish(1, 'Limonade', '3,00 €'), { text: 'Total', price: '21,00 €' }]);

  it('places the header first and the total last, whatever the order they were given in', () => {
    const order = orderOf(read(footer, middle, header));
    expect(order.dishes.map((dish) => dish.label)).toStrictEqual(['Pizza reine', 'Tiramisu', 'Limonade']);
    expect(order.check).toStrictEqual({ state: 'checked' });
  });
});

describe('readReceipt on captures of several orders', () => {
  it('names both orders and reads none of them', () => {
    const reading = read(pauletteTop(), pauletteBottom(), nouilles);
    expect(reading).toMatchObject({
      kind: 'severalOrders',
      orders: [
        { title: 'Chez Paulette Burgers', orderNumber: '4821', total: cents(6518) },
        { title: 'Le Comptoir à Nouilles', orderNumber: '7315', total: cents(2949) },
      ],
    });
    expect(reading.captures.flatMap((one) => one.rows).some((row) => row.alreadyRead)).toBe(false);
  });

  it('tells two orders apart by their platforms, or by two totals no reading of which agrees', () => {
    const uberEats = capture([{ text: 'Reçu' }, ...uberEatsDish(1, 'Gyoza', '13,00 €')]);
    const deliveroo = capture([{ text: 'Livrée 4 décembre 2026' }, ...deliverooDish(1, 'Pizza reine', '12,00 €')]);
    expect(read(uberEats, deliveroo).kind).toBe('severalOrders');
    const total = (amount: string) => capture([...deliverooDish(1, 'Pizza reine', '12,00 €'), { text: 'Total', price: amount }]);
    expect(read(total('12,00 €'), total('19,00 €'))).toMatchObject({
      kind: 'severalOrders',
      orders: [{ total: cents(1200) }, { total: cents(1900) }],
    });
  });

  it('takes order numbers one character apart as the same order, and two characters apart as two, however long', () => {
    const reading = read(capture([{ text: 'Commande n° 4821' }, ...wrap]), capture([{ text: 'Commande n° 4B21' }, ...wrap, ...fries]));
    expect(orderOf(reading).orderNumber).toBe('4821');
    const long = (number: string) => capture([{ text: `Commande n° ${number}` }, ...wrap]);
    expect(read(long('12345678901234567890'), long('12345678901234567812')).kind).toBe('severalOrders');
  });

  it('keeps of the totals of an order those every capture allows, a total none allows making another order', () => {
    const pizza = deliverooDish(1, 'Pizza reine', '10,00 €');
    const both = capture([...pizza, { text: 'Total', price: '10,00 €', pageReads: '20,00 €' }]);
    const total = (amount: string) => capture([{ text: 'Total', price: amount }]);
    expect(read(both, total('10,00 €'), total('20,00 €')).kind).toBe('severalOrders');
    expect(read(total('10,00 €'), both, total('20,00 €')).kind).toBe('severalOrders');
  });
});

describe('readReceipt on a single capture', () => {
  it('reads a dish ordered twice as two lines of the same label', () => {
    const order = orderOf(read(nouilles));
    expect(order).toMatchObject({ title: 'Le Comptoir à Nouilles', date: '2026-12-02', orderNumber: '7315', total: cents(2949) });
    expect(dishes(order)).toStrictEqual([
      { label: 'Ramen au miso', quantity: 1, amounts: [cents(1450)] },
      { label: 'Gyoza', quantity: 2, amounts: [cents(650), cents(650)] },
    ]);
    expect(order.check).toStrictEqual({ state: 'checked' });
  });

  it('gives dishes of the same name their name alone, whatever their options', () => {
    const order = orderOf(
      read(
        capture([
          ...deliverooDish(1, 'Crêpe', '6,00 €', ['Chantilly']),
          ...deliverooDish(1, 'Crêpe', '6,00 €', ['Chantilly']),
          ...deliverooDish(1, 'Crêpe', '6,00 €'),
        ]),
      ),
    );
    expect(order.dishes.map(({ label, options }) => ({ label, options }))).toStrictEqual([
      { label: 'Crêpe', options: ['Chantilly'] },
      { label: 'Crêpe', options: ['Chantilly'] },
      { label: 'Crêpe', options: undefined },
    ]);
  });

  it('lists a choice shown several times once, followed by its number, within 100 characters', () => {
    const long = `${'Sauce '.repeat(16)}Bbq`;
    const order = orderOf(
      read(capture(deliverooDish(1, 'Tacos à composer', '9,90 €', ['SAUCE | Curry', 'VIANDE | Kebab', 'SAUCE | curry', `SAUCE | ${long}`, long]))),
    );
    expect(order.dishes[0]?.options).toStrictEqual(['Curry ×2', 'Kebab', `${'Sauce '.repeat(16).trim()} ×2`]);
  });

  it('gives no title to a Deliveroo order whose restaurant was not read', () => {
    const order = orderOf(read(capture([{ text: 'Votre commande (1 produit)' }, ...deliverooDish(1, 'Pizza reine', '12,00 €')])));
    expect(order.platform).toBe('deliveroo');
    expect(order.title).toBeUndefined();
  });

  it('reads nothing when no capture was recognized, and names no platform without one', () => {
    const reading = read(capture([{ text: '20:43', size: 0.7 }]));
    expect(reading).toStrictEqual({ kind: 'nothing', captures: [{ status: 'unrecognized', platform: 'unknown', rows: [], useless: true }] });
    const order = orderOf(read(capture(deliverooDish(1, 'Pizza reine', '12,00 €'))));
    expect(order).toStrictEqual({
      platform: 'unknown',
      dishes: [{ label: 'Pizza reine', quantity: 1, amounts: [cents(1200)], sources: [{ capture: 0, row: 0 }] }],
      fees: [],
      discounts: [],
      check: { state: 'unchecked' },
    });
  });
});

describe('readReceiptOrder on readings kept with their captures', () => {
  const box = { x0: 0, y0: 0, x1: 1, y1: 1 };
  const kept = (rows: readonly Omit<ReceiptRow, 'box'>[], platform: ReceiptCaptureRead['platform'] = 'unknown'): ReceiptCaptureRead => ({
    status: 'read',
    platform,
    rows: rows.map((row) => ({ ...row, box })),
  });

  it('skips a line kept without its amount', () => {
    const order = orderOf(readReceiptOrder([kept([{ role: 'dish', text: 'Pizza', quantity: 1 }])]));
    expect(order.dishes).toStrictEqual([]);
  });

  it('reads a row priced under a cent a line as one line, its quantity misread', () => {
    const order = orderOf(readReceiptOrder([kept([{ role: 'dish', text: 'Pizza', quantity: 12, amount: cents(5) }])]));
    expect(dishes(order)).toStrictEqual([{ label: 'Pizza', quantity: 1, amounts: [cents(5)] }]);
  });

  it('retains the amount both captures allow, though neither retained it', () => {
    const reading = readReceiptOrder([
      kept([{ role: 'dish', text: 'Pizza', quantity: 1, amount: cents(2150), otherReading: cents(1550) }]),
      kept([{ role: 'dish', text: 'Pizza', quantity: 1, amount: cents(1650), otherReading: cents(1550) }]),
    ]);
    expect(dishes(orderOf(reading))).toStrictEqual([{ label: 'Pizza', quantity: 1, amounts: [cents(1550)] }]);
    // The first one could read the price retained, among its two readings: the second brings nothing.
    expect(reading.captures.map((one) => one.useless)).toStrictEqual([false, true]);
  });

  it('marks useless the second of two identical captures whose price the total settled', () => {
    const rows = [
      { role: 'dish', text: 'Burger', quantity: 1, amount: cents(1250), otherReading: cents(1200) },
      { role: 'total', text: 'Total', amount: cents(1500) },
      { role: 'fee', text: 'Livraison', amount: cents(300) },
    ] as const;
    const reading = readReceiptOrder([kept(rows), kept(rows)]);
    expect(dishes(orderOf(reading))).toStrictEqual([{ label: 'Burger', quantity: 1, amounts: [cents(1200)] }]);
    expect(reading.captures.map((one) => one.useless)).toStrictEqual([false, true]);
  });

  it('marks useless the second of two identical captures showing a dish priced for one item of several, outside Deliveroo', () => {
    const rows = [
      { role: 'dish', text: 'Burger', quantity: 2, amount: cents(600) },
      { role: 'fee', text: 'Livraison', amount: cents(300) },
      { role: 'total', text: 'Total', amount: cents(1500) },
    ] as const;
    const reading = readReceiptOrder([kept(rows, 'uberEats'), kept(rows, 'uberEats')]);
    expect(orderOf(reading).check).toStrictEqual({ state: 'checked' });
    expect(reading.captures.map((one) => one.useless)).toStrictEqual([false, true]);
  });

  it('settles a price on the subtotal though a fee it does not sum was seen on two captures', () => {
    const order = orderOf(
      readReceiptOrder([
        kept([
          { role: 'dish', text: 'Burger', quantity: 1, amount: cents(1250), otherReading: cents(1200) },
          { role: 'dish', text: 'Frites', quantity: 1, amount: cents(300) },
          { role: 'fee', text: 'Livraison', amount: cents(199) },
        ]),
        kept([
          { role: 'fee', text: 'Livraisom', amount: cents(199) },
          { role: 'dish', text: 'Salade', quantity: 1, amount: cents(900) },
          { role: 'subtotal', text: 'Sous-total', amount: cents(2400) },
        ]),
      ]),
    );
    expect(order.dishes[0]?.amounts).toStrictEqual([cents(1200)]);
  });

  it('settles a price though a line the target does not sum was read two ways', () => {
    const dish = (amount: number, otherReading?: number): Omit<ReceiptRow, 'box'> => ({
      role: 'dish',
      text: 'Burger',
      quantity: 1,
      amount: cents(amount),
      ...(otherReading === undefined ? {} : { otherReading: cents(otherReading) }),
    });
    const chips: Omit<ReceiptRow, 'box'> = { role: 'dish', text: 'Frites', quantity: 1, amount: cents(300) };
    const withTotal = readReceiptOrder([
      kept([
        dish(1250, 1200),
        chips,
        { role: 'subtotal', text: 'Sous-total', amount: cents(1500), otherReading: cents(1800) },
        { role: 'total', text: 'Total', amount: cents(1500) },
      ]),
    ]);
    expect(orderOf(withTotal).dishes[0]?.amounts).toStrictEqual([cents(1200)]);
    const withSubtotal = readReceiptOrder([
      kept([
        dish(1250, 1200),
        chips,
        { role: 'fee', text: 'Frais de livraison', amount: cents(199), otherReading: cents(190) },
        { role: 'subtotal', text: 'Sous-total', amount: cents(1500) },
      ]),
    ]);
    expect(orderOf(withSubtotal).dishes[0]?.amounts).toStrictEqual([cents(1200)]);
  });

  it('takes off a dish ordered several times seen twice, outside Deliveroo, though its price may be the price of one', () => {
    const gyoza = (text: string): Omit<ReceiptRow, 'box'> => ({ role: 'dish', text, quantity: 2, amount: cents(1300) });
    const reading = readReceiptOrder([
      { ...kept([gyoza('Gyoza'), { role: 'dish', text: 'Ramen', quantity: 1, amount: cents(900) }]), platform: 'uberEats' },
      kept([gyoza('Gyoxa'), { role: 'total', text: 'Total', amount: cents(2200) }]),
    ]);
    expect(dishes(orderOf(reading))).toStrictEqual([
      { label: 'Gyoza', quantity: 2, amounts: [cents(650), cents(650)] },
      { label: 'Ramen', quantity: 1, amounts: [cents(900)] },
    ]);
  });
});

describe('totalCheck', () => {
  it('compares the lines to pay with the amount before discounts', () => {
    expect(totalCheck(1000, cents(1000))).toStrictEqual({ state: 'checked' });
    expect(totalCheck(1600, cents(1000))).toStrictEqual({ state: 'excess', cents: cents(600) });
    expect(totalCheck(550, cents(1000))).toStrictEqual({ state: 'missing', cents: cents(450) });
    expect(totalCheck(550, undefined)).toStrictEqual({ state: 'unchecked' });
  });
});

describe('readReceipt properties', () => {
  const NAMES = ['Burger maison', 'Salade fraîcheur', 'Pizza reine', 'Tacos poulet', 'Ramen miso', 'Poke saumon', 'Curry vert', 'Wrap falafel'];
  const price = (amount: number) => `${String(Math.floor(amount / 100))},${String(amount % 100).padStart(2, '0')} €`;
  const header: FixtureRow[] = [{ text: 'Le Comptoir Imaginaire' }, { text: 'Livrée 4 décembre 2026' }, { text: 'Votre commande (8 produits)' }];

  const orderArbitrary = fc.record({
    dishes: fc.array(
      fc.record({ quantity: fc.integer({ min: 1, max: 3 }), amount: fc.integer({ min: 100, max: 5000 }), options: fc.integer({ min: 0, max: 2 }) }),
      {
        minLength: 1,
        maxLength: NAMES.length,
      },
    ),
    service: fc.integer({ min: 1, max: 500 }),
    delivery: fc.integer({ min: 1, max: 500 }),
  });
  type Order = typeof orderArbitrary extends fc.Arbitrary<infer T> ? T : never;

  // Uber Eats writes the choices as one sentence over lines, under the header « Reçu », fixed at the top of every capture.
  const reçu: FixtureRow = { text: '€ Reçu' };
  const sentence = (text: string): FixtureRow => ({ text, indent: 2, size: 0.75, space: 0.4 });

  function rowsOf(order: Order, uberEats = false): FixtureRow[] {
    const dishRows = order.dishes.flatMap((dish, index) =>
      uberEats
        ? uberEatsDish(dish.quantity, String(NAMES[index]), price(dish.amount)).concat(
            ['Cheddar, Sauce', 'barbecue, Frites'].slice(0, dish.options).map(sentence),
          )
        : deliverooDish(dish.quantity, String(NAMES[index]), price(dish.amount), ['Cheddar', 'Sauce barbecue'].slice(0, dish.options)),
    );
    const total = order.dishes.reduce((sum, dish) => sum + dish.amount, order.service + order.delivery);
    return [
      ...(uberEats ? [] : header),
      ...dishRows,
      { text: 'Frais de service', price: price(order.service) },
      { text: 'Frais de livraison', price: price(order.delivery) },
      { text: 'Total', price: price(total) },
    ];
  }

  const comparable = (reading: ReceiptReading) => {
    const order = orderOf(reading);
    return { dishes: dishes(order), fees: charges(order.fees), total: order.total, check: order.check };
  };

  it('reads an order cut in overlapping captures, given in any order, as the whole capture, an Uber Eats sentence cut at the bottom of one included', () => {
    fc.assert(
      fc.property(
        orderArbitrary,
        fc.integer({ min: 1, max: 4 }),
        fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 4, maxLength: 4 }),
        fc.array(fc.integer({ min: 1, max: 20 }), { minLength: 4, maxLength: 4 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.boolean(),
        (order, wanted, extras, kept, seed, uberEats) => {
          const rows = rowsOf(order, uberEats);
          const shot = (shown: readonly FixtureRow[]) => capture(uberEats ? [reçu, ...shown] : shown);
          const priced = rows.flatMap((row, index) => (row.price === undefined ? [] : [index]));
          // Cut at priced rows, each capture overlapping the next by that row at least.
          const cuts = priced.filter((_, index) => index % Math.ceil(priced.length / wanted) === 0 && index > 0);
          const starts = [0, ...cuts];
          const pieces = starts.map((start, index) => {
            const next = starts[index + 1];
            const end = next === undefined ? rows.length : Math.min(rows.length, next + 1 + Number(extras[index]));
            // The bottom of a capture can cut a line of an Uber Eats sentence, read as what is left of it.
            const cut = (row: FixtureRow, at: number) =>
              uberEats && at === end - start - 1 && row.price === undefined ? { ...row, text: row.text.slice(0, Number(kept[index])) } : row;
            return shot(rows.slice(start, end).map(cut));
          });
          const shuffled = pieces.map((piece, index) => ({ piece, key: (index * 7919 + seed) % 101 })).sort((left, right) => left.key - right.key);
          expect(comparable(read(...shuffled.map(({ piece }) => piece)))).toStrictEqual(comparable(read(shot(rows))));
        },
      ),
    );
  });

  it('reads the same at any size', () => {
    fc.assert(
      fc.property(orderArbitrary, fc.double({ min: 0.3, max: 5, noNaN: true }), (order, scale) => {
        const rows = rowsOf(order);
        expect(comparable(read(capture(rows, { scale })))).toStrictEqual(comparable(read(capture(rows))));
      }),
    );
  });

  it('checks an order read right, and corrects a price one reading got wrong when the total is visible', () => {
    fc.assert(
      fc.property(orderArbitrary, fc.nat(), fc.integer({ min: 1, max: 99_999 }), (order, which, wrong) => {
        const rows = rowsOf(order);
        const expected = comparable(read(capture(rows)));
        expect(expected.check).toStrictEqual({ state: 'checked' });
        const priced = rows.flatMap((row, index) => (row.price === undefined || row.text === 'Total' ? [] : [index]));
        const target = Number(priced[which % priced.length]);
        const corrupted = rows.map((row, index) => (index === target && row.price !== price(wrong) ? { ...row, bandReads: price(wrong) } : row));
        expect(comparable(read(capture(corrupted)))).toStrictEqual(expected);
      }),
    );
  });
});
