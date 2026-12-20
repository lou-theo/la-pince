import { groupResponseSchema } from '@la-pince/core';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { rememberInstallOffered } from '../storage/device.ts';
import { change, fakeServer, json } from '../testing/fake-server.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { renderApp } from '../testing/render.tsx';
import glyph from './EmojiGlyph.module.css';

const token = 'demo-token-of-the-group-home-tests-01234';
const group = groupResponseSchema.parse({
  title: 'Week-end',
  members: [
    { id: 'm1', name: 'Alice' },
    { id: 'm2', name: 'Bruno' },
  ],
});
const keyUrl = '/api/notifications/key';

describe('frame of a group', () => {
  it('checks the notifications at every opening, on the list too, shows their line with who I am only, and closes their guide when left', async () => {
    // An iPhone, whose browser has no Push API in a tab: the notifications ask for the home screen, after reading the instance's key.
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
    );
    await rememberMember(token, 'm2');
    // The offer made already, so that only the guide of the notifications opens.
    rememberInstallOffered();
    const server = fakeServer({
      token,
      group,
      answer: (url) => (url === keyUrl ? Promise.resolve(json({ publicKey: `B${'k'.repeat(86)}` })) : undefined),
    });
    const user = userEvent.setup();
    const location = renderApp(`/g/${token}`, server.fetch);
    await waitFor(() => {
      expect(server.calls).toContain(keyUrl);
    });
    const line = () => screen.getByRole('link', { name: 'Notifications', hidden: true });
    await waitFor(() => {
      expect(line().textContent).toContain('désactivées');
    });
    expect(line().closest('[hidden]')).not.toBeNull();

    await user.click(screen.getByRole('link', { name: 'Je suis Bruno' }));
    expect(line().closest('[hidden]')).toBeNull();
    await user.click(line());
    expect(screen.getByRole('heading', { level: 1, name: 'Notifications' })).toBeDefined();
    expect(screen.getByText(/ajoute d'abord La Pince à l'écran d'accueil/)).toBeDefined();
    // Their screen opened from my page shows nothing of my page below it.
    expect(line().closest('[hidden]')).not.toBeNull();

    // Left for the list, as by the back gesture, the guide open: its screen gone, the guide must not stay modal over the list.
    await user.click(screen.getByRole('button', { name: 'Voir comment faire' }));
    expect(screen.getByRole('dialog', { name: "Installer l'app" })).toBeDefined();
    act(() => {
      location.navigate(`/g/${token}`);
    });
    await waitFor(() => {
      expect(document.querySelector('dialog[open]')).toBeNull();
    });
    vi.restoreAllMocks();
  });

  it('hides the menu on the forms and an operation opened, which take the whole screen, and keeps it elsewhere', async () => {
    await rememberMember(token, 'm2');
    const server = fakeServer({ token, group, changes: [change({ id: 'op-1', date: '2026-11-05', payer: 'm1', lines: [['m2', 500]] })] });
    for (const path of ['/nouvelle-depense', '/nouveau-remboursement/', '/operations/op-1/modifier']) {
      renderApp(`/g/${token}${path}`, server.fetch);
      // The band of a form holds its own bar, the way out first.
      await screen.findByRole('button', { name: 'Fermer' });
      expect(screen.queryByText('Je suis Bruno')).toBeNull();
      expect(screen.queryByRole('navigation', { name: 'Sections du groupe' })).toBeNull();
      cleanup();
    }
    // An operation opened: its own bar leads back to the list, which keeps the menu.
    renderApp(`/g/${token}/operations/op-1`, server.fetch);
    await screen.findByRole('link', { name: 'Retour aux dépenses' });
    expect(screen.queryByText('Je suis Bruno')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    await userEvent.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(screen.getByRole('link', { name: 'Dépenses' }).getAttribute('aria-current')).toBe('page');
  });
});

describe('icon of the group in the band', () => {
  const image = 'AAAAAAAAAAAAAAAAAAAAAA';
  /** What stands before the name in the band: an emoji's characters or an image's address, the logo's included. */
  const beforeName = () => {
    const slot = screen.getByRole('heading', { level: 1 }).previousElementSibling;
    return [...(slot?.querySelectorAll(`.${glyph.glyph ?? ''}, img:not(.${glyph.loading ?? ''})`) ?? [])].map((element) =>
      element instanceof HTMLImageElement ? element.getAttribute('src') : element.textContent,
    );
  };

  // A token per group served: the phone keeps each group it read, shown before the server answers.
  const tokens = [
    'demo-token-of-the-group-icon-tests-01-ab',
    'demo-token-of-the-group-icon-tests-02-ab',
    'demo-token-of-the-group-icon-tests-03-ab',
  ] as const;
  const open = async (at: string, served: unknown) => {
    await rememberMember(at, 'm2');
    renderApp(`/g/${at}`, fakeServer({ token: at, group: groupResponseSchema.parse(served) }).fetch);
    await screen.findByText('Je suis Bruno');
  };

  it('shows the icon of the group alone before its name, the logo of the app for a group without one', async () => {
    await open(tokens[0], { ...group, icon: '🏡' });
    expect(beforeName()).toStrictEqual(['🏡']);
    cleanup();
    await rememberMember(token, 'm2');
    renderApp(`/g/${token}`, fakeServer({ token, group }).fetch);
    await screen.findByText('Je suis Bruno');
    expect(beforeName()).toStrictEqual(['/logo.svg']);
  });

  it('shows the logo until the image of an icon of the group is loaded, and an icon deleted for none as no icon', async () => {
    const emoji = [
      { id: 'e1', name: 'Maison', keywords: [], image },
      { id: 'e2', name: 'Oublié', keywords: [], deleted: true },
    ];
    await open(tokens[1], { ...group, emoji, icon: { group: 'e1' } });
    expect(beforeName()).toStrictEqual(['/logo.svg']);
    const url = `/api/groups/${tokens[1]}/emoji/e1/images/${image}`;
    fireEvent.load(document.querySelector(`img[src="${url}"]`) ?? document.body);
    expect(beforeName()).toStrictEqual([url]);
    cleanup();
    await open(tokens[2], { ...group, emoji, icon: { group: 'e2' } });
    expect(beforeName()).toStrictEqual(['/logo.svg']);
  });

  it('shows the icon and the name of the group while asking who I am', async () => {
    const at = 'demo-token-of-the-group-icon-tests-04-ab';
    renderApp(`/g/${at}`, fakeServer({ token: at, group: groupResponseSchema.parse({ ...group, icon: '🏡' }) }).fetch);
    await screen.findByRole('heading', { name: 'Qui es-tu ?' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Week-end');
    expect(beforeName()).toStrictEqual(['🏡']);
  });
});
