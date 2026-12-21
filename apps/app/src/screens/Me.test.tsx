import {
  type ApiError,
  groupIdSchema,
  groupResponseSchema,
  MAX_GROUP_MEMBERS,
  memberIdSchema,
  newMemberSchema,
  operationSchema,
} from '@la-pince/core';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { openGroupDb } from '../storage/groupDb.ts';
import { openNotificationDb } from '../storage/notificationDb.ts';
import { forget, listPhoneGroups, recordOpening, setArchived } from '../storage/phoneGroups.ts';
import { pendingRemovals } from '../storage/removalJournal.ts';
import type { Fetch } from '../sync/client.ts';
import { fakeServer, json } from '../testing/fake-server.ts';
import { testGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { browserSaysOffline, cutNetwork, restoreNetwork } from '../testing/network.ts';
import { renderApp } from '../testing/render.tsx';
import glyph from './EmojiGlyph.module.css';
import { chooseTheme } from './theme.ts';

const token = 'demo-token-of-the-my-page-tests-01234567';
const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

/**
 * Opens the group as Bruno at a path, on a fake server that edits the group as the real one does; records the edits sent. `fail` makes the edits it
 * picks fail for want of network, `answer` replaces the server's answer to an edit, `hold` keeps the edits waiting until it settles, `lose` loses
 * the answer to the edits it picks once the server made them.
 */
async function open(
  path: string,
  options: {
    fail?: (sent: Sent) => boolean;
    answer?: (sent: Sent) => Response | undefined;
    hold?: Promise<void>;
    lose?: (sent: Sent) => boolean;
    group?: typeof testGroup;
  } = {},
) {
  const server = fakeServer({ token, group: options.group ?? testGroup });
  const edits: Sent[] = [];
  const requested: string[] = [];
  const fetchFn: Fetch = (url, init) => {
    requested.push(url);
    const method = init?.method ?? 'GET';
    if (method === 'PATCH' || (method === 'POST' && url.endsWith('/members'))) {
      const sent = {
        method,
        url: url.replace(`/api/groups/${token}`, ''),
        body: JSON.parse(typeof init?.body === 'string' ? init.body : 'null') as unknown,
      };
      edits.push(sent);
      if (options.fail?.(sent) === true) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      const replaced = options.answer?.(sent);
      if (replaced !== undefined) {
        return Promise.resolve(replaced);
      }
      if (options.lose?.(sent) === true) {
        return server.fetch(url, init).then(() => Promise.reject(new TypeError('Failed to fetch')));
      }
      if (options.hold !== undefined) {
        return options.hold.then(() => server.fetch(url, init));
      }
    }
    return server.fetch(url, init);
  };
  await rememberMember(token, 'm2');
  const location = renderApp(`/g/${token}${path}`, fetchFn);
  await screen.findByRole('heading', { level: 1, name: 'Week-end' });
  return { user: userEvent.setup(), location, edits, requested };
}

const memberLines = () =>
  within(screen.getByRole('region', { name: /membres?$/ }))
    .getAllByRole('link')
    .map((link) => link.getAttribute('aria-label'));

afterEach(() => {
  vi.restoreAllMocks();
  // The theme lives with the page, beyond one test.
  chooseTheme('system');
});

describe('my page', () => {
  it('opens on “Moi”, my sheet in my words, then this phone; “Le groupe” lists the members, each opening their sheet', async () => {
    const { user, location } = await open('/moi');
    const tabs = within(screen.getByRole('navigation', { name: 'Ma page' }));
    expect(tabs.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('aria-current')])).toStrictEqual([
      ['Moi', 'page'],
      ['Le groupe', null],
    ]);
    expect(screen.getByRole('heading', { level: 2, name: 'Bruno' })).toBeDefined();
    expect(screen.getByText('À jour')).toBeDefined();
    expect(screen.getByText('Rien à rembourser : je suis à jour avec tout le monde.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Déclarer un remboursement' }).getAttribute('href')).toBe(
      `/g/${token}/nouveau-remboursement?de=m2&retour=%2Fmoi`,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Sur ce téléphone' }).closest('[hidden]')).toBeNull();

    await user.click(tabs.getByRole('link', { name: 'Le groupe' }));
    expect(at(location)).toBe('/moi/groupe');
    expect(screen.getByRole('link', { name: 'Le groupe', current: 'page' })).toBeDefined();
    // This phone stays mounted for the notifications, hidden off “Moi”.
    expect(screen.getByRole('heading', { level: 2, name: 'Sur ce téléphone', hidden: true }).closest('[hidden]')).not.toBeNull();
    expect(screen.getByText('Week-end', { selector: 'span' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: '3 membres' })).toBeDefined();
    expect(memberLines()).toStrictEqual(['Alice', 'Bruno (moi)', 'Chloé']);
    expect(within(screen.getByRole('link', { name: 'Bruno (moi)' })).getByText('moi')).toBeDefined();

    // A member's sheet from the group, back to the group; the reimbursement page from it comes back to the sheet, still leading to the group.
    await user.click(screen.getByRole('link', { name: 'Alice' }));
    expect(at(location)).toBe('/membres/m1?retour=%2Fmoi%2Fgroupe');
    expect(screen.queryByRole('navigation', { name: 'Sections du groupe' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Déclarer un remboursement' }));
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(at(location)).toBe('/membres/m1?retour=%2Fmoi%2Fgroupe');
    await user.click(screen.getByRole('link', { name: 'Retour au groupe' }));
    expect(at(location)).toBe('/moi/groupe');
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(at(location)).toBe('/');
  });

  it('sets the theme of this phone from “Moi”, kept for the next visit', async () => {
    const { user } = await open('/moi');
    const themes = within(screen.getByRole('radiogroup', { name: 'Thème' }));
    expect(themes.getAllByRole('radio').map((radio) => [radio.parentElement?.textContent, (radio as HTMLInputElement).checked])).toStrictEqual([
      ['Auto', true],
      ['Clair', false],
      ['Sombre', false],
    ]);
    await user.click(themes.getByRole('radio', { name: 'Sombre' }));
    expect(themes.getByRole('radio', { name: 'Sombre' })).toHaveProperty('checked', true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('la-pince:theme')).toBe('dark');
    await user.click(themes.getByRole('radio', { name: 'Auto' }));
    expect(themes.getByRole('radio', { name: 'Auto' })).toHaveProperty('checked', true);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('opens a sheet from the transfers back to them, and any other way back to the balances', async () => {
    const { user, location } = await open('/membres/m1?retour=%2Fsoldes%2Fremboursements');
    await user.click(screen.getByRole('link', { name: 'Retour aux remboursements suggérés' }));
    expect(at(location)).toBe('/soldes/remboursements');
    cleanup();
    await open('/membres/m1?retour=%2F%2Fevil.example');
    expect(screen.getByRole('link', { name: 'Retour aux soldes' }).getAttribute('href')).toBe(`/g/${token}/soldes`);
  });
});

describe('renaming in place', () => {
  it('renames a member by the keyboard: Enter sends, Escape gives up, an unchanged name sends nothing, the pencil gets the focus back', async () => {
    const { user, edits } = await open('/membres/m1?retour=%2Fsoldes');
    const pencil = screen.getByRole('button', { name: 'Renommer Alice' });
    await user.click(pencil);
    const field = screen.getByRole('textbox', { name: 'Prénom' });
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute('maxlength')).toBe('50');
    await user.clear(field);
    await user.type(field, 'Alicia{Escape}');
    expect(screen.getByRole('heading', { level: 2, name: 'Alice' })).toBeDefined();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Renommer Alice' }));

    // Leaving the field keeps it open; the same name, spaces around, closes it without a request.
    await user.click(screen.getByRole('button', { name: 'Renommer Alice' }));
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), ' ');
    await user.click(document.body);
    expect(screen.getByRole('textbox', { name: 'Prénom' })).toBeDefined();
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), '{Enter}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(edits).toStrictEqual([]);

    await user.click(screen.getByRole('button', { name: 'Renommer Alice' }));
    await user.clear(screen.getByRole('textbox', { name: 'Prénom' }));
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), ' Alicia {Enter}');
    expect(await screen.findByRole('heading', { level: 2, name: 'Alicia' })).toBeDefined();
    expect(edits).toStrictEqual([{ method: 'PATCH', url: '/members/m1', body: { name: 'Alicia' } }]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Renommer Alicia' }));
  });

  it('leaves the focus where the person moved it while the name was being sent, rather than taking it back to the pencil', async () => {
    const { promise: hold, resolve: release } = Promise.withResolvers<undefined>();
    const { user } = await open('/membres/m1?retour=%2Fsoldes', { hold });
    await user.click(screen.getByRole('button', { name: 'Renommer Alice' }));
    await user.clear(screen.getByRole('textbox', { name: 'Prénom' }));
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), 'Alicia{Enter}');
    const back = screen.getByRole('link', { name: 'Retour aux soldes' });
    act(() => {
      back.focus();
    });
    release(undefined);
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Prénom' })).toBeNull();
    });
    expect(screen.getByRole('heading', { level: 2, name: 'Alicia' })).toBeDefined();
    expect(document.activeElement).toBe(back);
  });

  it('renames by the buttons, the check greyed for a name another member has, which the server refuses too', async () => {
    const { user, edits } = await open('/membres/m1?retour=%2Fsoldes', {
      // Taken on the server meanwhile, which this phone does not know yet.
      answer: (sent) => (JSON.stringify(sent.body) === '{"name":"Zoé"}' ? json({ error: 'member_name_taken' } satisfies ApiError, 409) : undefined),
    });
    await user.click(screen.getByRole('button', { name: 'Renommer Alice' }));
    const field = screen.getByRole('textbox', { name: 'Prénom' });
    await user.clear(field);
    await user.type(field, 'chloé');
    expect(screen.getByRole('button', { name: 'Valider' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Un autre membre du groupe porte déjà ce prénom.');
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    expect(edits).toStrictEqual([]);

    await user.clear(field);
    await user.type(field, 'Zoé');
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Un autre membre du groupe porte déjà ce prénom.');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Prénom' }).value).toBe('Zoé');
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Alice' })).toBeDefined();
  });

  it('keeps what was typed when the network fails, to try again', async () => {
    let down = true;
    const { user, edits } = await open('/moi/groupe', { fail: () => down });
    await user.click(screen.getByRole('button', { name: 'Renommer le groupe' }));
    const field = screen.getByRole('textbox', { name: 'Nom du groupe' });
    expect(field.getAttribute('maxlength')).toBe('100');
    await user.clear(field);
    await user.type(field, 'Vacances{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    down = false;
    await user.click(screen.getByRole('button', { name: 'Valider' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Vacances' })).toBeDefined();
    expect(edits.map((sent) => sent.body)).toStrictEqual([{ title: 'Vacances' }, { title: 'Vacances' }]);
  });

  it('keeps the field open while the new name is on its way: Escape and the cross would look like cancelling it', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user } = await open('/moi/groupe', { hold });
    await user.click(screen.getByRole('link', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Renommer Alice' }));
    const field = screen.getByRole('textbox', { name: 'Prénom' });
    await user.clear(field);
    await user.type(field, 'Alicia{Enter}');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.getByRole('textbox', { name: 'Prénom' })).toBe(field);
    release();
    expect(await screen.findByRole('heading', { level: 2, name: 'Alicia' })).toBeDefined();
    expect(screen.queryByRole('textbox', { name: 'Prénom' })).toBeNull();
  });

  it('renames who I am from my tab, the band of the group saying it at once', async () => {
    const { user } = await open('/moi');
    await user.click(screen.getByRole('button', { name: 'Changer mon prénom' }));
    await user.clear(screen.getByRole('textbox', { name: 'Prénom' }));
    await user.type(screen.getByRole('textbox', { name: 'Prénom' }), 'Bruno-Paul{Enter}');
    expect(await screen.findByRole('heading', { level: 2, name: 'Bruno-Paul' })).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(screen.getByRole('link', { name: 'Je suis Bruno-Paul' })).toBeDefined();
  });
});

describe('adding a member', () => {
  it('opens a sheet on the first name, sends the same id again after a failure, closes once added, and draws a new id next time', async () => {
    let down = true;
    const { user, edits } = await open('/moi/groupe', { fail: () => down });
    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    const sheet = screen.getByRole('dialog', { name: 'Nouveau membre' });
    expect(sheet.hasAttribute('open')).toBe(true);
    expect(document.activeElement).toBe(within(sheet).getByRole('textbox', { name: 'Prénom' }));
    expect(within(sheet).getByText('Son solde part de zéro.')).toBeDefined();
    await user.type(within(sheet).getByRole('textbox', { name: 'Prénom' }), 'Zoé{Enter}');
    expect((await within(sheet).findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    down = false;
    await user.click(within(sheet).getByRole('button', { name: 'Ajouter au groupe' }));
    await waitFor(() => {
      expect(sheet.hasAttribute('open')).toBe(false);
    });
    expect(memberLines()).toStrictEqual(['Alice', 'Bruno (moi)', 'Chloé', 'Zoé']);
    expect(screen.getByRole('heading', { level: 2, name: '4 membres' })).toBeDefined();
    const [first, second] = edits.map((sent) => newMemberSchema.parse(sent.body));
    expect(second).toStrictEqual(first);
    expect(first?.name).toBe('Zoé');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ajouter un membre' }));

    // Escape, the backdrop and the cross close without asking.
    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    expect(within(sheet).getByRole<HTMLInputElement>('textbox', { name: 'Prénom' }).value).toBe('');
    await user.keyboard('{Escape}');
    expect(sheet.hasAttribute('open')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    await user.click(sheet);
    expect(sheet.hasAttribute('open')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    await user.type(within(sheet).getByRole('textbox', { name: 'Prénom' }), 'Yann');
    await user.click(within(sheet).getByRole('button', { name: 'Fermer' }));
    expect(sheet.hasAttribute('open')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    await user.type(within(sheet).getByRole('textbox', { name: 'Prénom' }), 'Yann{Enter}');
    await waitFor(() => {
      expect(memberLines()).toHaveLength(5);
    });
    const third = newMemberSchema.parse(edits.at(-1)?.body);
    expect(third.id).not.toBe(first?.id);
  });

  it('leaves alone a sheet opened again while the answer for the one closed is on its way', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user } = await open('/moi/groupe', { hold });
    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    const sheet = screen.getByRole('dialog', { name: 'Nouveau membre' });
    await user.type(within(sheet).getByRole('textbox', { name: 'Prénom' }), 'Zoé{Enter}');
    await user.click(within(sheet).getByRole('button', { name: 'Fermer' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    await user.type(within(sheet).getByRole('textbox', { name: 'Prénom' }), 'Yann');
    release();
    await waitFor(() => {
      expect(memberLines()).toContain('Zoé');
    });
    expect(sheet.hasAttribute('open')).toBe(true);
    expect(within(sheet).getByRole<HTMLInputElement>('textbox', { name: 'Prénom' }).value).toBe('Yann');
    expect(within(sheet).getByRole('button', { name: 'Ajouter au groupe' }).getAttribute('aria-disabled')).toBe('false');
  });

  it('reads the group again when the answer to an addition is lost, the member it made showing at once, and the next try finds it', async () => {
    let lost = true;
    const { user, edits } = await open('/moi/groupe', { lose: () => lost });
    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    const sheet = screen.getByRole('dialog', { name: 'Nouveau membre' });
    await user.type(within(sheet).getByRole('textbox', { name: 'Prénom' }), 'Zoé{Enter}');
    expect(await within(sheet).findByRole('alert')).toBeDefined();
    await waitFor(() => {
      expect(memberLines()).toContain('Zoé');
    });
    lost = false;
    await user.click(within(sheet).getByRole('button', { name: 'Ajouter au groupe' }));
    await waitFor(() => {
      expect(sheet.hasAttribute('open')).toBe(false);
    });
    const [first, second] = edits.map((sent) => newMemberSchema.parse(sent.body));
    expect(second).toStrictEqual(first);
    expect(memberLines().filter((name) => name === 'Zoé')).toHaveLength(1);
  });

  it('stays open on a text selection released over the backdrop, and says why it cannot add once the network is gone', async () => {
    const { user } = await open('/moi/groupe');
    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    const sheet = screen.getByRole('dialog', { name: 'Nouveau membre' });
    const field = within(sheet).getByRole('textbox', { name: 'Prénom' });
    await user.type(field, 'Zoé');
    fireEvent.pointerDown(field);
    fireEvent.click(sheet);
    expect(sheet.hasAttribute('open')).toBe(true);

    cutNetwork();
    const why = await within(sheet).findByRole('status');
    expect(why.textContent).toMatch(/^Pas de réseau\./);
    expect(within(sheet).getByRole('button', { name: 'Ajouter au groupe' }).getAttribute('aria-describedby')).toBe(why.id);
  });

  it('greys a name already taken and tells a full group', async () => {
    const full = groupResponseSchema.parse({
      title: 'Week-end',
      members: Array.from({ length: MAX_GROUP_MEMBERS }, (_, index) => ({ id: `m${String(index + 1)}`, name: `Membre ${String(index + 1)}` })),
    });
    const { user, edits } = await open('/moi/groupe', { group: full });
    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }));
    const sheet = screen.getByRole('dialog', { name: 'Nouveau membre' });
    await user.type(within(sheet).getByRole('textbox', { name: 'Prénom' }), 'membre 7');
    expect(within(sheet).getByRole('button', { name: 'Ajouter au groupe' }).getAttribute('aria-disabled')).toBe('true');
    expect(within(sheet).getByRole('alert').textContent).toBe('Un autre membre du groupe porte déjà ce prénom.');
    await user.clear(within(sheet).getByRole('textbox', { name: 'Prénom' }));
    await user.type(within(sheet).getByRole('textbox', { name: 'Prénom' }), 'Zoé{Enter}');
    expect((await within(sheet).findByRole('alert')).textContent).toBe('Le groupe a atteint son nombre maximal de membres.');
    expect(edits).toHaveLength(1);
  });
});

describe('icon of the group', () => {
  const sheet = () => screen.getByRole('dialog', { name: 'Choisir un emoji' });
  /** What the line of the icon shows, an emoji's characters or an image's address, the mascot's included. */
  const preview = () =>
    [...screen.getByRole('button', { name: 'Icône du groupe' }).querySelectorAll(`.${glyph.glyph ?? ''}, img`)].map((element) =>
      element instanceof HTMLImageElement ? element.getAttribute('src') : element.textContent,
    );

  // One opening of the sheet per test: built with the whole catalog, about two thousand buttons, each opening costs jsdom most of a test's time.
  it('opens the picker from its line, the catalog read then only, nothing suggested for its name, and sends the emoji touched', async () => {
    const { user, edits, requested } = await open('/moi/groupe');
    expect(preview()).toStrictEqual(['/logo.svg']);
    expect(screen.getByRole('button', { name: 'Icône du groupe' }).getAttribute('aria-describedby')).not.toBeNull();
    expect(requested.some((url) => url.includes('emoji-catalog'))).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Icône du groupe' }));
    // Searched once the catalog is loaded: a field typed in while it loads could lose its text in a browser.
    await waitFor(() => {
      expect(sheet().querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect(requested.some((url) => url.includes('emoji-catalog'))).toBe(true);
    // Nothing suggested for the group's name: the engine reads expense titles.
    expect([...sheet().querySelectorAll('h3')].map((title) => title.textContent).filter((title) => title.startsWith('Pour'))).toStrictEqual([]);
    // No icon yet: nothing to take away.
    expect(within(sheet()).queryByText('Aucune icône')).toBeNull();
    // Pasted rather than typed: each letter would draw the sheet again, typing being the business of the picker's own tests.
    await user.click(within(sheet()).getByLabelText('Rechercher un emoji'));
    await user.paste('maison');
    await user.click(within(sheet()).getAllByRole('button', { name: /^maison$/ })[0] ?? document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => {
      expect(preview()).toStrictEqual(['🏠']);
    });
    expect(edits).toStrictEqual([{ method: 'PATCH', url: '', body: { icon: '🏠' } }]);
  });

  it('opens the picker on the icon chosen, which can be taken away', async () => {
    const { user, edits } = await open('/moi/groupe', { group: groupResponseSchema.parse({ ...testGroup, icon: '🏠' }) });
    expect(preview()).toStrictEqual(['🏠']);
    await user.click(screen.getByRole('button', { name: 'Icône du groupe' }));
    await waitFor(() => {
      expect(sheet().querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect([...sheet().querySelectorAll('[aria-pressed="true"]')].map((button) => button.getAttribute('aria-label'))).toContain('maison');
    await user.click(within(sheet()).getByText('Aucune icône'));
    await waitFor(() => {
      expect(preview()).toStrictEqual(['/logo.svg']);
    });
    expect(edits).toStrictEqual([{ method: 'PATCH', url: '', body: { icon: null } }]);
  });

  it('opens the picker on the icon shown, the replacement of an emoji of the group deleted', async () => {
    const group = groupResponseSchema.parse({
      ...testGroup,
      photos: true,
      icon: { group: 'e-old' },
      emoji: [{ id: 'e-old', name: 'Ancien', keywords: [], deleted: true, replacement: '🍻' }],
    });
    const { user } = await open('/moi/groupe', { group });
    expect(preview()).toStrictEqual(['🍻']);
    await user.click(screen.getByRole('button', { name: 'Icône du groupe' }));
    await waitFor(() => {
      expect(sheet().querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect([...sheet().querySelectorAll('[aria-pressed="true"]')].map((button) => button.textContent)).toContain('🍻');
    expect(within(sheet()).getByText('Aucune icône')).toBeDefined();
  });

  it('keeps its line enabled while the icon is sent, a touch on it then doing nothing', async () => {
    const { promise: hold, resolve: release } = Promise.withResolvers<undefined>();
    const { user, edits } = await open('/moi/groupe', { hold });
    const line = () => screen.getByRole('button', { name: 'Icône du groupe' });
    await user.click(line());
    await waitFor(() => {
      expect(sheet().querySelector('[aria-busy="true"]')).toBeNull();
    });
    await user.click(within(within(sheet()).getAllByRole('region').at(-1) ?? sheet()).getAllByRole('button')[0] ?? document.body);
    expect(await screen.findByText('Envoi…')).toBeDefined();
    // Enabled, so that browsers can give it the focus back when the sheet closes (jsdom never takes it from a disabled button).
    expect(line().hasAttribute('disabled')).toBe(false);
    expect(line().getAttribute('aria-disabled')).toBe('true');
    await user.click(line());
    expect(screen.queryByRole('dialog')).toBeNull();
    release(undefined);
    await waitFor(() => {
      expect(line().getAttribute('aria-disabled')).toBe('false');
    });
    expect(edits).toHaveLength(1);
  });

  it('says why the icon could not be changed, and keeps the one before', async () => {
    const { user } = await open('/moi/groupe', { fail: (sent) => sent.method === 'PATCH' });
    await user.click(screen.getByRole('button', { name: 'Icône du groupe' }));
    await waitFor(() => {
      expect(sheet().querySelector('[aria-busy="true"]')).toBeNull();
    });
    await user.click(within(within(sheet()).getAllByRole('region').at(-1) ?? sheet()).getAllByRole('button')[0] ?? document.body);
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(preview()).toStrictEqual(['/logo.svg']);
  });
});

describe('threshold of the relaunch of the refunds', () => {
  const line = () => screen.getByRole('button', { name: 'Relancer qui doit plus de' });
  const sheet = () => screen.getByRole('dialog', { name: 'Relance des remboursements' });
  const field = () => within(sheet()).getByRole<HTMLInputElement>('textbox', { name: 'Relancer qui doit plus de' });
  const lineValue = () =>
    line()
      .querySelector(`#${CSS.escape(line().getAttribute('aria-describedby') ?? '')}`)
      ?.textContent.replace(/\s/g, ' ');

  it('opens a sheet on the threshold, saves the one typed in cents, closes, and opens again on it', async () => {
    const { user, edits } = await open('/moi/groupe');
    expect(lineValue()).toBe('50,00 €');
    await user.click(line());
    expect(field().value).toBe('50,00');
    expect(document.activeElement).toBe(field());
    await user.clear(field());
    await user.type(field(), '25,5');
    await user.click(within(sheet()).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(lineValue()).toBe('25,50 €');
    expect(edits).toStrictEqual([{ method: 'PATCH', url: '', body: { refundThreshold: 2_550 } }]);

    await user.click(line());
    expect(field().value).toBe('25,50');
    // Unchanged: closed without a request.
    await user.type(field(), '{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(edits).toHaveLength(1);
  });

  it('shows the threshold the group holds', async () => {
    await open('/moi/groupe', { group: groupResponseSchema.parse({ ...testGroup, refundThreshold: 12_345 }) });
    expect(lineValue()).toBe('123,45 €');
  });

  it('refuses an empty, unreadable or zero threshold on the phone, said once « Enregistrer » is touched, then as the person types', async () => {
    const { user, edits } = await open('/moi/groupe');
    await user.click(line());
    await user.clear(field());
    expect(within(sheet()).queryByText('Indique le montant.')).toBeNull();
    await user.click(within(sheet()).getByRole('button', { name: 'Enregistrer' }));
    expect(within(sheet()).getByText('Indique le montant.')).toBeDefined();
    expect(field().getAttribute('aria-invalid')).toBe('true');
    await user.type(field(), '0');
    expect(within(sheet()).getByText(/^Le montant doit dépasser 0,00/)).toBeDefined();
    await user.type(field(), ',001');
    expect(within(sheet()).getByText('Montant illisible : écris par exemple 12,50.')).toBeDefined();
    await user.type(field(), '{Enter}');
    expect(sheet()).toBeDefined();
    expect(edits).toStrictEqual([]);
  });

  it('keeps what was typed when the network fails, to try again', async () => {
    let down = true;
    const { user, edits } = await open('/moi/groupe', { fail: () => down });
    await user.click(line());
    await user.clear(field());
    await user.type(field(), '80{Enter}');
    expect((await within(sheet()).findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    expect(field().value).toBe('80');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    down = false;
    await user.click(within(sheet()).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(lineValue()).toBe('80,00 €');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(edits.map((sent) => sent.body)).toStrictEqual([{ refundThreshold: 8_000 }, { refundThreshold: 8_000 }]);
  });
});

describe('threshold sheet closed while its threshold is sent', () => {
  it('leaves alone the sheet opened again before the answer: neither closed nor blocked by it', async () => {
    const { promise: hold, resolve: release } = Promise.withResolvers<undefined>();
    const { user, edits } = await open('/moi/groupe', { hold });
    const line = () => screen.getByRole('button', { name: 'Relancer qui doit plus de' });
    const sheet = () => screen.getByRole('dialog', { name: 'Relance des remboursements' });
    await user.click(line());
    const field = within(sheet()).getByRole('textbox', { name: 'Relancer qui doit plus de' });
    await user.clear(field);
    await user.type(field, '80{Enter}');
    expect(within(sheet()).getByRole('button', { name: 'Envoi…' })).toBeDefined();
    // Chrome closes a modal dialog at a second Escape, whatever its `cancel` does.
    act(() => {
      sheet().closest('dialog')?.close();
    });
    await user.click(line());
    expect(within(sheet()).getByRole('button', { name: 'Enregistrer' })).toBeDefined();
    release(undefined);
    await waitFor(() => {
      expect(line().textContent).toContain('80,00');
    });
    expect(screen.getByRole('dialog', { name: 'Relance des remboursements' })).toBeDefined();
    expect(edits).toHaveLength(1);
  });
});

describe('without network', () => {
  it('lets every edit through when the browser says offline but the server answers, as Chrome on macOS stuck offline', async () => {
    browserSaysOffline();
    const { requested } = await open('/moi/groupe');
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Renommer le groupe' }).disabled).toBe(false);
    });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ajouter un membre' }).disabled).toBe(false);
    expect(screen.queryByText(/^Pas de réseau\./)).toBeNull();
    expect(requested).toContain('/api/notifications/key');
  });

  it('greys every edit again at once when the network is really cut after the server answered a browser saying offline', async () => {
    const { user } = await open('/moi/groupe');
    browserSaysOffline();
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Renommer le groupe' }).disabled).toBe(false);
    });
    restoreNetwork();
    cutNetwork();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Renommer le groupe' }).disabled).toBe(true);
    // Time for the probe to fail.
    await user.click(screen.getByRole('link', { name: 'Alice' }));
    expect(screen.getByText(/^Pas de réseau\./)).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Renommer Alice' }).disabled).toBe(true);
  });

  it('greys every edit and says why, when the browser is offline or a read failed for want of network', async () => {
    const { user } = await open('/moi/groupe');
    cutNetwork();
    const offline = /^Pas de réseau\. Les changements de prénom/;
    expect(screen.getByText(offline)).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Renommer le groupe' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ajouter un membre' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Icône du groupe' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Relancer qui doit plus de' }).disabled).toBe(true);
    await user.click(screen.getByRole('link', { name: 'Alice' }));
    expect(screen.getByText(offline)).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Renommer Alice' }).disabled).toBe(true);

    restoreNetwork();
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Renommer Alice' }).disabled).toBe(false);
    });
    expect(screen.queryByText(offline)).toBeNull();
    cleanup();

    // The copy kept on this phone, opened while the server does not answer, the browser saying it is online.
    renderApp(`/g/${token}/moi/groupe`, () => Promise.reject(new TypeError('Failed to fetch')));
    expect(await screen.findByText(offline)).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ajouter un membre' }).disabled).toBe(true);
  });
});

describe('archiving the group', () => {
  it('archives the group shown from “Moi” without leaving it nor asking the server, its band on the screens of the menu, and brings it back from there', async () => {
    const { user, location, requested } = await open('/moi');
    await waitFor(() => {
      expect(listPhoneGroups().map((group) => group.token)).toStrictEqual([token]);
    });
    const entries = within(screen.getByRole('region', { name: 'Sur ce téléphone' })).getAllByRole('button');
    // Above the removal, as on the mock-up.
    expect(entries.slice(-2).map((entry) => entry.textContent)).toStrictEqual(['Archiver ce groupe', 'Retirer ce groupe du téléphone']);
    const asked = requested.length;
    await user.click(screen.getByRole('button', { name: 'Archiver ce groupe' }));
    expect(listPhoneGroups()[0]?.archived).toBe(true);
    expect(screen.getByRole('button', { name: 'Désarchiver ce groupe' })).toBeDefined();
    expect(at(location)).toBe('/moi');
    expect(requested.length).toBe(asked);
    // My page keeps the whole screen.
    expect(screen.queryByText('Ce groupe est archivé')).toBeNull();

    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(await screen.findByText('Ce groupe est archivé')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Désarchiver' }));
    expect(screen.queryByText('Ce groupe est archivé')).toBeNull();
    expect(listPhoneGroups()[0]?.archived).toBe(false);
  });

  it('brings a group archived back among the others from “Moi”, offline too', async () => {
    const { user } = await open('/moi');
    cutNetwork();
    await waitFor(() => {
      expect(listPhoneGroups()).toHaveLength(1);
    });
    setArchived(token, true);
    await user.click(await screen.findByRole('button', { name: 'Désarchiver ce groupe' }));
    expect(listPhoneGroups()[0]?.archived).toBe(false);
    expect(screen.getByRole('button', { name: 'Archiver ce groupe' })).toBeDefined();

    // Removed by another window meanwhile: nothing left to archive.
    act(() => {
      forget(token);
    });
    expect(screen.queryByRole('button', { name: 'Archiver ce groupe' })).toBeNull();
  });
});

describe('removing the group from the phone', () => {
  const other = 'other-token-of-the-my-page-tests-0123456';
  const groupDatabases = async () => (await indexedDB.databases()).filter((database) => database.name?.startsWith('la-pince-group-') === true).length;
  const sheetOf = (name: string | RegExp) => screen.findByRole('dialog', { name });
  // What each sheet holds the moment it opens, what a person sees first: the queries of the tests come later, once the screen has rendered again.
  const openingTexts = () => {
    const texts: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const { target } of records) {
        if (target instanceof HTMLDialogElement && target.open) {
          texts.push(target.textContent);
        }
      }
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    onTestFinished(() => {
      observer.disconnect();
    });
    return texts;
  };
  const queue = async (count: number) => {
    const db = await openGroupDb(token);
    for (let index = 0; index < count; index += 1) {
      await db.addToOutbox(
        operationSchema.parse({
          id: `queued-${String(index)}`,
          revisionId: `queued-${String(index)}-1`,
          title: 'Courses',
          date: '2026-11-05',
          entry: { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm2', amount: 500 }] },
        }),
      );
    }
  };

  it('asks first, then forgets the group, its copy with it, and opens the base page when no other group is left', async () => {
    const { user, location } = await open('/moi');
    const entry = screen.getByRole('button', { name: 'Retirer ce groupe du téléphone' });
    expect(
      within(screen.getByRole('region', { name: 'Sur ce téléphone' }))
        .getAllByRole('button')
        .at(-1),
    ).toBe(entry);
    await user.click(entry);
    const confirm = await sheetOf('Retirer ce groupe du téléphone ?');
    expect(within(confirm).getByText('Les dépenses restent en ligne pour les autres. Pour revenir, il te faudra le lien du groupe.')).toBeDefined();
    expect(within(confirm).queryByText(/au retour du réseau/)).toBeNull();
    await user.click(within(confirm).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(listPhoneGroups().map((group) => group.token)).toStrictEqual([token]);

    await user.click(entry);
    await user.click(within(await sheetOf('Retirer ce groupe du téléphone ?')).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => {
      expect(location.history.at(-1)).toBe('/');
    });
    expect(await screen.findByRole('button', { name: 'Ouvrir' })).toBeDefined();
    expect(listPhoneGroups()).toStrictEqual([]);
    await waitFor(async () => {
      expect(await groupDatabases()).toBe(0);
    });
  });

  it('opens the next group of the phone once the one shown is removed', async () => {
    recordOpening(other, { title: 'Ski' }, 1);
    const { user, location } = await open('/moi');
    await user.click(screen.getByRole('button', { name: 'Retirer ce groupe du téléphone' }));
    await user.click(within(await sheetOf('Retirer ce groupe du téléphone ?')).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => {
      expect(location.history.at(-1)).toBe(`/g/${other}`);
    });
    expect(listPhoneGroups().map((group) => group.token)).toStrictEqual([other]);
    // Its purge ends within this test, not in the next one's databases.
    await waitFor(() => {
      expect(pendingRemovals()).toStrictEqual([]);
    });
  });

  it('refuses while entries wait to be sent, and says how many', async () => {
    await queue(2);
    await rememberMember(token, 'm2');
    const server = fakeServer({ token, group: testGroup });
    // The outbox stays: its sends fail for want of network.
    renderApp(`/g/${token}/moi`, (url, init) =>
      url.endsWith('/operations') ? Promise.reject(new TypeError('Failed to fetch')) : server.fetch(url, init),
    );
    await screen.findByRole('heading', { level: 1, name: 'Week-end' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retirer ce groupe du téléphone' }));
    const blocked = await sheetOf('2 saisies pas encore envoyées');
    expect(within(blocked).getByText('Elles partiront dès que le téléphone aura du réseau. Tu pourras retirer le groupe ensuite.')).toBeDefined();
    expect(within(blocked).queryByRole('button', { name: 'Retirer' })).toBeNull();
    await user.click(within(blocked).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(listPhoneGroups().map((group) => group.token)).toStrictEqual([token]);
  });

  it('removes a group whose link no longer works over its entries waiting, their loss said', async () => {
    await open('/moi');
    cleanup();
    await queue(1);
    // The link replaced since: every request answers that the group is gone.
    const location = renderApp(`/g/${token}/moi`, () => Promise.resolve(json({ error: 'group_not_found' } satisfies ApiError, 404)));
    await screen.findByRole('heading', { level: 1, name: 'Week-end' });
    await waitFor(() => {
      expect(listPhoneGroups()[0]?.notFound).toBe(true);
    });
    const user = userEvent.setup();
    const opened = openingTexts();
    await user.click(screen.getByRole('button', { name: 'Retirer ce groupe du téléphone' }));
    const confirm = await sheetOf('Retirer ce groupe du téléphone ?');
    expect(within(confirm).getByText('Ce lien ne marche plus : cette saisie ne pourra pas partir et sera perdue.')).toBeDefined();
    // Opened on its loss already said, not on the sheet of a removal without it.
    expect(opened).toStrictEqual([
      'Retirer ce groupe du téléphone ?Ce lien ne marche plus : cette saisie ne pourra pas partir et sera perdue.Retirer quand mêmeAnnuler',
    ]);
    await user.click(within(confirm).getByRole('button', { name: 'Retirer quand même' }));
    await waitFor(() => {
      expect(location.history.at(-1)).toBe('/');
    });
    await waitFor(async () => {
      expect(await groupDatabases()).toBe(0);
    });
  });

  it('says the notifications stop once the network is back, for a group subscribed removed offline', async () => {
    await (
      await openNotificationDb()
    ).put({
      groupId: groupIdSchema.parse('week-end'),
      token,
      title: 'Week-end',
      endpoint: 'https://fcm.googleapis.com/fcm/send/phone',
      member: memberIdSchema.parse('m2'),
    });
    const { user, requested } = await open('/moi');
    cutNetwork();
    await user.click(screen.getByRole('button', { name: 'Retirer ce groupe du téléphone' }));
    expect(
      within(await sheetOf('Retirer ce groupe du téléphone ?')).getByText("Les notifications de ce groupe s'arrêteront au retour du réseau."),
    ).toBeDefined();
    await user.click(within(await sheetOf('Retirer ce groupe du téléphone ?')).getByRole('button', { name: 'Retirer' }));
    await waitFor(async () => {
      expect(await (await openNotificationDb()).all()).toStrictEqual([]);
    });
    // Sent once the network is back, by `followRemovals` (its own tests).
    expect(requested).not.toContain(`/api/groups/${token}/subscription`);
  });

  it('stops the notifications at once when only the browser says offline, the server answering', async () => {
    await (
      await openNotificationDb()
    ).put({
      groupId: groupIdSchema.parse('week-end'),
      token,
      title: 'Week-end',
      endpoint: 'https://fcm.googleapis.com/fcm/send/phone',
      member: memberIdSchema.parse('m2'),
    });
    browserSaysOffline();
    const { user, requested } = await open('/moi');
    // The server's answer taken: the offline notice gone.
    await waitFor(() => {
      expect(screen.queryByText(/^Pas de réseau\./)).toBeNull();
    });
    await user.click(screen.getByRole('button', { name: 'Retirer ce groupe du téléphone' }));
    expect(
      within(await sheetOf('Retirer ce groupe du téléphone ?')).queryByText("Les notifications de ce groupe s'arrêteront au retour du réseau."),
    ).toBeNull();
    await user.click(within(await sheetOf('Retirer ce groupe du téléphone ?')).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => {
      expect(requested).toContain(`/api/groups/${token}/subscription`);
    });
    await waitFor(() => {
      expect(pendingRemovals()).toStrictEqual([]);
    });
  });
});
