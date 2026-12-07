import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { openAsBruno as openGroup } from '../testing/group.ts';

const token = 'demo-token-of-the-type-sheet-tests-01234';

const openAsBruno = (path: string) => openGroup(token, path);
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const titleButton = () => screen.getByRole('button', { name: 'Nouvelle dépense, changer de type' });
const checked = () =>
  within(screen.getByRole('group', { name: 'Pour qui' }))
    .getAllByRole('button', { pressed: true })
    .map((button) => button.getAttribute('aria-label'));

describe('sheet of the types of a new expense', () => {
  it('opens from the title, « Dépense » checked, « Dépense avec ticket » to choose and the types to come greyed « bientôt », touching nothing of what was typed', async () => {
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
      ['Remboursement bientôt', null, true],
      ['Revenu bientôt', null, true],
    ]);
    // A type to come does nothing.
    fireEvent.click(within(sheet).getByRole('button', { name: /^Remboursement/ }));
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
