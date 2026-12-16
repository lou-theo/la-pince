import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { openAsBruno as openGroup } from '../testing/group.ts';

const token = 'demo-token-of-the-type-sheet-tests-01234';

const openAsBruno = (path: string, options?: Parameters<typeof openGroup>[2]) => openGroup(token, path, options);
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const titleButton = () => screen.getByRole('button', { name: 'Nouvelle dépense, changer de type' });
const checked = () =>
  within(screen.getByRole('group', { name: 'Pour qui' }))
    .getAllByRole('button', { pressed: true })
    .map((button) => button.getAttribute('aria-label'));

describe('sheet of the types of a new expense', () => {
  it('opens from the title, « Dépense » checked, « Dépense avec ticket » and « Remboursement » to choose, « Revenu » greyed « bientôt », touching nothing of what was typed', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense');
    // The title holds the button of the sheet, nothing more to touch for an expense. Its name, which browsers give the heading too, is asserted on
    // the button: the testing library leaves a button's label out of the name of what holds it.
    const heading = screen.getByRole('heading', { level: 1 });
    expect(within(heading).getByRole('button', { name: 'Nouvelle dépense, changer de type' }).getAttribute('aria-haspopup')).toBe('dialog');
    await user.type(field('Quoi'), 'Pizzas');
    await user.type(field('Montant'), '26');
    await user.click(screen.getByRole('button', { name: 'Alice' }));

    await user.click(titleButton());
    const sheet = screen.getByRole('dialog', { name: 'Type' });
    const rows = within(sheet)
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-label') !== 'Fermer');
    expect(rows.map((row) => [row.textContent, row.getAttribute('aria-current'), (row as HTMLButtonElement).disabled])).toStrictEqual([
      ['Dépense', 'true', false],
      ['Dépense avec ticketDétails importés du ticket', null, false],
      ['Remboursement', null, false],
      ['Revenu bientôt', null, true],
    ]);
    // A type to come does nothing.
    fireEvent.click(within(sheet).getByRole('button', { name: /^Revenu/ }));
    expect(screen.getByRole('dialog', { name: 'Type' })).toBeDefined();

    // « Dépense » closes the sheet on the form as it was.
    await user.click(within(sheet).getByRole('button', { name: 'Dépense' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field('Quoi').value).toBe('Pizzas');
    expect(field('Montant').value).toBe('26');
    expect(checked()).toStrictEqual(['Bruno (moi)', 'Alice']);

    // Escape, the cross and the backdrop close it the same.
    await user.click(titleButton());
    fireEvent.keyDown(within(screen.getByRole('dialog', { name: 'Type' })).getByRole('button', { name: 'Dépense' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(titleButton());
    await user.click(within(screen.getByRole('dialog', { name: 'Type' })).getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(titleButton());
    const again = screen.getByRole('dialog', { name: 'Type' });
    fireEvent.pointerDown(again);
    fireEvent.click(again);
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Ajouter à parts égales' }));
    expect(await screen.findByRole('heading', { name: 'Pizzas' })).toBeDefined();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ title: 'Pizzas', entry: { kind: 'expense', total: 2_600 } }]);
  });

  it('is not offered when an expense is modified', async () => {
    await openAsBruno('/operations/op-shopping/modifier');
    const heading = screen.getByRole('heading', { level: 1, name: 'Modifier la dépense' });
    expect(within(heading).queryByRole('button')).toBeNull();
  });
});

describe('« Remboursement », from the sheet of the types', () => {
  const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');
  const question = () => within(screen.getByRole('dialog', { name: 'Passer en remboursement ?' }));
  const chooseReimbursement = async (user: Awaited<ReturnType<typeof openAsBruno>>['user']) => {
    await user.click(titleButton());
    await user.click(within(screen.getByRole('dialog', { name: 'Type' })).getByRole('button', { name: 'Remboursement' }));
  };

  it('leads at once to the page of a reimbursement given by me, the amount typed on it, in place of the expense in the history, and saves it', async () => {
    const { user, location, posted } = await openAsBruno('');
    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    await user.type(field('Montant'), '1 234,5');
    await chooseReimbursement(user);
    expect(screen.getByRole('heading', { level: 1, name: 'Remboursement' })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(at(location)).toBe('/nouveau-remboursement?montant=123450&retour=%2F');
    expect(location.history.some((entry) => entry.endsWith('/nouvelle-depense'))).toBe(false);
    expect(field('Montant').value).toBe('1234,50');
    expect(screen.getByRole('button', { name: 'De : Bruno (moi)' })).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText("J'ai remboursé Alice")).toBeDefined();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([
      { title: 'Remboursement', entry: { kind: 'reimbursement', payer: 'm2', lines: [{ member: 'm1', amount: 123_450 }] } },
    ]);
  });

  it('records it without network, shown at once and sent later', async () => {
    let offline = false;
    const { user, posted } = await openAsBruno('/nouvelle-depense', { down: () => offline });
    offline = true;
    await user.type(field('Montant'), '12');
    await chooseReimbursement(user);
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText("J'ai remboursé Alice")).toBeDefined();
    expect(screen.getByText("En attente d'envoi")).toBeDefined();
    expect(posted).toStrictEqual([]);
    offline = false;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => {
      expect(posted).toMatchObject([{ entry: { kind: 'reimbursement', lines: [{ member: 'm1', amount: 1_200 }] } }]);
    });
  });

  it('asks first when more than the amount was typed, and keeps the expense as it was or takes its amount alone', async () => {
    const { user, location } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Pizzas');
    await user.type(field('Montant'), '26');
    await chooseReimbursement(user);
    // In its sheet, the sheet of the types gone.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(question().getByText('Seul le montant sera gardé.')).toBeDefined();
    await user.click(question().getByRole('button', { name: 'Garder la dépense' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect([field('Quoi').value, field('Montant').value]).toStrictEqual(['Pizzas', '26']);

    await chooseReimbursement(user);
    await user.click(question().getByRole('button', { name: 'Passer en remboursement' }));
    expect(at(location)).toBe('/nouveau-remboursement?montant=2600&retour=%2F');
    expect(field('Montant').value).toBe('26,00');
  });

  it('stays with an expense being saved, which opens its detail', async () => {
    const { user, location, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Pizzas');
    await user.type(field('Montant'), '26');
    await chooseReimbursement(user);
    // A browser keeps the form under the sheet from being touched; the sheet refuses to answer while it saves all the same.
    const yes = question().getByRole('button', { name: 'Passer en remboursement' });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter à parts égales' }));
    fireEvent.click(yes);
    expect(await screen.findByRole('heading', { name: 'Pizzas' })).toBeDefined();
    expect(location.history.some((entry) => entry.includes('/nouveau-remboursement'))).toBe(false);
    await waitFor(() => {
      expect(posted).toMatchObject([{ title: 'Pizzas', entry: { kind: 'expense' } }]);
    });
  });

  it.each(['12,', 'douze', '0'])(
    'says nothing is kept of an amount that cannot be one (« %s »), and opens the page on an empty one',
    async (typed) => {
      const { user, location } = await openAsBruno('/nouvelle-depense');
      await user.type(field('Montant'), typed);
      await chooseReimbursement(user);
      expect(question().getByText('Rien de cette dépense ne sera gardé.')).toBeDefined();
      await user.click(question().getByRole('button', { name: 'Passer en remboursement' }));
      expect(at(location)).toBe('/nouveau-remboursement?retour=%2F');
      expect(field('Montant').value).toBe('');
    },
  );

  it('closes back to the expenses, asking first when an amount came with it', async () => {
    const { user, location } = await openAsBruno('/nouvelle-depense');
    await chooseReimbursement(user);
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(at(location)).toMatch(/^\/?$/);

    await user.click(await screen.findByRole('link', { name: 'Ajouter une dépense' }));
    await user.type(field('Montant'), '26');
    await chooseReimbursement(user);
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    await user.click(screen.getByRole('button', { name: 'Oui, abandonner' }));
    expect(at(location)).toMatch(/^\/?$/);
  });

  it('opens on an empty amount when its address holds none that reads', async () => {
    await openAsBruno('/nouveau-remboursement?montant=18.40&retour=%2F');
    expect(field('Montant').value).toBe('');
  });
});
