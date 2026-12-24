import { type GroupResponse, groupResponseSchema, type Operation, operationBatchSchema } from '@la-pince/core';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Fetch } from '../sync/client.ts';
import { fakeServer } from '../testing/fake-server.ts';
import { tag as testTag, testTaggedGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { cutNetwork, restoreNetwork } from '../testing/network.ts';
import { renderApp } from '../testing/render.tsx';
import { addEqually } from '../testing/text.ts';

const token = 'demo-token-of-the-tag-sheet-tests-00000';
const api = (path: string) => `/api/groups/${token}${path}`;

/**
 * Opens a new expense as Bruno on a fake server holding the tagged group, with the sheet of tags open; `down` fails the requests it picks, `hold`
 * keeps the answer to those it picks until it settles. Gives the server, to write as another phone would, and the revisions posted.
 */
async function openSheet({
  group = testTaggedGroup,
  down,
  hold,
}: {
  group?: GroupResponse;
  down?: (url: string) => boolean;
  hold?: (url: string, init?: RequestInit) => Promise<unknown> | undefined;
} = {}) {
  const server = fakeServer({ token, group });
  const posted: Operation[] = [];
  const fetchFn: Fetch = (url, init) => {
    if (down?.(url) === true) {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    if (url.endsWith('/operations') && init?.method === 'POST' && typeof init.body === 'string') {
      posted.push(...operationBatchSchema.parse(JSON.parse(init.body)).operations);
    }
    const held = hold?.(url, init);
    return held === undefined ? server.fetch(url, init) : held.then(() => server.fetch(url, init));
  };
  await rememberMember(token, 'm2');
  renderApp(`/g/${token}/nouvelle-depense`, fetchFn);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Ajouter une étiquette' }));
  return { user, server, posted, sheet: screen.getByRole('dialog', { name: 'Étiquettes' }) };
}

/** Writes to the group as another phone does, the app not reading it yet. */
async function elsewhere(server: ReturnType<typeof fakeServer>, path: string, method: string, body?: object) {
  const response = await server.fetch(api(path), {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  expect(response.ok).toBe(true);
}

/** Opens the sheet with every creation of a tag held until `release`. */
async function openHeld() {
  let release = (): void => undefined;
  const sending = new Promise<undefined>((resolve) => {
    release = () => {
      resolve(undefined);
    };
  });
  const opened = await openSheet({ hold: (url, init) => (url.endsWith('/tags') && init?.method === 'POST' ? sending : undefined) });
  return { ...opened, release };
}

/** Waits until the tag of that name is created and the app has read the answer. */
async function answered(server: ReturnType<typeof fakeServer>, name: string) {
  await waitFor(() => {
    expect(server.group().tags?.some((tag) => tag.name === name)).toBe(true);
  });
  await waitFor(() => {
    expect(within(screen.getByRole('dialog', { name: 'Étiquettes' })).queryByRole('button', { name: `Créer « ${name} » dans Lieu` })).toBeNull();
  });
  // The answer handled after the render that shows the tag.
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const search = (sheet: HTMLElement) => within(sheet).getByRole('searchbox', { name: 'Chercher ou créer' });
const row = () => screen.getByRole('group', { name: 'Étiquettes' });

/** Closes the sheet, types a title and the amount and saves the expense, and gives the tags of the revision sent. */
async function save(user: ReturnType<typeof userEvent.setup>, posted: Operation[]) {
  await user.click(screen.getByRole('button', { name: 'OK' }));
  await user.type(screen.getByLabelText('Quoi'), 'Sortie');
  await user.type(screen.getByLabelText('Montant'), '10');
  await user.click(screen.getByRole('button', { name: addEqually }));
  await waitFor(() => {
    expect(posted).toHaveLength(1);
  });
  const [operation] = posted;
  return operation !== undefined && 'tags' in operation ? operation.tags : undefined;
}

describe('the search of the sheet of tags', () => {
  it('finds a tag by its name or a keyword, an archived one marked, and chooses it', async () => {
    const { user, sheet, posted } = await openSheet();
    await user.type(search(sheet), 'super');
    expect(within(sheet).getByRole('region', { name: 'Catégorie' }).textContent).toBe('CatégorieCourses');
    await user.clear(search(sheet));
    await user.type(search(sheet), 'cinema');
    const category = within(sheet).getByRole('region', { name: 'Catégorie' });
    expect(
      within(category)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Cinéma, archivée']);
    expect(within(sheet).queryByRole('region', { name: 'Lieu' })).toBeNull();
    // The name is the archived one's in its type, accents aside: it may only be created in the other.
    expect(
      within(sheet)
        .getAllByRole('button', { name: /^Créer/ })
        .map((button) => button.textContent),
    ).toStrictEqual(['Créer « Cinema » dans Lieu']);
    await user.click(within(category).getByRole('button', { name: 'Cinéma, archivée' }));
    expect(within(category).getByRole('button', { name: 'Cinéma, archivée, choisie, toucher pour retirer' })).toBeDefined();
    expect(await save(user, posted)).toStrictEqual({ category: 't-cinema' });
  });

  it('creates the name searched in a type, a capital first, then chooses it and empties the search', async () => {
    const { user, sheet, server, posted } = await openSheet();
    await user.type(search(sheet), 'lac');
    expect(
      within(sheet)
        .getAllByRole('button', { name: /^Créer/ })
        .map((button) => button.textContent),
    ).toStrictEqual(['Créer « Lac » dans Catégorie', 'Créer « Lac » dans Lieu']);
    await user.click(within(sheet).getByRole('button', { name: 'Créer « Lac » dans Lieu' }));
    await waitFor(() => {
      expect(search(sheet)).toHaveProperty('value', '');
    });
    const created = server.group().tags?.find((tag) => tag.name === 'Lac');
    expect(created?.type).toBe('place');
    expect(within(row()).getByRole('button', { name: 'Lac, choisie, toucher pour retirer' })).toBeDefined();
    expect(document.activeElement).toBe(search(sheet));
    expect(await save(user, posted)).toStrictEqual({ place: created?.id });
  });

  it('greys « Créer » without network, saying why, a tag of the group still chosen', async () => {
    const { user, sheet } = await openSheet();
    cutNetwork();
    await user.type(search(sheet), 'mont');
    expect(within(sheet).getByText(/^Pas de réseau : créer une étiquette demande une connexion\./)).toBeDefined();
    expect(within(sheet).getByRole('button', { name: 'Créer « Mont » dans Catégorie' }).hasAttribute('disabled')).toBe(true);
    await user.click(within(sheet).getByRole('button', { name: 'Montagne' }));
    expect(within(row()).getByRole('button', { name: 'Montagne, choisie, toucher pour retirer' })).toBeDefined();
  });

  it('says nothing of the network without a type to create in', async () => {
    const group = groupResponseSchema.parse({
      ...testTaggedGroup,
      tags: [...(testTaggedGroup.tags ?? []), testTag('t-mountain-trip', 'category', 'Montagne')],
    });
    const { user, sheet } = await openSheet({ group });
    cutNetwork();
    await user.type(search(sheet), 'montagne');
    expect(
      within(sheet)
        .getAllByRole('region')
        .map((region) => region.getAttribute('aria-label')),
    ).toStrictEqual(['Catégorie', 'Lieu']);
    expect(within(sheet).queryByRole('button', { name: /^Créer/ })).toBeNull();
    expect(within(sheet).queryByText(/^Pas de réseau/)).toBeNull();
  });

  it('says under its line a creation lost on the way, the search kept', async () => {
    const { user, sheet, server } = await openSheet({ down: (url) => url.endsWith('/tags') });
    await user.type(search(sheet), 'lac');
    await user.click(within(sheet).getByRole('button', { name: 'Créer « Lac » dans Lieu' }));
    expect((await within(sheet).findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    expect(within(sheet).getByRole('button', { name: 'Créer « Lac » dans Lieu' }).getAttribute('aria-describedby')).toBe(
      within(sheet).getByRole('alert').id,
    );
    expect(search(sheet)).toHaveProperty('value', 'lac');
    expect(server.group().tags?.some((tag) => tag.name === 'Lac')).toBe(false);
  });

  it('chooses the tag another phone created first under the name, archived since, once the group is read again', async () => {
    const { user, sheet, server, posted } = await openSheet();
    await user.type(search(sheet), 'lac');
    await elsewhere(server, '/tags', 'POST', { id: 't-lake', type: 'place', name: 'LAC' });
    await elsewhere(server, '/tags/t-lake', 'PATCH', { archived: true });
    await user.click(within(sheet).getByRole('button', { name: 'Créer « Lac » dans Lieu' }));
    expect(await within(row()).findByRole('button', { name: 'LAC, choisie, toucher pour retirer' })).toBeDefined();
    expect(search(sheet)).toHaveProperty('value', '');
    expect(within(sheet).queryByRole('alert')).toBeNull();
    expect(
      server
        .group()
        .tags?.filter((tag) => tag.type === 'place')
        .map((tag) => tag.name),
    ).toStrictEqual(['LAC', 'Montagne']);
    expect(await save(user, posted)).toStrictEqual({ place: 't-lake' });
  });

  it('answers a name taken once the group is read again, never saying it taken meanwhile', async () => {
    let refused = false;
    let reread = false;
    let release = (): void => undefined;
    const reading = new Promise<undefined>((resolve) => {
      release = () => {
        resolve(undefined);
      };
    });
    const { user, sheet, server } = await openSheet({
      hold: (url, init) => {
        if (url.endsWith('/tags') && init?.method === 'POST') {
          refused = true;
          return undefined;
        }
        // The group read again after the refusal waits.
        if (refused) {
          reread = true;
          return reading;
        }
        return undefined;
      },
    });
    await user.type(search(sheet), 'lac');
    await elsewhere(server, '/tags', 'POST', { id: 't-lake', type: 'place', name: 'Lac' });
    await user.click(within(sheet).getByRole('button', { name: 'Créer « Lac » dans Lieu' }));
    await waitFor(() => {
      expect(reread).toBe(true);
    });
    expect(within(sheet).queryByRole('alert')).toBeNull();
    release();
    expect(await within(row()).findByRole('button', { name: 'Lac, choisie, toucher pour retirer' })).toBeDefined();
  });

  it('leaves alone a tag touched while a creation was on its way', async () => {
    const { user, sheet, server, release } = await openHeld();
    await user.type(search(sheet), 'm');
    await user.click(within(sheet).getByRole('button', { name: 'Créer « M » dans Lieu' }));
    await user.click(within(sheet).getByRole('button', { name: 'Montagne' }));
    release();
    await answered(server, 'M');
    expect(within(row()).getByRole('button', { name: 'Montagne, choisie, toucher pour retirer' })).toBeDefined();
    expect(search(sheet)).toHaveProperty('value', 'm');
  });

  it('leaves alone the search typed while a creation was on its way', async () => {
    const { user, sheet, server, release } = await openHeld();
    await user.type(search(sheet), 'm');
    await user.click(within(sheet).getByRole('button', { name: 'Créer « M » dans Lieu' }));
    await user.type(search(sheet), 'o');
    release();
    await answered(server, 'M');
    expect(search(sheet)).toHaveProperty('value', 'mo');
    expect(within(row()).queryByRole('button', { name: /^M,/ })).toBeNull();
  });

  it('chooses by its id a tag created by a try whose answer was lost, renamed elsewhere before the next try', async () => {
    let down = false;
    let lose: ((url: string, init?: RequestInit) => Promise<unknown>) | undefined;
    const { user, sheet, server } = await openSheet({
      down: () => down,
      hold: (url, init) => (url.endsWith('/tags') && init?.method === 'POST' ? lose?.(url, init) : undefined),
    });
    // Written, then the answer lost on the way back, the network staying down: the group is not read again.
    lose = async (url, init) => {
      lose = undefined;
      await server.fetch(url, init);
      down = true;
      throw new TypeError('Failed to fetch');
    };
    await user.type(search(sheet), 'lac');
    await user.click(within(sheet).getByRole('button', { name: 'Créer « Lac » dans Lieu' }));
    await within(sheet).findByRole('alert');
    const made = server.group().tags?.find((tag) => tag.name === 'Lac');
    await elsewhere(server, `/tags/${made?.id ?? ''}`, 'PATCH', { name: 'Lac du Bourget' });
    down = false;
    restoreNetwork();
    await waitFor(() => {
      expect(within(sheet).getByRole('button', { name: 'Créer « Lac » dans Lieu' }).hasAttribute('disabled')).toBe(false);
    });
    await user.click(within(sheet).getByRole('button', { name: 'Créer « Lac » dans Lieu' }));
    expect(await within(row()).findByRole('button', { name: 'Lac du Bourget, choisie, toucher pour retirer' })).toBeDefined();
  });

  it('says a type another phone deleted under a creation, its line gone once the group is read again', async () => {
    const { user, sheet, server } = await openSheet();
    await user.type(search(sheet), 'lac');
    await elsewhere(server, '/tag-types/place', 'DELETE');
    await user.click(within(sheet).getByRole('button', { name: 'Créer « Lac » dans Lieu' }));
    expect((await within(sheet).findByRole('alert')).textContent).toBe("Ce type d'étiquette vient d'être supprimé : l'étiquette n'a pas été créée.");
    expect(
      within(sheet)
        .getAllByRole('button', { name: /^Créer/ })
        .map((button) => button.textContent),
    ).toStrictEqual(['Créer « Lac » dans Catégorie']);
    await user.type(search(sheet), 's');
    expect(within(sheet).queryByRole('alert')).toBeNull();
  });
});
