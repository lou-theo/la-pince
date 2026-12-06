import { type Change, type GroupResponse, groupResponseSchema, MAX_GROUP_EMOJI } from '@la-pince/core';
import { fireEvent, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { change, fakeServer } from '../testing/fake-server.ts';
import { testGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { cutNetwork } from '../testing/network.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-group-emoji-list-tests';
const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');
const image = 'AAAAAAAAAAAAAAAAAAAAAA';
const withEmoji = groupResponseSchema.parse({
  ...testGroup,
  photos: true,
  icon: { group: 'e-duck' },
  emoji: [
    { id: 'e-chef', name: 'Tête de chef', keywords: ['cuisine'], image },
    { id: 'e-duck', name: 'canard de bain', keywords: [], image },
    { id: 'e-ball', name: 'Le boulet', keywords: ['poids'], image },
    { id: 'e-long', name: 'Un nom long qui passe sur deux lignes au moins', keywords: [], image },
    { id: 'e-old', name: 'Ancien bar', keywords: [], deleted: true, replacement: { group: 'e-chef' } },
  ],
});
const expense = (id: string, emoji: unknown) => change({ id, date: '2026-11-05', title: `Dépense ${id}`, emoji });
const changes = [
  expense('a', { group: 'e-chef' }),
  expense('b', { group: 'e-chef' }),
  // Deleted for the chef: counted for it.
  expense('c', { group: 'e-old' }),
  expense('d', { group: 'e-ball' }),
  // A reimbursement shows 🤝: not counted.
  change({ id: 'e', date: '2026-11-05', kind: 'reimbursement', emoji: { group: 'e-ball' } }),
];

async function open(path: string, { group = withEmoji, more = changes }: { group?: GroupResponse; more?: Change[] } = {}) {
  const server = fakeServer({ token, group, changes: more });
  await rememberMember(token, 'm2');
  const location = renderApp(`/g/${token}${path}`, server.fetch);
  await screen.findByRole('heading', { level: 1 });
  return { user: userEvent.setup(), location };
}

const lines = () =>
  within(screen.getByRole('region', { name: /emoji$/ }))
    .getAllByRole('listitem')
    .map((line) => line.textContent);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the line of the emoji of the group', () => {
  it('says how many are alive and opens their screen, from the tab Le groupe', async () => {
    const { user, location } = await open('/moi/groupe');
    const line = screen.getByRole('link', { name: 'Emoji du groupe' });
    expect(line.textContent).toContain('Emoji du groupe · 4');
    expect(line.textContent).toContain('Têtes, blagues, à utiliser partout');
    // The first four in the order of their names.
    expect(line.querySelectorAll('img')).toHaveLength(4);
    await user.click(line);
    expect(at(location)).toBe('/moi/groupe/emoji');
    expect(screen.getByRole('heading', { level: 1, name: 'Emoji du groupe' })).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour au groupe' }));
    expect(at(location)).toBe('/moi/groupe');
  });

  it('is absent from an instance that keeps no images, whose screen of emoji is unknown', async () => {
    await open('/moi/groupe', { group: groupResponseSchema.parse({ ...withEmoji, photos: undefined }) });
    expect(screen.queryByRole('link', { name: 'Emoji du groupe' })).toBeNull();
  });
});

describe('the screen of the emoji of the group', () => {
  it('lists those alive in the order of their names, accents and case aside, each whole with how it is used', async () => {
    await open('/moi/groupe/emoji');
    expect(screen.getByRole('heading', { level: 2, name: '4 emoji' })).toBeDefined();
    expect(lines()).toStrictEqual([
      'canard de bainicône du groupe',
      'Le boulet1 dépense',
      'Tête de chef3 dépenses',
      'Un nom long qui passe sur deux lignes au moinspas encore utilisé',
    ]);
  });

  it('says the expenses and the icon together', async () => {
    await open('/moi/groupe/emoji', { more: [...changes, expense('f', { group: 'e-duck' })] });
    expect(lines()[0]).toBe('canard de bain1 dépense et icône du groupe');
  });

  it('finds an emoji by the start of its name or of a keyword, and says when none is found', async () => {
    await open('/moi/groupe/emoji');
    const search = screen.getByRole('searchbox', { name: 'Rechercher par nom ou mot-clé' });
    // Pasted rather than typed: one render.
    fireEvent.change(search, { target: { value: 'CUIS' } });
    expect(lines()).toStrictEqual(['Tête de chef3 dépenses']);
    expect(screen.getByRole('heading', { level: 2, name: '1 emoji' })).toBeDefined();
    fireEvent.change(search, { target: { value: 'tete bou' } });
    expect(screen.getByText('Aucun emoji pour « tete bou »')).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: '0 emoji' })).toBeDefined();
  });

  it('opens the import from the +', async () => {
    const { user, location } = await open('/moi/groupe/emoji');
    await user.click(screen.getByRole('link', { name: 'Importer un emoji' }));
    expect(at(location)).toBe('/moi/groupe/emoji/nouveau');
    expect(screen.getByRole('heading', { level: 1, name: 'Nouvel emoji' })).toBeDefined();
  });

  it('says the group has none yet', async () => {
    await open('/moi/groupe/emoji', { group: groupResponseSchema.parse({ ...testGroup, photos: true }) });
    expect(screen.getByText("Aucun emoji du groupe pour l'instant : importe une image avec le +.")).toBeDefined();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('greys the + without network, the list still shown', async () => {
    await open('/moi/groupe/emoji');
    cutNetwork();
    expect(screen.getByRole('button', { name: 'Importer un emoji' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('status').textContent).toMatch(/^Pas de réseau\./);
    expect(lines()).toHaveLength(4);
  });

  it('greys the + once the group holds the most emoji', async () => {
    const full = groupResponseSchema.parse({
      ...testGroup,
      photos: true,
      emoji: Array.from({ length: MAX_GROUP_EMOJI }, (_, index) => ({
        id: `f${String(index)}`,
        name: `Emoji ${String(index)}`,
        keywords: [],
        image,
      })),
    });
    await open('/moi/groupe/emoji', { group: full, more: [] });
    expect(screen.getByRole('button', { name: 'Importer un emoji' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Le groupe a 200 emoji, le plus possible.');
  });
});
