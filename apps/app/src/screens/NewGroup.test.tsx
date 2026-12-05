import { type ApiError, groupResponseSchema, newGroupSchema } from '@la-pince/core';
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openGroupDb } from '../storage/groupDb.ts';
import { listPhoneGroups } from '../storage/phoneGroups.ts';
import { fakeInstance, json } from '../testing/fake-server.ts';
import { renderApp } from '../testing/render.tsx';

const create = () => screen.getByRole('button', { name: /^(Créer le groupe|Création…)$/ });
const disabled = () => create().getAttribute('aria-disabled') === 'true';

/** The bodies and tokens of the creations asked, in order. */
function recording(instance = fakeInstance()) {
  const creations: { token: string; body: unknown }[] = [];
  const fetch = (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      creations.push({ token: url.slice('/api/groups/'.length), body: JSON.parse(typeof init.body === 'string' ? init.body : 'null') });
    }
    return instance.fetch(url, init);
  };
  return { instance, creations, fetch };
}

async function fill(user: ReturnType<typeof userEvent.setup>, { title = 'Ski à Morzine', me = 'Agathe' } = {}) {
  await user.type(screen.getByLabelText('Nom du groupe'), title);
  await user.type(screen.getByLabelText('Ton prénom'), me);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('creating a group', () => {
  it('is reached from the base page, and goes back to it', async () => {
    const user = userEvent.setup();
    const location = renderApp('/', fakeInstance().fetch);
    expect(screen.getByText('Pas encore de groupe ?')).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Créer un groupe' }));
    expect(location.history.at(-1)).toBe('/nouveau-groupe');
    expect(screen.getByRole('heading', { level: 1, name: 'Nouveau groupe' })).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour' }));
    expect(location.history.at(-1)).toBe('/lien');
  });

  it('waits for the name and my first name, takes the others as tags, then opens the group as me with « Invite les autres »', async () => {
    const user = userEvent.setup();
    const { instance, creations, fetch } = recording();
    const location = renderApp('/nouveau-groupe', fetch);
    expect(disabled()).toBe(true);
    await user.type(screen.getByLabelText('Nom du groupe'), 'Ski à Morzine');
    expect(disabled()).toBe(true);
    await user.type(screen.getByLabelText('Ton prénom'), 'Agathe');
    expect(disabled()).toBe(false);

    const others = screen.getByRole('group', { name: 'Avec qui ?' });
    const field = within(others).getByRole('textbox', { name: 'Avec qui ?' });
    await user.type(field, 'Basile{Enter}');
    await user.type(field, 'Capucine');
    await user.click(screen.getByRole('button', { name: 'Ajouter ce prénom' }));
    await user.type(field, 'Zoé');
    await user.click(screen.getByRole('button', { name: 'Retirer Capucine' }));
    expect(
      within(others)
        .getAllByRole('listitem')
        .map((tag) => tag.textContent),
    ).toStrictEqual(['Basile']);
    // Typed without « + »: counted all the same.
    await user.type(field, '{Backspace}{Backspace}{Backspace}Gaspard');
    await user.click(create());

    expect(await screen.findByRole('dialog', { name: 'Invite les autres' })).toBeDefined();
    const [created] = creations;
    expect(creations).toHaveLength(1);
    const body = newGroupSchema.parse(created?.body);
    expect(body.title).toBe('Ski à Morzine');
    expect(body.members.map(({ name }) => name)).toStrictEqual(['Agathe', 'Basile', 'Gaspard']);
    expect(created?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.history.at(-1)).toBe(`/g/${created?.token ?? ''}`);
    // In place of « Nouveau groupe »: going back does not offer to create it again.
    expect(location.history).not.toContain('/nouveau-groupe');
    expect(screen.getByText('Je suis Agathe')).toBeDefined();
    expect(screen.getByText('Ajoute la première avec le bouton +.')).toBeDefined();
    expect(listPhoneGroups().map(({ token, title }) => [token, title])).toStrictEqual([[created?.token, 'Ski à Morzine']]);
    expect(instance.groups().get(created?.token ?? '')?.members).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: 'Plus tard' }));
    expect(screen.queryByRole('dialog', { name: 'Invite les autres' })).toBeNull();
  });

  it('shares the link from « Invite les autres », as the button of the band does', async () => {
    const user = userEvent.setup();
    const share = vi.fn<(data: ShareData) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    try {
      const { creations, fetch } = recording();
      renderApp('/nouveau-groupe', fetch);
      await fill(user);
      await user.click(create());
      const sheet = await screen.findByRole('dialog', { name: 'Invite les autres' });
      await user.click(within(sheet).getByRole('button', { name: 'Partager le lien' }));
      expect(share).toHaveBeenCalledWith({
        title: 'Ski à Morzine',
        text: 'Le groupe « Ski à Morzine » sur La Pince :',
        url: `${window.location.origin}/g/${creations[0]?.token ?? ''}`,
      });
    } finally {
      Reflect.deleteProperty(navigator, 'share');
    }
  });

  it('refuses a first name twice, mine included, before sending', async () => {
    const user = userEvent.setup();
    const { creations, fetch } = recording();
    renderApp('/nouveau-groupe', fetch);
    await fill(user);
    const field = screen.getByRole('textbox', { name: 'Avec qui ?' });
    await user.type(field, 'agathe{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Un autre membre du groupe porte déjà ce prénom.');
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    // Still typed, so counted: the button stays grey until it changes.
    expect(disabled()).toBe(true);
    await user.click(create());
    await user.clear(field);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(disabled()).toBe(false);
    expect(creations).toHaveLength(0);
  });

  it('keeps what was typed after an error, and tries again with the same token and ids', async () => {
    const user = userEvent.setup();
    let fail = true;
    const instance = fakeInstance({
      answer: (_url, init) => {
        if (init?.method === 'PUT' && fail) {
          fail = false;
          return Promise.reject(new TypeError('Failed to fetch'));
        }
        return undefined;
      },
    });
    const { creations, fetch } = recording(instance);
    renderApp('/nouveau-groupe', fetch);
    await fill(user);
    await user.type(screen.getByRole('textbox', { name: 'Avec qui ?' }), 'Basile{Enter}');
    await user.click(create());
    expect((await screen.findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    expect(screen.getByLabelText('Nom du groupe')).toHaveProperty('value', 'Ski à Morzine');
    await user.click(create());
    await screen.findByRole('dialog', { name: 'Invite les autres' });
    expect(creations).toHaveLength(2);
    expect(creations[1]).toStrictEqual(creations[0]);
    expect(instance.groups().size).toBe(1);
  });

  it('draws a new token once when the one drawn is in use, without a word', async () => {
    const user = userEvent.setup();
    let taken = 0;
    const { creations, fetch } = recording(
      fakeInstance({
        answer: (_url, init) => {
          if (init?.method === 'PUT' && taken === 0) {
            taken += 1;
            return Promise.resolve(json({ error: 'token_in_use' } satisfies ApiError, 409));
          }
          return undefined;
        },
      }),
    );
    const location = renderApp('/nouveau-groupe', fetch);
    await fill(user);
    await user.click(create());
    await screen.findByRole('dialog', { name: 'Invite les autres' });
    expect(creations).toHaveLength(2);
    expect(creations[1]?.token).not.toBe(creations[0]?.token);
    expect(creations[1]?.body).toStrictEqual(creations[0]?.body);
    expect(location.history.at(-1)).toBe(`/g/${creations[1]?.token ?? ''}`);
  });

  it('gives up when the second token is in use too, and lets try again', async () => {
    const user = userEvent.setup();
    const { creations, fetch } = recording(
      fakeInstance({
        answer: (_url, init) => (init?.method === 'PUT' ? Promise.resolve(json({ error: 'token_in_use' } satisfies ApiError, 409)) : undefined),
      }),
    );
    renderApp('/nouveau-groupe', fetch);
    await fill(user);
    await user.click(create());
    expect((await screen.findByRole('alert')).textContent).toBe('Le serveur a répondu de façon inattendue : réessaie plus tard.');
    expect(creations).toHaveLength(2);
    expect(disabled()).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Invite les autres' })).toBeNull();
  });

  it('keeps the group and who I am there when the answer comes after the screen was left', async () => {
    const user = userEvent.setup();
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const instance = fakeInstance();
    const { creations, fetch } = recording({
      ...instance,
      fetch: async (url, init) => {
        if (init?.method === 'PUT') {
          await answered;
        }
        return instance.fetch(url, init);
      },
    });
    const location = renderApp('/nouveau-groupe', fetch);
    await fill(user);
    await user.click(create());
    await user.click(screen.getByRole('link', { name: 'Retour' }));
    expect(location.history.at(-1)).toBe('/lien');
    answer();
    const [created] = creations;
    const token = created?.token ?? '';
    const creator = newGroupSchema.parse(created?.body).members[0]?.id;
    await waitFor(async () => {
      expect(await (await openGroupDb(token)).loadCurrentMember()).toBe(creator);
    });
    expect(listPhoneGroups().map((group) => group.token)).toStrictEqual([token]);
    expect(location.history.at(-1)).toBe('/lien');
  });

  it('greys the button without network, keeps what was typed, and gives it back with the network', async () => {
    const user = userEvent.setup();
    const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { creations, fetch } = recording();
    renderApp('/nouveau-groupe', fetch);
    await fill(user);
    const why = screen.getByRole('status');
    expect(why.textContent).toBe('Pas de réseau : la création demande une connexion.');
    expect(disabled()).toBe(true);
    expect(create().getAttribute('aria-describedby')).toBe(why.id);
    await user.click(create());
    expect(creations).toHaveLength(0);

    offline.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByLabelText('Nom du groupe')).toHaveProperty('value', 'Ski à Morzine');
    expect(disabled()).toBe(false);
  });

  it('chooses the icon among the emoji of Unicode, which goes with the group', async () => {
    const user = userEvent.setup();
    const { creations, fetch } = recording();
    renderApp('/nouveau-groupe', fetch);
    await user.click(screen.getByRole('button', { name: 'Icône du groupe' }));
    const sheet = screen.getByRole('dialog', { name: 'Choisir un emoji' });
    await waitFor(() => {
      expect(sheet.querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect(within(sheet).queryByText('Aucune icône')).toBeNull();
    await user.click(within(sheet).getByLabelText('Rechercher un emoji'));
    await user.paste('maison');
    const [house] = within(sheet).getAllByRole('button', { name: /^maison$/ });
    expect(house).toBeDefined();
    await user.click(house ?? document.body);
    expect(screen.getByRole('button', { name: 'Icône du groupe' }).textContent).toBe('🏠');
    await fill(user);
    await user.click(create());
    await screen.findByRole('dialog', { name: 'Invite les autres' });
    expect(newGroupSchema.parse(creations[0]?.body).icon).toBe('🏠');
  });
});

describe('a group already on the phone', () => {
  it('shows « Invite les autres » only on the arrival that follows its creation', async () => {
    const user = userEvent.setup();
    const { creations, fetch } = recording();
    const location = renderApp('/nouveau-groupe', fetch);
    await fill(user);
    await user.click(create());
    await user.click(await screen.findByRole('button', { name: 'Plus tard' }));
    const opened = `/g/${creations[0]?.token ?? ''}`;
    act(() => {
      location.navigate('/lien');
    });
    act(() => {
      location.navigate(opened);
    });
    expect(await screen.findByText('Je suis Agathe')).toBeDefined();
    expect(screen.queryByRole('dialog', { name: 'Invite les autres' })).toBeNull();
  });

  it('shows no « Invite les autres » when opened again', async () => {
    const token = 'demo-token-of-the-new-group-tests-0123456';
    const group = groupResponseSchema.parse({ title: 'Week-end', members: [{ id: 'm1', name: 'Alice' }] });
    renderApp(`/g/${token}`, fakeInstance({ groups: { [token]: group } }).fetch);
    expect(await screen.findByRole('heading', { name: 'Qui suis-je ?' })).toBeDefined();
    expect(screen.queryByRole('dialog', { name: 'Invite les autres' })).toBeNull();
  });
});
