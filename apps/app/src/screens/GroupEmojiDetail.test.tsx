import { type ApiError, type Change, type GroupResponse, groupResponseSchema } from '@la-pince/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Fetch } from '../sync/client.ts';
import { change, fakeServer, json } from '../testing/fake-server.ts';
import { testGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { cutNetwork } from '../testing/network.ts';
import { memoryCache, stubPicture, syntheticPng } from '../testing/photo.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-emoji-opened-tests-0123';
const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');
const image = 'AAAAAAAAAAAAAAAAAAAAAA';
const withEmoji = groupResponseSchema.parse({
  ...testGroup,
  photos: true,
  icon: { group: 'e-beer' },
  emoji: [
    { id: 'e-beer', name: 'Bières', keywords: ['apéro', 'soif'], image },
    { id: 'e-chef', name: 'Tête de chef', keywords: [], image },
    { id: 'e-duck', name: 'Canard', keywords: [], image },
    { id: 'e-old', name: 'Ancien bar', keywords: [], deleted: true, replacement: { group: 'e-beer' } },
  ],
});
const expense = (id: string, emoji: unknown) => change({ id, date: '2026-11-05', title: `Dépense ${id}`, emoji });
const changes = [
  expense('a', { group: 'e-beer' }),
  expense('b', { group: 'e-beer' }),
  // Deleted for the beers: counted for them.
  expense('c', { group: 'e-old' }),
];

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/**
 * Opens `path` under the group as Bruno; records each edit sent (method, path under the group, JSON body); `answer` replaces the server's answer
 * to an edit.
 */
async function open(
  path: string,
  {
    group = withEmoji,
    more = changes,
    answer,
  }: { group?: GroupResponse; more?: Change[]; answer?: (sent: Sent, init: RequestInit) => Promise<Response> | undefined } = {},
) {
  const server = fakeServer({ token, group, changes: more });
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
const choices = () => within(deleteDialog()).getByRole('group', { name: 'Remplaçant' });
const choice = (emoji: string) => {
  const found = within(choices())
    .getAllByRole('button')
    .find((button) => button.textContent === emoji);
  if (found === undefined) {
    throw new Error(`${emoji} is not offered`);
  }
  return found;
};
const submit = () => within(deleteDialog()).getByRole('button', { name: /^Supprimer/ });
/** Opens the question of the deletion, and waits for the catalog its suggestions read. */
async function askDeletion(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: "Supprimer l'emoji" }));
  await waitFor(() => {
    expect(deleteDialog().querySelector('[aria-busy="true"]')).toBeNull();
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('an emoji of the group opened', () => {
  it('opens from its line of the list, with its name, its use, its keywords and its image at its real sizes', async () => {
    const { user, location } = await open('/moi/groupe/emoji');
    await user.click(screen.getByRole('link', { name: /^Bières/ }));
    expect(at(location)).toBe('/moi/groupe/emoji/e-beer');
    expect(screen.getByRole('heading', { level: 1, name: 'Bières' })).toBeDefined();
    // The expense of the emoji deleted for it counts, and the icon is said.
    expect(screen.getByText('Utilisé par 3 dépenses et comme icône du groupe')).toBeDefined();
    expect(within(screen.getByRole('group', { name: 'Mots-clés (facultatif)' })).getAllByText(/^(apéro|soif)$/)).toHaveLength(2);
    expect(screen.getByText('À la taille réelle')).toBeDefined();
    expect(screen.getByRole('button', { name: "Remplacer l'image" }).getAttribute('aria-describedby')).not.toBeNull();
    await user.click(screen.getByRole('link', { name: 'Retour aux emoji du groupe' }));
    expect(at(location)).toBe('/moi/groupe/emoji');
  });

  it('says an emoji not used yet', async () => {
    await open('/moi/groupe/emoji/e-chef');
    expect(screen.getByText('Pas encore utilisé')).toBeDefined();
  });

  it('renames it by the pencil, and refuses a name another emoji alive has, accents and case aside, before sending', async () => {
    const { user, sent } = await open('/moi/groupe/emoji/e-chef');
    await user.click(screen.getByRole('button', { name: 'Renommer « Tête de chef »' }));
    const field = screen.getByRole('textbox', { name: 'Nom' });
    fireEvent.change(field, { target: { value: 'BIERES' } });
    expect(screen.getByRole('alert').textContent).toBe('Déjà pris par « Bières » (majuscules et accents ne comptent pas).');
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    expect(sent).toStrictEqual([]);
    fireEvent.change(field, { target: { value: 'Chef cuistot' } });
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    await screen.findByRole('heading', { level: 1, name: 'Chef cuistot' });
    expect(sent).toStrictEqual([{ method: 'PATCH', path: '/emoji/e-chef', body: { name: 'Chef cuistot' } }]);
  });

  it('saves each keyword added or taken away at once, and puts the keywords back when a change fails', async () => {
    let refuse = false;
    const { user, sent } = await open('/moi/groupe/emoji/e-chef', {
      answer: () => (refuse ? Promise.resolve(json({ error: 'photos_unavailable' } satisfies ApiError, 503)) : undefined),
    });
    const tags = () => screen.getByRole('group', { name: 'Mots-clés (facultatif)' });
    await user.type(screen.getByRole('textbox', { name: 'Ajouter un mot-clé' }), 'cuisine{Enter}');
    await waitFor(() => {
      expect(tags().getAttribute('aria-busy')).toBe('false');
    });
    expect(within(tags()).getByText('cuisine')).toBeDefined();
    refuse = true;
    await user.click(screen.getByRole('button', { name: 'Retirer le mot-clé « cuisine »' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Mots-clés non enregistrés : Emoji non enregistré, réessaie plus tard.');
    expect(within(tags()).getByText('cuisine')).toBeDefined();
    expect(sent).toStrictEqual([
      { method: 'PATCH', path: '/emoji/e-chef', body: { keywords: ['cuisine'] } },
      { method: 'PATCH', path: '/emoji/e-chef', body: { keywords: [] } },
    ]);
  });

  it('sends a change made while one is on its way once it is answered, the latest list only, and none once the screen is left', async () => {
    const held: (() => void)[] = [];
    const { user, sent, server } = await open('/moi/groupe/emoji/e-chef', {
      answer: (edit, init) =>
        edit.method === 'PATCH'
          ? new Promise<Response>((resolve) => {
              held.push(() => {
                resolve(server.fetch(`/api/groups/${token}${edit.path}`, init));
              });
            })
          : undefined,
    });
    const field = screen.getByRole('textbox', { name: 'Ajouter un mot-clé' });
    await user.type(field, 'a{Enter}');
    await user.type(field, 'b{Enter}');
    await user.type(field, 'c{Enter}');
    expect(sent.map((edit) => edit.body)).toStrictEqual([{ keywords: ['a'] }]);
    held.shift()?.();
    await waitFor(() => {
      expect(sent.map((edit) => edit.body)).toStrictEqual([{ keywords: ['a'] }, { keywords: ['a', 'b', 'c'] }]);
    });
    await user.type(field, 'd{Enter}');
    await user.click(screen.getByRole('link', { name: 'Retour aux emoji du groupe' }));
    held.shift()?.();
    await waitFor(() => {
      expect(server.group().emoji?.find((emoji) => emoji.id === 'e-chef')?.keywords).toStrictEqual(['a', 'b', 'c']);
    });
    expect(sent).toHaveLength(2);
  });

  it('replaces its image, warning of a background without blocking, and keeps the bytes sent under the version this request wrote only', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    // The images of the group the page preloads into the cache: out of reach here.
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    let written: string | null = null;
    const { user, server } = await open('/moi/groupe/emoji/e-chef', {
      answer: (edit, init) => {
        if (edit.method !== 'PUT') {
          return undefined;
        }
        return (async () => {
          const mine = await server.fetch(`/api/groups/${token}${edit.path}`, init);
          written = mine.headers.get('Emoji-Image-Version');
          // Another phone replaces the image between this write and the read of the group answered.
          await server.fetch(`/api/groups/${token}${edit.path}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'image/png' },
            body: new Blob([syntheticPng(64, 64, 9)], { type: 'image/png' }),
          });
          const answered = json(await (await server.fetch(`/api/groups/${token}`)).json());
          answered.headers.set('Emoji-Image-Version', written ?? '');
          return answered;
        })();
      },
    });
    stubPicture({ width: 300, height: 300, encode: () => syntheticPng(256, 256, 1), type: 'image/png', alpha: () => 255 });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    const click = vi.spyOn(input ?? HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    await user.click(screen.getByRole('button', { name: "Remplacer l'image" }));
    expect(click).toHaveBeenCalledOnce();
    click.mockRestore();
    await user.upload(input ?? document.body, new File([new Uint8Array([1])], 'photo.png', { type: 'image/png' }));
    const replacing = await screen.findByRole('region', { name: "Remplacer l'image" });
    expect(within(replacing).getByText('Image choisie, réduite à 256 px')).toBeDefined();
    expect(within(replacing).getByRole('alert').textContent).toMatch(/^Fond non transparent\./);
    await user.click(within(replacing).getByRole('button', { name: 'Remplacer' }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: "Remplacer l'image" })).toBeNull();
    });
    const shown = server.group().emoji?.find((emoji) => emoji.id === 'e-chef')?.image;
    expect(written).not.toBeNull();
    expect(shown).not.toBe(written);
    expect(cache.urls()).toStrictEqual([new URL(`/api/groups/${token}/emoji/e-chef/images/${String(written)}`, window.location.href).href]);
  });

  it('sends nothing and keeps « Annuler » greyed while another picture is reduced', async () => {
    const { user, sent } = await open('/moi/groupe/emoji/e-chef');
    stubPicture({ width: 64, height: 64, encode: () => syntheticPng(64, 64, 1), type: 'image/png', alpha: () => 0 });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]') ?? document.body;
    await user.upload(input, new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }));
    const replacing = await screen.findByRole('region', { name: "Remplacer l'image" });
    // The second picture never ends its decoding.
    vi.stubGlobal('createImageBitmap', () => new Promise(() => undefined));
    await user.upload(input, new File([new Uint8Array([2])], 'b.png', { type: 'image/png' }));
    await within(replacing).findByText("Préparation de l'image…");
    await user.click(within(replacing).getByRole('button', { name: 'Remplacer' }));
    expect(sent).toStrictEqual([]);
    expect(within(replacing).getByRole<HTMLButtonElement>('button', { name: 'Annuler' }).disabled).toBe(true);
  });

  it('says it was deleted by another phone while open, and what its expenses show now', async () => {
    const { server } = await open('/moi/groupe/emoji/e-beer');
    await server.fetch(`/api/groups/${token}/emoji/e-beer`, { method: 'DELETE', body: JSON.stringify({ replacement: '🍺' }) });
    window.dispatchEvent(new Event('online'));
    const said = await screen.findByText('Cet emoji a été supprimé.');
    expect(said.parentElement?.textContent).toBe('Cet emoji a été supprimé.Là où il était, les dépenses affichent maintenant :🍺🍺');
    expect(screen.getByRole('link', { name: 'Revenir à la liste' }).getAttribute('href')).toBe(`/g/${token}/moi/groupe/emoji`);
  });

  it('says an emoji unknown to the group was deleted', async () => {
    await open('/moi/groupe/emoji/e-nobody');
    expect(screen.getByText('Cet emoji a été supprimé.')).toBeDefined();
    expect(screen.queryByText(/^Là où il était/)).toBeNull();
  });

  it('greys its commands without network', async () => {
    await open('/moi/groupe/emoji/e-chef');
    cutNetwork();
    expect(screen.getByRole('status').textContent).toMatch(/^Pas de réseau\./);
    for (const name of ['Renommer « Tête de chef »', "Remplacer l'image", "Supprimer l'emoji"]) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Ajouter un mot-clé' }).disabled).toBe(true);
  });
});

describe('the deletion of an emoji of the group', () => {
  it('asks a mere confirmation for an emoji neither an expense nor the icon uses, then goes back to the list', async () => {
    const { user, sent, location } = await open('/moi/groupe/emoji/e-chef');
    await user.click(screen.getByRole('button', { name: "Supprimer l'emoji" }));
    expect(within(deleteDialog()).getByText("Aucune dépense ne l'utilise.")).toBeDefined();
    expect(within(deleteDialog()).queryByRole('group', { name: 'Remplaçant' })).toBeNull();
    await user.click(submit());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/emoji');
    });
    expect(sent).toStrictEqual([{ method: 'DELETE', path: '/emoji/e-chef', body: { replacement: null } }]);
    expect(screen.queryByText('Tête de chef')).toBeNull();
  });

  it('chooses nothing beforehand for an emoji used, then deletes it replaced by 🍻, the icon and the expenses following it', async () => {
    const { user, sent, location } = await open('/moi/groupe/emoji/e-beer');
    await askDeletion(user);
    expect(within(deleteDialog()).getByText('Utilisé par 3 dépenses et comme icône du groupe. Toutes afficheront à la place :')).toBeDefined();
    expect(choices().querySelectorAll('[aria-pressed="true"]')).toHaveLength(0);
    expect(submit().textContent).toBe('Supprimer');
    expect(submit().getAttribute('aria-disabled')).toBe('true');
    expect(within(deleteDialog()).getByText('Choisis un remplaçant, ou « Aucun emoji ».')).toBeDefined();
    await user.click(submit());
    expect(sent).toStrictEqual([]);
    // Its own name never offers itself.
    expect(within(choices()).queryByRole('button', { name: 'Bières' })).toBeNull();
    await user.click(choice('🍻'));
    expect(choice('🍻').getAttribute('aria-pressed')).toBe('true');
    expect(submit().textContent).toBe('Supprimer et remplacer par 🍻');
    await user.click(submit());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/emoji');
    });
    expect(sent).toStrictEqual([{ method: 'DELETE', path: '/emoji/e-beer', body: { replacement: '🍻' } }]);
    await user.click(screen.getByRole('link', { name: 'Retour au groupe' }));
    expect(screen.getByRole('button', { name: 'Icône du groupe' }).textContent).toContain('🍻');
  });

  it('deletes it for « Aucun emoji », the icon going back to the mascot', async () => {
    const { user, sent, location } = await open('/moi/groupe/emoji/e-duck', {
      group: groupResponseSchema.parse({ ...withEmoji, icon: { group: 'e-duck' } }),
    });
    expect(screen.getByText('Utilisé comme icône du groupe')).toBeDefined();
    await askDeletion(user);
    expect(within(deleteDialog()).getByText("C'est l'icône du groupe. Elle affichera à la place :")).toBeDefined();
    await user.click(within(choices()).getByRole('button', { name: 'Aucun emoji' }));
    expect(submit().textContent).toBe('Supprimer');
    expect(submit().getAttribute('aria-disabled')).toBe('false');
    await user.click(submit());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/emoji');
    });
    expect(sent).toStrictEqual([{ method: 'DELETE', path: '/emoji/e-duck', body: { replacement: null } }]);
    await user.click(screen.getByRole('link', { name: 'Retour au groupe' }));
    expect(screen.getByRole('button', { name: 'Icône du groupe' }).querySelector('img')?.getAttribute('src')).toBe('/logo.svg');
  });

  it('deletes it for an emoji found in the picker, which never offers the one deleted', async () => {
    const { user, sent } = await open('/moi/groupe/emoji/e-beer');
    await askDeletion(user);
    await user.click(within(deleteDialog()).getByRole('button', { name: 'Chercher un autre emoji' }));
    const sheet = screen.getByRole('dialog', { name: 'Choisir un emoji' });
    await waitFor(() => {
      expect(sheet.querySelector('[aria-busy="true"]')).toBeNull();
    });
    // By its label rather than its role: a role query computes the accessible name of each of the sheet's buttons, every emoji there is.
    expect(within(sheet).queryByLabelText('Bières')).toBeNull();
    // Pasted rather than typed: each letter would draw the sheet again.
    await user.click(within(sheet).getByLabelText('Rechercher un emoji'));
    await user.paste('crabe');
    await user.click(within(sheet).getAllByRole('button', { name: /^crabe$/ })[0] ?? document.body);
    expect(screen.queryByRole('dialog', { name: 'Choisir un emoji' })).toBeNull();
    // The question stays open, the emoji found first and chosen.
    expect(choices().firstElementChild?.textContent).toBe('🦀');
    expect(choices().firstElementChild?.getAttribute('aria-pressed')).toBe('true');
    await user.click(submit());
    await waitFor(() => {
      expect(sent).toStrictEqual([{ method: 'DELETE', path: '/emoji/e-beer', body: { replacement: '🦀' } }]);
    });
  });

  it('says a replacement deleted meanwhile, reads the group again and asks to choose again', async () => {
    const { user, server } = await open('/moi/groupe/emoji/e-beer', {
      // The duck used, so that the group's most used offer it.
      more: [...changes, expense('d', { group: 'e-duck' })],
      answer: (edit, init) =>
        edit.method === 'DELETE' && edit.path === '/emoji/e-beer'
          ? (async () => {
              // Another phone deletes the replacement just before.
              await server.fetch(`/api/groups/${token}/emoji/e-duck`, { method: 'DELETE', body: JSON.stringify({ replacement: null }) });
              return server.fetch(`/api/groups/${token}${edit.path}`, init);
            })()
          : undefined,
    });
    await askDeletion(user);
    await user.click(within(choices()).getByRole('button', { name: 'Canard' }));
    expect(submit().textContent).toBe('Supprimer et remplacer par « Canard »');
    await user.click(submit());
    expect((await within(deleteDialog()).findByRole('alert')).textContent).toBe("L'emoji de remplacement n'existe plus : choisis-en un autre.");
    expect(submit().getAttribute('aria-disabled')).toBe('true');
    await waitFor(() => {
      expect(within(choices()).queryByRole('button', { name: 'Canard' })).toBeNull();
    });
    expect(server.group().emoji?.find((emoji) => emoji.id === 'e-beer')?.deleted).toBeUndefined();
  });

  it('keeps the question open while the deletion is sent, Escape and the backdrop doing nothing, and says its refusal there', async () => {
    let release: () => void = () => undefined;
    const { user } = await open('/moi/groupe/emoji/e-beer', {
      answer: (edit) =>
        edit.method === 'DELETE'
          ? new Promise<Response>((resolve) => {
              release = () => {
                resolve(json({ error: 'photos_unavailable' } satisfies ApiError, 503));
              };
            })
          : undefined,
    });
    await askDeletion(user);
    await user.click(choice('🍻'));
    await user.click(submit());
    expect(within(deleteDialog()).getByRole('button', { name: 'Envoi…' })).toBeDefined();
    const cancel = new Event('cancel', { cancelable: true });
    deleteDialog().dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    fireEvent.pointerDown(deleteDialog());
    fireEvent.click(deleteDialog());
    expect((deleteDialog() as HTMLDialogElement).open).toBe(true);
    release();
    expect((await within(deleteDialog()).findByRole('alert')).textContent).toBe('Emoji non enregistré, réessaie plus tard.');
  });

  it('opens the question again ready to send when a browser closed it anyway while the deletion was sent', async () => {
    let release: () => void = () => undefined;
    const { user } = await open('/moi/groupe/emoji/e-beer', {
      answer: (edit) =>
        edit.method === 'DELETE'
          ? new Promise<Response>((resolve) => {
              release = () => {
                resolve(json({ error: 'photos_unavailable' } satisfies ApiError, 503));
              };
            })
          : undefined,
    });
    await askDeletion(user);
    await user.click(choice('🍻'));
    await user.click(submit());
    // A second Escape, which browsers may not let a page prevent.
    (deleteDialog() as HTMLDialogElement).close();
    release();
    await askDeletion(user);
    await waitFor(() => {
      expect(submit().textContent).toBe('Supprimer');
    });
    expect(within(deleteDialog()).getByRole<HTMLButtonElement>('button', { name: 'Annuler' }).disabled).toBe(false);
  });

  it('goes back to the list when the answer of a deletion done is lost, the group read again showing it done as asked', async () => {
    const { user, location, server } = await open('/moi/groupe/emoji/e-beer', {
      answer: (edit, init) =>
        edit.method === 'DELETE'
          ? (async () => {
              await server.fetch(`/api/groups/${token}${edit.path}`, init);
              throw new TypeError('Failed to fetch');
            })()
          : undefined,
    });
    await askDeletion(user);
    await user.click(choice('🍻'));
    await user.click(submit());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/emoji');
    });
  });

  it('says the replacement kept when another phone deleted it first with another one', async () => {
    const { user, server, location } = await open('/moi/groupe/emoji/e-beer', {
      answer: (edit, init) =>
        edit.method === 'DELETE'
          ? (async () => {
              await server.fetch(`/api/groups/${token}${edit.path}`, { method: 'DELETE', body: JSON.stringify({ replacement: '🍷' }) });
              return server.fetch(`/api/groups/${token}${edit.path}`, init);
            })()
          : undefined,
    });
    await askDeletion(user);
    await user.click(choice('🍻'));
    await user.click(submit());
    const said = await screen.findByText('Cet emoji a été supprimé.');
    expect(said.parentElement?.textContent).toContain('🍷');
    expect(at(location)).toBe('/moi/groupe/emoji/e-beer');
  });
});
