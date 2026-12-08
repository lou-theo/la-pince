import { describe, expect, it } from 'vitest';

import { choicesOf, cleanText, cutText, hasGroupBar, optionText, readDate, readQuantity, readRowPrice, readTrailingPrice } from './receiptText.ts';

describe('readTrailingPrice', () => {
  it.each([
    ['Burger maison 13,90 €', 1390, 'Burger maison'],
    ['Burger maison 13.90€', 1390, 'Burger maison'],
    ['Frais de service 2,49 E', 249, 'Frais de service'],
    ['Menu 1290 €', 1290, 'Menu'],
    ['Menu 1650€', 1650, 'Menu'],
    ['Menu 12 90 €', 1290, 'Menu'],
    ['Total:46,30€', 4630, 'Total'],
    ['12,90', 1290, ''],
    ['Total 128,45 €  ', 12845, 'Total'],
  ])('reads %s', (text, cents, rest) => {
    expect(readTrailingPrice(text)).toStrictEqual({ price: { cents, negative: false, apart: false }, rest });
  });

  it.each([['Code promo -5,00 €'], ['Code promo - 5,00 €'], ['Code promo \u20145,00 €']])('reads the minus sign before the price of %s', (text) => {
    expect(readTrailingPrice(text)).toStrictEqual({ price: { cents: 500, negative: true, apart: text.includes('- ') }, rest: 'Code promo' });
  });

  it.each([
    ['a price with three decimals', 'Menu 16,250 €'],
    ['the end of a price cut by a space', 'Menu 16, 250 €'],
    ['digits glued to a letter', 'Frais S5,99 €'],
    ['digits without a euro sign', 'Commande n° 4821'],
    ['a price between brackets', 'Bacon (1,00 €)'],
    ['a price followed by text', '12,90 € offert'],
    ['a time', '09:15'],
  ])('refuses %s rather than guessing', (_, text) => {
    expect(readTrailingPrice(text)).toBeUndefined();
  });
});

describe('readRowPrice', () => {
  it('keeps the smaller of two prices, the one paid after a struck-out price', () => {
    expect(readRowPrice('1 Pizza reine 12,90 € 9,90 €')).toStrictEqual({
      price: { cents: 990, negative: false, apart: false },
      rest: '1 Pizza reine',
    });
    expect(readRowPrice('1 Pizza reine 9,90 € 12,90 €')).toStrictEqual({
      price: { cents: 990, negative: false, apart: false },
      rest: '1 Pizza reine',
    });
  });

  it('keeps the last price when the two differ in sign', () => {
    expect(readRowPrice('Promo 5,00 € -5,00 €')).toStrictEqual({ price: { cents: 500, negative: true, apart: false }, rest: 'Promo 5,00 €' });
  });

  it('reads nothing on a row without a price', () => {
    expect(readRowPrice('Pain au choix')).toBeUndefined();
  });
});

describe('readQuantity', () => {
  it.each([
    ['2 x Menu', 2, 'Menu'],
    ['2x Menu', 2, 'Menu'],
    ['3 × Bière', 3, 'Bière'],
    ['1 Sandwich', 1, 'Sandwich'],
    ['1 Xavier burger', 1, 'Xavier burger'],
  ])('reads %s', (text, quantity, rest) => {
    expect(readQuantity(text)).toStrictEqual({ quantity, rest });
  });

  it.each([['Burger maison'], ['0 x Menu'], ['2xMenu'], ['123 Menu']])('reads no quantity in %s', (text) => {
    expect(readQuantity(text)).toBeUndefined();
  });
});

describe('cleanText', () => {
  it('drops the signs an icon or a bullet leaves at the ends, and bars inside', () => {
    expect(cleanText('@ Burger   maison !')).toBe('Burger maison');
    expect(cleanText('SAUCE | Barbecue')).toBe('SAUCE Barbecue');
    expect(cleanText('• Fish & Chips')).toBe('Fish & Chips');
    expect(cleanText(' € ')).toBe('');
  });
});

describe('optionText', () => {
  it('drops the prices an option shows', () => {
    expect(optionText('Frites 1,50 €')).toBe('Frites');
    expect(optionText('Bacon (1,00 €), Oignons (0,50 €)')).toBe('Bacon, Oignons');
    expect(optionText('Cheddar')).toBe('Cheddar');
  });

  it('keeps the choice of a row that shows its group, not a bar inside a word', () => {
    expect(optionText('SAUCE | Barbecue')).toBe('Barbecue');
    expect(optionText('VIANDE | Cordon bleu (1,00 €)')).toBe('Cordon bleu');
    expect(optionText('Fish|Chips')).toBe('Fish|Chips');
    expect([hasGroupBar('SAUCE | Barbecue'), hasGroupBar('| Barbecue'), hasGroupBar('Fish|Chips')]).toStrictEqual([true, true, false]);
  });
});

describe('choicesOf', () => {
  it('cuts the text at its commas, without the emoji read as text at the ends of each choice', () => {
    expect(choicesOf('Cheesy Burger Æ#, Frites de Patates Douces à)')).toStrictEqual(['Cheesy Burger', 'Frites de Patates Douces']);
    expect(choicesOf('Q. Sauce, , @')).toStrictEqual(['Sauce']);
    expect(choicesOf('Æ#')).toStrictEqual([]);
  });

  it('keeps a number with a decimal comma in one choice', () => {
    expect(choicesOf('Coca-Cola 0,33 L, Glaçons,Citron')).toStrictEqual(['Coca-Cola 0,33 L', 'Glaçons', 'Citron']);
  });

  it('keeps a letter alone, a short word with a sign a menu writes, and a sign inside a choice', () => {
    expect(choicesOf('Sauce Q, Tenders x4, Pommes 2-3, Mayo l’, Fish & Chips, Bière 0%, Frites +1, Table n°')).toStrictEqual([
      'Sauce Q',
      'Tenders x4',
      'Pommes 2-3',
      'Mayo l’',
      'Fish & Chips',
      'Bière 0%',
      'Frites +1',
      'Table n°',
    ]);
  });
});

describe('cutText', () => {
  it('cuts at the end of a word, without an ellipsis', () => {
    expect(cutText('Burger maison', 100)).toBe('Burger maison');
    expect(cutText('Burger maison géant', 15)).toBe('Burger maison');
    expect(cutText('Burgermaisongéant', 6)).toBe('Burger');
    expect(cutText('Menus🍔', 6)).toBe('Menus');
  });
});

describe('readDate', () => {
  it('reads a day with its year', () => {
    expect(readDate('Livrée 4 décembre 2026', '2027-03-01', undefined)).toBe('2026-12-04');
    expect(readDate('Livrée le 1er déc. 2026 à 20:41', '2027-03-01', undefined)).toBe('2026-12-01');
  });

  it('places a day without its year on the latest such day not after today', () => {
    expect(readDate('Livrée le 4 déc. à 20:41', '2026-12-10', undefined)).toBe('2026-12-04');
    expect(readDate('Livrée le 4 déc. à 20:41', '2027-01-06', undefined)).toBe('2026-12-04');
    expect(readDate('Livrée le 4 déc. à 20:41', '2026-12-04', undefined)).toBe('2026-12-04');
  });

  it('skips a number followed by a word that is no month', () => {
    expect(readDate('Commande de 2 articles, 4 juil.', '2026-12-10', undefined)).toBe('2026-07-04');
  });

  it('counts « Hier » and « Aujourd’hui » from the day the capture was taken', () => {
    expect(readDate('Hier à 20:41', '2026-12-10', '2026-03-01T09:00:00+01:00')).toBe('2026-02-28');
    expect(readDate("Aujourd'hui à 20:41", '2026-12-10', '2026-12-04T21:00:00+01:00')).toBe('2026-12-04');
    expect(readDate('Aujourd’hui', '2026-12-10', '2026-12-04T21:00:00+01:00')).toBe('2026-12-04');
  });

  it('reads no day relative to an unknown day, nor a day that does not exist', () => {
    expect(readDate('Hier à 20:41', '2026-12-10', undefined)).toBeUndefined();
    expect(readDate('Hier à 20:41', '2026-12-10', 'hier')).toBeUndefined();
    expect(readDate('Livrée 31 févr. 2026', '2026-12-10', undefined)).toBeUndefined();
    expect(readDate('Livrée 4 déc.', 'demain', undefined)).toBeUndefined();
    expect(readDate('Votre commande (5 produits)', '2026-12-10', undefined)).toBeUndefined();
  });

  it('reads a 29 February without its year on the last leap year', () => {
    expect(readDate('Livrée 29 févr.', '2029-03-01', undefined)).toBe('2028-02-29');
    expect(readDate('Livrée 29 févr.', '2026-12-10', undefined)).toBe('2024-02-29');
    expect(readDate('Livrée 29 févr.', '2101-03-01', undefined)).toBe('2096-02-29');
  });

  it('places a day without its year before the day the capture was taken, when it was taken before the import', () => {
    expect(readDate('Livrée le 4 déc.', '2026-12-06', '2025-12-05T10:00:00+01:00')).toBe('2025-12-04');
    expect(readDate('Livrée le 4 déc.', '2026-12-06', '2027-01-01T10:00:00+01:00')).toBe('2026-12-04');
    expect(readDate('Livrée le 4 déc.', 'demain', '2025-12-05T10:00:00+01:00')).toBe('2025-12-04');
  });
});
