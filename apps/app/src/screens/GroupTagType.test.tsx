import { type ApiError, type GroupResponse, groupResponseSchema } from '@la-pince/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Fetch } from '../sync/client.ts';
import { change, fakeServer, json } from '../testing/fake-server.ts';
import { tag, tagType, testTaggedGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { cutNetwork } from '../testing/network.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-tag-type-tests-0000000';
const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');
const expense = (id: string, tags: object) => change({ id, date: '2026-11-05', title: `Dépense ${id}`, tags });
const changes = [
  expense('a', { category: 't-groceries' }),
  expense('b', { category: 't-groceries', place: 't-mountain' }),
  expense('c', { category: 't-cinema' }),
  // A reimbursement never counts.
  change({ id: 'd', date: '2026-11-05', kind: 'reimbursement' }),
];

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/** Opens `path` under the group as Bruno; records each edit sent; `answer` replaces the server's answer to an edit. */
async function open(
  path: string,
  { answer, group = testTaggedGroup }: { answer?: (sent: Sent, init: RequestInit) => Promise<Response> | undefined; group?: GroupResponse } = {},
) {
  const server = fakeServer({ token, group, changes });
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

const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Couleur' });
const deleteDialog = () => screen.getByRole('dialog', { name: /^Supprimer le type « .* »\s\?$/ });
const submit = () => within(deleteDialog()).getByRole('button', { name: /^(Supprimer le type|Envoi…)$/ });
const typeOf = (server: ReturnType<typeof fakeServer>, id: string) => server.group().tagTypes?.find((type) => type.id === id);
// « Lieu » alone, the group's last type.
const placeOnly = groupResponseSchema.parse({
  ...testTaggedGroup,
  tagTypes: [tagType('place', 'Lieu')],
  tags: [tag('t-mountain', 'place', 'Montagne')],
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the settings of a type', () => {
  it('open from « … » on its head, with its name, its hue among the other types, its looks, and go back to the list on it', async () => {
    const { user, location } = await open('/moi/groupe/etiquettes');
    await user.click(screen.getByRole('link', { name: 'Réglages du type Lieu' }));
    expect(at(location)).toBe('/moi/groupe/etiquettes/types/place');
    expect(screen.getByRole('heading', { level: 1, name: 'Lieu' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Renommer le type « Lieu »' })).toBeDefined();
    expect(slider().value).toBe('170');
    // The other types stand above the bar, the type itself is the thumb.
    expect(screen.getByText('Catégorie')).toBeDefined();
    // Its looks are named by its first tag.
    expect(screen.getAllByText('Montagne')).toHaveLength(3);
    expect(screen.getByText('1 étiquette, 1 dépense')).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour aux étiquettes du groupe' }));
    expect(at(location)).toBe('/moi/groupe/etiquettes?type=place');
    expect(screen.getByRole('button', { name: /^Lieu/ }).getAttribute('aria-expanded')).toBe('true');
  });

  it('renames it by the pencil, and refuses a name another type has before sending', async () => {
    const { user, sent } = await open('/moi/groupe/etiquettes/types/place');
    await user.click(screen.getByRole('button', { name: 'Renommer le type « Lieu »' }));
    const field = screen.getByRole('textbox', { name: 'Nom du type' });
    fireEvent.change(field, { target: { value: 'CATEGORIE' } });
    expect(screen.getByRole('alert').textContent).toBe('Déjà pris par « Catégorie » (majuscules et accents ne comptent pas).');
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    expect(sent).toStrictEqual([]);
    fireEvent.change(field, { target: { value: 'Ville' } });
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    await screen.findByRole('heading', { level: 1, name: 'Ville' });
    expect(sent).toStrictEqual([{ method: 'PATCH', path: '/tag-types/place', body: { name: 'Ville' } }]);
  });

  it('saves its hue once the thumb is let go, not at each move', async () => {
    const { sent, server } = await open('/moi/groupe/etiquettes/types/place');
    fireEvent.input(slider(), { target: { value: '20' } });
    expect(slider().value).toBe('20');
    expect(sent).toStrictEqual([]);
    fireEvent.change(slider(), { target: { value: '280' } });
    await waitFor(() => {
      expect(typeOf(server, 'place')?.hue).toBe(280);
    });
    expect(sent).toStrictEqual([{ method: 'PATCH', path: '/tag-types/place', body: { hue: 280 } }]);
    expect(slider().value).toBe('280');
  });

  it('puts the hue back and says why when the server refuses it', async () => {
    await open('/moi/groupe/etiquettes/types/place', {
      answer: (edit) => (edit.method === 'PATCH' ? Promise.resolve(json({ error: 'tag_type_not_found' } satisfies ApiError, 404)) : undefined),
    });
    fireEvent.change(slider(), { target: { value: '280' } });
    expect((await screen.findByRole('alert')).textContent).toBe("Ce type d'étiquette n'existe plus.");
    expect(slider().value).toBe('170');
  });

  it('keeps a move made while a hue is on its way, and an earlier refusal does not stay once a later hue is saved', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const { server, sent } = await open('/moi/groupe/etiquettes/types/place', {
      answer: (edit) => {
        if (edit.method !== 'PATCH' || !first) {
          return undefined;
        }
        first = false;
        return held.then(() => json({ error: 'tag_type_not_found' } satisfies ApiError, 404));
      },
    });
    fireEvent.input(slider(), { target: { value: '50' } });
    fireEvent.change(slider(), { target: { value: '50' } });
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    // The thumb taken again, held at 80 while the first hue waits for its answer.
    fireEvent.input(slider(), { target: { value: '80' } });
    release();
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
    expect(slider().value).toBe('80');
    fireEvent.change(slider(), { target: { value: '80' } });
    await waitFor(() => {
      expect(typeOf(server, 'place')?.hue).toBe(80);
    });
    expect(slider().value).toBe('80');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says it was deleted by another phone while open', async () => {
    const { server } = await open('/moi/groupe/etiquettes/types/place');
    await server.fetch(`/api/groups/${token}/tag-types/place`, { method: 'DELETE' });
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByText('Ce type a été supprimé.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Revenir à la liste' }).getAttribute('href')).toBe(`/g/${token}/moi/groupe/etiquettes`);
  });

  it('greys its commands without network', async () => {
    await open('/moi/groupe/etiquettes/types/place');
    cutNetwork();
    expect(screen.getByRole('status').textContent).toMatch(/^Pas de réseau\./);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Renommer le type « Lieu »' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Supprimer le type/ }).disabled).toBe(true);
    expect(slider().disabled).toBe(true);
  });
});

describe('the deletion of a type', () => {
  it('names its tags, archived ones included, and the expenses that lose them, then goes back to the list', async () => {
    const { user, sent, location } = await open('/moi/groupe/etiquettes/types/category');
    expect(screen.getByText('3 étiquettes, 3 dépenses')).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Supprimer le type/ }));
    expect(within(deleteDialog()).getByText('Ses 3 étiquettes seront retirées des 3 dépenses. Les montants ne changent pas.')).toBeDefined();
    expect(
      within(deleteDialog())
        .getAllByRole('listitem')
        .map((line) => line.textContent),
    ).toStrictEqual(['Cinéma', 'Courses', 'Restaurant']);
    expect(within(deleteDialog()).queryByText('La section Étiquettes disparaît de la saisie.')).toBeNull();
    await user.click(submit());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/etiquettes');
    });
    expect(sent).toStrictEqual([{ method: 'DELETE', path: '/tag-types/category', body: undefined }]);
    expect(screen.queryByRole('button', { name: /^Catégorie/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Lieu/ }).getAttribute('aria-expanded')).toBe('true');
  });

  it('sends nothing when cancelled, the focus back on its command', async () => {
    const { user, sent } = await open('/moi/groupe/etiquettes/types/place');
    await user.click(screen.getByRole('button', { name: /^Supprimer le type/ }));
    expect(within(deleteDialog()).getByText('Son étiquette sera retirée de cette dépense. Les montants ne changent pas.')).toBeDefined();
    await user.click(within(deleteDialog()).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Supprimer le type/ }));
    expect(sent).toStrictEqual([]);
  });

  it('says what a type without tags, or whose tags no expense carries, takes away', async () => {
    const group = groupResponseSchema.parse({
      ...testTaggedGroup,
      tagTypes: [...(testTaggedGroup.tagTypes ?? []), tagType('event', 'Événement'), tagType('trip', 'Voyage')],
      tags: [...(testTaggedGroup.tags ?? []), tag('t-party', 'event', 'Fête'), tag('t-wedding', 'event', 'Mariage')],
    });
    const { user, location } = await open('/moi/groupe/etiquettes/types/event', { group });
    expect(screen.getByText('2 étiquettes, aucune dépense')).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Supprimer le type/ }));
    expect(within(deleteDialog()).getByText('Ses 2 étiquettes seront supprimées ; aucune dépense ne les porte.')).toBeDefined();
    await user.click(within(deleteDialog()).getByRole('button', { name: 'Annuler' }));
    location.navigate(`/g/${token}/moi/groupe/etiquettes/types/trip`);
    await screen.findByRole('heading', { level: 1, name: 'Voyage' });
    expect(screen.getByText('aucune étiquette, aucune dépense')).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Supprimer le type/ }));
    expect(within(deleteDialog()).getByText("Il n'a aucune étiquette.")).toBeDefined();
    expect(within(deleteDialog()).queryByRole('list')).toBeNull();
  });

  it('says that the entry loses its tags with the last type, and the list then offers to add one', async () => {
    const { user } = await open('/moi/groupe/etiquettes/types/place', { group: placeOnly });
    await user.click(screen.getByRole('button', { name: /^Supprimer le type/ }));
    expect(within(deleteDialog()).getByText('La section Étiquettes disparaît de la saisie.')).toBeDefined();
    await user.click(submit());
    expect(await screen.findByText('Aucun type')).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ajouter un type' }).disabled).toBe(false);
  });

  it('keeps the question open while the deletion is sent, and says there why it did not go', async () => {
    const { user } = await open('/moi/groupe/etiquettes/types/place', {
      answer: (edit) => (edit.method === 'DELETE' ? Promise.reject(new TypeError('Failed to fetch')) : undefined),
    });
    await user.click(screen.getByRole('button', { name: /^Supprimer le type/ }));
    await user.click(submit());
    expect((await within(deleteDialog()).findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    expect(screen.getByRole('heading', { level: 1, name: 'Lieu' })).toBeDefined();
  });

  it('goes back to the list when the answer of a deletion done is lost, the group read again showing it gone', async () => {
    const { user, location, server } = await open('/moi/groupe/etiquettes/types/place', {
      answer: (edit, init) =>
        edit.method === 'DELETE'
          ? server.fetch(`/api/groups/${token}${edit.path}`, init).then(() => Promise.reject(new TypeError('Failed to fetch')))
          : undefined,
    });
    await user.click(screen.getByRole('button', { name: /^Supprimer le type/ }));
    await user.click(submit());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/etiquettes');
    });
    expect(screen.queryByText('Ce type a été supprimé.')).toBeNull();
  });
});

describe('a new type', () => {
  it('opens from « Ajouter un type » with a hue one golden angle away, refuses a name taken, then opens the list on the type created', async () => {
    const { user, sent, location, server } = await open('/moi/groupe/etiquettes');
    await user.click(screen.getByRole('button', { name: 'Ajouter un type' }));
    expect(at(location)).toBe('/moi/groupe/etiquettes/types/nouveau');
    expect(screen.getByRole('heading', { level: 1, name: 'Nouveau type' })).toBeDefined();
    // Two types: « Catégorie » (215) plus two golden angles.
    expect(slider().value).toBe('130');
    const name = screen.getByRole('textbox', { name: 'Nom du type' });
    expect(document.activeElement).toBe(name);
    const create = screen.getByRole<HTMLButtonElement>('button', { name: 'Créer le type' });
    expect(create.disabled).toBe(true);
    await user.type(name, 'lieu');
    expect(screen.getByRole('alert').textContent).toBe('Déjà pris par « Lieu » (majuscules et accents ne comptent pas).');
    expect(create.disabled).toBe(true);
    await user.clear(name);
    await user.type(name, ' Événement ');
    fireEvent.input(slider(), { target: { value: '280' } });
    await user.click(create);
    await waitFor(() => {
      expect(at(location)).toMatch(/^\/moi\/groupe\/etiquettes\?type=/);
    });
    const created = server.group().tagTypes?.at(-1);
    expect(created).toMatchObject({ name: 'Événement', hue: 280 });
    expect(sent).toStrictEqual([{ method: 'POST', path: '/tag-types', body: { id: created?.id, name: 'Événement', hue: 280 } }]);
    expect(screen.getByRole('button', { name: /^Événement/ }).getAttribute('aria-expanded')).toBe('true');
    // Back from the list goes to the group, not to the creation.
    expect(location.history.filter((entry) => entry.endsWith('/types/nouveau'))).toHaveLength(0);
  });

  it('gives the type the hue shown when a try whose answer was lost had made it with another', async () => {
    let lose = true;
    const { user, server } = await open('/moi/groupe/etiquettes/types/nouveau', {
      answer: (edit, init) => {
        if (edit.method !== 'POST' || !lose) {
          return undefined;
        }
        lose = false;
        return server.fetch(`/api/groups/${token}${edit.path}`, init).then(() => Promise.reject(new TypeError('Failed to fetch')));
      },
    });
    const name = screen.getByRole('textbox', { name: 'Nom du type' });
    await user.type(name, 'Voyage');
    fireEvent.input(slider(), { target: { value: '100' } });
    await user.click(screen.getByRole('button', { name: 'Créer le type' }));
    await screen.findByRole('alert');
    fireEvent.input(slider(), { target: { value: '280' } });
    await user.click(screen.getByRole('button', { name: 'Créer le type' }));
    await waitFor(() => {
      expect(server.group().tagTypes?.find((type) => type.name === 'Voyage')?.hue).toBe(280);
    });
    expect(server.group().tagTypes?.filter((type) => type.name === 'Voyage')).toHaveLength(1);
  });

  it('holds its name and its hue while it is sent', async () => {
    const { user } = await open('/moi/groupe/etiquettes/types/nouveau', {
      answer: (edit) => (edit.method === 'POST' ? new Promise<Response>(() => undefined) : undefined),
    });
    await user.type(screen.getByRole('textbox', { name: 'Nom du type' }), 'Voyage');
    await user.click(screen.getByRole('button', { name: 'Créer le type' }));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Nom du type' }).disabled).toBe(true);
    expect(slider().disabled).toBe(true);
  });

  it('says why the server refused it, what was typed staying', async () => {
    const { user } = await open('/moi/groupe/etiquettes/types/nouveau', {
      answer: (edit) => (edit.method === 'POST' ? Promise.resolve(json({ error: 'too_many_tag_types' } satisfies ApiError, 409)) : undefined),
    });
    const name = screen.getByRole('textbox', { name: 'Nom du type' });
    await user.type(name, 'Voyage');
    await user.click(screen.getByRole('button', { name: 'Créer le type' }));
    expect((await screen.findByRole('alert')).textContent).toBe("Le groupe a déjà 10 types d'étiquettes, le plus possible.");
    expect(name).toHaveProperty('value', 'Voyage');
  });

  it('cannot be added once the group has ten types, nor without network', async () => {
    const full = groupResponseSchema.parse({
      ...testTaggedGroup,
      tagTypes: Array.from({ length: 10 }, (_type, index) => tagType(`type-${String(index)}`, `Type ${String(index)}`)),
      tags: [],
    });
    await open('/moi/groupe/etiquettes', { group: full });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ajouter un type' }).disabled).toBe(true);
    expect(screen.getByText("Le groupe a déjà 10 types d'étiquettes, le plus possible.")).toBeDefined();
  });

  it('greys « Ajouter un type » and the creation without network', async () => {
    const { location } = await open('/moi/groupe/etiquettes');
    cutNetwork();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ajouter un type' }).disabled).toBe(true);
    location.navigate(`/g/${token}/moi/groupe/etiquettes/types/nouveau`);
    const name = await screen.findByRole('textbox', { name: 'Nom du type' });
    fireEvent.change(name, { target: { value: 'Voyage' } });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Créer le type' }).disabled).toBe(true);
  });
});
