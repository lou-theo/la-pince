import type { Operation } from '@la-pince/core';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno as openGroup, refundedChalet } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';

const { chalet, refund } = refundedChalet();

// A link of its own for each opening: the copy an earlier one kept would show first.
let tests = 0;
const openChalet = (more: NonNullable<NonNullable<Parameters<typeof openGroup>[2]>['more']> = [], path = '/operations/op-chalet') =>
  openGroup(`demo-token-of-the-refund-sheet-${String((tests += 1))}`.padEnd(40, '0'), path, { more: [chalet, ...more] });

const plain = (element: Element | null) => spokenText(element ?? document.body).replace(/\s/g, ' ');
const sheet = () => within(screen.getByRole('dialog', { name: /: combien a été rendu \?$/ }));
const inSheet = (name: string | RegExp) => sheet().getByRole('button', { name });
const receivers = () => within(screen.getByRole('dialog', { name: 'Reçu par' }));
const opener = () => screen.getByRole('button', { name: 'Annulée ou remboursée ?' });
const tabs = () =>
  within(sheet().getByRole('group', { name: 'Somme rendue' }))
    .getAllByRole('button')
    .map(plain);
const text = () => plain(sheet().getByText(/^(Réparti( comme la dépense)? :|Tout a)/));
const submit = () => inSheet(/^Ajouter un revenu/);
const online = () => {
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
};
const lines = (...amounts: readonly number[]) => amounts.map((amount, index) => ({ member: `m${String(index + 1)}`, amount }));
const income = (id: string, amount: number) =>
  change({ id, date: '2026-12-03', title: 'Caution', kind: 'income', refundOf: 'op-chalet', payer: 'm2', lines: [['m1', amount]] });
const sent = async (posted: readonly Operation[]) => {
  await waitFor(() => {
    expect(posted).toHaveLength(1);
  });
  return posted[0];
};

describe('money given back from the detail of an expense', () => {
  it('notes all of it on who paid, the detail saying the expense wholly given back', async () => {
    const { user, posted, location } = await openChalet();
    const steps = location.history.length;
    await user.click(opener());
    expect(tabs()).toStrictEqual(['Tout · 90,00 €', 'Une partie']);
    expect(text()).toBe('Réparti comme la dépense : 30,00 € chacun pour Alice, Chloé et moi.');
    expect(inSheet('Reçu par Alice')).toBeDefined();
    expect(plain(submit())).toBe('Ajouter un revenu de 90,00 €');
    await user.click(submit());
    const line = await screen.findByRole('link', { name: 'Entièrement remboursée' });
    expect(plain(line.parentElement)).toBe('Entièrement remboursée reste 0,00 €');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(line.parentElement);
    expect(location.history).toHaveLength(steps);
    // Nothing left to give back: the deletion alone at the foot.
    expect(screen.queryByRole('button', { name: 'Annulée ou remboursée ?' })).toBeNull();
    expect(plain(screen.getByRole('button', { name: 'Supprimer la dépense' }))).toBe('Supprimer la dépense');
    expect(await sent(posted)).toMatchObject({
      title: 'Chalet',
      author: 'm2',
      refundOf: 'op-chalet',
      entry: { kind: 'income', payer: 'm1', lines: lines(3_000, 3_000, 3_000) },
    });
  });

  it('notes a part of it, received by someone else another day', async () => {
    const { user, posted } = await openChalet();
    await user.click(opener());
    await user.click(inSheet('Une partie'));
    const amount = sheet().getByLabelText<HTMLInputElement>('Montant rendu');
    expect(document.activeElement).toBe(amount);
    expect(text()).toBe('Réparti comme la dépense : Alice, Chloé et moi.');
    await user.click(submit());
    expect(amount.getAttribute('aria-invalid')).toBe('true');
    await user.type(amount, '40');
    expect(text()).toBe('Réparti comme la dépense : 13,33 € ou 13,34 € chacun pour Alice, Chloé et moi.');
    await user.click(inSheet('Reçu par Alice'));
    await user.click(receivers().getByRole('button', { name: 'Chloé' }));
    fireEvent.change(sheet().getByLabelText('Quand'), { target: { value: '2026-12-10' } });
    expect(plain(submit())).toBe('Ajouter un revenu de 40,00 €');
    await user.click(submit());
    expect(plain((await screen.findByRole('link', { name: /^40,00\s€ rendus$/ })).parentElement)).toBe('40,00 € rendus reste 50,00 €');
    const saved = await sent(posted);
    expect(saved).toMatchObject({ date: '2026-12-10', entry: { payer: 'm3' } });
    expect(
      JSON.stringify(saved)
        .match(/133[34]/g)
        ?.toSorted(),
    ).toStrictEqual(['1333', '1333', '1334']);
  });

  it('accepts more than the expense, shared as it was', async () => {
    const { user, posted } = await openChalet();
    await user.click(opener());
    await user.click(inSheet('Une partie'));
    await user.type(sheet().getByLabelText('Montant rendu'), '120');
    await user.click(submit());
    expect(plain((await screen.findByRole('link', { name: /^120,00\s€ rendus$/ })).parentElement)).toBe('120,00 € rendus 30,00 € de plus');
    expect(await sent(posted)).toMatchObject({ entry: { lines: lines(4_000, 4_000, 4_000) } });
  });

  it('is received by several, starting from the receiver the sheet shows', async () => {
    const { user, posted } = await openChalet();
    await user.click(opener());
    await user.click(inSheet('Reçu par Alice'));
    await user.click(receivers().getByRole('button', { name: 'Reçu à plusieurs' }));
    await user.click(receivers().getByRole('button', { name: 'Chloé' }));
    await user.type(receivers().getByLabelText('Montant reçu par Chloé'), '40');
    await user.click(receivers().getByRole('button', { name: 'OK' }));
    await user.click(submit());
    expect(await sent(posted)).toMatchObject({
      entry: { version: 2, payer: 'm1', coPayers: [{ member: 'm3', amount: 4_000 }], lines: lines(3_000, 3_000, 3_000) },
    });
  });

  it('says what each gets back when their shares differ', async () => {
    const { user } = await openChalet([income('op-alone', 2_000)]);
    await user.click(opener());
    expect(tabs()[0]).toBe('Tout le reste · 70,00 €');
    expect(text()).toBe('Réparti : Alice 10,00 €, Chloé 30,00 € et moi 30,00 €.');
  });

  it('follows what another phone gives back or changes, and saves what it says', async () => {
    const { user, posted, changes } = await openChalet();
    await user.click(opener());
    changes.push(refundedChalet().refund);
    online();
    await waitFor(() => {
      expect(tabs()[0]).toBe('Tout le reste · 60,00 €');
    });
    expect(plain(submit())).toBe('Ajouter un revenu de 60,00 €');
    const changed = { id: 'op-chalet', title: 'Grand chalet', date: '2026-12-01', createdSeq: chalet.createdSeq, payer: 'm3' };
    changes.push(change({ ...changed, lines: ['m1', 'm2', 'm3'].map((member) => [member, 2_000] as const) }));
    online();
    await waitFor(() => {
      expect(tabs()[0]).toBe('Tout le reste · 30,00 €');
    });
    expect(inSheet('Reçu par Chloé')).toBeDefined();
    expect(screen.getByRole('dialog', { name: 'Grand chalet : combien a été rendu ?' })).toBeDefined();
    await user.click(submit());
    expect(await sent(posted)).toMatchObject({ title: 'Grand chalet', entry: { payer: 'm3', lines: lines(1_000, 1_000, 1_000) } });
  });

  it('saves nothing once another phone gave all of it back, the sheet staying open on it', async () => {
    const { user, posted, changes } = await openChalet();
    await user.click(opener());
    changes.push(income('op-all', 9_000));
    online();
    await waitFor(() => {
      expect(text()).toBe('Tout a déjà été rendu.');
    });
    expect(plain(submit())).toBe('Ajouter un revenu');
    await user.click(submit());
    expect(posted).toStrictEqual([]);
    expect(tabs()).toStrictEqual(['Tout', 'Une partie']);
  });

  it('goes with the expense another phone deletes', async () => {
    const { user, changes } = await openChalet();
    await user.click(opener());
    changes.push(refundedChalet().chaletDeleted);
    online();
    expect(await screen.findByText('Dépense supprimée')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('notes one income for two touches in the same frame', async () => {
    const { user, posted } = await openChalet();
    await user.click(opener());
    const button = submit();
    // Outside of `act`, React renders after both.
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await screen.findByRole('link', { name: 'Entièrement remboursée' });
    await sent(posted);
    online();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(posted).toHaveLength(1);
  });

  it('leaves to the form of an income, its expense, amount, day and receiver kept, which closes back to the expense', async () => {
    const { user, posted, location } = await openChalet();
    await user.click(opener());
    await user.click(inSheet('Une partie'));
    await user.type(sheet().getByLabelText('Montant rendu'), '40');
    await user.click(inSheet('Reçu par Alice'));
    await user.click(receivers().getByRole('button', { name: 'Bruno (moi)' }));
    fireEvent.change(sheet().getByLabelText('Quand'), { target: { value: '2026-12-10' } });
    await user.click(inSheet('Répartir autrement'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nouveau revenu');
    expect(plain(screen.getByText(/^Pour « Chalet »/).parentElement)).toBe('Pour « Chalet », reste 90,00 €');
    expect(screen.getByLabelText<HTMLInputElement>('Montant').value).toBe('40');
    expect(screen.getByLabelText<HTMLInputElement>('Quand').value).toBe('2026-12-10');
    expect(screen.getByRole('button', { name: 'Reçu par Moi' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    await user.click(screen.getByRole('button', { name: 'Oui, abandonner' }));
    expect(location.history.at(-1)).toMatch(/\/operations\/op-chalet$/);
    expect(posted).toStrictEqual([]);
  });

  it('says in the form that the income will not count while its expense, deleted meanwhile, stays so', async () => {
    const { user, changes } = await openChalet();
    await user.click(opener());
    await user.click(inSheet('Répartir autrement'));
    changes.push(refundedChalet().chaletDeleted);
    online();
    expect(await screen.findByText("Ce revenu ne comptera pas tant qu'elle est supprimée.")).toBeDefined();
    expect(plain(screen.getByText(/^Pour « Chalet »/).parentElement)).toContain('Pour « Chalet », dépense supprimée');
  });

  it('opens from the sheet of the deletion too, in its place', async () => {
    const { user } = await openChalet();
    await user.click(screen.getByRole('button', { name: 'Supprimer la dépense' }));
    await user.click(screen.getByRole('button', { name: "Indiquer l'argent rendu" }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(tabs()[0]).toBe('Tout · 90,00 €');
  });

  it('is offered by the deletion while something is left to give back, and no more after', async () => {
    const offered = () => screen.queryByRole('button', { name: "Indiquer l'argent rendu" });
    const { user, changes } = await openChalet([refund]);
    await user.click(screen.getByRole('button', { name: 'Supprimer la dépense' }));
    expect(offered()).not.toBeNull();
    changes.push(income('op-rest', 6_000));
    online();
    await waitFor(() => {
      expect(offered()).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: 'Supprimer « Chalet » ?' })).toBeDefined();
  });
});

describe('what was given back, under the day of the expense', () => {
  const line = (name: RegExp) => plain(screen.getByText(name).parentElement);

  it('leads to the only income, in the singular under 2 €', async () => {
    await openChalet([income('op-small', 150)]);
    expect(line(/rendu$/)).toBe('1,50 € rendu reste 88,50 €');
    expect(screen.getByRole('link', { name: /rendu$/ }).getAttribute('href')).toMatch(/\/operations\/op-small$/);
  });

  it('lists several, the latest first, each leading to its detail', async () => {
    const { user } = await openChalet([refund, income('op-second', 1_000)]);
    expect(line(/en 2 fois$/)).toBe('40,00 € rendus en 2 fois reste 50,00 €');
    await user.click(screen.getByRole('button', { name: /en 2 fois$/ }));
    const list = within(screen.getByRole('dialog', { name: /^40,00\s€ rendus pour « Chalet »$/ }));
    expect(list.getAllByRole('link').map((link) => link.getAttribute('href')?.split('/').at(-1))).toStrictEqual(['op-second', 'op-refund']);
    expect(list.getAllByRole('listitem').map(plain)).toStrictEqual([
      expect.stringContaining('10,00 € reçus par moi'),
      expect.stringContaining('30,00 € reçus par Alice'),
    ]);
    await user.click(list.getAllByRole('link')[1] ?? document.body);
    expect(await screen.findByRole('heading', { level: 1, name: 'Revenu' })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    // Back on the expense, nobody asked for the list.
    await user.click(screen.getByRole('link', { name: /^Pour « Chalet »/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dépense' })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says what came back beyond the expense, so that a return noted twice is seen', async () => {
    await openChalet([income('op-a', 9_000), income('op-b', 9_000)]);
    expect(line(/en 2 fois$/)).toBe('180,00 € rendus en 2 fois 90,00 € de plus');
    expect(screen.queryByRole('button', { name: 'Annulée ou remboursée ?' })).toBeNull();
  });

  it('says nothing on an expense without an income', async () => {
    await openChalet();
    expect(screen.queryByText(/ rendus?( |$)|^reste/)).toBeNull();
  });

  it('is not offered on an income', async () => {
    await openChalet([refund], '/operations/op-refund');
    expect(screen.getByRole('button', { name: 'Supprimer le revenu' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Annulée ou remboursée ?' })).toBeNull();
  });
});
