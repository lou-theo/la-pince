import type { Change } from '@la-pince/core';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';

// Tests run at UTC-10, on the 10th of December 2026.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T20:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

// A link of its own for each opening: the copy an earlier one kept would show first.
let tests = 0;
const open = (path: string, more: Change[], options: Omit<NonNullable<Parameters<typeof openAsBruno>[2]>, 'more'> = {}) =>
  openAsBruno(`demo-token-of-the-expense-to-complete-${String((tests += 1))}`.padEnd(40, '0'), path, { ...options, more });

/** A bar of 60,00 € Alice paid for her and me, its `lines` the amounts fixed, `entry` and `fields` over it. */
let bars = 0;
const bar = (lines: Record<string, number> = {}, entry: object = {}, fields: Partial<Parameters<typeof change>[0]> = {}) => {
  bars += 1;
  return change({
    id: 'op-bar',
    date: '2026-12-08',
    title: 'Bar',
    author: 'm1',
    recordedAt: `2026-12-08T20:00:${String(bars % 60).padStart(2, '0')}Z`,
    entry: {
      version: 3,
      kind: 'expense',
      payer: 'm1',
      total: 6_000,
      participants: ['m1', 'm2'],
      lines: Object.entries(lines).map(([member, amount]) => ({ member, amount })),
      ...entry,
    },
    ...fields,
  });
};
const complete = () => bar({ m1: 1_000, m2: 5_000 });
const gone = () => change({ id: 'op-bar', date: '2026-12-08', title: 'Bar', author: 'm1', deleted: true });
/** The changes as the versions of their operations, each created by its first. */
const versions = (...changes: Change[]): Change[] => {
  const created = new Map<string, number>();
  return changes.map((one) => {
    const createdSeq = created.get(one.id) ?? one.seq;
    created.set(one.id, createdSeq);
    return { ...one, createdSeq };
  });
};
/** 20,00 € given back on the bar, received by Alice for her and me. */
const refund = () =>
  change({
    id: 'op-refund',
    date: '2026-12-09',
    title: 'Geste',
    kind: 'income',
    refundOf: 'op-bar',
    payer: 'm1',
    lines: [
      ['m1', 1_000],
      ['m2', 1_000],
    ],
  });

const plain = (element: Element) => spokenText(element).replace(/\s+/g, ' ');
const line = (name: RegExp) => plain(screen.getByRole('link', { name }));
const page = () => plain(document.body);

describe('an expense to complete in the list', () => {
  it('has its line with what was paid, « À compléter » in place of my part, and the income given back on it what it waits for', async () => {
    await open('/', [bar({ m1: 1_000 }), refund()]);
    expect(line(/^Bar/)).toMatch(/60,00 €.*À compléter$/);
    expect(line(/^Bar/)).not.toMatch(/Pas concerné|Ma part/);
    expect(line(/^Geste/)).toMatch(/20,00 €.*En attente de « Bar »$/);
  });

  it('is kept by « Me concerne », its result counted as a line', async () => {
    const { user } = await open('/', [bar({ m1: 1_000 }), bar({}, { participants: ['m1', 'm3'] }, { id: 'op-other', title: 'Sans moi' })]);
    await user.click(screen.getByRole('button', { name: /Me concerne/ }));
    expect(screen.getByRole('link', { name: /^Bar/ })).toBeDefined();
    expect(screen.queryByRole('link', { name: /^Sans moi/ })).toBeNull();
  });

  it.each(['/soldes', '/stats'])('changes nothing of %s, with its income', async (path) => {
    await open(path, []);
    const without = page();
    cleanup();
    await open(path, [bar({ m1: 1_000 }), refund()]);
    expect(page()).toBe(without);
  });
});

describe('the detail of an expense to complete', () => {
  it('says what is left to give out, what is fixed and who has nothing yet, without « Modifier » nor a way to give money back', async () => {
    await open('/operations/op-bar', [bar({ m1: 1_000 })]);
    expect(page()).toMatch(/À compléter : il reste 50,00 € à attribuer\. Pas encore dans les soldes\./);
    const lines = within(screen.getByRole('region', { name: 'Répartition' }))
      .getAllByRole('listitem')
      .map(plain);
    expect(lines).toStrictEqual(['Moià compléter', 'Alice10,00 €']);
    expect(screen.queryByRole('link', { name: 'Modifier' })).toBeNull();
    expect(screen.queryByText(/Annulée ou remboursée/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Supprimer la dépense' })).toBeDefined();
  });

  const dish = (id: string, amount: number, members: string[], fields: object = {}) => ({ id, label: `Plat ${id}`, amount, members, ...fields });
  const trio = ['m1', 'm2', 'm3'];
  it.each([
    ["À compléter : Chloé n'a rien pris.", { items: [dish('a', 6_000, ['m1', 'm2'])], participants: trio }],
    ["À compléter : Alice et Chloé n'ont rien pris.", { items: [dish('a', 6_000, ['m2'])], participants: trio }],
    ["À compléter : je n'ai rien pris.", { items: [dish('a', 6_000, ['m1'])] }],
    ["À compléter : Chloé et moi n'avons rien pris.", { items: [dish('a', 6_000, ['m1'])], participants: trio }],
  ])('%s', async (text, entry) => {
    await open('/operations/op-bar', [bar({}, entry)]);
    expect(page()).toContain(`${text} Donner un plat ou un montant à chacun, ou décocher qui n'a rien pris. Pas encore dans les soldes.`);
  });

  it('says a dish nobody took « à attribuer », and names who shares one whose parts are not exact', async () => {
    const items = [dish('a', 1_001, ['m1', 'm2']), dish('b', 1_000, ['m1', 'm2']), dish('c', 2_000, [])];
    await open('/operations/op-bar', [bar({}, { items })]);
    const dishes = within(screen.getByRole('region', { name: 'Répartition' }))
      .getAllByRole('listitem')
      .map(plain);
    expect(dishes).toHaveLength(3);
    expect(dishes[0]).toMatch(/pour Alice et moi/);
    expect(dishes[1]).toMatch(/5,00 € chacun/);
    expect(dishes[2]).toMatch(/à attribuer/);
  });

  it('cannot be modified yet, said at its address', async () => {
    await open('/operations/op-bar/modifier', [bar()]);
    expect(await screen.findByText('Cette dépense est à compléter, elle ne peut pas encore être modifiée.')).toBeDefined();
  });

  it('is deleted from the list, the money given back with it, without a word of the balances', async () => {
    const { user, posted } = await open('/operations/op-bar', [bar(), refund()]);
    await user.click(screen.getByRole('button', { name: 'Supprimer la dépense' }));
    const sheet = screen.getByRole('dialog');
    expect(plain(sheet)).toContain('Elle disparaît de la liste pour tous. Les 20,00 € rendus seront supprimés aussi.');
    await user.click(within(sheet).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => {
      expect(posted).toMatchObject([{ id: 'op-bar', deleted: true }]);
    });
  });

  it('shows as any other expense once it misses nothing', async () => {
    await open('/operations/op-bar', [complete()]);
    expect(page()).toMatch(/Bar.*60,00/);
    expect(page()).not.toMatch(/compléter/);
    expect(screen.getByRole('link', { name: 'Modifier' })).toBeDefined();
  });
});

describe('the income given back on an expense to complete', () => {
  it('leads to the expense it waits for, and can still be modified', async () => {
    await open('/operations/op-refund', [bar(), refund()]);
    const link = screen.getByRole('link', { name: 'En attente de « Bar » : pas encore dans les soldes.' });
    expect(link.getAttribute('href')).toMatch(/\/operations\/op-bar$/);
    expect(screen.getByRole('link', { name: 'Modifier' })).toBeDefined();
  });

  it('names its expense in its form, not said deleted', async () => {
    await open('/operations/op-refund/modifier', [bar(), refund()]);
    expect(page()).toContain("Ce revenu ne compte pas tant qu'elle est à compléter.");
    expect(page()).not.toContain('dépense supprimée');
  });

  it('is deleted alone, without a word of the balances', async () => {
    const { user } = await open('/operations/op-refund', [bar(), refund()]);
    await user.click(screen.getByRole('button', { name: 'Supprimer le revenu' }));
    expect(plain(screen.getByRole('dialog'))).toContain('Il disparaît de la liste pour tous.');
  });
});

describe('the history of an expense to complete', () => {
  it('says each time it was completed or opened again, what was entered, and opens its versions', async () => {
    const changes = versions(bar({ m1: 1_000 }), complete(), bar({ m1: 1_000 }, { participants: ['m1', 'm2', 'm3'] }));
    const { user } = await open('/operations/op-bar/historique', changes);
    const cards = screen.getAllByRole('button', { name: /Version \d/ });
    expect(plain(cards[0] ?? document.body)).toMatch(/à compléter/);
    expect(plain(cards[1] ?? document.body)).toMatch(/complète/);
    await user.click(cards[0] ?? document.body);
    expect(page()).toMatch(/Participant ajouté : Chloé/);
    expect(page()).toMatch(/50,00 € devient aucun/);
    await user.click(screen.getByRole('link', { name: /^Voir la version 3/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Version 3 / 3' })).toBeDefined();
    expect(page()).toMatch(/À compléter : il reste 50,00 € à attribuer\./);
    // What holds of the expense now is not said of a version.
    expect(page()).not.toMatch(/Pas encore dans les soldes/);
  });

  it.each([
    ['complete, over one to complete', () => [complete(), bar({ m1: 1_000 })], 'Elle est de nouveau complète et compte dans les soldes.'],
    ['to complete, over a complete one', () => [bar({ m1: 1_000 }), complete()], 'Elle redevient à compléter et sort des soldes.'],
    [
      'to complete, with money given back',
      () => [bar({ m1: 1_000 }), complete(), refund()],
      "Elle redevient à compléter et sort des soldes, avec l'argent rendu.",
    ],
    ['to complete, once deleted', () => [bar({ m1: 1_000 }), complete(), gone()], 'Elle revient à compléter, hors des soldes.'],
  ])('asks to restore a version %s, saying what it does to the balances', async (_, changes, sentence) => {
    const { user, posted } = await open('/operations/op-bar/historique', versions(...changes()));
    await user.click(screen.getByRole('button', { name: /Version 1/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 1' }));
    const sheet = screen.getByRole('dialog');
    expect(plain(sheet)).toContain(sentence);
    await user.click(within(sheet).getByRole('button', { name: 'Restaurer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    // « Annuler » brings back what was there.
    await user.click(await screen.findByRole('button', { name: 'Annuler cette restauration' }));
    await waitFor(() => {
      expect(posted).toHaveLength(2);
    });
  });

  it('once deleted, comes back to complete, and its income waiting for it', async () => {
    const { user } = await open('/operations/op-bar', versions(bar(), gone()));
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    expect(plain(screen.getByRole('dialog'))).toContain('et reste à compléter.');
  });

  it('says of an income restored on it that it waits for it', async () => {
    const given = refund();
    const { user } = await open('/operations/op-refund', [
      bar(),
      given,
      change({ id: 'op-refund', date: '2026-12-09', title: 'Geste', author: 'm1', deleted: true, createdSeq: given.createdSeq }),
    ]);
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    expect(plain(screen.getByRole('dialog'))).toContain('et attend que « Bar » soit complète pour compter.');
  });
});

describe('an expense to complete waiting to be sent', () => {
  it('is not among the entries the balances count', async () => {
    const { user } = await open('/operations/op-refund', [bar(), refund()], { down: (_, init) => init?.method === 'POST' });
    await user.click(screen.getByRole('button', { name: 'Supprimer le revenu' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
    await user.click(await screen.findByRole('link', { name: /Soldes/ }));
    expect(page()).not.toMatch(/Ces soldes comptent/);
  });
});
