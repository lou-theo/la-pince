import type { ApiError } from '@la-pince/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Fetch } from '../sync/client.ts';
import { change, fakeServer, json } from '../testing/fake-server.ts';
import { testTaggedGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { cutNetwork } from '../testing/network.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-tag-opened-tests-00000';
const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');
const expense = (id: string, date: string, tags: object) => change({ id, date, title: `Dépense ${id}`, tags });
const changes = [
  expense('a', '2026-11-05', { category: 't-groceries' }),
  expense('b', '2026-11-07', { category: 't-groceries', place: 't-mountain' }),
  expense('c', '2026-11-05', { category: 't-cinema' }),
  // To complete, an expense counts as any other.
  change({
    id: 'e',
    date: '2026-11-08',
    title: 'Bar',
    tags: { category: 't-cinema' },
    entry: { version: 3, kind: 'expense', payer: 'm1', total: 6_000, participants: ['m1', 'm2'], lines: [] },
  }),
  // A reimbursement never counts.
  change({ id: 'd', date: '2026-11-05', kind: 'reimbursement' }),
];

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/** Opens `path` under the group as Bruno; records each edit sent; `answer` replaces the server's answer to an edit. */
async function open(path: string, { answer }: { answer?: (sent: Sent, init: RequestInit) => Promise<Response> | undefined } = {}) {
  const server = fakeServer({ token, group: testTaggedGroup, changes });
  const sent: Sent[] = [];
  const fetchFn: Fetch = (url, init) => {
    const method = init?.method;
    if (method !== undefined && method !== 'GET') {
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      const edit = { method, path: url.replace(`/api/groups/${token}`, ''), body };
      sent.push(edit);
      const replaced = answer?.(edit, init ?? {});
      if (replaced !== undefined) {
        return replaced;
      }
    }
    return server.fetch(url, init);
  };
  await rememberMember(token, 'm2');
  const location = renderApp(`/g/${token}${path}`, fetchFn);
  await screen.findByRole('heading', { level: 1 });
  return { user: userEvent.setup(), location, sent, server };
}

const deleteDialog = () => screen.getByRole('dialog', { name: /^Supprimer « .* »\s\?$/ });
const submit = () => within(deleteDialog()).getByRole('button', { name: /^(Supprimer|Envoi…)$/ });
const tagOf = (server: ReturnType<typeof fakeServer>, id: string) => server.group().tags?.find((tag) => tag.id === id);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a tag of the group opened', () => {
  it('opens from its line, with its name, its type, its use and its keywords, and goes back to the list on its type', async () => {
    const { user, location } = await open('/moi/groupe/etiquettes?type=place');
    await user.click(screen.getByRole('link', { name: /^Montagne/ }));
    expect(at(location)).toBe('/moi/groupe/etiquettes/t-mountain');
    expect(screen.getByRole('heading', { level: 1, name: 'Montagne' })).toBeDefined();
    expect(screen.getByText('Lieu').parentElement?.textContent).toBe('Lieu · 1 dépense');
    expect(screen.getByRole('group', { name: 'Mots-clés (facultatif)' }).getAttribute('aria-describedby')).not.toBeNull();
    expect(screen.getByText('Un titre qui les contient la propose.')).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour aux étiquettes du groupe' }));
    expect(at(location)).toBe('/moi/groupe/etiquettes?type=place');
    expect(screen.getByRole('button', { name: /^Lieu/ }).getAttribute('aria-expanded')).toBe('true');
  });

  it('says an archived tag, which it offers to bring back', async () => {
    await open('/moi/groupe/etiquettes/t-cinema');
    expect(screen.getByText('Catégorie').parentElement?.textContent).toBe('Catégorie · archivée · 2 dépenses');
    expect(screen.getByRole('button', { name: /^Désarchiver l'étiquette/ })).toBeDefined();
    expect(screen.getByText('de nouveau proposée à la saisie')).toBeDefined();
  });

  it('says a tag not used yet', async () => {
    await open('/moi/groupe/etiquettes/t-restaurant');
    expect(screen.getByText('Catégorie').parentElement?.textContent).toBe('Catégorie · pas encore utilisée');
  });

  it('renames it by the pencil, and refuses a name another tag of its type has, archived ones included, before sending', async () => {
    const { user, sent } = await open('/moi/groupe/etiquettes/t-restaurant');
    await user.click(screen.getByRole('button', { name: 'Renommer « Restaurant »' }));
    const field = screen.getByRole('textbox', { name: 'Nom' });
    fireEvent.change(field, { target: { value: 'CINEMA' } });
    expect(screen.getByRole('alert').textContent).toBe('Déjà prise par « Cinéma », archivée (majuscules et accents ne comptent pas).');
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    expect(sent).toStrictEqual([]);
    // A name of another type is free.
    fireEvent.change(field, { target: { value: 'Montagne' } });
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    await screen.findByRole('heading', { level: 1, name: 'Montagne' });
    expect(sent).toStrictEqual([{ method: 'PATCH', path: '/tags/t-restaurant', body: { name: 'Montagne' } }]);
  });

  it('says a name the server refuses under the field, what was typed staying', async () => {
    const { user } = await open('/moi/groupe/etiquettes/t-restaurant', {
      answer: (edit) => (edit.method === 'PATCH' ? Promise.resolve(json({ error: 'tag_name_taken' } satisfies ApiError, 409)) : undefined),
    });
    await user.click(screen.getByRole('button', { name: 'Renommer « Restaurant »' }));
    const field = screen.getByRole('textbox', { name: 'Nom' });
    fireEvent.change(field, { target: { value: 'Brasserie' } });
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Une autre étiquette de ce type porte déjà ce nom, peut-être parmi les archivées.');
    expect(field).toHaveProperty('value', 'Brasserie');
  });

  it('saves each keyword added or taken away at once, and puts the keywords back when a change fails', async () => {
    let refuse = false;
    const { user, sent, server } = await open('/moi/groupe/etiquettes/t-groceries', {
      answer: () => (refuse ? Promise.resolve(json({ error: 'tag_not_found' } satisfies ApiError, 404)) : undefined),
    });
    const tags = () => screen.getByRole('group', { name: 'Mots-clés (facultatif)' });
    await user.type(screen.getByRole('textbox', { name: 'Ajouter un mot-clé' }), 'marché{Enter}');
    await waitFor(() => {
      expect(tags().getAttribute('aria-busy')).toBe('false');
    });
    expect(tagOf(server, 't-groceries')?.keywords).toStrictEqual(['supermarché', 'marché']);
    refuse = true;
    await user.click(screen.getByRole('button', { name: 'Retirer le mot-clé « marché »' }));
    expect((await screen.findByRole('alert')).textContent).toBe("Mots-clés non enregistrés : Cette étiquette n'existe plus.");
    expect(within(tags()).getByText('marché')).toBeDefined();
    expect(sent.map((edit) => edit.body)).toStrictEqual([{ keywords: ['supermarché', 'marché'] }, { keywords: ['supermarché'] }]);
  });

  it('archives it, then brings it back', async () => {
    const { user, server } = await open('/moi/groupe/etiquettes/t-groceries');
    expect(screen.getByText('plus proposée ; ses dépenses la gardent')).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Archiver l'étiquette/ }));
    await screen.findByRole('button', { name: /^Désarchiver l'étiquette/ });
    expect(tagOf(server, 't-groceries')?.archived).toBe(true);
    expect(screen.getByText('Catégorie').parentElement?.textContent).toBe('Catégorie · archivée · 2 dépenses');
    await user.click(screen.getByRole('button', { name: /^Désarchiver l'étiquette/ }));
    await screen.findByRole('button', { name: /^Archiver l'étiquette/ });
    expect(tagOf(server, 't-groceries')?.archived).toBe(false);
  });

  it('sends a keyword saved while it is archived once the archiving is answered, so that neither answer undoes the other', async () => {
    const held: (() => void)[] = [];
    const { user, sent, server } = await open('/moi/groupe/etiquettes/t-groceries', {
      answer: (edit, init) =>
        edit.method === 'PATCH' && held.length === 0 && (edit.body as { archived?: boolean }).archived === true
          ? new Promise<Response>((resolve) => {
              held.push(() => {
                resolve(server.fetch(`/api/groups/${token}${edit.path}`, init));
              });
            })
          : undefined,
    });
    await user.click(screen.getByRole('button', { name: /^Archiver l'étiquette/ }));
    await user.type(screen.getByRole('textbox', { name: 'Ajouter un mot-clé' }), 'marché{Enter}');
    expect(sent.map((edit) => edit.body)).toStrictEqual([{ archived: true }]);
    held.shift()?.();
    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Mots-clés (facultatif)' }).getAttribute('aria-busy')).toBe('false');
    });
    expect(sent.map((edit) => edit.body)).toStrictEqual([{ archived: true }, { keywords: ['supermarché', 'marché'] }]);
    expect(tagOf(server, 't-groceries')).toMatchObject({ archived: true, keywords: ['supermarché', 'marché'] });
    expect(screen.getByRole('button', { name: /^Désarchiver l'étiquette/ })).toBeDefined();
    expect(within(screen.getByRole('group', { name: 'Mots-clés (facultatif)' })).getByText('marché')).toBeDefined();
  });

  it('says why archiving failed', async () => {
    const { user } = await open('/moi/groupe/etiquettes/t-groceries', {
      answer: () => Promise.resolve(json({ error: 'invalid_request' } satisfies ApiError, 400)),
    });
    await user.click(screen.getByRole('button', { name: /^Archiver l'étiquette/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Le serveur refuse ce texte : vérifie le nom et les mots-clés, puis réessaie.');
    expect(screen.getByRole('button', { name: /^Archiver l'étiquette/ })).toBeDefined();
  });

  it('says it was deleted by another phone while open', async () => {
    const { server } = await open('/moi/groupe/etiquettes/t-groceries');
    await server.fetch(`/api/groups/${token}/tags/t-groceries`, { method: 'DELETE' });
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByText('Cette étiquette a été supprimée.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Revenir à la liste' }).getAttribute('href')).toBe(`/g/${token}/moi/groupe/etiquettes`);
  });

  it('says a tag unknown to the group was deleted', async () => {
    await open('/moi/groupe/etiquettes/t-nobody');
    expect(screen.getByText('Cette étiquette a été supprimée.')).toBeDefined();
  });

  it('greys its commands without network', async () => {
    await open('/moi/groupe/etiquettes/t-groceries');
    cutNetwork();
    expect(screen.getByRole('status').textContent).toMatch(/^Pas de réseau\./);
    for (const name of [/^Renommer « Courses »/, /^Archiver l'étiquette/, /^Supprimer l'étiquette/]) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Ajouter un mot-clé' }).disabled).toBe(true);
  });
});

describe('the deletion of a tag', () => {
  it('asks a mere confirmation for a tag no expense carries, then goes back to the list on its type', async () => {
    const { user, sent, location } = await open('/moi/groupe/etiquettes/t-restaurant');
    expect(screen.getByText('aucune dépense ne la porte')).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Supprimer l'étiquette/ }));
    expect(within(deleteDialog()).getByText('Aucune dépense ne la porte.')).toBeDefined();
    expect(within(deleteDialog()).queryByRole('list')).toBeNull();
    await user.click(submit());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/etiquettes?type=category');
    });
    expect(sent).toStrictEqual([{ method: 'DELETE', path: '/tags/t-restaurant', body: undefined }]);
    expect(screen.queryByText('Restaurant')).toBeNull();
  });

  it('names the expenses a tag used is taken from, and sends nothing when cancelled', async () => {
    const { user, sent } = await open('/moi/groupe/etiquettes/t-groceries');
    expect(screen.getByText('retirée des 2 dépenses')).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Supprimer l'étiquette/ }));
    expect(within(deleteDialog()).getByText('Elle sera retirée de ces 2 dépenses. Les montants ne changent pas.')).toBeDefined();
    expect(
      within(deleteDialog())
        .getAllByRole('listitem')
        .map((line) => line.textContent),
    ).toStrictEqual(['Dépense b7 nov.', 'Dépense a5 nov.']);
    await user.click(within(deleteDialog()).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Supprimer l'étiquette/ }));
    expect(sent).toStrictEqual([]);
  });

  it('keeps the question open while the deletion is sent, and says there why it did not go', async () => {
    const { user } = await open('/moi/groupe/etiquettes/t-mountain', {
      answer: (edit) => (edit.method === 'DELETE' ? Promise.reject(new TypeError('Failed to fetch')) : undefined),
    });
    expect(screen.getByText('retirée de 1 dépense')).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Supprimer l'étiquette/ }));
    expect(within(deleteDialog()).getByText('Elle sera retirée de cette dépense. Les montants ne changent pas.')).toBeDefined();
    await user.click(submit());
    expect((await within(deleteDialog()).findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    expect(screen.getByRole('heading', { level: 1, name: 'Montagne' })).toBeDefined();
  });

  it('says a deletion by another phone after a deletion from here was lost on its way and its question closed', async () => {
    const { user, server } = await open('/moi/groupe/etiquettes/t-mountain', {
      answer: (edit) => (edit.method === 'DELETE' ? Promise.reject(new TypeError('Failed to fetch')) : undefined),
    });
    await user.click(screen.getByRole('button', { name: /^Supprimer l'étiquette/ }));
    await user.click(submit());
    await within(deleteDialog()).findByRole('alert');
    await user.click(within(deleteDialog()).getByRole('button', { name: 'Annuler' }));
    await server.fetch(`/api/groups/${token}/tags/t-mountain`, { method: 'DELETE' });
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByText('Cette étiquette a été supprimée.')).toBeDefined();
  });

  it('goes back to the list when the answer of a deletion done is lost, the group read again showing it gone', async () => {
    const { user, location, server } = await open('/moi/groupe/etiquettes/t-mountain', {
      answer: (edit, init) =>
        edit.method === 'DELETE'
          ? server.fetch(`/api/groups/${token}${edit.path}`, init).then(() => Promise.reject(new TypeError('Failed to fetch')))
          : undefined,
    });
    await user.click(screen.getByRole('button', { name: /^Supprimer l'étiquette/ }));
    await user.click(submit());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/etiquettes?type=place');
    });
    expect(screen.queryByText('Cette étiquette a été supprimée.')).toBeNull();
  });
});
