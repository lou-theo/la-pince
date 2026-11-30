import { type ApiError, type GroupResponse, groupResponseSchema } from '@la-pince/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Fetch } from '../sync/client.ts';
import { fakeServer, json } from '../testing/fake-server.ts';
import { testGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { memoryCache, stubPicture, syntheticPng } from '../testing/photo.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-emoji-import-tests-0123';
const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');
const withEmoji = groupResponseSchema.parse({
  ...testGroup,
  photos: true,
  emoji: [{ id: 'e-chef', name: 'Tête de chef', keywords: [], image: 'AAAAAAAAAAAAAAAAAAAAAA' }],
});
const picture = () => new File([new Uint8Array([1, 2, 3])], 'dessin.png', { type: 'image/png' });

interface Sent {
  readonly id: unknown;
  readonly name: unknown;
  readonly keywords: unknown;
}

/** Opens the screen to import as Bruno; records each import sent; `answer` replaces the server's answer to one. */
async function open({
  group = withEmoji,
  answer,
  readsFail = () => false,
}: {
  group?: GroupResponse;
  answer?: (sent: Sent, init: RequestInit) => Response | Promise<Response> | undefined;
  readsFail?: () => boolean;
} = {}) {
  const server = fakeServer({ token, group });
  const sent: Sent[] = [];
  const fetchFn: Fetch = (url, init) => {
    if (init?.method === 'POST' && init.body instanceof FormData) {
      const form = init.body;
      const fields = { id: form.get('id'), name: form.get('name'), keywords: JSON.parse(form.get('keywords') as string) as unknown };
      sent.push(fields);
      const replaced = answer?.(fields, init);
      if (replaced !== undefined) {
        return Promise.resolve(replaced);
      }
    }
    if (init?.method === undefined && readsFail()) {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    return server.fetch(url, init);
  };
  await rememberMember(token, 'm2');
  const location = renderApp(`/g/${token}/moi/groupe/emoji/nouveau`, fetchFn);
  await screen.findByRole('heading', { level: 1, name: 'Nouvel emoji' });
  return { user: userEvent.setup(), location, sent, server };
}

const fileInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) {
    throw new Error('no input to choose a picture');
  }
  return input;
};
const add = () => screen.getByRole('button', { name: 'Ajouter' });
const nameField = () => screen.getByRole('textbox', { name: 'Nom' });
const keywordField = () => screen.getByRole('textbox', { name: 'Ajouter un mot-clé' });

/** Chooses a picture the browser decodes as `width` × `height`, and waits for its reduction. */
async function choose(user: ReturnType<typeof userEvent.setup>, options: Parameters<typeof stubPicture>[0] = {}) {
  vi.restoreAllMocks();
  stubPicture({ width: 600, height: 300, encode: () => syntheticPng(256), type: 'image/png', alpha: () => 0, ...options });
  await user.upload(fileInput(), picture());
  await waitFor(() => {
    expect(screen.getByRole('group', { name: /^(Choisir une image|Changer d'image)$/ }).getAttribute('aria-busy')).toBe('false');
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('importing an emoji of the group', () => {
  it('sends the image reduced, the name and the keywords as tags, keeps the image sent, then shows the list with it', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    // The images of the group the page preloads into the cache: out of reach here.
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    const { user, location, sent, server } = await open();
    expect(add().getAttribute('aria-disabled')).toBe('true');
    await choose(user);
    expect(screen.getByText('Image choisie, réduite à 256 px')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
    await user.type(nameField(), ' Tête de Basile ');
    await user.type(keywordField(), 'apéro{Enter}chef,');
    expect(within(screen.getByRole('group', { name: 'Mots-clés (facultatif)' })).getAllByText(/^(apéro|chef)$/)).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Retirer le mot-clé « apéro »' }));
    // One typed and not added yet goes too.
    await user.type(keywordField(), 'tête');
    await user.click(add());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/emoji');
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ name: 'Tête de Basile', keywords: ['chef', 'tête'] });
    const created = server.group().emoji?.find((emoji) => emoji.id === sent[0]?.id);
    expect(created?.name).toBe('Tête de Basile');
    expect(cache.urls()).toStrictEqual([
      new URL(`/api/groups/${token}/emoji/${String(sent[0]?.id)}/images/${String(created?.image)}`, window.location.href).href,
    ]);
    expect(screen.getByText('Tête de Basile')).toBeDefined();
  });

  it('never enlarges a smaller picture, and says so', async () => {
    const { user } = await open();
    await choose(user, { width: 80, height: 40, encode: () => syntheticPng(80) });
    expect(screen.getByText('Image choisie, 80 px')).toBeDefined();
  });

  it('warns of a background without blocking « Ajouter », folded by « Garder quand même »', async () => {
    const { user } = await open();
    await choose(user, { alpha: () => 255 });
    const warning = screen.getByRole('alert');
    expect(warning.textContent).toBe(
      "Fond non transparent. L'image s'affichera dans un carré de couleur, pas détourée.Choisir une autre imageGarder quand même",
    );
    await user.type(nameField(), 'Photo');
    expect(add().getAttribute('aria-disabled')).toBe('false');
    const click = vi.spyOn(fileInput(), 'click').mockImplementation(() => undefined);
    await user.click(within(warning).getByRole('button', { name: 'Choisir une autre image' }));
    expect(click).toHaveBeenCalledOnce();
    await user.click(within(warning).getByRole('button', { name: 'Garder quand même' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('refuses a name another emoji alive has, accents and case aside, before sending', async () => {
    const { user, sent } = await open();
    await choose(user);
    await user.type(nameField(), 'TETE DE CHEF');
    expect(screen.getByRole('alert').textContent).toBe('Déjà pris par « Tête de chef » (majuscules et accents ne comptent pas).');
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    expect(add().getAttribute('aria-disabled')).toBe('true');
    await user.click(add());
    expect(sent).toHaveLength(0);
  });

  it('says why the server refused, keeps what was typed, and sends the same id again at the next try', async () => {
    const refusals: ApiError['error'][] = ['too_many_emoji', 'photos_unavailable'];
    const { user, sent, location } = await open({
      answer: () => {
        const code = refusals.shift();
        return code === undefined ? undefined : json({ error: code } satisfies ApiError, code === 'too_many_emoji' ? 409 : 503);
      },
    });
    await choose(user);
    await user.type(nameField(), 'Canard');
    await user.click(add());
    expect((await screen.findByRole('alert')).textContent).toBe('Le groupe a déjà 200 emoji, le plus possible.');
    await user.click(add());
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('Emoji non enregistré, réessaie plus tard.');
    });
    expect((nameField() as HTMLInputElement).value).toBe('Canard');
    await user.click(add());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/emoji');
    });
    expect(new Set(sent.map((fields) => fields.id)).size).toBe(1);
    expect(sent).toHaveLength(3);
  });

  it('draws a new id when another image is chosen, the replay of a first import answering its own image', async () => {
    const { user, sent } = await open({ answer: () => json({ error: 'photos_unavailable' } satisfies ApiError, 503) });
    await choose(user);
    await user.type(nameField(), 'Canard');
    await user.click(add());
    await screen.findByText('Emoji non enregistré, réessaie plus tard.');
    await choose(user, { width: 100, height: 100, encode: () => syntheticPng(100) });
    await user.click(add());
    await waitFor(() => {
      expect(sent).toHaveLength(2);
    });
    expect(sent[0]?.id).not.toBe(sent[1]?.id);
  });

  it('tells a name taken meanwhile by the name of who has it, once the group is read again', async () => {
    const { user, server } = await open({
      answer: (fields) => {
        // Another phone imports the same name just before.
        void server.fetch(`/api/groups/${token}/emoji`, {
          method: 'POST',
          body: (() => {
            const form = new FormData();
            form.append('id', 'e-other');
            form.append('name', String(fields.name));
            form.append('keywords', '[]');
            form.append('image', new Blob([syntheticPng(32)], { type: 'image/png' }));
            return form;
          })(),
        });
        return json({ error: 'emoji_name_taken' } satisfies ApiError, 409);
      },
    });
    await choose(user);
    await user.type(nameField(), 'Canard');
    await user.click(add());
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('Déjà pris par « Canard » (majuscules et accents ne comptent pas).');
    });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('takes an import whose answer was lost for done once the group read again shows it', async () => {
    const { user, location, sent, server } = await open({
      answer: (_fields, init) =>
        server.fetch(`/api/groups/${token}/emoji`, init).then(() => {
          throw new TypeError('Failed to fetch');
        }),
    });
    await choose(user);
    await user.type(nameField(), 'Canard');
    await user.click(add());
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/emoji');
    });
    expect(sent).toHaveLength(1);
    expect(screen.getByText('Canard')).toBeDefined();
  });

  it('takes it for done too when another image was chosen before the group could be read again', async () => {
    let offline = false;
    const { user, location, sent, server } = await open({
      answer: (_fields, init) => {
        offline = true;
        return server.fetch(`/api/groups/${token}/emoji`, init).then(() => {
          throw new TypeError('Failed to fetch');
        });
      },
      readsFail: () => offline,
    });
    await choose(user);
    await user.type(nameField(), 'Canard');
    await user.click(add());
    await screen.findByText('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    await choose(user, { width: 100, height: 100, encode: () => syntheticPng(100) });
    offline = false;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => {
      expect(at(location)).toBe('/moi/groupe/emoji');
    });
    expect(sent).toHaveLength(1);
  });

  it('asks before leaving while the picture chosen is still being reduced', async () => {
    const { user, location } = await open();
    stubPicture({ type: 'image/png' });
    vi.stubGlobal('createImageBitmap', () => new Promise(() => undefined));
    await user.upload(fileInput(), picture());
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(screen.getByText('Abandonner cette saisie ? Ce qui est écrit sera perdu.')).toBeDefined();
    expect(at(location)).toBe('/moi/groupe/emoji/nouveau');
  });

  it('says a picture the browser cannot read', async () => {
    const { user } = await open();
    await choose(user, { decodes: false });
    expect(screen.getByRole('alert').textContent).toBe('Format non pris en charge, choisis une autre image.');
    expect(screen.getByRole('button', { name: 'Choisir une image' })).toBeDefined();
  });

  it('asks before leaving with something chosen or typed, and leaves at once otherwise', async () => {
    const { user, location } = await open();
    await user.type(keywordField(), 'x');
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(screen.getByText('Abandonner cette saisie ? Ce qui est écrit sera perdu.')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Continuer la saisie' }));
    expect(at(location)).toBe('/moi/groupe/emoji/nouveau');
    expect((keywordField() as HTMLInputElement).value).toBe('x');
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    await user.click(screen.getByRole('button', { name: 'Oui, abandonner' }));
    expect(at(location)).toBe('/moi/groupe/emoji');

    await user.click(screen.getByRole('link', { name: 'Importer un emoji' }));
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(at(location)).toBe('/moi/groupe/emoji');
  });

  it('greys « Ajouter » without network, and says why', async () => {
    const { user } = await open();
    await choose(user);
    fireEvent.change(nameField(), { target: { value: 'Canard' } });
    expect(add().getAttribute('aria-disabled')).toBe('false');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    const why = await screen.findByRole('status');
    expect(why.textContent).toMatch(/^Pas de réseau\./);
    expect(add().getAttribute('aria-disabled')).toBe('true');
  });
});
