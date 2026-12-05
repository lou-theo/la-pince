import { groupResponseSchema } from '@la-pince/core';
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { phoneGroupsKey } from '../storage/phoneGroups.ts';
import { change, fakeServer } from '../testing/fake-server.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-groups-sheet-tests-0-ab';
const group = groupResponseSchema.parse({
  title: 'Week-end',
  members: [
    { id: 'm1', name: 'Alice' },
    { id: 'm2', name: 'Bruno' },
  ],
});
// Bruno owes Alice 5,00 €.
const changes = [change({ id: 'op-1', date: '2026-11-05', payer: 'm1', lines: [['m2', 500]] })];

const other = (name: string) => `demo-token-of-the-groups-sheet-tests-${name.replaceAll(' ', '-')}`.padEnd(40, '0');
const entry = (name: string, openedAt: number, fields: Record<string, unknown> = {}) => ({
  token: other(name),
  title: name,
  archived: false,
  openedAt,
  ...fields,
});

/** Opens the group as Bruno, the phone already holding `known`, then the sheet of my groups from the title. */
async function openSheet(known: readonly unknown[], { archived = false } = {}) {
  localStorage.setItem(phoneGroupsKey, JSON.stringify({ version: 1, groups: [...known, { token, archived, openedAt: 1 }] }));
  await rememberMember(token, 'm2');
  const location = renderApp(`/g/${token}/soldes`, fakeServer({ token, group, changes }).fetch);
  await screen.findByText('Je suis Bruno');
  await userEvent.click(screen.getByRole('button', { name: 'Week-end, changer de groupe' }));
  return { sheet: screen.getByRole('dialog', { name: 'Mes groupes' }), location };
}

// The amounts' spaces as plain ones: `formatCents` puts unbreakable ones.
const rowNames = (list: HTMLElement) =>
  within(list)
    .getAllByRole('link')
    .map((row) => row.textContent.replace(/\s/gu, ' '));

describe('sheet of my groups', () => {
  it("lists the phone's groups, the one shown first and checked, each with my balance as the list keeps it", async () => {
    const { sheet } = await openSheet([
      entry('Ski', 30, { balance: { member: 'm1', cents: 4250 }, icon: '🎿' }),
      entry('Coloc', 20, { balance: { member: 'm1', cents: 0 } }),
      entry('Bretagne', 40, { balance: { member: 'm1', cents: -1200 } }),
      entry('Sans moi', 10),
      entry('Lien mort', 5, { balance: { member: 'm1', cents: -300 }, notFound: true }),
      { token: other('Repris'), archived: false, openedAt: 0 },
    ]);
    const [list] = within(sheet).getAllByRole('list');
    expect(rowNames(list ?? sheet)).toStrictEqual([
      'Week-endJe dois 5,00 €',
      'BretagneJe dois 12,00 €',
      '🎿SkiEn positif de 42,50 €',
      'ColocÀ jour',
      'Sans moi',
      'Lien mortCe lien ne marche plus',
      'Nom pas encore connu',
    ]);
    const rows = within(sheet).getAllByRole('link');
    expect(rows.map((row) => row.getAttribute('aria-current'))).toStrictEqual(['true', null, null, null, null, null, null, null]);
    // Without an icon, the mascot.
    expect(rows[1]?.querySelector('img')?.getAttribute('src')).toBe('/logo.svg');
    expect(
      within(sheet)
        .getByRole('link', { name: /Rejoindre ou créer un groupe/ })
        .getAttribute('href'),
    ).toBe('/lien');
    expect(within(sheet).queryByRole('button', { name: /Archivés/ })).toBeNull();
  });

  it('shows the image of an emoji of the group as icon, and the mascot once it fails', async () => {
    const { sheet } = await openSheet([entry('Ski', 30, { icon: { emoji: 'e1', image: 'AAAAAAAAAAAAAAAAAAAAAA' } })]);
    const image = within(sheet).getAllByRole('link')[1]?.querySelector('img');
    expect(image?.getAttribute('src')).toBe(`/api/groups/${other('Ski')}/emoji/e1/images/AAAAAAAAAAAAAAAAAAAAAA`);
    image?.dispatchEvent(new Event('error'));
    await waitFor(() => {
      expect(within(sheet).getAllByRole('link')[1]?.querySelector('img')?.getAttribute('src')).toBe('/logo.svg');
    });
  });

  it('folds the archived groups under their count, and unfolds them on a touch', async () => {
    const { sheet } = await openSheet([entry('Corse', 30, { archived: true }), entry('Ski', 20)]);
    const fold = within(sheet).getByRole('button', { name: 'Archivés · 1' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(within(sheet).queryByRole('link', { name: /Corse/ })).toBeNull();
    await userEvent.click(fold);
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(within(sheet).getByRole('link', { name: /Corse/ })).toBeDefined();
  });

  it('unfolds the archived groups at once when the group shown is one of them, checked there', async () => {
    const { sheet } = await openSheet([entry('Corse', 30, { archived: true }), entry('Ski', 20)], { archived: true });
    expect(within(sheet).getByRole('button', { name: 'Archivés · 2' }).getAttribute('aria-expanded')).toBe('true');
    const [active, archived] = within(sheet).getAllByRole('list');
    expect(rowNames(active ?? sheet)).toStrictEqual(['Ski']);
    expect(rowNames(archived ?? sheet)).toStrictEqual(['Week-endJe dois 5,00 €', 'Corse']);
  });

  it('opens another group on a touch, and only closes for the group shown', async () => {
    const { sheet, location } = await openSheet([entry('Ski', 30)]);
    await userEvent.click(within(sheet).getByRole('link', { name: /Week-end/ }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(location.history.at(-1)).toBe(`/g/${token}/soldes`);

    await userEvent.click(screen.getByRole('button', { name: 'Week-end, changer de groupe' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Mes groupes' })).getByRole('link', { name: /Ski/ }));
    expect(location.history.at(-1)).toBe(`/g/${other('Ski')}`);
  });

  it('closes when the screen is left by the back gesture, the group staying the same, and does not open again on coming back', async () => {
    const { location } = await openSheet([entry('Ski', 30)]);
    act(() => {
      location.navigate(`/g/${token}`);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.querySelector('dialog[open]')).toBeNull();
    act(() => {
      location.navigate(`/g/${token}/soldes`);
    });
    await screen.findByText('Je suis Bruno');
    expect(screen.queryByRole('dialog', { name: 'Mes groupes', hidden: true })).toBeNull();
  });

  it('shows no empty list when the only group is the one shown, archived', async () => {
    const { sheet } = await openSheet([], { archived: true });
    const lists = within(sheet).getAllByRole('list');
    expect(lists).toHaveLength(1);
    expect(rowNames(lists[0] ?? sheet)).toStrictEqual(['Week-endJe dois 5,00 €']);
  });
});
