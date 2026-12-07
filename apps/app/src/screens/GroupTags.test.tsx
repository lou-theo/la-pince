import { type Change, type GroupResponse, groupResponseSchema } from '@la-pince/core';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { change, fakeServer, json } from '../testing/fake-server.ts';
import { testGroup, testTaggedGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { cutNetwork } from '../testing/network.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-group-tags-tests-0000';
const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');
const expense = (id: string, tags: object) => change({ id, date: '2026-11-05', title: `Dépense ${id}`, tags });
const changes = [
  expense('a', { category: 't-groceries' }),
  expense('b', { category: 't-groceries', place: 't-mountain' }),
  expense('c', { category: 't-cinema' }),
  // A reimbursement never counts.
  change({ id: 'd', date: '2026-11-05', kind: 'reimbursement' }),
];

async function open(path: string, { group = testTaggedGroup, more = changes }: { group?: GroupResponse; more?: Change[] } = {}) {
  const server = fakeServer({ token, group, changes: more });
  await rememberMember(token, 'm2');
  const location = renderApp(`/g/${token}${path}`, server.fetch);
  await screen.findByRole('heading', { level: 1 });
  return { user: userEvent.setup(), location, server };
}

const section = (name: string) => screen.getByRole('heading', { level: 2, name: new RegExp(`^${name}`) }).closest('section') ?? document.body;
const lines = (name: string) =>
  within(section(name))
    .queryAllByRole('listitem')
    .map((line) => line.textContent);
const toggle = (name: string) => within(section(name)).getByRole('button', { expanded: true }).getAttribute('aria-expanded') ?? 'none';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the line of the group’s tags', () => {
  it('says how many it offers, archived ones aside, and its types, and opens their screen from the tab Le groupe', async () => {
    const { user, location } = await open('/moi/groupe');
    const line = screen.getByRole('link', { name: 'Étiquettes du groupe' });
    expect(line.textContent).toContain('Étiquettes du groupe · 3');
    expect(line.textContent).toContain('Catégorie, Lieu');
    await user.click(line);
    expect(at(location)).toBe('/moi/groupe/etiquettes');
    expect(screen.getByRole('heading', { level: 1, name: 'Étiquettes du groupe' })).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour au groupe' }));
    expect(at(location)).toBe('/moi/groupe');
  });

  it('says « Aucun type » for a group without one, on an instance without photos too', async () => {
    await open('/moi/groupe', { group: groupResponseSchema.parse({ ...testGroup, tagTypes: [], tags: [] }), more: [] });
    const line = screen.getByRole('link', { name: 'Étiquettes du groupe' });
    expect(line.textContent).toContain('Étiquettes du groupe · 0');
    expect(line.textContent).toContain('Aucun type');
  });
});

describe('the screen of the group’s tags', () => {
  it('unfolds the first type on its tags by name, how many expenses carry each, and its archived ones on demand', async () => {
    const { user } = await open('/moi/groupe/etiquettes');
    expect(screen.getByRole('heading', { level: 2, name: 'Catégorie · 2' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: 'Lieu · 1' })).toBeDefined();
    expect(lines('Catégorie')).toStrictEqual(['Courses2 dépenses', 'Restaurantpas encore utilisée']);
    expect(lines('Lieu')).toStrictEqual([]);
    const archived = within(section('Catégorie')).getByRole('button', { name: 'Archivées · 1' });
    expect(archived.getAttribute('aria-expanded')).toBe('false');
    await user.click(archived);
    expect(archived.getAttribute('aria-expanded')).toBe('true');
    expect(lines('Catégorie')).toStrictEqual(['Courses2 dépenses', 'Restaurantpas encore utilisée', 'Cinémaarchivée · 1 dépense']);
  });

  it('unfolds one type at a time, kept in the address, a second touch folding it', async () => {
    const { user, location } = await open('/moi/groupe/etiquettes');
    await user.click(within(section('Lieu')).getByRole('button', { name: /^Lieu/ }));
    expect(at(location)).toBe('/moi/groupe/etiquettes?type=place');
    expect(toggle('Lieu')).toBe('true');
    expect(
      within(section('Catégorie'))
        .getByRole('button', { name: /^Catégorie/ })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    expect(lines('Lieu')).toStrictEqual(['Montagne1 dépense']);
    expect(lines('Catégorie')).toStrictEqual([]);
    await user.click(within(section('Lieu')).getByRole('button', { name: /^Lieu/ }));
    expect(at(location)).toBe('/moi/groupe/etiquettes?type=');
    expect(screen.queryAllByRole('button', { expanded: true })).toHaveLength(0);
  });

  it('opens on the type the address names, the way back from a tag', async () => {
    await open('/moi/groupe/etiquettes?type=place');
    expect(lines('Lieu')).toStrictEqual(['Montagne1 dépense']);
    expect(lines('Catégorie')).toStrictEqual([]);
  });

  it('opens on the first type when the address names one the group no longer has', async () => {
    await open('/moi/groupe/etiquettes?type=gone');
    expect(lines('Catégorie')).toStrictEqual(['Courses2 dépenses', 'Restaurantpas encore utilisée']);
  });

  it('shows every tag found under its type by name or keyword, archived ones marked, and says when none is', async () => {
    const { user } = await open('/moi/groupe/etiquettes');
    const search = screen.getByRole('searchbox', { name: 'Chercher une étiquette' });
    await user.type(search, 'super');
    expect(lines('Catégorie')).toStrictEqual(['Courses2 dépenses']);
    expect(screen.queryByRole('heading', { level: 2, name: /^Lieu/ })).toBeNull();
    await user.clear(search);
    await user.type(search, 'cin');
    expect(lines('Catégorie')).toStrictEqual(['Cinémaarchivée · 1 dépense']);
    await user.clear(search);
    await user.type(search, 'plage');
    expect(screen.getByText('Aucune étiquette pour « plage »')).toBeDefined();
  });

  it('says « Aucun type » for a group without one', async () => {
    await open('/moi/groupe/etiquettes', { group: groupResponseSchema.parse({ ...testGroup, tagTypes: [], tags: [] }), more: [] });
    expect(screen.getByText('Aucun type')).toBeDefined();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});

describe('adding a tag', () => {
  it('creates a tag by its name in place, the id drawn at the opening, then closes the field on the line of the new tag', async () => {
    const { user, server } = await open('/moi/groupe/etiquettes');
    await user.click(screen.getByRole('button', { name: 'Ajouter une étiquette dans Catégorie' }));
    const field = screen.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' });
    expect(document.activeElement).toBe(field);
    await user.type(field, '  Bar  {Enter}');
    expect(await screen.findByText('Bar')).toBeDefined();
    expect(screen.queryByRole('textbox', { name: 'Nom de la nouvelle étiquette' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ajouter une étiquette dans Catégorie' }));
    expect(lines('Catégorie')).toStrictEqual(['Barpas encore utilisée', 'Courses2 dépenses', 'Restaurantpas encore utilisée']);
    const created = server.group().tags?.find((tag) => tag.name === 'Bar');
    expect(created).toMatchObject({ type: 'category', keywords: [], archived: false });
    expect(screen.getByRole('link', { name: 'Retour au groupe' })).toBeDefined();
  });

  it('says a name taken in the type, an archived one included, before sending, and keeps what was typed', async () => {
    const { user, server } = await open('/moi/groupe/etiquettes');
    await user.click(screen.getByRole('button', { name: 'Ajouter une étiquette dans Catégorie' }));
    const field = screen.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' });
    await user.type(field, 'CINEMA');
    expect(screen.getByRole('alert').textContent).toBe('Déjà prise par « Cinéma », archivée (majuscules et accents ne comptent pas).');
    expect(screen.getByRole('button', { name: 'Ajouter' }).hasAttribute('disabled')).toBe(true);
    await user.clear(field);
    await user.type(field, 'courses');
    expect(screen.getByRole('alert').textContent).toBe('Déjà prise par « Courses » (majuscules et accents ne comptent pas).');
    await user.keyboard('{Enter}');
    expect(server.calls.filter((call) => call.endsWith('/tags'))).toHaveLength(0);
    expect(field).toHaveProperty('value', 'courses');
  });

  it('closes by Escape or « Annuler » without sending', async () => {
    const { user, server } = await open('/moi/groupe/etiquettes');
    await user.click(screen.getByRole('button', { name: 'Ajouter une étiquette dans Catégorie' }));
    await user.type(screen.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' }), 'Bar{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Ajouter une étiquette dans Catégorie' }));
    expect(screen.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' })).toHaveProperty('value', '');
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(server.calls.filter((call) => call.endsWith('/tags'))).toHaveLength(0);
  });

  it('says why the server refused it, what was typed staying to try again', async () => {
    const server = fakeServer({
      token,
      group: testTaggedGroup,
      changes,
      answer: (url) => (url.endsWith('/tags') ? Promise.resolve(json({ error: 'too_many_tags' }, 409)) : undefined),
    });
    await rememberMember(token, 'm2');
    renderApp(`/g/${token}/moi/groupe/etiquettes`, server.fetch);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Ajouter une étiquette dans Catégorie' }));
    await user.type(screen.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' }), 'Bar{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Le groupe a déjà 500 étiquettes, le plus possible.');
    expect(screen.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' })).toHaveProperty('value', 'Bar');
  });

  it('sends the same id again after an answer lost, the name changed and changed back, so that the tag the first try created is found', async () => {
    const server = fakeServer({ token, group: testTaggedGroup, changes });
    const sent: unknown[] = [];
    let lose = true;
    const fetchFn: typeof server.fetch = async (url, init) => {
      if (url.endsWith('/tags')) {
        sent.push(JSON.parse(typeof init?.body === 'string' ? init.body : 'null'));
        if (lose) {
          lose = false;
          // Written, then the answer lost on the way back.
          await server.fetch(url, init);
          throw new TypeError('Failed to fetch');
        }
      }
      return server.fetch(url, init);
    };
    await rememberMember(token, 'm2');
    renderApp(`/g/${token}/moi/groupe/etiquettes`, fetchFn);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Ajouter une étiquette dans Catégorie' }));
    await user.type(screen.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' }), 'Bar{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    await user.type(screen.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' }), 's{Backspace}');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByText('Bar')).toBeDefined();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toStrictEqual(sent[0]);
    expect(server.group().tags?.filter((tag) => tag.name === 'Bar')).toHaveLength(1);
  });

  it('sends a name changed after an answer lost under a new id, which the server would answer as a replay of the first name', async () => {
    const server = fakeServer({ token, group: testTaggedGroup, changes });
    const sent: { id: string; name: string }[] = [];
    let lose = true;
    const fetchFn: typeof server.fetch = async (url, init) => {
      if (url.endsWith('/tags')) {
        sent.push(JSON.parse(typeof init?.body === 'string' ? init.body : 'null') as { id: string; name: string });
        if (lose) {
          lose = false;
          await server.fetch(url, init);
          throw new TypeError('Failed to fetch');
        }
      }
      return server.fetch(url, init);
    };
    await rememberMember(token, 'm2');
    renderApp(`/g/${token}/moi/groupe/etiquettes`, fetchFn);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Ajouter une étiquette dans Catégorie' }));
    const field = screen.getByRole('textbox', { name: 'Nom de la nouvelle étiquette' });
    await user.type(field, 'Bar{Enter}');
    await screen.findByRole('alert');
    await user.type(field, 's{Enter}');
    await waitFor(() => {
      expect(server.group().tags?.map((tag) => tag.name)).toContain('Bars');
    });
    expect(sent.map((tag) => tag.name)).toStrictEqual(['Bar', 'Bars']);
    expect(sent[1]?.id).not.toBe(sent[0]?.id);
  });

  it('is greyed without network, the screen still open', async () => {
    await open('/moi/groupe/etiquettes');
    cutNetwork();
    expect(screen.getByRole('status').textContent).toMatch(/^Pas de réseau\./);
    expect(screen.getByRole('button', { name: 'Ajouter une étiquette dans Catégorie' }).hasAttribute('disabled')).toBe(true);
    expect(lines('Catégorie')).toStrictEqual(['Courses2 dépenses', 'Restaurantpas encore utilisée']);
  });
});
