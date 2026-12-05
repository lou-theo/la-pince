import { type Change, groupResponseSchema } from '@la-pince/core';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, testGroup } from '../testing/group.ts';
import { spoken, spokenText } from '../testing/text.ts';
import operations from './Operations.module.css';
import { OperationVersion } from './OperationVersion.tsx';
import type { GroupView } from './view.ts';

// Each test its own link: the copy an earlier test kept would show first.
let tests = 0;
const nextToken = () => `demo-token-of-the-version-tests-${String((tests += 1))}`.padEnd(40, '0');

// Tests run at UTC-10, on the 5th of December 2026.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T20:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

// The dinner of the mock-ups, Bruno (who I am) in Agathe's place: added by Alice, a separate amount added by Chloé, then a new title by him.
const wine = { label: 'Vin', amount: 2_400, members: ['m2', 'm3'] };
const dinnerEntry = (total: number, items: readonly object[]) => ({
  version: 2,
  kind: 'expense',
  payer: 'm1',
  total,
  lines: [
    { member: 'm2', weightHundredths: 150 },
    { member: 'm1', weightHundredths: 100 },
    { member: 'm3', weightHundredths: 100 },
  ],
  items,
});
const dinner = (): Change[] => {
  const added = change({
    id: 'op-dinner',
    date: '2026-11-21',
    title: 'Dîner',
    author: 'm1',
    recordedAt: '2026-11-22T09:12:00Z',
    entry: dinnerEntry(8_401, [wine]),
  });
  const items = [wine, { amount: 600, members: ['m1', 'm2', 'm3'] }];
  const { createdSeq } = added;
  return [
    added,
    change({
      id: 'op-dinner',
      date: '2026-11-21',
      title: 'Dîner',
      author: 'm3',
      recordedAt: '2026-11-22T20:05:00Z',
      entry: dinnerEntry(9_001, items),
      createdSeq,
    }),
    change({
      id: 'op-dinner',
      date: '2026-11-21',
      title: 'Dîner du samedi',
      author: 'm2',
      recordedAt: '2026-11-23T04:30:00Z',
      entry: dinnerEntry(9_001, items),
      createdSeq,
    }),
  ];
};

/** The address of a version, by its id. */
const at = (revision: Change | undefined) => `/operations/${revision?.id ?? ''}/versions/${revision?.revisionId ?? ''}`;

/** What the bar says: the number of the version, then who wrote it and when. */
const bar = () => spokenText(screen.getByRole('heading', { level: 1 }).parentElement ?? document.body);

describe('one version of an operation', () => {
  it('shows the first version as it was: its title, amount and split, under a bar whose previous arrow is greyed', async () => {
    const versions = dinner();
    await openAsBruno(nextToken(), at(versions[0]), { more: versions });
    expect(bar()).toBe('Version 1 / 3Alice · 21 nov. 23:12');
    expect(screen.getByRole('heading', { level: 2, name: 'Dîner' })).toBeDefined();
    expect(screen.getByText(spoken('Montant 84,01 €'))).toBeDefined();
    expect(spokenText(screen.getByText(/^Payé par/).parentElement ?? document.body)).toBe('Payé par Alice84,01 €');
    // The shares of that version, as the core computes them: 1,5 part of what the wine leaves, and half the wine, for me.
    expect([...screen.getByRole('list', { name: 'Part de chacun' }).children].map(spokenText)).toStrictEqual([
      'Moidont 12,00 € à part1,5 part37,72 €',
      'Alice1 part17,15 €',
      'Chloédont 12,00 € à part1 part29,14 €',
    ]);
    expect(screen.getByRole('button', { name: 'Version précédente' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('link', { name: 'Version suivante' }).getAttribute('href')).toMatch(new RegExp(`${at(versions[1])}$`));
    // Neither the line of the history nor the deletion: a version is read, not changed.
    expect(screen.queryByRole('link', { name: /Historique$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Supprimer la dépense' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Modifier' })).toBeNull();
  });

  it('shows the current version, its next arrow greyed, and goes from one version to the other, the cross back to the history', async () => {
    const versions = dinner();
    const { user, location } = await openAsBruno(nextToken(), at(versions[2]), { more: versions });
    expect(bar()).toBe('Version 3 / 3Moi · 22 nov. 18:30');
    expect(screen.getByRole('heading', { level: 2, name: 'Dîner du samedi' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Version suivante' }).hasAttribute('disabled')).toBe(true);
    // Each arrow replaces the step before: back leads to the history in one step, whatever the number of steps.
    const steps = location.history.length;
    await user.click(screen.getByRole('link', { name: 'Version précédente' }));
    expect(location.history).toHaveLength(steps);
    expect(location.history.at(-1)).toMatch(new RegExp(`${at(versions[1])}$`));
    expect(bar()).toBe('Version 2 / 3Chloé · 22 nov. 10:05');
    expect(screen.getByText(spoken('Montant 90,01 €'))).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: 'Dîner' })).toBeDefined();
    await user.click(screen.getByRole('link', { name: "Retour à l'historique" }));
    expect(location.history.at(-1)).toMatch(/\/operations\/op-dinner\/historique$/);
  });

  it('shows a deletion as the operation it deleted, struck, with who deleted it and when', async () => {
    const added = change({
      id: 'op-pizza',
      date: '2026-11-28',
      title: 'Pizzas',
      payer: 'm1',
      lines: [
        ['m2', 1_200],
        ['m1', 2_650],
      ],
      author: 'm1',
    });
    const { createdSeq } = added;
    const deleted = change({
      id: 'op-pizza',
      date: '2026-11-28',
      title: 'Pizzas',
      author: 'm1',
      recordedAt: '2026-11-30T04:40:00Z',
      deleted: true,
      createdSeq,
    });
    await openAsBruno(nextToken(), at(deleted), { more: [added, { ...deleted, seq: deleted.seq + 100 }] });
    expect(bar()).toBe('Version 2 / 2Alice · 29 nov. 18:40');
    const title = screen.getByRole('heading', { level: 2, name: 'Pizzas' });
    expect(title.firstElementChild?.tagName).toBe('S');
    expect(screen.getByText(spoken('Montant 38,50 €')).lastElementChild?.tagName).toBe('S');
    expect(title.closest('header')?.classList.contains(operations.deletedHeader ?? '')).toBe(true);
    expect(spokenText(screen.getByText(/^Supprimée par/).parentElement ?? document.body)).toBe('Supprimée par Alice · dim. 29 nov. à 18:40');
    // What it deleted, as it was.
    expect(spokenText(screen.getByText(/^Payé par/).parentElement ?? document.body)).toBe('Payé par Alice38,50 €');
  });

  it('greys the previous arrow before a deletion written before any entry, which has nothing to show', async () => {
    const deleted = change({ id: 'op-late', date: '2026-11-21', title: 'Tard', author: 'm3', deleted: true });
    const added = change({
      id: 'op-late',
      date: '2026-11-21',
      title: 'Tard',
      payer: 'm1',
      lines: [['m2', 500]],
      author: 'm1',
      createdSeq: deleted.createdSeq,
    });
    await openAsBruno(nextToken(), at(added), { more: [deleted, added] });
    expect(bar()).toBe('Version 2 / 2Alice');
    expect(screen.getByRole('button', { name: 'Version précédente' }).hasAttribute('disabled')).toBe(true);
  });

  it('says Tricount, its mascot, for a version of the import, and who deleted a reimbursement in the masculine', async () => {
    const imported = change({ id: 'op-back', date: '2026-11-07', title: 'Rendu', payer: 'm3', lines: [['m2', 500]], kind: 'reimbursement' });
    const deleted = change({ id: 'op-back', date: '2026-11-07', title: 'Rendu', deleted: true, createdSeq: imported.createdSeq });
    const { user } = await openAsBruno(nextToken(), at(imported), { more: [imported, deleted] });
    expect(bar()).toBe('Version 1 / 2Dans Tricount');
    expect(document.querySelector(`img.${operations.mascot ?? ''}`)?.getAttribute('src')).toBe('/icon.svg');
    await user.click(screen.getByRole('link', { name: 'Version suivante' }));
    expect(spokenText(screen.getByText(/^Supprimé dans Tricount/))).toBe('Supprimé dans Tricount');
  });

  it('shows an emoji of the group deleted since by its replacement', async () => {
    const group = groupResponseSchema.parse({
      ...testGroup,
      emoji: [{ id: 'e-old', name: 'Ancien bar', keywords: [], deleted: true, replacement: '🍺' }],
    });
    const drinks = change({ id: 'op-drinks', date: '2026-11-21', title: 'Verres', payer: 'm1', lines: [['m2', 900]], emoji: { group: 'e-old' } });
    await openAsBruno(nextToken(), at(drinks), { group, more: [drinks] });
    expect(screen.getByText('🍺')).toBeDefined();
  });

  it('says so for a version the operation does not have', async () => {
    // An address by number, as the screen had before it named versions by their id, names none.
    await openAsBruno(nextToken(), '/operations/op-dinner/versions/1', { more: dinner() });
    expect(screen.getByText("Cette version n'existe pas.")).toBeDefined();
    expect(screen.getByRole('link', { name: "Retour à l'historique" })).toBeDefined();
  });

  it('numbers nothing until the phone has read every version', () => {
    const [, , current] = dinner();
    if (current === undefined) {
      throw new Error('three versions');
    }
    // Only what the screen reads of the group: the copy kept on the phone, shown before its versions are read.
    const view = {
      me: 'm2',
      members: testGroup.members,
      history: new Map([[current.id, [current]]]),
      historyComplete: false,
      outbox: [],
      groupEmoji: [],
    } as unknown as GroupView;
    render(<OperationVersion view={view} id="op-dinner" revision={current.revisionId} handoffRef={{ current: undefined }} />);
    expect(screen.getByText("L'historique n'est pas encore lu : il arrive à la prochaine synchronisation.")).toBeDefined();
    expect(screen.queryByText(/Version 1/)).toBeNull();
  });
});
