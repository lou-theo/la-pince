import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  bankTransferSchema,
  MAX_PAYMENT_METHODS,
  paymentMethodSchema,
  paymentMethodsSchema,
  paypalSchema,
  phoneForCopy,
  readPaymentMethodsSchema,
  revolutSchema,
} from './paymentMethod.ts';

// An IBAN of France whose IBAN key and RIB key both hold, and the same with a wrong last digit.
const IBAN = 'FR7630006000011234567890189';
const WRONG_KEY_IBAN = 'FR7630006000011234567890180';
const GERMAN_IBAN = 'DE89370400440532013000';

const messagesOf = (result: { error?: { issues: { message: string; path: PropertyKey[] }[] } | undefined }) =>
  result.error?.issues.map(({ message, path }) => [path.join('.'), message]);

describe('paymentMethodSchema', () => {
  it.each([
    ['Wero', { type: 'wero', phone: '06 12 34 56 78' }],
    ['a phone of another country', { type: 'wero', phone: '+32 (0)470.12.34.56' }],
    ['PayPal by name', { type: 'paypal', via: 'paypalMe', name: 'agathe' }],
    ['PayPal by e-mail', { type: 'paypal', via: 'email', email: 'agathe@example.org' }],
    ['PayPal by phone', { type: 'paypal', via: 'phone', phone: '+33612345678' }],
    ['Lydia by phone', { type: 'lydia', via: 'phone', phone: '0612345678' }],
    ['Lydia by e-mail', { type: 'lydia', via: 'email', email: 'agathe@example.org' }],
    ['Lydia by link', { type: 'lydia', via: 'link', url: 'https://lydia.me/agathe' }],
    ['Revolut by Revtag', { type: 'revolut', via: 'revtag', revtag: 'agathe' }],
    ['Revolut by link', { type: 'revolut', via: 'link', url: 'https://revolut.me/agathe' }],
    ['a transfer without BIC', { type: 'bankTransfer', holder: 'Agathe Demo', iban: IBAN }],
    ['a transfer with its BIC', { type: 'bankTransfer', holder: 'Agathe Demo', iban: GERMAN_IBAN, bic: 'COBADEFFXXX' }],
    ['another method', { type: 'other', name: 'Chèque', detail: 'À l’ordre d’Agathe Demo' }],
  ])('accepts %s as stored', (_, method) => {
    expect(paymentMethodSchema.parse(method)).toStrictEqual(method);
  });

  it('keeps a phone as typed, without the spaces at its ends, and gives the form to copy', () => {
    expect(paymentMethodSchema.parse({ type: 'wero', phone: ' 06.12.34.56.78 ' })).toStrictEqual({ type: 'wero', phone: '06.12.34.56.78' });
    expect(phoneForCopy('+33 6 12-34.56 78')).toBe('+33612345678');
    // The trunk 0 in brackets is not dialled after a country code.
    expect(phoneForCopy('+33 (0)6 12 34 56 78')).toBe('+33612345678');
    expect(phoneForCopy('(06) 12 34 56 78')).toBe('0612345678');
  });

  it('stores an IBAN in electronic form and a BIC in capitals, without spaces', () => {
    expect(
      bankTransferSchema.parse({ type: 'bankTransfer', holder: ' Agathe ', iban: ' fr76 3000 6000 0112 3456 7890 189 ', bic: 'agri fr pp' }),
    ).toStrictEqual({ type: 'bankTransfer', holder: 'Agathe', iban: IBAN, bic: 'AGRIFRPP' });
  });

  // The banks of the overseas territories use the IBAN of France with a BIC of their territory.
  it.each(['REUBRERX', 'CEPANCNM', 'SOGEGPGP', 'BPOLPFTP'])('accepts the BIC %s of an overseas territory with an IBAN of France', (bic) => {
    expect(bankTransferSchema.safeParse({ type: 'bankTransfer', holder: 'Agathe', iban: IBAN, bic }).success).toBe(true);
  });

  it.each([
    ['a BIC of another country', GERMAN_IBAN, 'AGRIFRPP'],
    ['a BIC of an overseas territory with an IBAN of Germany', GERMAN_IBAN, 'REUBRERX'],
  ])('refuses %s', (_, iban, bic) => {
    expect(messagesOf(bankTransferSchema.safeParse({ type: 'bankTransfer', holder: 'Agathe', iban, bic }))).toStrictEqual([
      ['bic', 'bic_country_mismatch'],
    ]);
  });

  it('reduces a link pasted in a field that takes a name to that name', () => {
    expect(paypalSchema.parse({ type: 'paypal', via: 'paypalMe', name: 'https://www.paypal.me/agathe/25EUR' })).toMatchObject({ name: 'agathe' });
    expect(paypalSchema.parse({ type: 'paypal', via: 'paypalMe', name: 'paypal.me/agathe' })).toMatchObject({ name: 'agathe' });
    expect(revolutSchema.parse({ type: 'revolut', via: 'revtag', revtag: 'https://revolut.me/agathe' })).toMatchObject({ revtag: 'agathe' });
    expect(revolutSchema.parse({ type: 'revolut', via: 'revtag', revtag: '@agathe' })).toMatchObject({ revtag: 'agathe' });
  });

  it('takes a link typed without its scheme as https, in its standard form', () => {
    expect(revolutSchema.parse({ type: 'revolut', via: 'link', url: 'Revolut.me/agathe' })).toMatchObject({ url: 'https://revolut.me/agathe' });
  });

  it.each([
    ['an IBAN with a wrong key', 'iban', 'invalid_iban', { type: 'bankTransfer', holder: 'Agathe', iban: WRONG_KEY_IBAN }],
    ['an IBAN over 50 characters', 'iban', 'invalid_iban', { type: 'bankTransfer', holder: 'A', iban: 'F'.repeat(51) }],
    ['a malformed BIC', 'bic', 'invalid_bic', { type: 'bankTransfer', holder: 'Agathe', iban: IBAN, bic: 'AGRI1RPP' }],
    ['a transfer without holder', 'holder', 'nothing_visible', { type: 'bankTransfer', holder: ' ​ ', iban: IBAN }],
    ['a phone with letters', 'phone', 'invalid_phone', { type: 'wero', phone: '06 12 AB 56 78' }],
    ['a plus inside a phone', 'phone', 'invalid_phone', { type: 'wero', phone: '06+1234567' }],
    ['a phone of 7 digits', 'phone', 'phone_too_short', { type: 'wero', phone: '+33 12 34 5' }],
    ['a phone of 16 digits', 'phone', 'phone_too_long', { type: 'wero', phone: '1234567890123456' }],
    ['a malformed e-mail', 'email', 'invalid_email', { type: 'lydia', via: 'email', email: 'agathe@' }],
    ['a PayPal.Me name with a space', 'name', 'invalid_paypal_me', { type: 'paypal', via: 'paypalMe', name: 'aga the' }],
    ['a Revtag with a slash', 'revtag', 'invalid_revtag', { type: 'revolut', via: 'revtag', revtag: 'a/b' }],
    ['a link on http', 'url', 'invalid_link', { type: 'revolut', via: 'link', url: 'http://revolut.me/agathe' }],
    ['a link on another host', 'url', 'invalid_link', { type: 'lydia', via: 'link', url: 'https://lydia.me.example.org/agathe' }],
    ['a link to the home page', 'url', 'invalid_link', { type: 'lydia', via: 'link', url: 'https://lydia.me/' }],
    ['a link with credentials', 'url', 'invalid_link', { type: 'revolut', via: 'link', url: 'https://user@revolut.me/agathe' }],
    ['a link on another port', 'url', 'invalid_link', { type: 'lydia', via: 'link', url: 'https://lydia.me:8443/agathe' }],
    ['a link over 200 characters once https is added', 'url', 'invalid_link', { type: 'lydia', via: 'link', url: `lydia.me/${'a'.repeat(191)}` }],
    ['a link over 200 characters once encoded', 'url', 'invalid_link', { type: 'revolut', via: 'link', url: `revolut.me/${'é'.repeat(40)}` }],
    ['a PayPal.Me name over 20 characters', 'name', 'invalid_paypal_me', { type: 'paypal', via: 'paypalMe', name: 'a'.repeat(21) }],
    ['a Revtag over 30 characters', 'revtag', 'invalid_revtag', { type: 'revolut', via: 'revtag', revtag: 'a'.repeat(31) }],
    ['a BIC over 50 characters', 'bic', 'invalid_bic', { type: 'bankTransfer', holder: 'A', iban: IBAN, bic: 'A'.repeat(51) }],
    ['a link that does not parse', 'url', 'invalid_link', { type: 'revolut', via: 'link', url: 'https://revolut.me:99999/agathe' }],
    ['a detail on two lines', 'detail', 'control_character', { type: 'other', name: 'Chèque', detail: 'Agathe\nDemo' }],
  ])('refuses %s, under its field', (_, field, message, method) => {
    expect(messagesOf(paymentMethodSchema.safeParse(method))).toStrictEqual([[field, message]]);
  });

  it.each([
    ['a Wero e-mail', { type: 'wero', email: 'agathe@example.org' }],
    ['an unknown type', { type: 'cash' }],
    ['an unknown way', { type: 'paypal', via: 'iban', iban: IBAN }],
    ['an unknown field', { type: 'wero', phone: '0612345678', note: 'x' }],
    ['a name of another method over 30 characters', { type: 'other', name: 'a'.repeat(31), detail: 'x' }],
  ])('refuses %s', (_, method) => {
    expect(paymentMethodSchema.safeParse(method).success).toBe(false);
  });
});

describe('paymentMethodsSchema', () => {
  const wero = { type: 'wero', phone: '0612345678' };
  const other = { type: 'other', name: 'Chèque', detail: 'Agathe' };

  it('keeps the order of preference, and several other methods', () => {
    const methods = [other, wero, { ...other, name: 'Espèces' }];
    expect(paymentMethodsSchema.parse(methods)).toStrictEqual(methods);
    expect(paymentMethodsSchema.parse([])).toStrictEqual([]);
  });

  it('refuses a type given twice, at the second', () => {
    expect(messagesOf(paymentMethodsSchema.safeParse([wero, other, { ...wero, phone: '0699999999' }]))).toStrictEqual([
      ['2.type', 'duplicate_payment_method'],
    ]);
  });

  it('refuses more than 10 methods', () => {
    const methods = Array.from({ length: MAX_PAYMENT_METHODS + 1 }, () => other);
    expect(messagesOf(paymentMethodsSchema.safeParse(methods))).toStrictEqual([['', 'too_many_payment_methods']]);
    expect(paymentMethodsSchema.safeParse(methods.slice(1)).success).toBe(true);
  });
});

describe('readPaymentMethodsSchema', () => {
  it('reads what the write stored', () => {
    const methods = paymentMethodsSchema.parse([
      { type: 'bankTransfer', holder: 'Agathe', iban: IBAN, bic: 'AGRIFRPP' },
      { type: 'revolut', via: 'link', url: 'revolut.me/agathe' },
    ]);
    expect(readPaymentMethodsSchema.parse(methods)).toStrictEqual(methods);
  });

  // A newer version may add a kind of method or a field, and an IBAN read back is not judged on its key, which needs ibantools.
  it('leaves out alone a method it cannot read, drops an unknown field, and keeps an IBAN with a wrong key', () => {
    const stored = [
      { type: 'cash' },
      { type: 'wero', phone: '0612345678', label: 'perso' },
      { type: 'bankTransfer', holder: 'Agathe', iban: WRONG_KEY_IBAN },
      { type: 'bankTransfer', holder: 'Agathe', iban: 'fr76 3000' },
      { type: 'lydia', via: 'link', url: 'javascript:alert(1)' },
      'wero',
    ];
    expect(readPaymentMethodsSchema.parse(stored)).toStrictEqual([
      { type: 'wero', phone: '0612345678' },
      { type: 'bankTransfer', holder: 'Agathe', iban: WRONG_KEY_IBAN },
    ]);
  });

  // What the write stores, the read must give back as it is: otherwise the server answers 200 and every phone leaves the method out.
  it('reads back every method the write accepts', () => {
    const typed = fc.oneof(
      // Characters out of ASCII too, which the standard form of a link encodes.
      fc.string({ unit: 'binary', maxLength: 210 }).map((path) => ({ type: 'lydia', via: 'link', url: `lydia.me/${path}` })),
      fc.string({ maxLength: 40 }).map((revtag) => ({ type: 'revolut', via: 'revtag', revtag })),
      fc.string({ maxLength: 40 }).map((name) => ({ type: 'paypal', via: 'paypalMe', name: `paypal.me/${name}` })),
      fc.string({ maxLength: 25 }).map((phone) => ({ type: 'wero', phone })),
      fc.string({ maxLength: 60 }).map((email) => ({ type: 'paypal', via: 'email', email: `${email}@example.org` })),
      fc
        .tuple(fc.string({ maxLength: 80 }), fc.string({ maxLength: 210 }))
        .map(([holder, bic]) => ({ type: 'bankTransfer', holder, iban: IBAN, bic })),
      fc.tuple(fc.string({ maxLength: 40 }), fc.string({ maxLength: 210 })).map(([name, detail]) => ({ type: 'other', name, detail })),
    );
    fc.assert(
      fc.property(typed, (method) => {
        const written = paymentMethodsSchema.safeParse([method]).data ?? [];
        expect(readPaymentMethodsSchema.parse(written)).toStrictEqual(written);
      }),
    );
  });

  it('reads a value that is not a list as no method', () => {
    expect(readPaymentMethodsSchema.parse({ type: 'wero' })).toBeUndefined();
    expect(readPaymentMethodsSchema.parse(undefined)).toBeUndefined();
  });
});
