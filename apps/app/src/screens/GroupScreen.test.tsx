import { type ApiError, captureVersionSchema, operationSchema } from '@la-pince/core';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openGroupDb } from '../storage/groupDb.ts';
import { addTakenOver, listPhoneGroups, recordOpening } from '../storage/phoneGroups.ts';
import { pendingRemovals } from '../storage/removalJournal.ts';
import { change, json } from '../testing/fake-server.ts';
import { openAsBruno, testGroup } from '../testing/group.ts';
import { memoryCache } from '../testing/photo.ts';
import { renderApp } from '../testing/render.tsx';
import { addEqually } from '../testing/text.ts';

const token = 'demo-token-of-the-group-screen-tests-012';

describe('screen of a group', () => {
  it('gives the list of groups my balance from the balances its home shows, an entry waiting to be sent counted', async () => {
    // The server never answers the entry: it stays in the outbox.
    const { user } = await openAsBruno(token, '', { hold: new Promise(() => undefined) });
    await waitFor(() => {
      expect(listPhoneGroups()[0]?.balance).toStrictEqual({ member: 'm2', cents: -2_000 });
    });
    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    await user.type(screen.getByLabelText('Quoi'), 'Péage');
    await user.type(screen.getByLabelText('Montant'), '10');
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: addEqually }));
    expect(await screen.findByRole('heading', { name: 'Péage' })).toBeDefined();

    // Bruno paid 10,00 € for Alice and himself: 5,00 € back towards him, in the list as on the balances.
    expect(listPhoneGroups()[0]?.balance).toStrictEqual({ member: 'm2', cents: -1_500 });
    // The detail has no bottom menu: back to the list first.
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    await user.click(await screen.findByRole('link', { name: 'Soldes' }));
    expect(screen.getByText('Je dois 15,00 €')).toBeDefined();
  });
});

describe('captures of receipts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const version = captureVersionSchema.parse('AAAAAAAAAAAAAAAAAAAAAA');
  const delivery = () => ({ ...change({ id: 'op-delivery', date: '2026-12-04' }), captures: [{ version }] });
  const image = `/api/groups/${token}/operations/op-delivery/captures/${version}`;
  /** The addresses the preload asks for, through the page's fetch, each answered as missing. */
  function watchPreload(): string[] {
    vi.stubGlobal('caches', { open: () => Promise.resolve(memoryCache()) });
    const asked: string[] = [];
    vi.stubGlobal('fetch', (request: Request) => {
      asked.push(new URL(request.url).pathname);
      return Promise.resolve(new Response('', { status: 404 }));
    });
    return asked;
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

  it('preloads the readings, then the images, of the captures the current revisions cite, once the group is read', async () => {
    const asked = watchPreload();
    await openAsBruno(token, '', { more: [delivery()], group: { ...testGroup, photos: true } });
    await waitFor(() => {
      expect(asked).toStrictEqual([`${image}/reading`, image]);
    });
  });

  it('preloads nothing over the copy shown before a read, nor on an instance that keeps no images', async () => {
    const asked = watchPreload();
    await openAsBruno(token, '', { more: [delivery()], group: { ...testGroup, photos: true } });
    await waitFor(() => {
      expect(asked).toHaveLength(2);
    });
    cleanup();
    asked.length = 0;
    // Opened again on the copy kept, the server out of reach: the copy is older than the screen.
    await openAsBruno(token, '', { more: [delivery()], group: { ...testGroup, photos: true }, down: () => true });
    await settle();
    expect(asked).toStrictEqual([]);
    cleanup();

    await openAsBruno('demo-token-without-images-of-the-screen-0', '', { more: [delivery()] });
    await settle();
    expect(asked).toStrictEqual([]);
  });
});

describe('a group whose link no longer works', () => {
  const other = 'other-token-of-the-group-screen-tests-01';
  // The link replaced since: every request answers that the group is gone.
  const gone = () => Promise.resolve(json({ error: 'group_not_found' } satisfies ApiError, 404));

  it('opens « Mes groupes » and removes it over the entry it keeps waiting, its loss said, when the phone has no copy of it', async () => {
    recordOpening(other, { title: 'Ski' }, 1);
    // Taken over from an older app without its copy, an entry left in its outbox.
    addTakenOver([{ token, archived: false, openedAt: 2 }]);
    await (
      await openGroupDb(token)
    ).addToOutbox(
      operationSchema.parse({
        id: 'queued',
        revisionId: 'queued-1',
        title: 'Courses',
        date: '2026-11-05',
        entry: { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm2', amount: 500 }] },
      }),
    );
    const location = renderApp('/', gone);
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Ce groupe n'existe pas/);
    expect(location.history.at(-1)).toBe(`/g/${token}`);
    await waitFor(() => {
      expect(listPhoneGroups().find((group) => group.token === token)?.notFound).toBe(true);
    });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Mes groupes' }));
    const sheet = await screen.findByRole('dialog', { name: 'Mes groupes' });
    expect(within(sheet).getByRole('link', { name: /^Ski/ })).toBeDefined();
    await user.click(within(sheet).getByRole('button', { name: 'Fermer' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Mes groupes' })).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: 'Retirer ce groupe du téléphone' }));
    const confirm = await screen.findByRole('dialog', { name: 'Retirer ce groupe du téléphone ?' });
    expect(within(confirm).getByText('Ce lien ne marche plus : cette saisie ne pourra pas partir et sera perdue.')).toBeDefined();
    await user.click(within(confirm).getByRole('button', { name: 'Retirer quand même' }));
    await waitFor(() => {
      expect(location.history.at(-1)).toBe(`/g/${other}`);
    });
    expect(listPhoneGroups().map((group) => group.token)).toStrictEqual([other]);
    // Its purge ends within this test, not in the next one's databases.
    await waitFor(() => {
      expect(pendingRemovals()).toStrictEqual([]);
    });
  });

  it('keeps the name of the group and the sheet open while the link is read again', async () => {
    recordOpening(token, { title: 'Week-end' }, 1);
    let reads = 0;
    // The first read answers that the group is gone; the next one never ends.
    renderApp(`/g/${token}`, () => {
      reads += 1;
      return reads === 1 ? gone() : new Promise(() => undefined);
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Week-end' })).toBeDefined();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Mes groupes' }));
    const sheet = await screen.findByRole('dialog', { name: 'Mes groupes' });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => {
      expect(reads).toBeGreaterThan(1);
    });
    expect(screen.getByRole('dialog', { name: 'Mes groupes' })).toBe(sheet);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('offers neither « Mes groupes » nor the removal for a link never known on a phone without groups, only another link', async () => {
    renderApp(`/g/${token}`, gone);
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Ouvrir un autre lien' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Mes groupes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retirer ce groupe du téléphone' })).toBeNull();
    expect(listPhoneGroups()).toStrictEqual([]);
  });

  it.each([
    ['a link this phone never knew', token],
    ['a malformed link', 'short'],
  ])('offers « Mes groupes » without the removal for %s, on a phone that has groups', async (_, address) => {
    recordOpening(other, { title: 'Ski' }, 1);
    renderApp(`/g/${address}`, gone);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Mes groupes' }));
    const row = within(await screen.findByRole('dialog', { name: 'Mes groupes' })).getByRole('link', { name: /^Ski/ });
    expect(row.getAttribute('aria-current')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retirer ce groupe du téléphone' })).toBeNull();
  });
});
