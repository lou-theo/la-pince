import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { openAsBruno as openGroup } from '../testing/group.ts';
import { addEqually } from '../testing/text.ts';

const token = 'demo-token-of-the-type-tabs-tests-012345';

const openAsBruno = (path: string, options?: Parameters<typeof openGroup>[2]) => openGroup(token, path, options);
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Type' })).getByRole('button', { name });
const checked = () =>
  within(screen.getByRole('group', { name: 'Pour qui' }))
    .getAllByRole('button', { pressed: true })
    .map((button) => button.getAttribute('aria-label'));

describe('tabs of the types of a new expense', () => {
  it('stand in the band in place of the title, « Dépense » current and touching nothing of what was typed', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense');
    // The title stays for screen readers, out of sight.
    expect(screen.getByRole('heading', { level: 1, name: 'Nouvelle dépense' }).closest('header')).not.toBeNull();
    await user.type(field('Quoi'), 'Pizzas');
    await user.type(field('Montant'), '26');
    await user.click(screen.getByRole('button', { name: 'Alice' }));

    const tabs = within(screen.getByRole('navigation', { name: 'Type' })).getAllByRole('button');
    expect(tabs.map((type) => [type.textContent, type.getAttribute('aria-current'), (type as HTMLButtonElement).disabled])).toStrictEqual([
      ['Dépense', 'page', false],
      ['Remboursement', null, false],
      ['Revenu', null, false],
    ]);
    await user.click(tab('Dépense'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field('Quoi').value).toBe('Pizzas');
    expect(field('Montant').value).toBe('26');
    expect(checked()).toStrictEqual(['Bruno (moi)', 'Alice']);

    await user.click(screen.getByRole('button', { name: addEqually }));
    expect(await screen.findByRole('heading', { name: 'Pizzas' })).toBeDefined();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ title: 'Pizzas', entry: { kind: 'expense', total: 2_600 } }]);
  });

  it('are not offered when an expense is modified', async () => {
    await openAsBruno('/operations/op-shopping/modifier');
    expect(screen.getByRole('heading', { level: 1, name: 'Modifier la dépense' })).toBeDefined();
    expect(screen.queryByRole('navigation', { name: 'Type' })).toBeNull();
  });
});

describe('« Remboursement », from the tab of a new expense', () => {
  const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');
  const question = () => within(screen.getByRole('dialog', { name: 'Passer en remboursement ?' }));
  const chooseReimbursement = async (user: Awaited<ReturnType<typeof openAsBruno>>['user']) => {
    await user.click(tab('Remboursement'));
  };

  it('leads at once to the page of a reimbursement given by me, the amount typed on it, in place of the expense in the history, and saves it', async () => {
    const { user, location, posted } = await openAsBruno('');
    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    await user.type(field('Montant'), '1 234,5');
    await chooseReimbursement(user);
    expect(screen.getByRole('heading', { level: 1, name: 'Nouveau remboursement' })).toBeDefined();
    expect(document.activeElement).toBe(tab('Remboursement'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(at(location)).toBe('/nouveau-remboursement?montant=123450&retour=%2F');
    expect(location.history.some((entry) => entry.endsWith('/nouvelle-depense'))).toBe(false);
    expect(field('Montant').value).toBe('1234,50');
    expect(screen.getByRole('button', { name: 'De : Bruno (moi)' })).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter le remboursement' }));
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
    await user.click(screen.getByRole('button', { name: 'Ajouter le remboursement' }));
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
    expect(question().getByText('Seul le montant sera gardé.')).toBeDefined();
    await user.click(question().getByRole('button', { name: 'Garder la dépense' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect([field('Quoi').value, field('Montant').value]).toStrictEqual(['Pizzas', '26']);

    await chooseReimbursement(user);
    await user.click(question().getByRole('button', { name: 'Passer en remboursement' }));
    expect(at(location)).toBe('/nouveau-remboursement?montant=2600&retour=%2F');
    expect(field('Montant').value).toBe('26,00');
  });

  it('stays open when the second touch of a double touch on the tab lands on its backdrop', async () => {
    const { user } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Pizzas');
    await chooseReimbursement(user);
    const sheet = screen.getByRole('dialog', { name: 'Passer en remboursement ?' });
    fireEvent.pointerDown(sheet);
    fireEvent.click(sheet);
    expect(screen.getByRole('dialog', { name: 'Passer en remboursement ?' })).toBeDefined();
  });

  it('stays with an expense being saved, which opens its detail', async () => {
    const { user, location, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Pizzas');
    await user.type(field('Montant'), '26');
    await chooseReimbursement(user);
    // A browser keeps the form under the sheet from being touched; the sheet refuses to answer while it saves all the same.
    const yes = question().getByRole('button', { name: 'Passer en remboursement' });
    fireEvent.click(screen.getByRole('button', { name: addEqually }));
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
    await user.click(screen.getByRole('button', { name: 'Abandonner' }));
    expect(at(location)).toMatch(/^\/?$/);
  });

  it('opens on an empty amount when its address holds none that reads', async () => {
    await openAsBruno('/nouveau-remboursement?montant=18.40&retour=%2F');
    expect(field('Montant').value).toBe('');
  });
});
