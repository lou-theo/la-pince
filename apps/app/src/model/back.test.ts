import { centsSchema, memberIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { backOf, carriedBack, linkedAmount, payHref, payingOf, reimbursementHref, sheetHref } from './back.ts';

const alice = memberIdSchema.parse('m1');

describe('sheetHref', () => {
  it('links a sheet with the screen its arrow leads back to', () => {
    expect(sheetHref(alice, '/moi/groupe')).toBe('/membres/m1?retour=%2Fmoi%2Fgroupe');
    expect(sheetHref(alice, '/soldes')).toBe('/membres/m1?retour=%2Fsoldes');
  });
});

describe('reimbursementHref', () => {
  it('links the page of a reimbursement with the member it opens from, on their side, and its way back', () => {
    expect(reimbursementHref({ back: '/soldes/remboursements' })).toBe('/nouveau-remboursement?retour=%2Fsoldes%2Fremboursements');
    expect(reimbursementHref({ from: alice, back: '/moi' })).toBe('/nouveau-remboursement?de=m1&retour=%2Fmoi');
    expect(reimbursementHref({ to: alice, back: '/soldes' })).toBe('/nouveau-remboursement?a=m1&retour=%2Fsoldes');
  });

  it('carries an amount in whole cents, read back to the same cents', () => {
    const href = reimbursementHref({ amount: centsSchema.parse(1_840), back: '/' });
    expect(href).toBe('/nouveau-remboursement?montant=1840&retour=%2F');
    expect(linkedAmount(new URLSearchParams(href.split('?')[1]).get('montant'))).toBe(1_840);
  });
});

describe('linkedAmount', () => {
  it('reads whole cents above zero, up to the cap of an amount', () => {
    expect(['1', '1840', '9999999999'].map(linkedAmount)).toStrictEqual([1, 1_840, 9_999_999_999]);
  });

  it('gives none for an amount absent, at zero, over the cap or not in whole cents', () => {
    const wrong = [null, '', '0', '000', '-5', '+5', '18.40', '18,40', '1e3', '0x10', ' 5', '5 ', 'abc', 'NaN', '10000000000', '9'.repeat(400)];
    expect(wrong.map(linkedAmount)).toStrictEqual(wrong.map(() => undefined));
  });
});

describe('backOf', () => {
  it('leads a sheet back to the screen it opened from, the balances by default', () => {
    expect(['/soldes', '/soldes/remboursements', '/moi', '/moi/groupe'].map((retour) => backOf('sheet', retour))).toStrictEqual([
      '/soldes',
      '/soldes/remboursements',
      '/moi',
      '/moi/groupe',
    ]);
    expect(backOf('sheet', null)).toBe('/soldes');
  });

  it('leads the reimbursement page back to a sheet with its own way back, nested', () => {
    expect(backOf('reimbursement', '/soldes/remboursements')).toBe('/soldes/remboursements');
    expect(backOf('reimbursement', '/moi')).toBe('/moi');
    expect(backOf('reimbursement', '/')).toBe('/');
    expect(backOf('reimbursement', '/statistiques')).toBe('/statistiques');
    expect(backOf('reimbursement', sheetHref(alice, '/moi/groupe'))).toBe('/membres/m1?retour=%2Fmoi%2Fgroupe');
    // A sheet without its own way back, or with a foreign one, leads back to the balances from there.
    expect(backOf('reimbursement', '/membres/m1')).toBe('/membres/m1?retour=%2Fsoldes');
    expect(backOf('reimbursement', '/membres/m1?retour=%2F%2Fevil.example')).toBe('/membres/m1?retour=%2Fsoldes');
  });

  it('gives the balances for anything outside the group screens, a sheet only from the reimbursement page', () => {
    const hostile = [
      '//evil.example',
      'https://evil.example/soldes',
      '~/lien',
      '/soldes/../lien',
      '/soldes?x=1',
      '/membres/m1/x',
      '/membres/not%20an%20id',
      '/membres/m1#top',
      '',
    ];
    expect(hostile.map((retour) => backOf('reimbursement', retour))).toStrictEqual(hostile.map(() => '/soldes'));
    expect(backOf('sheet', '/membres/m1?retour=%2Fmoi')).toBe('/soldes');
    expect(backOf('sheet', '/')).toBe('/soldes');
    expect(backOf('sheet', '/statistiques')).toBe('/soldes');
  });
});

describe('carriedBack', () => {
  it('reads the screen a change of type passed, as the way back of a reimbursement reads it', () => {
    expect(carriedBack({ carried: {}, retour: '/membres/m1?retour=/soldes' })).toBe('/membres/m1?retour=%2Fsoldes');
    expect(carriedBack({ retour: '/soldes/remboursements' })).toBe('/soldes/remboursements');
    expect(carriedBack({ retour: 'https://example.com' })).toBe('/soldes');
  });

  it('leads to the expenses when nothing was passed', () => {
    for (const state of [null, undefined, 'retour', {}, { retour: 3 }]) {
      expect(carriedBack(state)).toBe('/');
    }
  });
});

describe('payHref', () => {
  it('opens my page on the sheet to pay a creditor, read back from its address', () => {
    const href = payHref(memberIdSchema.parse('gaspard'));
    expect(href).toBe('/moi?rembourser=gaspard');
    expect(payingOf(new URLSearchParams(href.split('?')[1]).get('rembourser'))).toBe('gaspard');
  });

  it('reads no creditor from anything else than an id', () => {
    expect(payingOf(null)).toBeUndefined();
    expect(payingOf('')).toBeUndefined();
    expect(payingOf('a/b')).toBeUndefined();
  });
});
