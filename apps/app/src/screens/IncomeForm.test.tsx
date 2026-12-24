import type { Change, Operation } from '@la-pince/core';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno as openGroup, refundedChalet } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';

// A link of its own for each opening: the copy an earlier one kept would show first.
let tests = 0;
const openAsBruno = (path: string, options?: Parameters<typeof openGroup>[2]) =>
  openGroup(`demo-token-of-the-income-form-${String((tests += 1))}`.padEnd(40, '0'), path, options);

const plain = (element: Element) => spokenText(element).replace(/\s/g, ' ');
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = () => within(screen.getByRole('dialog'));
const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Type' })).getByRole('button', { name });
const checked = () =>
  within(screen.getByRole('group', { name: 'Pour qui' }))
    .getAllByRole('button', { pressed: true })
    .map((avatar) => avatar.getAttribute('aria-label'));
const chosen = () => plain(button('Retirer la dépense').closest('section') ?? document.body);
const amounts = (...lines: readonly (readonly [string, number])[]) => lines.map(([member, amount]) => ({ member, amount }));
/** The one operation sent, once it is. */
const sent = async (posted: readonly Operation[]) => {
  await waitFor(() => {
    expect(posted).toHaveLength(1);
  });
  return posted[0];
};

// 100,00 € paid by Alice, 10,00 € on her, 60,00 € on Bruno and 30,00 € on Chloé.
const hotel = change({
  id: 'op-hotel',
  date: '2026-12-01',
  title: 'Hôtel',
  payer: 'm1',
  lines: [
    ['m1', 1_000],
    ['m2', 6_000],
    ['m3', 3_000],
  ],
});
const hotelRefund = (entry: readonly (readonly [string, number])[], fields: Partial<Parameters<typeof change>[0]> = {}): Change =>
  change({ id: 'op-back', date: '2026-12-02', title: 'Geste', kind: 'income', payer: 'm1', refundOf: 'op-hotel', lines: entry, ...fields });

describe('a new income', () => {
  it('is entered from the tabs of the types without an expense, received by me, and saved shared equally', async () => {
    const { user, posted, location } = await openAsBruno('/nouvelle-depense');
    await user.click(tab('Revenu'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nouveau revenu');
    expect(tab('Revenu').getAttribute('aria-current')).toBe('page');
    // Reached from a tab, the focus stays on the tabs.
    expect(document.activeElement).toBe(tab('Revenu'));
    expect(location.history.at(-1)).toMatch(/\/nouveau-revenu$/);
    // Nothing of an expense it has not.
    expect(screen.queryByRole('group', { name: 'Emoji de la dépense' })).toBeNull();
    expect(button('Reçu par Moi')).toBeDefined();

    await user.type(field('Quoi'), 'Consigne');
    await user.type(field('Montant'), '9');
    await user.click(button('Alice'));
    await user.click(button(/^Ajouter le revenu/));
    expect(await screen.findByRole('heading', { level: 1, name: 'Revenu' })).toBeDefined();
    expect(await sent(posted)).toMatchObject({
      title: 'Consigne',
      author: 'm2',
      entry: { kind: 'income', payer: 'm2', total: 900, lines: [{ member: 'm2' }, { member: 'm1' }] },
    });
    expect(posted[0]).not.toHaveProperty('refundOf');
  });

  it('offers the expense its title looks like, takes who paid it, its members and its split, and says what is left', async () => {
    const { user, posted } = await openAsBruno('/nouveau-revenu', { more: [hotel] });
    await user.type(field('Quoi'), 'Hôtel');
    await user.type(field('Montant'), '50,01');
    await user.click(button(/^Hôtel · 100,00/));
    expect(chosen()).toBe('Pour « Hôtel », reste 100,00 €');
    expect(plain(document.activeElement ?? document.body)).toBe('Pour « Hôtel », reste 100,00 €');
    expect(button('Reçu par Alice')).toBeDefined();
    expect(checked()).toStrictEqual(['Bruno (moi)', 'Alice', 'Chloé']);
    // The parts of the expense are not equal: the button promises none.
    await user.click(button('Ajouter le revenu'));
    expect(await sent(posted)).toMatchObject({
      refundOf: 'op-hotel',
      entry: { kind: 'income', payer: 'm1', lines: amounts(['m1', 500], ['m2', 3_001], ['m3', 1_500]) },
    });
  });

  it('leaves who received it and the split as they were touched, until « Répartir comme » is', async () => {
    const { user, posted } = await openAsBruno('/nouveau-revenu', { more: [hotel] });
    await user.type(field('Quoi'), 'Geste');
    await user.type(field('Montant'), '10');
    await user.click(button('Reçu par Moi'));
    await user.click(dialog().getByRole('button', { name: 'Chloé' }));
    await user.click(button('Alice'));
    await user.click(button('Choisir une dépense'));
    await user.click(dialog().getByRole('button', { name: /^Hôtel/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field('Quoi').value).toBe('Geste');
    expect(button('Reçu par Chloé')).toBeDefined();
    expect(checked()).toStrictEqual(['Bruno (moi)', 'Alice']);

    await user.click(button('Répartir comme « Hôtel »'));
    expect(screen.queryByRole('button', { name: 'Répartir comme « Hôtel »' })).toBeNull();
    await user.click(button(/^Ajouter le revenu/));
    expect(await sent(posted)).toMatchObject({ entry: { payer: 'm3', lines: amounts(['m1', 100], ['m2', 600], ['m3', 300]) } });
  });

  it('finds an expense by its title in the sheet, greys one wholly given back, and takes the choice off', async () => {
    const full = hotelRefund([
      ['m1', 1_000],
      ['m2', 6_000],
      ['m3', 3_000],
    ]);
    const { user, posted } = await openAsBruno('/nouveau-revenu', { more: [hotel, full] });
    await user.click(button('Choisir une dépense'));
    const rows = () => dialog().getAllByRole('listitem').map(plain);
    expect(rows()).toStrictEqual([
      expect.stringMatching(/Hôtel1 déc\.( \d{4})? · entièrement remboursée100,00 €$/),
      expect.stringMatching(/Courses5 nov\.( \d{4})?45,00 €$/),
    ]);
    await user.type(dialog().getByLabelText('Chercher un titre'), 'HOTEL');
    expect(rows()).toHaveLength(1);
    await user.clear(dialog().getByLabelText('Chercher un titre'));
    await user.type(dialog().getByLabelText('Chercher un titre'), 'zzz');
    expect(dialog().getByText('Aucune dépense de ce titre.')).toBeDefined();
    await user.clear(dialog().getByLabelText('Chercher un titre'));
    await user.click(dialog().getByRole('button', { name: /^Hôtel/ }));
    expect(chosen()).toBe('Pour « Hôtel », entièrement remboursée');
    // The title was empty: it is that of the expense, and goes with it.
    expect(field('Quoi').value).toBe('Hôtel');
    await user.click(button('Retirer la dépense'));
    expect(field('Quoi').value).toBe('');
    expect(button('Reçu par Moi')).toBeDefined();
    expect(checked()).toStrictEqual(['Bruno (moi)']);

    await user.type(field('Quoi'), 'Vente');
    await user.type(field('Montant'), '5');
    await user.click(button(/^Ajouter le revenu/));
    expect(await sent(posted)).not.toHaveProperty('refundOf');
  });

  it('shows the split of the expense as amounts in its step, its own once one is changed', async () => {
    const { user, posted } = await openAsBruno('/nouveau-revenu', { more: [hotel] });
    await user.click(button('Choisir une dépense'));
    await user.click(dialog().getByRole('button', { name: /^Hôtel/ }));
    // Nothing to show there until the amount reads.
    expect(button('Modifier la répartition')).toHaveProperty('disabled', true);
    await user.type(field('Montant'), '10');
    await user.click(button('Modifier la répartition'));
    expect(screen.getByRole('heading', { level: 1, name: 'Répartition' })).toBeDefined();
    const typed = () => ['Bruno (moi)', 'Alice', 'Chloé'].map((name) => field(`Montant de ${name}`).value);
    expect(typed()).toStrictEqual(['6,00', '1,00', '3,00']);
    await user.click(button('Revenir au revenu'));
    await screen.findByRole('navigation', { name: 'Type' });

    await user.click(button('Modifier la répartition'));
    await user.clear(field('Montant de Chloé'));
    await user.type(field('Montant de Chloé'), '2');
    await user.clear(field('Montant de Alice'));
    await user.type(field('Montant de Alice'), '2');
    await user.click(button('Revenir au revenu'));
    // A split of its own: the first step now adds equal shares, the other one its amounts.
    expect(await screen.findByRole('button', { name: 'Répartir comme « Hôtel »' })).toBeDefined();
    expect(button(/^Ajouter le revenu · 3,33 ou 3,34/)).toBeDefined();
    await user.click(button('Modifier la répartition'));
    await user.click(button('Ajouter'));
    const entry = await sent(posted);
    expect(entry).toMatchObject({ refundOf: 'op-hotel', entry: { payer: 'm1' } });
    expect(JSON.stringify(entry)).toContain('200');
  });

  it('says received where an expense says paid, several people included', async () => {
    const { user } = await openAsBruno('/nouveau-revenu', { more: [hotel] });
    await user.type(field('Montant'), '30');
    await user.click(button('Reçu par Moi'));
    await user.click(dialog().getByRole('button', { name: 'Reçu à plusieurs' }));
    expect(dialog().getByText('Qui a reçu combien')).toBeDefined();
    await user.click(dialog().getByRole('button', { name: 'Alice' }));
    await user.type(dialog().getByLabelText('Montant reçu par Alice'), '40');
    expect(dialog().getByRole('button', { name: 'Retirer Alice de ceux qui ont reçu' })).toBeDefined();
    await user.click(dialog().getByRole('button', { name: /OK|Terminé/ }));
    await user.type(field('Quoi'), 'Vente');
    await user.click(button(/^Ajouter le revenu/));
    expect(screen.getAllByText(/Les montants des autres dépassent le total de 10,00/).length).toBeGreaterThan(0);
  });

  it('is recorded without network, shown at once and sent later with its expense', async () => {
    let offline = false;
    const { user, posted } = await openAsBruno('/nouveau-revenu', { more: [hotel], down: () => offline });
    offline = true;
    await user.type(field('Montant'), '10');
    await user.click(button('Choisir une dépense'));
    await user.click(dialog().getByRole('button', { name: /^Hôtel/ }));
    await user.click(button(/^Ajouter le revenu/));
    expect(await screen.findByText("En attente d'envoi")).toBeDefined();
    expect(plain(screen.getByRole('link', { name: /^Pour / }))).toBe('Pour « Hôtel », 100,00 €');
    offline = false;
    window.dispatchEvent(new Event('online'));
    expect(await sent(posted)).toMatchObject({ title: 'Hôtel', refundOf: 'op-hotel' });
  });

  it('offers no expense on a group without one', async () => {
    await openAsBruno('/nouveau-revenu', { withoutShopping: true });
    expect(screen.queryByText('Pour quelle dépense ?')).toBeNull();
    expect(button(/^Ajouter le revenu/)).toBeDefined();
  });
});

describe('the type changed between an expense and an income', () => {
  const choose = async (user: Awaited<ReturnType<typeof openAsBruno>>['user'], from: string, type: string) => {
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(from);
    await user.click(tab(type));
  };

  it('carries what both have both ways without a question, and asks before closing on it', async () => {
    const { user, location } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Vente');
    await user.type(field('Montant'), '12,50');
    await user.click(button('Alice'));
    await choose(user, 'Nouvelle dépense', 'Revenu');
    const shown = () => [field('Quoi').value, field('Montant').value, checked()];
    expect(shown()).toStrictEqual(['Vente', '12,50', ['Bruno (moi)', 'Alice']]);
    await choose(user, 'Nouveau revenu', 'Dépense');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nouvelle dépense');
    expect(shown()).toStrictEqual(['Vente', '12,50', ['Bruno (moi)', 'Alice']]);
    expect(location.history.filter((entry) => entry.includes('/nouve'))).toHaveLength(1);
    await user.click(button('Fermer'));
    expect(button('Abandonner')).toBeDefined();
  });

  it('asks first when the expense chosen would be lost, and before a reimbursement, which takes the amount alone', async () => {
    const { user, location } = await openAsBruno('/nouveau-revenu', { more: [hotel] });
    await user.type(field('Montant'), '10');
    await user.click(button('Choisir une dépense'));
    await user.click(dialog().getByRole('button', { name: /^Hôtel/ }));
    await choose(user, 'Nouveau revenu', 'Dépense');
    expect(dialog().getByText(/^Titre, montant, jour et membres sont gardés\. La dépense d'origine/)).toBeDefined();
    await user.click(dialog().getByRole('button', { name: 'Garder le revenu' }));
    expect(chosen()).toContain('Pour « Hôtel »');
    await choose(user, 'Nouveau revenu', 'Remboursement');
    expect(dialog().getByText('Seul le montant sera gardé.')).toBeDefined();
    await user.click(dialog().getByRole('button', { name: 'Passer en remboursement' }));
    expect(location.history.at(-1)).toMatch(/\/nouveau-remboursement\?montant=1000&retour=%2F$/);
  });

  it('asks before an expense loses its split for an income', async () => {
    const { user } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Montant'), '12');
    await user.click(button('Alice'));
    await user.click(button('Modifier la répartition'));
    await user.type(field('Montant de Alice'), '2');
    await user.click(button('Revenir à la dépense'));
    await screen.findByRole('navigation', { name: 'Type' });
    await choose(user, 'Nouvelle dépense', 'Revenu');
    await user.click(dialog().getByRole('button', { name: 'Passer en revenu' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nouveau revenu');
    expect(checked()).toStrictEqual(['Bruno (moi)', 'Alice']);
  });
});

describe('an income modified', () => {
  const path = '/operations/op-back/modifier';

  it('opens as it was saved, closes without a question, and follows its expense when its amount alone changes', async () => {
    const more = [
      hotel,
      hotelRefund([
        ['m1', 500],
        ['m2', 3_000],
        ['m3', 1_500],
      ]),
    ];
    const { user, posted } = await openAsBruno(path, { more });
    const heading = screen.getByRole('heading', { level: 1, name: 'Modifier le revenu' });
    expect(within(heading).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Type' })).toBeNull();
    // Its own money back not counted in what is left.
    expect(chosen()).toBe('Pour « Hôtel », reste 100,00 €');
    await user.clear(field('Montant'));
    await user.type(field('Montant'), '100');
    await user.click(button('Enregistrer'));
    expect(await sent(posted)).toMatchObject({
      id: 'op-back',
      title: 'Geste',
      refundOf: 'op-hotel',
      entry: { payer: 'm1', lines: amounts(['m1', 1_000], ['m2', 6_000], ['m3', 3_000]) },
    });
  });

  it('says what is left to share, or beyond the total, once its amount no longer meets its amounts, and shares it equally again', async () => {
    const { user, posted } = await openAsBruno(path, {
      more: [
        hotelRefund([
          ['m1', 1_000],
          ['m2', 3_000],
        ]),
      ],
    });
    const retype = async (amount: string) => {
      await user.clear(field('Montant'));
      await user.type(field('Montant'), amount);
    };
    expect(screen.getByRole('status').textContent).toBe('');
    await retype('50');
    expect(plain(screen.getByRole('status'))).toBe('Il reste 10,00 € à attribuer');
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    await retype('30');
    expect(plain(screen.getByRole('status'))).toBe('Dépasse le total de 10,00 €');
    await user.click(button('Remettre à parts égales'));
    await user.click(button('Enregistrer'));
    expect(await sent(posted)).toMatchObject({ entry: { total: 3_000, lines: [{ weight: 1 }, { weight: 1 }] } });
  });

  it('keeps a split of its own and its expense when its title changes', async () => {
    const entry = {
      version: 1,
      kind: 'income',
      payer: 'm3',
      total: 1_000,
      lines: [
        { member: 'm1', weight: 1 },
        { member: 'm3', weight: 1 },
      ],
    };
    const { user, posted } = await openAsBruno(path, { more: [hotel, hotelRefund([], { entry })] });
    expect(button('Répartir comme « Hôtel »')).toBeDefined();
    await user.type(field('Quoi'), ' commercial');
    await user.click(button('Enregistrer'));
    expect(await sent(posted)).toMatchObject({ title: 'Geste commercial', refundOf: 'op-hotel', entry });
  });

  it('keeps its shares to the cent when its expense is taken off', async () => {
    const { user, posted } = await openAsBruno(path, {
      more: [
        hotel,
        hotelRefund([
          ['m1', 500],
          ['m2', 3_001],
          ['m3', 1_500],
        ]),
      ],
    });
    await user.click(button('Retirer la dépense'));
    await user.click(button('Enregistrer'));
    const saved = await sent(posted);
    expect(saved).not.toHaveProperty('refundOf');
    expect(saved).toMatchObject({ entry: { payer: 'm1', lines: amounts(['m1', 500], ['m2', 3_001], ['m3', 1_500]) } });
  });

  it('says an expense the phone does not know', async () => {
    const { user, posted } = await openAsBruno(path, {
      more: [
        hotelRefund([
          ['m1', 500],
          ['m2', 500],
        ]),
      ],
    });
    expect(chosen()).toBe('Pour une dépense introuvable');
    await user.type(field('Quoi'), ' 2');
    await user.click(button('Enregistrer'));
    expect(await sent(posted)).toMatchObject({ title: 'Geste 2', refundOf: 'op-hotel' });
  });
});

describe('the form of an expense that has incomes', () => {
  const { chalet, refund } = refundedChalet();
  const second = change({
    id: 'op-second',
    date: '2026-12-03',
    title: 'Caution',
    kind: 'income',
    refundOf: 'op-chalet',
    payer: 'm2',
    lines: [['m1', 1_000]],
  });

  it('says in its form that what was given back keeps its split, and nothing without an income', async () => {
    await openAsBruno('/operations/op-chalet/modifier', { more: [chalet, refund, second] });
    expect(plain(screen.getByText(/déjà rendus/))).toBe('Les 40,00 € déjà rendus gardent leur répartition.');
  });

  it('says nothing of it in the form of an expense without an income', async () => {
    await openAsBruno('/operations/op-chalet/modifier', { more: [chalet] });
    expect(screen.queryByText(/déjà rendu/)).toBeNull();
  });
});
