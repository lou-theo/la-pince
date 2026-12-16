import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { Cents } from './amount.ts';
import { readReceiptCapture, type ReceiptCaptureRead, receiptCaptureReadSchema, type ReceiptRow, splitLinePrice } from './receiptCapture.ts';
import {
  BLACK_EMOJI_INK,
  BLACK_INK,
  deliverooDish,
  EMOJI_INK,
  fixtureCapture,
  type FixtureOptions,
  type FixtureRow,
  GREY_INK,
  uberEatsDish,
} from './receiptFixtures.ts';
import { type OcrInk, type OcrWord, type ReceiptCaptureOcr, receiptCaptureOcrSchema } from './receiptOcr.ts';

const today = { today: '2026-12-06' };
const read = (rows: readonly FixtureRow[], options?: FixtureOptions) => readReceiptCapture(fixtureCapture(rows, options), today);
/** The rows without their boxes, which only place them on the capture. */
const withoutBoxes = (reading: ReceiptCaptureRead) =>
  reading.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'box')));
const cents = (amount: number) => amount as Cents;

// Every name, number and amount below is invented.
const deliverooHeader: FixtureRow[] = [
  { text: '20:41 @ 5G 76 %', size: 0.7 },
  { text: '< Commande n° 4821' },
  { text: 'Le Comptoir Imaginaire' },
  { text: 'Livrée 4 décembre 2026' },
  { text: '@ Aide' },
  { text: 'Votre commande (5 produits)' },
];

describe('readReceiptCapture on Deliveroo', () => {
  it('reads a whole order: what it says of the order, its dishes with their options, its fees and its total', () => {
    const reading = read([
      ...deliverooHeader,
      ...deliverooDish(1, 'Burger maison', '13,90 €', ['Cheddar', 'SAUCE | Barbecue']),
      ...deliverooDish(2, 'Menu poulet croustillant', '27,80 €', ['Frites']),
      ...deliverooDish(1, 'Limonade', '3,50 €'),
      { text: 'Frais de service', price: '2,49 €' },
      { text: 'Frais de livraison Offert' },
      { text: 'Pourboire livreur ou livreuse', price: '0,00 €' },
      { text: 'Total', price: '47,69 €' },
      { text: '# Payé avec bon', price: '20,00 €' },
      { text: '@ Payé avec carte', price: '27,69 €' },
      { text: 'Informations de livraison' },
    ]);
    expect(reading.status).toBe('read');
    expect(reading.platform).toBe('deliveroo');
    expect(withoutBoxes(reading)).toStrictEqual<Omit<ReceiptRow, 'box'>[]>([
      { role: 'orderNumber', text: '4821' },
      { role: 'title', text: 'Le Comptoir Imaginaire' },
      { role: 'date', text: 'Livrée 4 décembre 2026', day: '2026-12-04' },
      { role: 'dish', text: 'Burger maison', quantity: 1, options: ['Cheddar', 'Barbecue'], amount: cents(1390) },
      { role: 'dish', text: 'Menu poulet croustillant', quantity: 2, options: ['Frites'], amount: cents(2780) },
      { role: 'dish', text: 'Limonade', quantity: 1, amount: cents(350) },
      { role: 'fee', text: 'Frais de service', amount: cents(249) },
      { role: 'total', text: 'Total', amount: cents(4769) },
      { role: 'discount', text: 'Payé avec bon', amount: cents(2000), voucher: true },
    ]);
  });

  it('reads a voucher as a discount, « crédit ou bon » too, never another means of payment', () => {
    const paidWith = (text: string) => read([...deliverooDish(1, 'Burger', '9,00 €'), { text: 'Total', price: '9,00 €' }, { text, price: '4,00 €' }]);
    expect(withoutBoxes(paidWith('Payé avec crédit ou bon')).at(-1)).toStrictEqual({
      role: 'discount',
      text: 'Payé avec crédit ou bon',
      amount: cents(400),
      voucher: true,
    });
    for (const payment of ['Payé avec Cartes Bancaires', 'Payé avec carte de crédit', 'Payé avec Bonifia']) {
      expect(paidWith(payment).rows.map((row) => row.role)).toStrictEqual(['dish', 'total']);
    }
  });

  it('places each row on the capture, a dish over its name only', () => {
    const capture = fixtureCapture([{ text: 'Commande n° 4821' }, ...deliverooDish(1, 'Burger maison', '13,90 €', ['Cheddar'])]);
    const [number, dish] = readReceiptCapture(capture, today).rows;
    const [numberLine, dishLine] = capture.page.lines;
    expect(number?.box).toStrictEqual(numberLine?.box);
    expect(dish?.box).toStrictEqual(dishLine?.box);
  });

  it('joins a name that goes on over the next row', () => {
    const reading = read([
      { text: '1 x Burger maison', price: '13,90 €' },
      { text: '(et ses frites)', indent: 2.5, space: 0.3 },
      { text: 'Cheddar', indent: 3, size: 0.75, space: 0.4 },
    ]);
    expect(withoutBoxes(reading)).toStrictEqual([
      { role: 'dish', text: 'Burger maison (et ses frites)', quantity: 1, options: ['Cheddar'], amount: cents(1390) },
    ]);
  });

  it('reads a row of an option’s group and its choice as the choice alone, never as the rest of the name', () => {
    const reading = read([
      { text: '1 x Tacos à composer', price: '9,90 €' },
      { text: 'SAUCE | Curry', indent: 2.5, space: 0.3 },
      { text: 'VIANDE | Kebab', indent: 2.5, space: 0.3 },
    ]);
    expect(withoutBoxes(reading)).toStrictEqual([
      { role: 'dish', text: 'Tacos à composer', quantity: 1, options: ['Curry', 'Kebab'], amount: cents(990) },
    ]);
  });

  it('leaves out of the options Android’s buttons at the bottom of the capture and what is under them', () => {
    const reading = read([
      ...deliverooDish(1, 'Burger', '9,00 €', ['Cheddar']),
      { text: '||| O <', indent: 6, space: 2 },
      { text: 'Bacon', indent: 3, size: 0.75 },
    ]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Burger', quantity: 1, options: ['Cheddar'], amount: cents(900) }]);
  });

  it('keeps a non-zero tip as a fee, and any other priced row under the dishes', () => {
    const reading = read([
      ...deliverooDish(1, 'Burger maison', '13,90 €'),
      { text: 'Pourboire livreur ou livreuse', price: '2,00 €' },
      { text: 'Petite commande', price: '1,00 €' },
    ]);
    expect(withoutBoxes(reading)).toStrictEqual([
      { role: 'dish', text: 'Burger maison', quantity: 1, amount: cents(1390) },
      { role: 'fee', text: 'Pourboire livreur ou livreuse', amount: cents(200) },
      { role: 'fee', text: 'Petite commande', amount: cents(100) },
    ]);
  });

  it('takes the fees as starting at an unpriced fee row', () => {
    const reading = read([
      ...deliverooDish(1, 'Burger maison', '13,90 €'),
      { text: 'Frais de livraison Offert' },
      { text: 'Emballage', price: '0,50 €' },
    ]);
    expect(reading.rows.map((row) => row.role)).toStrictEqual(['dish', 'fee']);
  });

  it('ignores a payment behind an icon read as text, and the status bar the band reads as a price', () => {
    const reading = read([
      { text: '22:31 @ 4G', pageReads: null, bandReads: '7.11', size: 0.7 },
      ...deliverooDish(1, 'Burger', '9,00 €'),
      { text: 'Total', price: '9,00 €' },
      { text: 'C3) Payé avec carte', price: '9,00 €' },
    ]);
    expect(reading.rows.map((row) => row.role)).toStrictEqual(['dish', 'total']);
  });

  it('closes a dish at a total or a payment whose price was not read', () => {
    const reading = read([...deliverooDish(1, 'Burger', '9,00 €'), { text: 'Total' }, { text: 'Cheddar', indent: 3, size: 0.75 }]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Burger', quantity: 1, amount: cents(900) }]);
  });

  it('keeps a dish whose label was not read, for its price, and no option of signs only', () => {
    const reading = read([
      { text: '#', price: '9,00 €' },
      { text: '@ !', indent: 3, size: 0.75 },
    ]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: '', quantity: 1, amount: cents(900) }]);
  });

  it('reads a dish whose name starts with a word of discount or fee as a dish, by its quantity', () => {
    const reading = read([...deliverooDish(1, 'Offre duo burgers', '19,90 €'), ...deliverooDish(1, 'Supplément fromage', '1,00 €')]);
    expect(reading.rows.map((row) => row.role)).toStrictEqual(['dish', 'dish']);
  });

  it('reads an option whose extra stands in the column of the prices as an option, though the band reads it without its plus', () => {
    const reading = read([...deliverooDish(1, 'Burger', '9,00 €'), { text: 'Bacon', price: '+1,00 €', bandReads: '1,00 €', indent: 3, size: 0.75 }]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Burger', quantity: 1, options: ['Bacon'], amount: cents(900) }]);
  });

  it('keeps at most 30 characters of the order number', () => {
    expect(read([{ text: `Commande n° ${'A'.repeat(40)}` }]).rows[0]?.text).toBe('A'.repeat(30));
  });

  it('reads a row under the fees as a fee or a discount, though it opens with a number', () => {
    const reading = read([
      ...deliverooDish(1, 'Burger', '9,00 €'),
      { text: 'Sous-total', price: '9,00 €' },
      { text: '2 Frais de service', price: '1,50 €' },
      { text: '10 % de réduction', price: '-1,00 €' },
      { text: '2 € offerts', price: '- 2,00 €' },
      { text: '1 Service', price: '1,00 €' },
    ]);
    expect(reading.rows.map((row) => row.role)).toStrictEqual(['dish', 'subtotal', 'fee', 'discount', 'discount', 'fee']);
  });

  it('reads a discount above the fees by the minus glued to its price, though it opens with a number', () => {
    const reading = read([
      ...deliverooDish(1, 'Burger', '9,00 €'),
      { text: '10 % de réduction', price: '-1,00 €' },
      { text: '1 Promotion', price: '-3,00 €' },
      { text: 'Frais de service', price: '2,00 €' },
    ]);
    expect(reading.rows.map((row) => row.role)).toStrictEqual(['dish', 'discount', 'discount', 'fee']);
  });

  it('keeps the dishes under a dish read as a fee as dishes', () => {
    const reading = read([{ text: 'Supplément frites', price: '2,00 €' }, ...deliverooDish(1, 'Burger', '9,00 €')]);
    expect(reading.rows.map((row) => row.role)).toStrictEqual(['fee', 'dish']);
  });

  it('reads a dish with a dash before its price as a dish', () => {
    expect(read([{ text: '1 x Burger -', price: '12,90 €' }]).rows.map((row) => [row.role, row.amount])).toStrictEqual([['dish', 1290]]);
  });

  it('counts no savings printed with an amount', () => {
    expect(read([...deliverooDish(1, 'Burger', '9,00 €'), { text: 'Économies avec ton abonnement', price: '2,00 €' }]).rows).toHaveLength(1);
  });

  it('counts a dish whose quantity was not read once', () => {
    const reading = read([{ text: 'Burger maison', price: '13,90 €' }]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Burger maison', quantity: 1, amount: cents(1390) }]);
  });

  it('keeps a free dish out, as it cannot be a separate amount', () => {
    expect(read([...deliverooDish(1, 'Sauce maison', '0,00 €'), ...deliverooDish(1, 'Burger', '9,00 €')]).rows).toHaveLength(1);
  });

  it('keeps the price paid of a dish with a struck-out price', () => {
    const reading = read([{ text: '1 x Pizza reine', price: '12,90 € 9,90 €' }]);
    expect(reading.rows[0]?.amount).toBe(990);
  });

  it('reads the day without its year as the latest such day before the import', () => {
    const reading = readReceiptCapture(fixtureCapture([{ text: 'Livrée le 4 déc. à 20:41' }]), { today: '2027-01-06' });
    expect(reading.rows[0]?.day).toBe('2026-12-04');
  });

  it('reads no title above the date when the row is the number or the status bar', () => {
    expect(read([{ text: 'Commande n° 4821' }, { text: 'Livrée 4 décembre 2026' }]).rows.map((row) => row.role)).toStrictEqual([
      'orderNumber',
      'date',
    ]);
    expect(read([{ text: '20:41 Free 5G' }, { text: 'Livrée 4 décembre 2026' }]).rows.map((row) => row.role)).toStrictEqual(['date']);
    expect(read([{ text: '@ !' }, { text: 'Livrée 4 décembre 2026' }]).rows.map((row) => row.role)).toStrictEqual(['date']);
  });

  it('counts « Hier » from the day the capture was taken, and reads no date without it', () => {
    const rows: FixtureRow[] = [{ text: 'Livrée hier à 20:41' }];
    expect(read(rows, { modifiedAt: '2026-12-04T21:00:00+01:00' }).rows[0]?.day).toBe('2026-12-03');
    expect(read(rows).rows).toStrictEqual([]);
  });

  it('prefers the delivery date to another date of the header, and takes the restaurant above it', () => {
    const reading = read([{ text: 'Commande n° 4821' }, { text: 'Le Bistrot du 8 mai' }, { text: 'Livrée 4 décembre 2026' }]);
    expect(withoutBoxes(reading)).toStrictEqual([
      { role: 'orderNumber', text: '4821' },
      { role: 'title', text: 'Le Bistrot du 8 mai' },
      { role: 'date', text: 'Livrée 4 décembre 2026', day: '2026-12-04' },
    ]);
  });

  it('leaves out of the title and the date what the restaurant’s logo, at their left, is read as', () => {
    // The logo stands before the column where the restaurant and the date start: “008” and “es” end half a word height before it.
    const reading = read([{ text: 'Commande n° 4821' }, { text: '008 Le Comptoir Imaginaire' }, { text: 'es Livrée 4 décembre 2026', indent: 1.5 }]);
    expect(withoutBoxes(reading)).toStrictEqual([
      { role: 'orderNumber', text: '4821' },
      { role: 'title', text: 'Le Comptoir Imaginaire' },
      { role: 'date', text: 'Livrée 4 décembre 2026', day: '2026-12-04' },
    ]);
    expect(read([{ text: '008' }, { text: 'Livrée 4 décembre 2026', indent: 3 }]).rows.map((row) => row.role)).toStrictEqual(['date']);
    // A date that « Livrée » does not open keeps its words, and the restaurant above it.
    expect(withoutBoxes(read([{ text: 'Le Comptoir' }, { text: 'Commandée le 3 déc. Livrée le 4 déc.' }]))).toStrictEqual([
      { role: 'title', text: 'Le Comptoir' },
      { role: 'date', text: 'Commandée le 3 déc. Livrée le 4 déc.', day: '2026-12-03' },
    ]);
  });

  it('takes no title from a row that is itself a date', () => {
    const reading = read([{ text: 'Le Comptoir' }, { text: 'Commandée le 3 déc.' }, { text: 'Livrée le 4 déc.' }]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'date', text: 'Livrée le 4 déc.', day: '2026-12-04' }]);
  });

  it('prefers « Livraison le » to the day of the order, and keeps a restaurant named after a delivery', () => {
    const reading = read([{ text: 'La Livrée gourmande' }, { text: 'Commandée le 3 déc.' }, { text: 'Livraison le 4 déc.' }]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'date', text: 'Livraison le 4 déc.', day: '2026-12-04' }]);
    expect(read([{ text: 'La Livrée gourmande' }, { text: 'Livrée le 4 déc.' }]).rows.map((row) => row.role)).toStrictEqual(['title', 'date']);
  });

  it('takes no title from the heading of Uber Eats’s receipt', () => {
    expect(
      read([{ text: '€ Reçu' }, { text: 'Hier à 20:41' }], { modifiedAt: '2026-12-04T21:00:00+01:00' }).rows.map((row) => row.role),
    ).toStrictEqual(['date']);
  });

  it('recognizes Deliveroo by « Livrée le » and its day', () => {
    expect(read([{ text: 'Livrée le 4 déc. à 20:41' }]).platform).toBe('deliveroo');
  });

  it('reads no date under the dishes', () => {
    expect(read([...deliverooDish(1, 'Burger', '9,00 €'), { text: 'Total', price: '9,00 €' }, { text: 'Livrée 4 décembre 2026' }]).rows).toHaveLength(
      2,
    );
  });
});

describe('readReceiptCapture on Uber Eats', () => {
  it('reads the receipt: the total at the top, options with their extra already in the dish, the subtotal and fees', () => {
    const reading = read([
      { text: '€ Reçu' },
      { text: 'Total', price: '31,40 €' },
      { text: '@ Économies avec ton abonnement et autres' },
      { text: 'promotions appliquées', size: 0.75, space: 0.3 },
      ...uberEatsDish(1, 'Sandwich du chef', '12,40 €', ['Pain au choix', 'Pain complet 0,00 €', 'Frites 1,50 €', 'Bacon (1,00 €)']),
      ...uberEatsDish(1, 'Salade verte', '9,90 €'),
      { text: 'Sous-total', price: '22,30 €' },
      { text: 'Frais de livraison', price: '4,99 €' },
      { text: 'Frais de service', price: '4,11 €' },
    ]);
    expect(reading.platform).toBe('uberEats');
    expect(withoutBoxes(reading)).toStrictEqual([
      { role: 'total', text: 'Total', amount: cents(3140) },
      { role: 'dish', text: 'Sandwich du chef', quantity: 1, options: ['Pain au choix', 'Pain complet', 'Frites', 'Bacon'], amount: cents(1240) },
      { role: 'dish', text: 'Salade verte', quantity: 1, amount: cents(990) },
      { role: 'subtotal', text: 'Sous-total', amount: cents(2230) },
      { role: 'fee', text: 'Frais de livraison', amount: cents(499) },
      { role: 'fee', text: 'Frais de service', amount: cents(411) },
    ]);
  });

  it('keeps the answers to the questions of a dish, set right of the answers that show their price at their left, without the questions', () => {
    const question = (text: string): FixtureRow => ({ text, indent: 3.5, size: 0.75, space: 1 });
    const answer = (text: string, space = 1): FixtureRow => ({ text: `${text} 0,00 €`, indent: 2, size: 0.75, space });
    const reading = read([
      { text: '€ Reçu' },
      ...uberEatsDish(1, 'Tacos à composer', '9,70 €'),
      question('Sauces au choix'),
      answer('Curry'),
      answer('Poivre', 0.4),
      question('Viande 1 au choix'),
      { text: 'Kebab 1,00 €', indent: 2, size: 0.75, space: 1 },
      question('Extras'),
    ]);
    expect(reading.rows[0]?.options).toStrictEqual(['Curry', 'Poivre', 'Kebab']);
  });

  it('joins the lines of the sentence of a dish’s choices, cut at its commas, and keeps the choices of other sentences apart', () => {
    const line = (text: string, space: number): FixtureRow => ({ text, indent: 2, size: 0.75, space });
    const rows = [
      ...uberEatsDish(1, 'Menu burger', '15,50 €'),
      line('Burger simple, Frites de', 0.4),
      line('patates douces (0,60 €), Sauce', 0.4),
      line('barbecue', 0.4),
      line('Cheddar Æ# (1,00 €)', 1.2),
      { text: 'Sous-total', price: '15,50 €' },
    ];
    expect(read([{ text: '€ Reçu' }, ...rows]).rows[0]?.options).toStrictEqual([
      'Burger simple',
      'Frites de patates douces',
      'Sauce barbecue',
      'Cheddar',
    ]);
    // Elsewhere, each line is a choice: Deliveroo shows one a line, as close.
    expect(read(rows).rows[0]?.options).toStrictEqual(['Burger simple', 'Frites de', 'patates douces', 'Sauce', 'barbecue', 'Cheddar']);
  });

  it('joins a sentence before taking out its extras, one cut over two lines included', () => {
    const line = (text: string): FixtureRow => ({ text, indent: 2, size: 0.75, space: 0.4 });
    const reading = read([
      { text: '€ Reçu' },
      ...uberEatsDish(1, 'Menu burger', '15,50 €'),
      line('Burger, Cheddar (1,'),
      line('00 €), Frites'),
      { text: 'Sous-total', price: '15,50 €' },
    ]);
    expect(reading.rows[0]?.options).toStrictEqual(['Burger', 'Cheddar', 'Frites']);
  });

  it('leaves out of the options the bars of the app, the icons above them and what is under them, and the links that fold the options', () => {
    const option = (text: string, space = 1): FixtureRow => ({ text, indent: 2, size: 0.75, space });
    const rows = (bar: FixtureRow[]) => read([...uberEatsDish(1, 'Burger', '9,00 €'), option('Cheddar'), option('Afficher moins'), ...bar]);
    const tabs = rows([option('Bacon'), option('A) Q =', 3), option('Accueil Courses Parcourir Commandes Compte', 0), option('Oignons')]);
    expect(tabs.rows[0]?.options).toStrictEqual(['Cheddar', 'Bacon']);
    expect(rows([option('Bacon'), option('mn Q Rechercher', 3)]).rows[0]?.options).toStrictEqual(['Cheddar', 'Bacon']);
    // Two words of the tabs are a choice; a bar right under the dish leaves no option.
    expect(rows([option('Accueil compte')]).rows[0]?.options).toStrictEqual(['Cheddar', 'Accueil compte']);
    expect(read([...uberEatsDish(1, 'Burger', '9,00 €'), option('Rechercher')]).rows[0]).not.toHaveProperty('options');
  });

  it('reads the order screen whose dishes show no price: its number and total only', () => {
    const reading = read([
      { text: '< Commande n° 7K2QX Aide' },
      { text: '[] Total : 46,30 €' },
      { text: '1 Bol du jour' },
      { text: 'Afficher plus' },
    ]);
    expect(withoutBoxes(reading)).toStrictEqual([
      { role: 'orderNumber', text: '7K2QX' },
      { role: 'total', text: 'Total', amount: cents(4630) },
    ]);
  });
});

describe('readReceiptCapture with two readings', () => {
  it('retains the band of prices when the page misread a price, and keeps the page reading for the total to settle', () => {
    const reading = read([{ text: '1 Burger', price: '18,40 €', pageReads: '840€' }]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Burger', quantity: 1, amount: cents(1840), otherReading: cents(840) }]);
  });

  it('retains the band alone when the page read a malformed price, which leaves the label', () => {
    const reading = read([{ text: '1 Burger', price: '16,25 €', pageReads: '16,250 €' }]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Burger', quantity: 1, amount: cents(1625) }]);
  });

  it('retains the page where the band read nothing, or when the band failed', () => {
    const rows: FixtureRow[] = [{ text: '1 Burger', price: '9,00 €', bandReads: null }];
    expect(read(rows).rows[0]?.amount).toBe(900);
    expect(read([{ text: '1 Burger', price: '9,00 €' }], { band: false }).rows[0]?.amount).toBe(900);
  });

  it('keeps the page where the band read 0, digits lost, rather than drop the dish', () => {
    expect(withoutBoxes(read([{ text: '1 x Burger', price: '10,00 €', bandReads: '0,00' }]))).toStrictEqual([
      { role: 'dish', text: 'Burger', quantity: 1, amount: cents(1000) },
    ]);
  });

  it('reads no price from a band row that meets two rows of the page', () => {
    const capture = fixtureCapture([
      { text: '1 x Burger', price: '9,00 €', bandReads: null },
      { text: '1 x Salade', price: '8,00 €', bandReads: null, space: 0.2 },
    ]);
    const [burger, salade] = capture.page.lines;
    const box = { x0: 900, y0: burger?.box.y0 ?? 0, x1: 1050, y1: salade?.box.y1 ?? 0 };
    const tall = { text: '12,00 €', box, confidence: 90, words: [{ text: '12,00', box, confidence: 90 }] };
    const prices = { area: { x0: 594, y0: 0, x1: capture.width, y1: capture.height }, lines: [tall] };
    expect(readReceiptCapture({ ...capture, prices }, today).rows.map((row) => row.amount)).toStrictEqual([900, 800]);
  });

  it('keeps no other reading of 0', () => {
    expect(read([{ text: '1 Burger', price: '10,00 €', pageReads: '0,00 €' }]).rows[0]).not.toHaveProperty('otherReading');
  });

  it('reads the same capture the same at any size, and whether the page splits label and price', () => {
    const rows: FixtureRow[] = [
      ...deliverooHeader,
      ...deliverooDish(2, 'Menu poulet', '27,80 €', ['Frites']),
      { text: '1 x Burger', price: '13,90 €', pageReads: '390€' },
      // Read by the ink: a choice as large as the name, a black emoji.
      { text: '1 x Wrap Æ#', price: '8,50 €', ink: BLACK_INK, inks: { x: GREY_INK, 'Æ#': BLACK_EMOJI_INK } },
      { text: 'Sauce barbecue', indent: 3, size: 0.9, space: 0.3, ink: GREY_INK },
      { text: 'Frais de service', price: '2,49 €' },
      { text: 'Total', price: '52,69 €' },
    ];
    const expected = withoutBoxes(read(rows));
    expect(expected).toContainEqual({ role: 'dish', text: 'Wrap', quantity: 1, options: ['Sauce barbecue'], amount: cents(850) });
    fc.assert(
      fc.property(fc.double({ min: 0.3, max: 5, noNaN: true }), fc.boolean(), (scale, splitPrice) => {
        expect(withoutBoxes(read(rows, { scale, splitPrice }))).toStrictEqual(expected);
      }),
    );
  });
});

describe('readReceiptCapture with the ink of the words', () => {
  const mapWords = (capture: ReceiptCaptureOcr, change: (word: OcrWord) => OcrWord): ReceiptCaptureOcr => ({
    ...capture,
    page: { ...capture.page, lines: capture.page.lines.map((line) => ({ ...line, words: line.words.map(change) })) },
  });
  /** The capture as read where the app could not read the pixels. */
  const withoutInk = (capture: ReceiptCaptureOcr) => mapWords(capture, ({ text, box, confidence }) => ({ text, box, confidence }));
  const named = (text: string, price: string, quantityInk = GREY_INK): FixtureRow => ({
    text: `1 x ${text}`,
    price,
    ink: BLACK_INK,
    inks: { x: quantityInk, 'Æ#': EMOJI_INK },
  });
  // As large as the name and right under it: only the ink tells the rest of a name from a choice.
  const under = (text: string, ink: OcrInk, inks: Readonly<Record<string, OcrInk>> = {}): FixtureRow => ({
    text,
    indent: 3,
    size: 0.9,
    space: 0.3,
    ink,
    inks,
  });

  it('continues a dish’s name with a row of its ink only, a paler row being a choice', () => {
    const rows = [
      named('Burger maison', '13,90 €'),
      under('(et ses frites)', BLACK_INK),
      under('SAUCE BARBECUE', GREY_INK),
      under('FRITES MAISON', GREY_INK),
      { text: 'Total', price: '13,90 €', ink: BLACK_INK },
    ];
    expect(withoutBoxes(read(rows))).toStrictEqual([
      { role: 'dish', text: 'Burger maison (et ses frites)', quantity: 1, options: ['SAUCE BARBECUE', 'FRITES MAISON'], amount: cents(1390) },
      { role: 'total', text: 'Total', amount: cents(1390) },
    ]);
    // Without ink, the rules of the text alone.
    expect(withoutBoxes(readReceiptCapture(withoutInk(fixtureCapture(rows)), today))[0]).toStrictEqual({
      role: 'dish',
      text: 'Burger maison (et ses frites) SAUCE BARBECUE FRITES MAISON',
      quantity: 1,
      amount: cents(1390),
    });
  });

  it('measures the name without its quantity, grey on Android and black on an iPhone, and against the capture’s own ink', () => {
    const choice = { ...GREY_INK, contrast: 72 };
    for (const quantityInk of [GREY_INK, BLACK_INK]) {
      expect(withoutBoxes(read([named('Burger', '9,00 €', quantityInk), under('Cheddar', choice)]))).toStrictEqual([
        { role: 'dish', text: 'Burger', quantity: 1, options: ['Cheddar'], amount: cents(900) },
      ]);
    }
    // A dim capture: what is near the name's ink goes on with it, what is paler is a choice, whatever grey either is.
    const dim = (contrast: number): OcrInk => ({ ...BLACK_INK, contrast });
    const reading = read([{ text: '1 x Burger', price: '9,00 €', ink: dim(60) }, under('maison', dim(57)), under('Cheddar', dim(45))]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Burger maison', quantity: 1, options: ['Cheddar'], amount: cents(900) }]);
  });

  it('takes the emoji read as text out of a dish’s name, wherever they are, and out of its choices, ending a choice on Uber Eats only', () => {
    const rows = [
      named('Menu Æ# burger Æ#', '15,90 €'),
      under('Jack Ÿÿ', BLACK_INK, { Ÿÿ: BLACK_EMOJI_INK }),
      under('Frites Æ# Sauce', GREY_INK, { 'Æ#': EMOJI_INK }),
      under('Ÿÿ', BLACK_INK, { Ÿÿ: BLACK_EMOJI_INK }),
      under('Æ# Cheddar Æ# (1,00 €)', GREY_INK, { 'Æ#': EMOJI_INK }),
    ];
    expect(withoutBoxes(read(rows))).toStrictEqual([
      { role: 'dish', text: 'Menu burger Jack', quantity: 1, options: ['Frites Sauce', 'Cheddar'], amount: cents(1590) },
    ]);
    // Uber Eats writes an emoji before the comma between two choices, which the reading often loses.
    expect(read([{ text: '€ Reçu', ink: BLACK_INK }, ...rows]).rows[0]?.options).toStrictEqual(['Frites', 'Sauce', 'Cheddar']);
  });

  it('reads a row of emoji only as nothing, neither the rest of the name nor a choice, and a name of emoji only as no name', () => {
    const emoji = (row: FixtureRow) => ({ ...row, inks: { ...row.inks, Ÿÿ: BLACK_EMOJI_INK } });
    const reading = read([
      named('Burger', '9,00 €'),
      emoji(under('Ÿÿ', BLACK_INK)),
      under('maison', BLACK_INK),
      emoji(under('Ÿÿ', GREY_INK)),
      under('Cheddar', GREY_INK),
    ]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Burger maison', quantity: 1, options: ['Cheddar'], amount: cents(900) }]);
    const nameless = read([
      emoji({ text: '1 x Ÿÿ', price: '9,00 €', ink: BLACK_INK, inks: { x: GREY_INK } }),
      { ...under('Wrap', BLACK_INK), indent: 1 },
    ]);
    expect(withoutBoxes(nameless)).toStrictEqual([{ role: 'dish', text: 'Wrap', quantity: 1, amount: cents(900) }]);
  });

  it('measures where a name starts and how dark it is without its emoji', () => {
    const reading = read([named('Æ# Burger', '9,00 €'), under('Æ# maison', BLACK_INK, { 'Æ#': EMOJI_INK }), under('Cheddar', GREY_INK)]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Burger maison', quantity: 1, options: ['Cheddar'], amount: cents(900) }]);
    // Two emoji as pale as the choices would otherwise make the name as pale as them.
    const pale = read([named('Wrap Æ# Æ#', '9,00 €'), under('Cheddar', GREY_INK)]);
    expect(withoutBoxes(pale)).toStrictEqual([{ role: 'dish', text: 'Wrap', quantity: 1, options: ['Cheddar'], amount: cents(900) }]);
  });

  it('keeps the name of a dish as read after its quantity, though an emoji was read as the quantity', () => {
    const reading = read([{ text: '2 4 fromages', price: '18,00 €', ink: BLACK_INK, inks: { '2': EMOJI_INK } }]);
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: '4 fromages', quantity: 2, amount: cents(1800) }]);
  });

  it('keeps what only looks like an emoji: a bar, a narrow or a low sign, a wide word, a word on a coloured background, a word not that full', () => {
    const capture = fixtureCapture([
      { ...named('Menu ! burger', '15,90 €'), inks: { x: GREY_INK, '!': { ...BLACK_INK, fill: 74 } } },
      under('SAUCE | Curry', GREY_INK, { '|': { ...GREY_INK, fill: 100 } }),
      under('Frites Q8 maison', GREY_INK, { Q8: BLACK_EMOJI_INK }),
      under('Burger ABCD', GREY_INK, { ABCD: BLACK_EMOJI_INK }),
      // A word in coloured letters or on a coloured background as the ink measures it, a black word not that full.
      under('Nouveau OK', GREY_INK, { Nouveau: { ...EMOJI_INK, fill: 71 }, OK: { ...BLACK_EMOJI_INK, fill: 50 } }),
    ]);
    // A bullet: square and full, but low in its row.
    const low = (word: OcrWord): OcrWord => (word.text === 'Q8' ? { ...word, box: { ...word.box, x1: word.box.x0 + 5, y1: word.box.y0 + 5 } } : word);
    expect(withoutBoxes(readReceiptCapture(mapWords(capture, low), today))).toStrictEqual([
      {
        role: 'dish',
        text: 'Menu ! burger',
        quantity: 1,
        options: ['Curry', 'Frites Q8 maison', 'Burger ABCD', 'Nouveau OK'],
        amount: cents(1590),
      },
    ]);
  });

  it('takes as Uber Eats’s question a row set right of the answers only when it is darker than them', () => {
    const question = (text: string, ink: OcrInk): FixtureRow => ({ text, indent: 3.5, size: 0.75, space: 1, ink });
    const answer = (text: string, ink?: OcrInk): FixtureRow => ({
      text: `${text} 0,00 €`,
      indent: 2,
      size: 0.75,
      space: 1,
      ...(ink === undefined ? {} : { ink }),
    });
    const rows = (answerInk?: OcrInk) => [
      { text: '€ Reçu', ink: BLACK_INK },
      { text: '1 Tacos à composer', price: '9,70 €', ink: BLACK_INK },
      question('Sauces au choix', BLACK_INK),
      answer('Curry', answerInk),
      question('Supplément fromage', GREY_INK),
      // A question whose ink was not measured: set right of the answers is enough.
      { text: 'Extras', indent: 3.5, size: 0.75, space: 1 },
    ];
    expect(read(rows(GREY_INK)).rows[0]?.options).toStrictEqual(['Curry', 'Supplément fromage']);
    // A coloured price leaves the answer an answer.
    const greenPrice = { ...GREY_INK, chroma: 60 };
    const coloured = rows(GREY_INK).map((row) => (row.text === 'Curry 0,00 €' ? { ...row, inks: { '0,00': greenPrice, '€': greenPrice } } : row));
    expect(read(coloured).rows[0]?.options).toStrictEqual(['Curry', 'Supplément fromage']);
    // Answers without ink: set right of them is enough, as without any ink.
    expect(read(rows()).rows[0]?.options).toStrictEqual(['Curry']);
    expect(readReceiptCapture(withoutInk(fixtureCapture(rows(GREY_INK))), today).rows[0]?.options).toStrictEqual(['Curry']);
  });

  it('changes nothing of the roles, amounts and quantities, nor of the rows other than the dishes', () => {
    const rows: FixtureRow[] = [
      ...deliverooHeader.map((row) => ({ ...row, ink: BLACK_INK })),
      { text: '2 x Burger Æ#', price: '27,80 €', ink: BLACK_INK, inks: { x: GREY_INK, 'Æ#': EMOJI_INK } },
      under('Frites', GREY_INK),
      { text: '1 x Smoky 8h,', price: '12,90 €', pageReads: null, ink: BLACK_INK, inks: { x: GREY_INK, '8h,': EMOJI_INK } },
      // An emoji read as the quantity: the quantity stays as read.
      { text: '2 Wrap', price: '17,00 €', ink: BLACK_INK, inks: { '2': EMOJI_INK } },
      { text: 'Frais de service Æ#', price: '2,49 €', ink: BLACK_INK, inks: { 'Æ#': EMOJI_INK } },
      { text: 'Total', price: '60,19 €', ink: BLACK_INK },
    ];
    const capture = fixtureCapture(rows);
    const notDishes = (reading: ReceiptCaptureRead) =>
      withoutBoxes(reading).map((row) => (row.role === 'dish' ? { ...row, text: undefined, options: undefined } : row));
    const withInk = readReceiptCapture(capture, today);
    expect(notDishes(withInk)).toStrictEqual(notDishes(readReceiptCapture(withoutInk(capture), today)));
    expect(withInk.rows.filter((row) => row.role === 'dish').map((row) => [row.text, row.quantity, row.options])).toStrictEqual([
      ['Burger', 2, ['Frites']],
      ['Smoky', 1, undefined],
      ['Wrap', 2, undefined],
    ]);
  });

  it('reads an order the same whatever the ink of its capture, so that two captures of it merge', () => {
    const order = (name: OcrInk, choice: OcrInk) =>
      read([{ ...named('Burger', '9,00 €'), ink: name }, under('maison', name), under('Cheddar', choice)]);
    expect(withoutBoxes(order(BLACK_INK, GREY_INK))).toStrictEqual(
      withoutBoxes(order({ ...BLACK_INK, contrast: 92 }, { ...GREY_INK, contrast: 70 })),
    );
  });
});

describe('readReceiptCapture on discounts', () => {
  it('reads a discount by the minus of the page alone, though the band dropped it or the engine read it apart, never by a stray minus of the band', () => {
    const reading = read([
      ...deliverooDish(1, 'Burger', '13,90 €'),
      { text: 'Salade', price: '8,00 €', bandReads: '- 8,00 €' },
      { text: 'Avantage fidélité', price: '-3,00 €', bandReads: '3,00 €' },
      { text: 'Geste commercial', price: '- 1,00 €', bandReads: null },
      { text: 'Frais de service', price: '2,00 €' },
    ]);
    expect(reading.rows.map((row) => [row.role, row.amount])).toStrictEqual([
      ['dish', 1390],
      ['dish', 800],
      ['discount', 300],
      ['discount', 100],
      ['fee', 200],
    ]);
  });

  it('reads a discount by its sign or its label, as a positive amount, and ignores savings without an amount', () => {
    const reading = read([
      { text: 'Économies avec ton abonnement' },
      ...deliverooDish(1, 'Burger', '13,90 €'),
      { text: 'Code promo', price: '-5,00 €' },
      { text: 'Réduction', price: '3,00 €' },
      { text: 'Offre', price: '0,00 €' },
    ]);
    expect(withoutBoxes(reading)).toStrictEqual([
      { role: 'dish', text: 'Burger', quantity: 1, amount: cents(1390) },
      { role: 'discount', text: 'Code promo', amount: cents(500) },
      { role: 'discount', text: 'Réduction', amount: cents(300) },
    ]);
  });
});

describe('readReceiptCapture on other captures', () => {
  it('reads a capture of another app by the same rules, without naming a platform', () => {
    const reading = read([{ text: 'Mon panier' }, { text: '2 x Menu du midi', price: '19,80 €' }]);
    expect(reading.platform).toBe('unknown');
    expect(withoutBoxes(reading)).toStrictEqual([{ role: 'dish', text: 'Menu du midi', quantity: 2, amount: cents(1980) }]);
  });

  it('names no platform when signals of both are read', () => {
    expect(read([{ text: 'Votre commande (2 produits)' }, { text: 'Reçu' }]).platform).toBe('unknown');
  });

  it('recognizes nothing on an empty capture, or on the status bar alone', () => {
    expect(read([])).toStrictEqual({ status: 'unrecognized', platform: 'unknown', rows: [] });
    expect(read([{ text: '20:41 @ 5G 76 %' }]).status).toBe('unrecognized');
  });

  it('ignores words without text or without a box', () => {
    const capture = fixtureCapture([{ text: '1 x Burger', price: '9,00 €' }]);
    const [line] = capture.page.lines;
    const empty = { text: ' ', box: { x0: 0, y0: 0, x1: 10, y1: 10 }, confidence: 0 };
    const flat = { text: 'x', box: { x0: 0, y0: 5, x1: 10, y1: 5 }, confidence: 0 };
    const page = { ...capture.page, lines: line === undefined ? [] : [{ ...line, words: [empty, flat, ...line.words] }] };
    expect(readReceiptCapture({ ...capture, page }, today).rows).toHaveLength(1);
  });
});

describe('receiptCaptureReadSchema', () => {
  it('reads back a reading kept as JSON', () => {
    const reading = read([...deliverooHeader, ...deliverooDish(1, 'Burger', '9,00 €', ['Cheddar']), { text: 'Total', price: '9,00 €' }]);
    expect(receiptCaptureReadSchema.parse(JSON.parse(JSON.stringify(reading)))).toStrictEqual(reading);
  });

  it('refuses a reading too long, or with an amount of 0', () => {
    const row = { role: 'dish', box: { x0: 0, y0: 0, x1: 1, y1: 1 }, text: 'Burger', amount: 0 };
    expect(receiptCaptureReadSchema.safeParse({ status: 'read', platform: 'unknown', rows: [row] }).success).toBe(false);
    const long = { ...row, amount: 100, text: 'a'.repeat(101) };
    expect(receiptCaptureReadSchema.safeParse({ status: 'read', platform: 'unknown', rows: [long] }).success).toBe(false);
    const malformed = { ...row, amount: 100, text: 'Burger \ud83c' };
    expect(receiptCaptureReadSchema.safeParse({ status: 'read', platform: 'unknown', rows: [malformed] }).success).toBe(false);
  });
});

describe('receiptCaptureOcrSchema', () => {
  it('accepts what the engine reads, and refuses a capture taken at an instant without the phone’s offset', () => {
    const capture = fixtureCapture([{ text: '1 x Burger', price: '9,00 €' }], { modifiedAt: '2026-12-04T20:41:00+01:00' });
    expect(receiptCaptureOcrSchema.parse(capture)).toStrictEqual(capture);
    expect(receiptCaptureOcrSchema.safeParse({ ...capture, modifiedAt: '2026-12-04' }).success).toBe(false);
    expect(receiptCaptureOcrSchema.safeParse({ ...capture, modifiedAt: '2026-12-04T19:41:00Z' }).success).toBe(false);
  });

  it('refuses a reading too large, a confidence above 100 or a box out of the capture', () => {
    const capture = fixtureCapture([{ text: '1 x Burger', price: '9,00 €' }]);
    const [line] = capture.page.lines;
    const page = (lines: readonly unknown[]) => receiptCaptureOcrSchema.safeParse({ ...capture, page: { ...capture.page, lines } }).success;
    expect(page(Array.from({ length: 501 }, () => line))).toBe(false);
    expect(page([{ ...line, confidence: 101 }])).toBe(false);
    expect(page([{ ...line, box: { x0: -1, y0: 0, x1: 1, y1: 1 } }])).toBe(false);
  });

  it('takes the ink of a word when the app measured it, whole and within 0 to 100, and reads a word without it', () => {
    const capture = fixtureCapture([{ text: '1 x Burger', price: '9,00 €' }]);
    const [line] = capture.page.lines;
    const [word] = line?.words ?? [];
    const page = (ink: unknown) =>
      receiptCaptureOcrSchema.safeParse({ ...capture, page: { ...capture.page, lines: [{ ...line, words: [{ ...word, ink }] }] } }).success;
    expect(page({ contrast: 92, chroma: 0, fill: 21 })).toBe(true);
    expect(page({ contrast: 101, chroma: 0, fill: 21 })).toBe(false);
    expect(page({ contrast: 92.5, chroma: 0, fill: 21 })).toBe(false);
    expect(page({ contrast: 92, fill: 21 })).toBe(false);
    expect(page({ contrast: 92, chroma: 0, fill: 21, colour: 'grey' })).toBe(false);
    expect(page(undefined)).toBe(false);
    expect(receiptCaptureOcrSchema.safeParse(capture).success).toBe(true);
  });
});

describe('splitLinePrice', () => {
  it('splits the price of a row in equal lines, the cents left over going to the first ones', () => {
    expect(splitLinePrice(cents(1000), 3)).toStrictEqual([334, 333, 333]);
    expect(splitLinePrice(cents(2780), 2)).toStrictEqual([1390, 1390]);
    expect(splitLinePrice(cents(1390), 1)).toStrictEqual([1390]);
  });

  it('gives lines that add up to the price, none differing from another by more than a cent', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), fc.integer({ min: 1, max: 99 }), (price, quantity) => {
        const lines = splitLinePrice(cents(price), quantity);
        expect(lines).toHaveLength(quantity);
        expect(lines.reduce((sum, line) => sum + line, 0)).toBe(price);
        expect(Math.max(...lines) - Math.min(...lines)).toBeLessThanOrEqual(1);
      }),
    );
  });
});
