import { groupResponseSchema } from '@la-pince/core';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { setArchived } from '../storage/phoneGroups.ts';
import { change } from '../testing/fake-server.ts';
import { openAsBruno, refundedChalet, testGroup } from '../testing/group.ts';
import glyph from './EmojiGlyph.module.css';

const token = 'demo-token-of-the-operation-list-tests-01';

/** The line of my balance over the list, its name and its text, spaces made plain. */
const balanceLine = () => {
  const line = screen.getByRole('link', { name: /voir les soldes$/ });
  return { name: line.getAttribute('aria-label')?.replace(/\s/g, ' '), text: line.textContent.replace(/\s/g, ' ') };
};

describe('balance over the list', () => {
  it('says what I owe the group, and leads to the balances', async () => {
    // Bruno owes 20,00 € of Alice's shopping.
    const { user, location } = await openAsBruno(token, '/');
    expect(balanceLine()).toStrictEqual({ name: 'Je dois 20,00 €, voir les soldes', text: 'Je dois 20,00 €Soldes' });
    await user.click(screen.getByRole('link', { name: /voir les soldes$/ }));
    expect(location.history.at(-1)).toBe(`/g/${token}/soldes`);
  });

  it('says how much I am ahead, from the cent', async () => {
    await openAsBruno(token, '/', { more: [change({ id: 'op-train', date: '2026-11-06', title: 'Train', payer: 'm2', lines: [['m1', 2_001]] })] });
    expect(balanceLine().name).toBe('On me doit 0,01 €, voir les soldes');
  });

  it('says I am settled with everyone at zero', async () => {
    await openAsBruno(token, '/', { more: [change({ id: 'op-train', date: '2026-11-06', title: 'Train', payer: 'm2', lines: [['m1', 2_000]] })] });
    expect(balanceLine()).toStrictEqual({
      name: 'Je suis à jour, voir les soldes',
      text: 'Je suis à jourSoldes',
    });
  });
});

describe('group archived on this phone', () => {
  it('says it under my balance, and over a filtered list, until « Désarchiver »', async () => {
    const { user } = await openAsBruno(token, '/');
    expect(screen.queryByText('Ce groupe est archivé')).toBeNull();
    act(() => {
      setArchived(token, true);
    });
    const archived = screen.getByText('Ce groupe est archivé');
    const balance = screen.getByRole('link', { name: /voir les soldes$/ });
    expect(balance.nextElementSibling?.contains(archived)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    expect(screen.queryByRole('link', { name: /voir les soldes$/ })).toBeNull();
    expect(screen.getAllByText('Ce groupe est archivé')).toHaveLength(1);
    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    expect(screen.getAllByText('Ce groupe est archivé')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Désarchiver' }));
    expect(screen.queryByText('Ce groupe est archivé')).toBeNull();
  });
});

describe('my part on a line', () => {
  it('says what an expense owes me when a discount outweighs my share, and the amount paid', async () => {
    // 30,00 € for the three paid by Alice, a promo code of 15,00 € for me alone: 15,00 € paid, my share -5,00 €.
    const entry = {
      version: 2,
      kind: 'expense',
      payer: 'm1',
      total: 3_000,
      lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 })),
      items: [{ label: 'Code promo', amount: -1_500, members: ['m2'] }],
    };
    await openAsBruno(token, '/', { more: [change({ id: 'op-promo', date: '2026-11-07', title: 'Pizzas', entry })] });
    const line = screen.getByRole('link', { name: /^Pizzas / });
    expect(line.textContent.replace(/\s/g, ' ')).toBe('PizzasAAlice a payé 15,00 €On me doit+5,00 €');
  });
});

describe('sign of my part', () => {
  it('goes to what I advanced, never to a reimbursement nor to my own share', async () => {
    const more = [
      change({ id: 'op-toll', date: '2026-11-06', title: 'Péage', payer: 'm2', lines: [['m3', 700]] }),
      change({ id: 'op-own', date: '2026-11-06', title: 'Livre', payer: 'm2', lines: [['m2', 900]] }),
      change({ id: 'op-sent', date: '2026-11-06', title: 'Rendu', payer: 'm2', lines: [['m1', 500]], kind: 'reimbursement' }),
      change({ id: 'op-received', date: '2026-11-06', title: 'Virement', payer: 'm3', lines: [['m2', 300]], kind: 'reimbursement' }),
    ];
    await openAsBruno(token, '/', { more });
    const end = (title: string) => screen.getByRole('link', { name: new RegExp(`^${title} `) }).lastElementChild?.textContent.replace(/\s/g, ' ');
    expect(['Courses', 'Péage', 'Livre', 'Rendu', 'Virement'].map(end)).toStrictEqual([
      'Je dois−20,00 €',
      "J'ai avancé+7,00 €",
      'Ma part9,00 €',
      'Versé5,00 €',
      'Reçu3,00 €',
    ]);
  });
});

describe('an income on a line', () => {
  it('says who received it and my share due, or beyond my share what I owe when I received it, alone or with others', async () => {
    const { chalet, refund } = refundedChalet();
    const thirds = ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 }));
    const shared = (coPayers: readonly string[], payer: string) => ({
      version: 2,
      kind: 'income',
      payer,
      coPayers: coPayers.map((member) => ({ member, amount: 1_000 })),
      total: 3_000,
      lines: thirds,
    });
    const more = [
      chalet,
      refund,
      change({
        id: 'op-mine',
        date: '2026-12-02',
        title: 'Caution',
        kind: 'income',
        payer: 'm2',
        lines: [
          ['m1', 1_000],
          ['m2', 500],
        ],
      }),
      change({ id: 'op-others', date: '2026-12-02', title: 'Consigne', kind: 'income', payer: 'm1', lines: [['m3', 200]] }),
      change({ id: 'op-two', date: '2026-12-02', title: 'Vente', entry: shared(['m3'], 'm1') }),
      change({ id: 'op-us', date: '2026-12-02', title: 'Loto', entry: shared(['m2'], 'm1') }),
    ];
    await openAsBruno(token, '/', { more, withoutShopping: true });
    const line = (title: string) => screen.getByRole('link', { name: new RegExp(`^${title} `) }).textContent.replace(/\s/g, ' ');
    expect(line('Geste commercial')).toBe('💰Geste commercialAAlice a reçu 30,00 €On me doit+10,00 €');
    expect(line('Caution')).toBe("💰CautionBJ'ai reçu 15,00 €Je dois−10,00 €");
    expect(line('Consigne')).toBe('💰ConsigneAAlice a reçu 2,00 €Pas concerné');
    expect(line('Vente')).toMatch(/Alice et Chloé ont reçu 30,00 €On me doit\+10,00 €$/);
    expect(line('Loto')).toMatch(/Alice et moi avons reçu 30,00 €/);
    // -30,00 of the chalet, +10,00 and -10,00, +10,00, then 10,00 received for a share of 10,00.
    expect(balanceLine().name).toBe('Je dois 20,00 €, voir les soldes');
  });
});

describe('emoji of the lines', () => {
  const image = 'AAAAAAAAAAAAAAAAAAAAAA';
  const more = [
    change({ id: 'op-pizza', date: '2026-11-06', title: 'Pizzas', payer: 'm2', emoji: '🍕' }),
    change({ id: 'op-head', date: '2026-11-06', title: 'Apéro chez Basile', payer: 'm2', emoji: { group: 'e1' } }),
    change({ id: 'op-bar', date: '2026-11-06', title: 'Vieux bar', payer: 'm2', emoji: { group: 'e2' } }),
    change({ id: 'op-gone', date: '2026-11-06', title: 'Oublié', payer: 'm2', emoji: { group: 'e3' } }),
    change({ id: 'op-back', date: '2026-11-07', title: 'Rendu', payer: 'm2', lines: [['m1', 500]], kind: 'reimbursement', emoji: '🍕' }),
  ];
  const groupOf = (icon?: unknown) =>
    groupResponseSchema.parse({
      ...testGroup,
      ...(icon === undefined ? {} : { icon }),
      emoji: [
        { id: 'e1', name: 'Tête de Basile', keywords: [], image },
        { id: 'e2', name: 'Vieux bar', keywords: [], deleted: true, replacement: '🍺' },
        { id: 'e3', name: 'Oublié', keywords: [], deleted: true },
        { id: 'e4', name: 'Maison', keywords: [], image: 'BBBBBBBBBBBBBBBBBBBBBB' },
      ],
    });

  /** What the line of an operation shows before its title, an emoji's characters or an image's address (the mascot's included), and whether greyed as the default. */
  const emojiOf = (title: string) => {
    const cell = screen.getByRole('link', { name: new RegExp(`^${title} `) }).firstElementChild;
    const shown = [...(cell?.querySelectorAll(`.${glyph.glyph ?? ''}, img:not(.${glyph.loading ?? ''})`) ?? [])].map((element) =>
      element instanceof HTMLImageElement ? element.getAttribute('src') : element.textContent,
    );
    return { shown, faded: cell?.querySelector(`.${glyph.faded ?? ''}`) !== null };
  };
  const imageOf = (id: string, version: string) => `/api/groups/${token}/emoji/${id}/images/${version}`;

  it('shows the emoji of each operation, 🤝 for a reimbursement, and the icon of the group greyed for one without', async () => {
    await openAsBruno(token, '/', { more, group: groupOf('🏡') });
    expect(emojiOf('Pizzas')).toStrictEqual({ shown: ['🍕'], faded: false });
    expect(emojiOf('Rendu')).toStrictEqual({ shown: ['🤝'], faded: false });
    // Deleted, by its replacement; deleted for none, the default.
    expect(emojiOf('Vieux bar')).toStrictEqual({ shown: ['🍺'], faded: false });
    expect(emojiOf('Oublié')).toStrictEqual({ shown: ['🏡'], faded: true });
    expect(emojiOf('Courses')).toStrictEqual({ shown: ['🏡'], faded: true });
  });

  it('shows the default emoji until the image of an emoji of the group is loaded, and again when it fails, until the next read', async () => {
    await openAsBruno(token, '/', { more, group: groupOf({ group: 'e4' }) });
    // Neither image loaded yet: the icon's mascot, greyed.
    expect(emojiOf('Apéro chez Basile')).toStrictEqual({ shown: ['/logo.svg'], faded: true });
    expect(emojiOf('Courses')).toStrictEqual({ shown: ['/logo.svg'], faded: true });
    for (const img of document.querySelectorAll<HTMLImageElement>(`img[src="${imageOf('e4', 'BBBBBBBBBBBBBBBBBBBBBB')}"]`)) {
      fireEvent.load(img);
    }
    expect(emojiOf('Courses')).toStrictEqual({ shown: [imageOf('e4', 'BBBBBBBBBBBBBBBBBBBBBB')], faded: true });
    // The image of the line fails: the default, the icon greyed, stays.
    const head = screen.getByRole('link', { name: /^Apéro chez Basile / }).querySelector<HTMLImageElement>(`img[src="${imageOf('e1', image)}"]`);
    fireEvent.error(head ?? document.body);
    expect(emojiOf('Apéro chez Basile')).toStrictEqual({ shown: [imageOf('e4', 'BBBBBBBBBBBBBBBBBBBBBB')], faded: true });
    const headImage = () => screen.getByRole('link', { name: /^Apéro chez Basile / }).querySelector(`img[src="${imageOf('e1', image)}"]`);
    expect(headImage()).toBeNull();
    // The network back, the group read again: the image is asked for again, behind the default.
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(headImage()).not.toBeNull();
    });
    expect(emojiOf('Apéro chez Basile')).toStrictEqual({ shown: [imageOf('e4', 'BBBBBBBBBBBBBBBBBBBBBB')], faded: true });
  });

  it('shows the mascot greyed for an operation without emoji in a group without an icon', async () => {
    await openAsBruno(token, '/', { more, group: groupOf() });
    expect(emojiOf('Courses')).toStrictEqual({ shown: ['/logo.svg'], faded: true });
  });
});
