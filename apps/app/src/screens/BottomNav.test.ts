import { describe, expect, it } from 'vitest';

import { chromeOf } from './BottomNav.tsx';

const frame = (path: string) => {
  const { section, nav, screenBar } = chromeOf(path);
  return [section, nav ? 'menu' : 'no menu', screenBar ? 'own bar' : 'group band'];
};

describe('chromeOf', () => {
  it('keeps the menu under its two tabs, the transfers with their own bar, with or without a trailing slash', () => {
    expect(['/', '/soldesx', '/soldes', '/soldes/', '/soldes/remboursements', '/soldes/remboursements/'].map(frame)).toStrictEqual([
      ['operations', 'menu', 'group band'],
      ['operations', 'menu', 'group band'],
      ['balances', 'menu', 'group band'],
      ['balances', 'menu', 'group band'],
      ['balances', 'menu', 'own bar'],
      ['balances', 'menu', 'own bar'],
    ]);
  });

  it('gives my page, a sheet, an operation opened, its history and the forms the whole screen with their own bar', () => {
    expect(
      [
        '/moi',
        '/moi/',
        '/moi/notifications',
        '/moi/groupe',
        '/moi/groupe/emoji',
        '/moi/groupe/emoji/nouveau',
        '/moi/groupe/emoji/e-chef',
        '/moi/groupe/etiquettes',
        '/moi/groupe/etiquettes/t-groceries',
        '/moi/groupe/etiquettes/types/category',
        '/moi/groupe/etiquettes/types/nouveau',
        '/membres/m1',
        '/membres/m1/',
        '/nouvelle-depense',
        '/nouveau-remboursement/',
        '/operations/op-1/modifier',
        '/operations/op-1',
        '/operations/op-1/',
        '/operations/op-1/historique',
        '/operations/op-1/versions/rev-2',
      ].map(frame),
    ).toStrictEqual([
      ['me', 'no menu', 'own bar'],
      ['me', 'no menu', 'own bar'],
      ['members', 'no menu', 'own bar'],
      ['members', 'no menu', 'own bar'],
      ['members', 'no menu', 'own bar'],
      ['form', 'no menu', 'own bar'],
      ['members', 'no menu', 'own bar'],
      ['members', 'no menu', 'own bar'],
      ['members', 'no menu', 'own bar'],
      ['members', 'no menu', 'own bar'],
      ['members', 'no menu', 'own bar'],
      ['sheet', 'no menu', 'own bar'],
      ['sheet', 'no menu', 'own bar'],
      ['form', 'no menu', 'own bar'],
      ['form', 'no menu', 'own bar'],
      ['form', 'no menu', 'own bar'],
      ['operations', 'no menu', 'own bar'],
      ['operations', 'no menu', 'own bar'],
      ['operations', 'no menu', 'own bar'],
      ['operations', 'no menu', 'own bar'],
    ]);
  });

  it('keeps the group band on an unknown path, nothing filling a screen bar', () => {
    expect(['/soldes/xyz', '/soldes/membres/m1', '/membres', '/membres/m1/x', '/moi/x', '/soldes/remboursements//'].map(frame)).toStrictEqual([
      ['balances', 'menu', 'group band'],
      ['balances', 'menu', 'group band'],
      ['operations', 'menu', 'group band'],
      ['operations', 'menu', 'group band'],
      ['operations', 'menu', 'group band'],
      ['balances', 'menu', 'group band'],
    ]);
  });

  it('puts the filters in the band of the list and of the statistics only', () => {
    expect(
      ['/', '/statistiques', '/statistiques/', '/operations/op-1', '/soldes', '/membres', '/moi'].map((path) => chromeOf(path).filters),
    ).toStrictEqual(['list', 'stats', 'stats', undefined, undefined, undefined, undefined]);
  });

  it('marks the statistics under the menu, an unknown path below them keeping the expenses', () => {
    expect(['/statistiques', '/statistiques/', '/statistiques/x'].map(frame)).toStrictEqual([
      ['stats', 'menu', 'group band'],
      ['stats', 'menu', 'group band'],
      ['operations', 'menu', 'group band'],
    ]);
  });
});
