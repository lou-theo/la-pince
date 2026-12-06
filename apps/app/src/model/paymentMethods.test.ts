import { type PaymentMethod, paymentMethodSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import {
  badgesOf,
  canAdd,
  copiedIdentifier,
  draftOf,
  findMethod,
  formatIban,
  isFilled,
  METHOD_TYPES,
  METHOD_VIAS,
  methodFields,
  moveMethod,
  newDraft,
  openLink,
  paypalMeLink,
  readDraft,
  shownIdentifier,
  takenTypes,
} from './paymentMethods.ts';

const method = (value: unknown): PaymentMethod => paymentMethodSchema.parse(value);
// A valid IBAN of France (its key and the RIB key both right), and its BIC.
const IBAN = 'FR7630006000011234567890189';
const wero = method({ type: 'wero', phone: '06 12 34 56 78' });
const paypalMe = method({ type: 'paypal', via: 'paypalMe', name: 'agathe-demo' });
const paypalEmail = method({ type: 'paypal', via: 'email', email: 'agathe@example.org' });
const paypalPhone = method({ type: 'paypal', via: 'phone', phone: '+33 6 12 34 56 78' });
const lydiaPhone = method({ type: 'lydia', via: 'phone', phone: '06 12 34 56 78' });
const lydiaEmail = method({ type: 'lydia', via: 'email', email: 'agathe@example.org' });
const lydiaLink = method({ type: 'lydia', via: 'link', url: 'lydia.me/agathe' });
const revtag = method({ type: 'revolut', via: 'revtag', revtag: '@agathe' });
const revolutLink = method({ type: 'revolut', via: 'link', url: 'https://revolut.me/agathe' });
const transfer = method({ type: 'bankTransfer', holder: 'Agathe Démo', iban: 'fr76 3000 6000 0112 3456 7890 189', bic: 'agrifrpp' });
const transferWithoutBic = method({ type: 'bankTransfer', holder: 'Agathe Démo', iban: IBAN });
const other = method({ type: 'other', name: 'Chèque', detail: 'À l’ordre d’Agathe' });
const every = [wero, paypalMe, paypalEmail, paypalPhone, lydiaPhone, lydiaEmail, lydiaLink, revtag, revolutLink, transfer, transferWithoutBic, other];

describe('the form of a method', () => {
  it('offers the six kinds, each with its identifiers and the fields the core reads', () => {
    expect(METHOD_TYPES).toStrictEqual(['wero', 'paypal', 'lydia', 'revolut', 'bankTransfer', 'other']);
    const fields = METHOD_TYPES.flatMap((type) => METHOD_VIAS[type].map((via) => [type, via, methodFields(type, via)]));
    expect(fields).toStrictEqual([
      ['wero', 'only', ['phone']],
      ['paypal', 'paypalMe', ['name']],
      ['paypal', 'email', ['email']],
      ['paypal', 'phone', ['phone']],
      ['lydia', 'phone', ['phone']],
      ['lydia', 'email', ['email']],
      ['lydia', 'link', ['url']],
      ['revolut', 'revtag', ['revtag']],
      ['revolut', 'link', ['url']],
      ['bankTransfer', 'only', ['holder', 'iban', 'bic']],
      ['other', 'only', ['name', 'detail']],
    ]);
    expect(() => methodFields('paypal', 'only')).toThrow('A method of several identifiers names one.');
    expect(newDraft('lydia')).toStrictEqual({ type: 'lydia', via: 'phone', fields: {} });
    expect(newDraft('wero')).toStrictEqual({ type: 'wero', via: 'only', fields: {} });
  });

  it('reads back every method given into the method itself, the IBAN shown in groups of four', () => {
    for (const given of every) {
      const read = readDraft(draftOf(given));
      expect(read).toStrictEqual({ ok: true, value: given });
    }
    expect(draftOf(transfer).fields).toStrictEqual({ holder: 'Agathe Démo', iban: 'FR76 3000 6000 0112 3456 7890 189', bic: 'AGRIFRPP' });
    expect(draftOf(transferWithoutBic).fields.bic).toBe('');
    expect(formatIban(IBAN)).toBe('FR76 3000 6000 0112 3456 7890 189');
  });

  it('is filled once every field but the BIC holds a text', () => {
    expect(isFilled(newDraft('bankTransfer'))).toBe(false);
    expect(isFilled({ type: 'bankTransfer', via: 'only', fields: { holder: 'Agathe', iban: '  ' } })).toBe(false);
    expect(isFilled({ type: 'bankTransfer', via: 'only', fields: { holder: 'Agathe', iban: 'FR76' } })).toBe(true);
    expect(isFilled({ type: 'paypal', via: 'email', fields: { name: 'agathe' } })).toBe(false);
  });

  it("gives the core's cause of each field refused, the first one only, and leaves out an empty BIC", () => {
    expect(
      readDraft({ type: 'bankTransfer', via: 'only', fields: { holder: 'Agathe', iban: 'FR76 3000 6000 0112 3456 7890 180', bic: 'XX' } }),
    ).toStrictEqual({
      ok: false,
      errors: { iban: 'invalid_iban', bic: 'invalid_bic' },
    });
    expect(readDraft({ type: 'bankTransfer', via: 'only', fields: { holder: 'Agathe', iban: IBAN, bic: 'DEUTDEFF' } })).toStrictEqual({
      ok: false,
      errors: { bic: 'bic_country_mismatch' },
    });
    expect(readDraft({ type: 'bankTransfer', via: 'only', fields: { holder: 'Agathe Démo', iban: IBAN, bic: ' ' } })).toStrictEqual({
      ok: true,
      value: transferWithoutBic,
    });
    expect(readDraft({ type: 'wero', via: 'only', fields: { phone: '06 12' } })).toStrictEqual({ ok: false, errors: { phone: 'phone_too_short' } });
    expect(readDraft({ type: 'wero', via: 'only', fields: { phone: 'abc' } })).toStrictEqual({ ok: false, errors: { phone: 'invalid_phone' } });
    const empty = readDraft(newDraft('other'));
    expect(empty.ok ? [] : Object.keys(empty.errors)).toStrictEqual(['name', 'detail']);
    expect(readDraft({ type: 'lydia', via: 'link', fields: { url: 'https://example.org/agathe' } })).toStrictEqual({
      ok: false,
      errors: { url: 'invalid_link' },
    });
  });
});

describe('the list of methods', () => {
  it('greys the kinds already given, except « Autre », and stops at ten', () => {
    expect([...takenTypes([wero, other, other])]).toStrictEqual(['wero']);
    expect(canAdd(Array.from({ length: 9 }, () => other))).toBe(true);
    expect(canAdd(Array.from({ length: 10 }, () => other))).toBe(false);
  });

  it('moves a method, the others keeping their order, within the bounds of the list', () => {
    expect(moveMethod(['a', 'b', 'c'], 0, 2)).toStrictEqual(['b', 'c', 'a']);
    expect(moveMethod(['a', 'b', 'c'], 2, 0)).toStrictEqual(['c', 'a', 'b']);
    expect(moveMethod(['a', 'b', 'c'], 1, 9)).toStrictEqual(['a', 'c', 'b']);
    expect(moveMethod(['a', 'b', 'c'], 1, -1)).toStrictEqual(['b', 'a', 'c']);
    expect(moveMethod(['a', 'b'], 5, 0)).toStrictEqual(['a', 'b']);
  });

  it('shows three badges at most, then how many more', () => {
    expect(badgesOf([])).toStrictEqual({ shown: [], more: 0 });
    expect(badgesOf([wero, paypalMe, lydiaLink])).toStrictEqual({ shown: [wero, paypalMe, lydiaLink], more: 0 });
    expect(badgesOf([wero, paypalMe, lydiaLink, transfer, other])).toStrictEqual({ shown: [wero, paypalMe, lydiaLink], more: 2 });
  });

  it('finds a method opened earlier by its value, at its place among two alike, or says it is gone', () => {
    expect(findMethod([wero, other, paypalMe, other], other, 3)).toBe(3);
    // Moved by another phone: found where it now is.
    expect(findMethod([paypalMe, wero], wero, 0)).toBe(1);
    expect(findMethod([wero], other, 0)).toBe(-1);
    expect(findMethod([wero], wero, 4)).toBe(0);
  });
});

describe('what the payer reads, copies and opens', () => {
  it('builds the PayPal.Me link of an amount with a decimal point, and refuses an amount that is not whole and positive', () => {
    expect(paypalMeLink('agathe-demo', 9_131)).toBe('https://paypal.me/agathe-demo/91.31EUR');
    expect(paypalMeLink('a.b', 5)).toBe('https://paypal.me/a.b/0.05EUR');
    expect(() => paypalMeLink('agathe', 0)).toThrow(RangeError);
    expect(() => paypalMeLink('agathe', 1.5)).toThrow(RangeError);
  });

  it('opens a link of Lydia or Revolut on a host of their lists only', () => {
    expect(openLink(lydiaLink)).toBe('https://lydia.me/agathe');
    expect(openLink(revolutLink)).toBe('https://revolut.me/agathe');
    expect(openLink(revtag)).toBeUndefined();
    expect(openLink(wero)).toBeUndefined();
    // Read from a server of a newer version, which may accept another host or a link the browser cannot parse.
    expect(openLink({ type: 'lydia', via: 'link', url: 'https://lydia-app.com/agathe' })).toBeUndefined();
    expect(openLink({ type: 'revolut', via: 'link', url: 'https://[revolut.me' })).toBeUndefined();
  });

  it('shows and copies the identifier of each method, a number in its digits', () => {
    expect(every.map((given) => shownIdentifier(given))).toStrictEqual([
      '06 12 34 56 78',
      'paypal.me/agathe-demo',
      'agathe@example.org',
      '+33 6 12 34 56 78',
      '06 12 34 56 78',
      'agathe@example.org',
      'lydia.me/agathe',
      '@agathe',
      'revolut.me/agathe',
      'Agathe Démo',
      'Agathe Démo',
      'À l’ordre d’Agathe',
    ]);
    const copied = every.flatMap((given) => (given.type === 'bankTransfer' ? [] : [copiedIdentifier(given)]));
    expect(copied).toStrictEqual([
      '0612345678',
      'https://paypal.me/agathe-demo',
      'agathe@example.org',
      '+33612345678',
      '0612345678',
      'agathe@example.org',
      'https://lydia.me/agathe',
      '@agathe',
      'https://revolut.me/agathe',
      'À l’ordre d’Agathe',
    ]);
  });
});
