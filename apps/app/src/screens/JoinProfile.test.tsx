import { type ApiError, type GroupResponse, groupResponseSchema } from '@la-pince/core';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Fetch } from '../sync/client.ts';
import { fakeServer, json, photoVersionOf } from '../testing/fake-server.ts';
import { testGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { stubPicture, syntheticJpeg } from '../testing/photo.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-arrival-tests-0123456789';
// Bruno has a photo, Alice and Chloé none.
const withPhotos = groupResponseSchema.parse({
  ...testGroup,
  photos: true,
  members: testGroup.members.map((member) => (member.id === 'm2' ? { ...member, photo: 'AAAAAAAAAAAAAAAAAAAAAA' } : member)),
});
const picture = () => new File([new Uint8Array([1, 2, 3])], 'photo.heic', { type: 'image/heic' });
const photoInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) {
    throw new Error('no input to choose a picture');
  }
  return input;
};

/** Opens the group on a fresh phone, at « Qui es-tu ? »; `answer` replaces the server's answer to a request, after it reached the server or instead. */
async function arrive(
  options: {
    group?: GroupResponse;
    /** Another group than the first, unknown to the phone. */
    token?: string;
    answer?: (url: string, init: RequestInit | undefined, served: () => Promise<Response>) => Promise<Response> | undefined;
  } = {},
) {
  const at = options.token ?? token;
  const server = fakeServer({ token: at, group: options.group ?? withPhotos });
  const fetchFn: Fetch = (url, init) => options.answer?.(url, init, () => server.fetch(url, init)) ?? server.fetch(url, init);
  renderApp(`/g/${at}`, fetchFn);
  await screen.findByRole('heading', { name: 'Qui es-tu ?' });
  return { user: userEvent.setup(), server };
}

const submit = () => screen.getByRole('button', { name: 'Rejoindre le groupe' });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('« Ajoute-toi au groupe »', () => {
  it('adds me with a photo, optional, and takes me as who I am', async () => {
    stubPicture();
    const { user, server } = await arrive();
    await user.click(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Ajoute-toi au groupe' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'Week-end' })).toBeDefined();
    expect(screen.getByText('Étape 2 sur 2')).toBeDefined();
    expect(submit().getAttribute('aria-disabled')).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Ajouter une photo (facultatif)' }));
    await user.upload(photoInput(), picture());
    expect(await screen.findByRole('button', { name: 'Changer la photo choisie' })).toBeDefined();
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), ' Zoé ');
    await user.click(submit());

    expect(await screen.findByText('Je suis Zoé')).toBeDefined();
    const zoe = server.group().members.at(-1);
    expect(zoe?.name).toBe('Zoé');
    expect(zoe?.photo).toBe(await photoVersionOf(syntheticJpeg(1)));
  });

  it('offers no photo on an instance that keeps none', async () => {
    const { user, server } = await arrive({ group: testGroup });
    await user.click(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' }));
    expect(screen.queryByRole('button', { name: 'Ajouter une photo (facultatif)' })).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), 'Zoé');
    await user.click(submit());
    expect(await screen.findByText('Je suis Zoé')).toBeDefined();
    expect(server.group().members.map((member) => member.name)).toStrictEqual(['Alice', 'Bruno', 'Chloé', 'Zoé']);
  });

  it('opens offline too, its button greyed, and keeps the name typed until the network is back', async () => {
    const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { user } = await arrive();
    await user.click(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' }));
    expect(screen.getByText(/^Pas de réseau/)).toBeDefined();
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), 'Zoé');
    expect(submit().getAttribute('aria-disabled')).toBe('true');
    await user.click(submit());
    expect(screen.queryByText('Je suis Zoé')).toBeNull();

    offline.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await waitFor(() => {
      expect(submit().getAttribute('aria-disabled')).toBe('false');
    });
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Prénom' }).value).toBe('Zoé');
    await user.click(submit());
    expect(await screen.findByText('Je suis Zoé')).toBeDefined();
  });

  it('sends me back to the list for a name already there, by the arrow', async () => {
    const { user } = await arrive();
    await user.click(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' }));
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), 'chloe');
    expect(screen.getByRole('alert').textContent).toBe('Chloé est déjà dans la liste : choisis ce prénom.');
    expect(submit().getAttribute('aria-disabled')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Revenir à la liste des membres' }));
    expect(screen.getByRole('heading', { name: 'Qui es-tu ?' })).toBeDefined();
    expect(screen.getByText('Étape 1 sur 2')).toBeDefined();
  });

  it('finds the member a try whose answer was lost made, without adding a second one', async () => {
    let lost = true;
    const { user, server } = await arrive({
      group: testGroup,
      answer: (url, init, served) => {
        if (lost && init?.method === 'POST' && url.endsWith('/members')) {
          lost = false;
          // The member is added, the answer never comes back.
          return served().then(() => Promise.reject(new TypeError('Failed to fetch')));
        }
        return undefined;
      },
    });
    await user.click(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' }));
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), 'Zoé');
    await user.click(submit());
    expect((await screen.findByRole('alert')).textContent).not.toBe('');
    expect(screen.queryByText('Je suis Zoé')).toBeNull();

    // The group read again holds Zoé, made by this screen: the name does not count as taken.
    await waitFor(() => {
      expect(submit().getAttribute('aria-disabled')).toBe('false');
    });
    await user.click(submit());
    expect(await screen.findByText('Je suis Zoé')).toBeDefined();
    expect(server.group().members.map((member) => member.name)).toStrictEqual(['Alice', 'Bruno', 'Chloé', 'Zoé']);
  });

  it('keeps the arrow from leaving while a try is on its way', async () => {
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { user } = await arrive({
      group: testGroup,
      answer: (url, init, served) => (init?.method === 'POST' && url.endsWith('/members') ? held.then(served) : undefined),
    });
    await user.click(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' }));
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), 'Zoé');
    await user.click(submit());
    await user.click(screen.getByRole('button', { name: 'Revenir à la liste des membres' }));
    expect(screen.getByRole('heading', { name: 'Ajoute-toi au groupe' })).toBeDefined();
    answer();
    expect(await screen.findByText('Je suis Zoé')).toBeDefined();
  });

  it('keeps me added when the photo fails, says so, and opens the group on « Continuer »', async () => {
    stubPicture();
    const { user, server } = await arrive({
      answer: (url, init) =>
        init?.method === 'PUT' && url.includes('/photo') ? Promise.resolve(json({ error: 'photos_unavailable' } satisfies ApiError, 503)) : undefined,
    });
    await user.click(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' }));
    await user.upload(photoInput(), picture());
    await screen.findByRole('button', { name: 'Changer la photo choisie' });
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), 'Zoé');
    await user.click(submit());

    expect(await screen.findByText(/^Te voilà dans le groupe, mais ta photo n'est pas partie/)).toBeDefined();
    expect(server.group().members.at(-1)?.name).toBe('Zoé');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByText('Je suis Zoé')).toBeDefined();
  });

  it('shows no points when « who I am » is asked again from my page', async () => {
    await rememberMember(token, 'm1');
    renderApp(`/g/${token}/moi`, fakeServer({ token, group: testGroup }).fetch);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: "Ce n'est pas moi" }));
    await user.click(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' }));
    expect(screen.getByRole('heading', { name: 'Ajoute-toi au groupe' })).toBeDefined();
    expect(screen.queryByText(/^Étape/)).toBeNull();
  });
});

describe('« Salut <prénom> ! »', () => {
  it('follows the choice of a member without a photo, and « Plus tard » opens the group', async () => {
    const { user } = await arrive();
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Salut Chloé !' })).toBeDefined();
    expect(screen.getByText('Étape 2 sur 2')).toBeDefined();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Prénom' }).value).toBe('Chloé');
    await user.click(screen.getByRole('button', { name: 'Plus tard' }));
    expect(screen.getByText('Je suis Chloé')).toBeDefined();

    // Once: the next opening goes straight to the group.
    cleanup();
    renderApp(`/g/${token}`, fakeServer({ token, group: withPhotos }).fetch);
    expect(await screen.findByText('Je suis Chloé')).toBeDefined();
  });

  it('is skipped for a member with a photo, on an instance without photos, and when asked again from my page', async () => {
    const first = await arrive();
    await first.user.click(screen.getByRole('button', { name: 'Bruno' }));
    expect(screen.getByText('Je suis Bruno')).toBeDefined();
    cleanup();

    const second = await arrive({ group: testGroup, token: `${token}-without-photos` });
    await second.user.click(screen.getByRole('button', { name: 'Chloé' }));
    expect(screen.getByText('Je suis Chloé')).toBeDefined();
    cleanup();

    await rememberMember(token, 'm2');
    renderApp(`/g/${token}/moi`, fakeServer({ token, group: withPhotos }).fetch);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: "Ce n'est pas moi" }));
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    expect(screen.queryByRole('heading', { name: 'Salut Alice !' })).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Alice' })).toBeDefined();
  });

  it('renames me on « Continuer » when the name changed, refusing a name already taken', async () => {
    const { user, server } = await arrive();
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    const field = screen.getByRole('textbox', { name: 'Prénom' });
    await user.clear(field);
    await user.type(field, 'alice');
    expect(screen.getByRole('alert').textContent).toBe('Un autre membre du groupe porte déjà ce prénom.');
    expect(screen.getByRole('button', { name: 'Continuer' }).getAttribute('aria-disabled')).toBe('true');
    await user.clear(field);
    await user.type(field, 'Chloé M.');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(await screen.findByText('Je suis Chloé M.')).toBeDefined();
    expect(server.group().members.map((member) => member.name)).toStrictEqual(['Alice', 'Bruno', 'Chloé M.']);
  });

  it('says a rename that failed, and sends it again on « Continuer »', async () => {
    let lost = true;
    const { user, server } = await arrive({
      answer: (url, init) => {
        if (lost && init?.method === 'PATCH') {
          lost = false;
          return Promise.reject(new TypeError('Failed to fetch'));
        }
        return undefined;
      },
    });
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), ' M.');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect((await screen.findByRole('alert')).textContent).not.toBe('');
    expect(screen.getByRole('heading', { name: 'Salut Chloé !' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(await screen.findByText('Je suis Chloé M.')).toBeDefined();
    expect(server.group().members.find((member) => member.id === 'm3')?.name).toBe('Chloé M.');
  });

  it('keeps a rename made by another phone meanwhile when I go on without touching the name', async () => {
    stubPicture();
    const { user, server } = await arrive();
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    await server.fetch(`/api/groups/${token}/members/m3`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Chloé M.' }),
    });
    // The answer to the photo brings the group as the server holds it now.
    await user.click(screen.getByRole('button', { name: 'Changer ma photo' }));
    await user.upload(photoInput(), picture());
    expect(await screen.findByRole('heading', { name: 'Salut Chloé M. !' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByText('Je suis Chloé M.')).toBeDefined();
    expect(server.group().members.find((member) => member.id === 'm3')?.name).toBe('Chloé M.');
  });

  it('sends a photo at once from the badge, and stays until I go on', async () => {
    stubPicture();
    const { user, server } = await arrive();
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    await user.click(screen.getByRole('button', { name: 'Changer ma photo' }));
    await user.upload(photoInput(), picture());
    expect(await screen.findByText('Ma photo a changé')).toBeDefined();
    expect(server.group().members.find((member) => member.id === 'm3')?.photo).toBe(await photoVersionOf(syntheticJpeg(1)));
    expect(screen.getByRole('heading', { name: 'Salut Chloé !' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByText('Je suis Chloé')).toBeDefined();
  });

  it('opens the group offline when the name stays, greys « Continuer » when it changed', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { user } = await arrive();
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    expect(screen.getByText(/^Pas de réseau/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Changer ma photo' }).hasAttribute('disabled')).toBe(true);
    const field = screen.getByRole('textbox', { name: 'Prénom' });
    await user.type(field, ' M.');
    expect(screen.getByRole('button', { name: 'Continuer' }).getAttribute('aria-disabled')).toBe('true');
    await user.clear(field);
    await user.type(field, 'Chloé');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByText('Je suis Chloé')).toBeDefined();
  });

  it('goes back to the grid by the arrow, the member chosen marked', async () => {
    const { user } = await arrive();
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    await user.click(screen.getByRole('button', { name: 'Revenir à la liste des membres' }));
    expect(screen.getByRole('button', { name: 'Chloé' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Étape 1 sur 2')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    expect(screen.getByRole('heading', { name: 'Salut Alice !' })).toBeDefined();
  });
});
