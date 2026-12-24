import { groupResponseSchema } from '@la-pince/core';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import avatarStyles from './screens/Avatar.module.css';
import detailStyles from './screens/Operations.module.css';
import { forget, listPhoneGroups, recordOpening, updateSummary } from './storage/phoneGroups.ts';
import type { Fetch } from './sync/client.ts';
import { change, fakeServer, json } from './testing/fake-server.ts';
import { rememberMember } from './testing/groupDb.ts';
import { renderApp as renderWith } from './testing/render.tsx';
import { spoken, spokenText } from './testing/text.ts';

const token = 'demo-token-of-the-app-tests-0123456789';
const group = groupResponseSchema.parse({
  title: 'Week-end',
  members: [
    { id: 'm1', name: 'Alice' },
    { id: 'm2', name: 'Bruno' },
    { id: 'm3', name: 'Chloé' },
  ],
});

const server = fakeServer({ token, group }).fetch;

const renderApp = (path: string, fetchFn: Fetch = server) => renderWith(path, fetchFn);

describe('opening a group', () => {
  it('asks who I am, remembers it on this phone, and lets me change', async () => {
    const user = userEvent.setup();
    renderApp(`/g/${token}`);
    expect(screen.getByRole('status').textContent).toBe('Chargement du groupe…');
    expect(await screen.findByRole('heading', { name: 'Qui es-tu ?' })).toBeDefined();
    // The band of the group, without its actions, then one avatar per member in the order they were added; nobody in the accent of who I am.
    expect(screen.getByRole('heading', { level: 1, name: 'Week-end' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /Week-end/ })).toBeNull();
    expect(
      within(screen.getByRole('list'))
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Alice', 'Bruno', 'Chloé']);
    expect(document.querySelector(`.${avatarStyles.me ?? ''}`)).toBeNull();
    // The first of two points: the screen after it may come, « Ajoute-toi au groupe » being always offered.
    expect(screen.getByText('Étape 1 sur 2')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' })).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Bruno' }));
    expect(screen.getByRole('heading', { name: 'Week-end' })).toBeDefined();
    expect(screen.getByText('Je suis Bruno')).toBeDefined();

    // The avatar of the band leads to my page, on its tab “Moi”: my sheet, then this phone, without the menu.
    await user.click(screen.getByRole('link', { name: 'Je suis Bruno' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Week-end' })).toBeDefined();
    expect(screen.getAllByRole('link', { current: 'page' }).map((link) => link.textContent)).toStrictEqual(['Moi']);
    expect(screen.getByRole('heading', { level: 2, name: 'Bruno' })).toBeDefined();
    expect(screen.queryByRole('navigation', { name: 'Sections du groupe' })).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Sur ce téléphone' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: "Ce n'est pas moi" }));
    expect(screen.getByRole('button', { name: 'Bruno' }).getAttribute('aria-pressed')).toBe('true');
    // Asked again, not an arrival: no points.
    expect(screen.queryByText(/^Étape/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Chloé' })).toBeDefined();
  });

  it('opens straight on the group once I said who I am, and asks again if that member is no longer in the group', async () => {
    const user = userEvent.setup();
    renderApp(`/g/${token}`);
    await user.click(await screen.findByRole('button', { name: 'Alice' }));
    cleanup();

    renderApp(`/g/${token}`);
    expect(await screen.findByText('Je suis Alice')).toBeDefined();

    const withoutAlice = groupResponseSchema.parse({ ...group, members: group.members.slice(1) });
    renderApp(`/g/${token}`, fakeServer({ token, group: withoutAlice }).fetch);
    expect(await screen.findByRole('heading', { name: 'Qui es-tu ?' })).toBeDefined();
  });

  it('opens without network on the copy kept from the last visit, saying when it was last synced', async () => {
    const user = userEvent.setup();
    renderApp(`/g/${token}`);
    await user.click(await screen.findByRole('button', { name: 'Chloé' }));
    cleanup();

    const location = renderApp('/', () => Promise.reject(new TypeError('Failed to fetch')));
    expect(await screen.findByText('Je suis Chloé')).toBeDefined();
    expect(location.history.at(-1)).toBe(`/g/${token}`);
    // Nothing waits to be sent: no promise about it.
    expect((await screen.findByRole('status')).textContent).toBe('Hors ligne.Réessayer');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tells an unknown group, and offers to paste another link', async () => {
    const user = userEvent.setup();
    const location = renderApp(`/g/${'u'.repeat(40)}`);
    expect((await screen.findByRole('alert')).textContent).toBe(
      "Ce groupe n'existe pas, ou son lien a changé : demande le nouveau lien à un membre du groupe.",
    );
    await user.click(screen.getByRole('link', { name: 'Ouvrir un autre lien' }));
    expect(location.history.at(-1)).toBe('/lien');
  });

  it('tells a server out of reach, and reads the group again on retry', async () => {
    const user = userEvent.setup();
    let calls = 0;
    renderApp(`/g/${token}`, (url, init) => {
      calls += 1;
      return calls === 1 ? Promise.reject(new TypeError('Failed to fetch')) : server(url, init);
    });
    expect((await screen.findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('heading', { name: 'Qui es-tu ?' })).toBeDefined();
  });

  it('tells an answer outside the contract, and offers to retry', async () => {
    renderApp(`/g/${token}`, () => Promise.resolve(json({ title: 'Week-end', members: [] })));
    expect((await screen.findByRole('alert')).textContent).toBe('Le serveur a répondu de façon inattendue : réessaie plus tard.');
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeDefined();
  });

  it('remembers nothing of a group left before its read ended', async () => {
    // The server answers every call, group and changes, only once the screen is gone.
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (open = resolve));
    renderApp(`/g/${token}`, (url, init) => gate.then(() => server(url, init)));
    cleanup();
    open();
    // A macrotask: both answers and their `then()` run before it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(localStorage.getItem('la-pince:groups')).toBeNull();
  });

  it('keeps the group in the list of this phone with my balance, and marks a link that no longer works until a read succeeds', async () => {
    const user = userEvent.setup();
    const withExpense = fakeServer({
      token,
      group,
      changes: [
        change({
          id: 'op-shopping',
          date: '2026-11-05',
          payer: 'm1',
          lines: [
            ['m1', 1_000],
            ['m2', 2_000],
          ],
        }),
      ],
    }).fetch;
    renderApp(`/g/${token}`, withExpense);
    await screen.findByRole('heading', { name: 'Qui es-tu ?' });
    await waitFor(() => {
      expect(listPhoneGroups()).toMatchObject([{ token, title: 'Week-end', archived: false }]);
    });
    expect(listPhoneGroups()[0]?.balance).toBeUndefined();
    // Another window was just answered that the link no longer works: choosing who I am here does not set that back.
    updateSummary(token, { notFound: true });
    await user.click(screen.getByRole('button', { name: 'Bruno' }));
    await waitFor(() => {
      expect(listPhoneGroups()[0]?.balance).toStrictEqual({ member: 'm2', cents: -2_000 });
    });
    expect(listPhoneGroups()[0]?.notFound).toBe(true);
    cleanup();

    // The link was replaced by a new import: the server no longer knows it.
    renderApp(`/g/${token}`, fakeServer({ token: 'another-token-of-the-app-tests-01234567', group }).fetch);
    await waitFor(() => {
      expect(listPhoneGroups()[0]?.notFound).toBe(true);
    });
    expect(listPhoneGroups()[0]?.balance).toStrictEqual({ member: 'm2', cents: -2_000 });
    cleanup();

    renderApp(`/g/${token}`, withExpense);
    await waitFor(() => {
      expect(listPhoneGroups()[0]?.notFound).toBeUndefined();
    });
  });

  it('tells a malformed link without calling the server', () => {
    const calls: string[] = [];
    renderApp('/g/short', (url) => {
      calls.push(url);
      return new Promise(() => undefined);
    });
    expect(screen.getByText('Ce lien est incomplet ou mal recopié.')).toBeDefined();
    expect(calls).toStrictEqual([]);
  });
});

describe('without a link', () => {
  it('opens the group of a pasted link, after refusing a text that holds none', async () => {
    const user = userEvent.setup();
    const location = renderApp('/');
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }));
    expect(screen.getByRole('alert').textContent).toBe("Ce lien n'est pas celui d'un groupe La Pince.");
    expect(screen.getByLabelText('Colle le lien du groupe').getAttribute('aria-invalid')).toBe('true');

    await user.type(screen.getByLabelText('Colle le lien du groupe'), `https://la-pince.example/g/${token}`);
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }));
    expect(location.history.at(-1)).toBe(`/g/${token}`);
    expect(await screen.findByRole('heading', { name: 'Qui es-tu ?' })).toBeDefined();
  });

  it('shows the base page under the band of the app, the same at `/lien`, while this phone holds no group', () => {
    renderApp('/');
    expect(screen.getByRole('heading', { level: 1, name: 'Partage les frais, garde tes amis' })).toBeDefined();
    expect(screen.getByText('La Pince')).toBeDefined();
    expect(screen.queryByRole('link', { name: 'Retour au groupe' })).toBeNull();
    cleanup();

    renderApp('/lien');
    expect(screen.getByRole('heading', { level: 1, name: 'Partage les frais, garde tes amis' })).toBeDefined();
    expect(screen.getByLabelText('Colle le lien du groupe')).toBeDefined();
  });

  it('adds a group from a phone that holds some, archived ones too, with the way back to the last one opened', async () => {
    const user = userEvent.setup();
    const other = 'other-token-of-the-app-tests-0123456789';
    localStorage.setItem(
      'la-pince:groups',
      JSON.stringify({
        version: 1,
        groups: [
          { token: other, title: 'Coloc', archived: true, openedAt: 1 },
          { token, title: 'Week-end', archived: true, openedAt: 2 },
        ],
      }),
    );
    const back = renderApp('/lien');
    expect(screen.getByRole('heading', { level: 1, name: 'Ajouter un groupe' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: 'Partage les frais, garde tes amis' })).toBeDefined();
    expect(screen.queryByText('La Pince')).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Retour au groupe' }));
    expect(back.history.at(-1)).toBe(`/g/${token}`);
    expect(await screen.findByRole('heading', { name: 'Qui es-tu ?' })).toBeDefined();
    cleanup();

    const location = renderApp('/lien');
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }));
    expect(screen.getByRole('alert').textContent).toBe("Ce lien n'est pas celui d'un groupe La Pince.");
    await user.type(screen.getByLabelText('Colle le lien du groupe'), `https://la-pince.example/g/${other}`);
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }));
    expect(location.history.at(-1)).toBe(`/g/${other}`);
  });

  it('keeps a link being typed when a group is opened or removed in another window', async () => {
    const user = userEvent.setup();
    renderApp('/lien');
    const typed = `https://la-pince.example/g/${token}`;
    await user.type(screen.getByLabelText('Colle le lien du groupe'), typed);
    act(() => {
      recordOpening(token, { title: 'Week-end' }, 1);
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Ajouter un groupe' })).toBeDefined();
    expect(screen.getByLabelText('Colle le lien du groupe')).toHaveProperty('value', typed);
    act(() => {
      forget(token);
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Partage les frais, garde tes amis' })).toBeDefined();
    expect(screen.getByLabelText('Colle le lien du groupe')).toHaveProperty('value', typed);
  });

  it('goes back to the last group opened on this phone', async () => {
    renderApp(`/g/${token}`);
    await screen.findByRole('heading', { name: 'Qui es-tu ?' });
    cleanup();

    const location = renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Qui es-tu ?' })).toBeDefined();
    expect(location.history.at(-1)).toBe(`/g/${token}`);
  });

  it('goes back to the last group an older app opened until its groups are taken over, then to the last one of the list', async () => {
    localStorage.setItem('la-pince:last-group', token);
    const location = renderApp('/');
    expect(location.history.at(-1)).toBe(`/g/${token}`);
    await screen.findByRole('heading', { name: 'Qui es-tu ?' });
    cleanup();

    const other = 'other-token-of-the-app-tests-0123456789';
    localStorage.setItem('la-pince:groups', JSON.stringify({ version: 1, groups: [{ token: other, archived: true, openedAt: 1 }] }));
    expect(renderApp('/', () => new Promise(() => undefined)).history.at(-1)).toBe(`/g/${other}`);
    cleanup();

    localStorage.setItem('la-pince:groups', JSON.stringify({ version: 1, groups: [] }));
    renderApp('/');
    expect(screen.getByLabelText('Colle le lien du groupe')).toBeDefined();
  });

  it('says so for an unknown page, with a way to another link, and to « Mes groupes » on a phone that has some', async () => {
    renderApp('/nowhere');
    expect(screen.getByRole('alert').textContent).toBe("Cette page n'existe pas.");
    expect(screen.getByRole('link', { name: 'Ouvrir un autre lien' }).getAttribute('href')).toBe('/lien');
    expect(screen.queryByRole('button', { name: 'Mes groupes' })).toBeNull();
    cleanup();

    recordOpening(token, { title: 'Ski' }, 1);
    renderApp('/nowhere');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Mes groupes' }));
    const row = within(await screen.findByRole('dialog', { name: 'Mes groupes' })).getByRole('link', { name: /^Ski/ });
    expect(row.getAttribute('href')).toBe(`/g/${token}`);
    expect(row.getAttribute('aria-current')).toBeNull();
  });
});

describe('a group as one of its members', () => {
  // Bruno pays the toll for Alice only, Alice the shopping for all three, Chloé pays Alice back; one operation was deleted.
  const changes = [
    change({
      id: 'op-shopping',
      date: '2026-11-05',
      title: 'Courses',
      payer: 'm1',
      lines: [
        ['m1', 1_000],
        ['m2', 2_000],
        ['m3', 1_500],
      ],
      author: 'm1',
    }),
    change({ id: 'op-toll', date: '2026-11-06', title: 'Péage', payer: 'm2', lines: [['m1', 700]] }),
    change({ id: 'op-payback', date: '2026-11-07', title: 'Virement', payer: 'm3', lines: [['m1', 500]], kind: 'reimbursement' }),
    change({ id: 'op-gone', date: '2026-11-08', title: 'Doublon', payer: 'm2', lines: [['m2', 900]] }),
    change({ id: 'op-gone', date: '2026-11-08', deleted: true }),
  ];

  async function openAsBruno(path = `/g/${token}`, members = group.members) {
    const user = userEvent.setup();
    await rememberMember(token, 'm2');
    const location = renderApp(path, fakeServer({ token, group: { ...group, members }, changes, pageSize: 2 }).fetch);
    // The band says who I am, or the kind of the operation opened.
    await screen.findAllByText(/^(Je suis Bruno|Dépense|Dépense supprimée|Remboursement)$/);
    return { user, location };
  }

  const textNodes = (node: Node): Text[] => (node instanceof Text ? [node] : [...node.childNodes].flatMap(textNodes));
  // The texts of each row, without the avatar and the sign, which are not read.
  const rowsOf = (list: HTMLElement) =>
    within(list)
      .getAllByRole('listitem')
      .map((row) =>
        textNodes(row)
          .filter((text) => text.parentElement?.closest('[aria-hidden]') === null)
          .map((text) => text.data),
      );
  // The initial of each row's avatar, and whether it takes my color.
  const payerAvatarsOf = (list: HTMLElement) =>
    within(list)
      .getAllByRole('listitem')
      .map((row) => {
        const avatar = row.querySelector(`.${avatarStyles.avatar ?? ''}`);
        return [avatar?.textContent, avatar?.classList.contains(avatarStyles.me ?? '') ?? false];
      });

  it('lists the operations under their day, the latest first, each saying in words what it means for me', async () => {
    await openAsBruno();
    const days = screen.getAllByRole('heading', { level: 2 });
    // The year is said only for another year than today's.
    expect(days.map((day) => day.textContent.replace(/ 2026$/, ''))).toStrictEqual(['Samedi 7 novembre', 'Vendredi 6 novembre', 'Jeudi 5 novembre']);
    expect(screen.getAllByRole('list').flatMap(rowsOf)).toStrictEqual([
      ['Virement', 'Chloé a remboursé 5,00 € à\u00a0Alice', 'Pas concerné'],
      ['Péage', "J'ai payé 7,00 €", "J'ai avancé", '7,00 €'],
      ['Courses', 'Alice a payé 45,00 €', 'Je dois', '20,00 €'],
    ]);
    expect(screen.getByRole('link', { name: 'Dépenses' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Ajouter une dépense' }).getAttribute('href')).toBe(`/g/${token}/nouvelle-depense`);
  });

  it('shows the avatar of who paid before the words, mine in my color, and keeps the one of a member gone from the list', async () => {
    await openAsBruno(
      `/g/${token}`,
      group.members.filter((member) => member.id !== 'm1'),
    );
    // Chloé reimbursing, me paying, then Alice, gone from the list, known by her identifier.
    expect(screen.getAllByRole('list').flatMap(payerAvatarsOf)).toStrictEqual([
      ['C', false],
      ['B', true],
      ['M', false],
    ]);
    // Out of what is read: the line says the same words as without it.
    expect(screen.getByRole('link', { name: /^Courses m1 a payé 45,00\s€ Je dois 20,00\s€$/ })).toBeDefined();
  });

  it('says who reimbursed whom, “you” standing for who I am', async () => {
    await rememberMember(token, 'm2');
    const reimbursements = [
      change({ id: 'r-sent', date: '2026-11-07', title: 'Rendu', payer: 'm2', lines: [['m1', 500]], kind: 'reimbursement' }),
      change({ id: 'r-received', date: '2026-11-07', title: 'Reçu de Chloé', payer: 'm3', lines: [['m2', 300]], kind: 'reimbursement' }),
      change({
        id: 'r-several',
        date: '2026-11-07',
        title: 'Partagé',
        payer: 'm1',
        // Who I am comes before Chloé in the group, and after her in the sentence.
        lines: [
          ['m2', 200],
          ['m3', 400],
        ],
        kind: 'reimbursement',
      }),
      change({ id: 'own', date: '2026-11-07', title: 'Pour moi', payer: 'm2', lines: [['m2', 900]] }),
    ];
    renderApp(`/g/${token}`, fakeServer({ token, group, changes: reimbursements }).fetch);
    await screen.findByText('Je suis Bruno');
    expect(rowsOf(screen.getByRole('list'))).toStrictEqual([
      ['Pour moi', "J'ai payé 9,00 €", 'Ma part', '9,00 €'],
      ['Partagé', 'Alice a remboursé Chloé et moi', 'Reçu', '2,00 €'],
      ['Reçu de Chloé', "Chloé m'a remboursé", 'Reçu', '3,00 €'],
      ['Rendu', "J'ai remboursé Alice", 'Versé', '5,00 €'],
    ]);
  });

  it('shows an operation with the share of each member, in the order they were added', async () => {
    // Members added in another order than their identifiers, which order the shares of an effect.
    const { user, location } = await openAsBruno(`/g/${token}`, group.members.toReversed());
    await user.click(screen.getByRole('link', { name: /Courses/ }));
    expect(location.history.at(-1)).toBe(`/g/${token}/operations/op-shopping`);
    expect(screen.getByRole('heading', { name: 'Courses' })).toBeDefined();
    expect(screen.getByText('jeu. 5 novembre 2026')).toBeDefined();
    expect(screen.getByText((_, element) => element?.tagName === 'P' && element.textContent === 'Montant 45,00\u00a0€')).toBeDefined();
    expect(screen.getByText(spoken('Payé par Alice'))).toBeDefined();
    expect(screen.getByText(spoken('Ajoutée par Alice'))).toBeDefined();
    const split = within(screen.getByRole('region', { name: 'Répartition' }));
    // Fixed amounts that make the total: their sum above the lines, who I am first, then the order members were added.
    expect(split.getByText('En montants · 45,00 €')).toBeDefined();
    expect(split.getAllByRole('listitem').map(spokenText)).toStrictEqual(['Moi20,00\u00a0€', 'Chloé15,00\u00a0€', 'Alice10,00\u00a0€']);
    // The detail takes the whole screen, its bar leading back to the list.
    expect(screen.queryByRole('navigation')).toBeNull();

    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(location.history.at(-1)).toBe(`/g/${token}/`);
  });

  it('shows a reimbursement without a split', async () => {
    await openAsBruno(`/g/${token}/operations/op-payback`);
    expect(screen.getByText('Chloé a remboursé Alice')).toBeDefined();
    expect(screen.queryByRole('region', { name: 'Répartition' })).toBeNull();
  });

  it('shows the split of a reimbursement to several members', async () => {
    await rememberMember(token, 'm2');
    const split = change({
      id: 'op-split',
      date: '2026-11-07',
      payer: 'm2',
      lines: [
        ['m1', 300],
        ['m3', 200],
      ],
      kind: 'reimbursement',
    });
    // Chloé added before Alice: both the title line and the split follow the group's order.
    const members = group.members.toReversed();
    renderApp(`/g/${token}/operations/op-split`, fakeServer({ token, group: { ...group, members }, changes: [split] }).fetch);
    expect(await screen.findByText("J'ai remboursé Chloé et Alice")).toBeDefined();
    const lines = within(screen.getByRole('region', { name: 'Répartition' }));
    expect(lines.getAllByRole('listitem').map(spokenText)).toStrictEqual(['Chloé2,00\u00a0€', 'Alice3,00\u00a0€']);
  });

  it('shows a deleted operation as such, and says so for an unknown one', async () => {
    await openAsBruno(`/g/${token}/operations/op-gone`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Dépense supprimée' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Restaurer' })).toBeDefined();
    cleanup();
    await openAsBruno(`/g/${token}/operations/op-nowhere`);
    expect(await screen.findByText("Cette dépense n'existe pas.")).toBeDefined();
  });

  it('ranks the balances, the largest first, each line naming the member, where they stand and the amount', async () => {
    const { user, location } = await openAsBruno();
    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    expect(location.history.at(-1)).toBe(`/g/${token}/soldes`);
    expect(screen.getByRole('link', { name: 'Soldes' }).getAttribute('aria-current')).toBe('page');
    const balances = within(screen.getByRole('region', { name: 'Soldes' }));
    expect(balances.getAllByRole('link').map((line) => line.getAttribute('aria-label'))).toStrictEqual([
      'Alice, en positif, 23,00\u00a0€',
      'Chloé, doit, 10,00\u00a0€',
      'Bruno (moi), doit, 13,00\u00a0€',
    ]);
    // My own balance is said above too, in words; who I am is « Moi » in the ranking, each amount under its sign rather than a word.
    expect(within(screen.getByRole('region', { name: 'Mon solde' })).getByText('Je dois 13,00 €')).toBeDefined();
    expect(balances.getAllByRole('listitem').map((line) => line.textContent)).toStrictEqual([
      'A€Alice+23,00\u00a0€',
      'CChloé−10,00\u00a0€',
      'BMoi−13,00\u00a0€',
    ]);
    expect(screen.getByRole('link', { name: '2 remboursements suggérés' }).getAttribute('href')).toBe(`/g/${token}/soldes/remboursements`);
    cleanup();
    // The same screen with a trailing slash keeps its tab.
    await openAsBruno(`/g/${token}/soldes/`);
    expect(screen.getByRole('link', { name: 'Soldes' }).getAttribute('aria-current')).toBe('page');
  });

  it('groups the transfers by who owes, the largest debt first, under the balances tab', async () => {
    const { user, location } = await openAsBruno(`/g/${token}/soldes`);
    await user.click(screen.getByRole('link', { name: '2 remboursements suggérés' }));
    expect(location.history.at(-1)).toBe(`/g/${token}/soldes/remboursements`);
    expect(screen.getByRole('heading', { level: 1, name: 'Remboursements suggérés' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Soldes' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.getAttribute('aria-label'))).toStrictEqual([
      'Je dois 13,00\u00a0€ au groupe.',
      'Chloé, doit, 10,00\u00a0€',
    ]);
    // My own card reads « Je dois »; Chloé's single transfer takes one line.
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toStrictEqual(['BJe dois13,00\u00a0€', 'Chloé']);
    expect(screen.getAllByRole('button', { name: /^C'est payé/ }).map((button) => button.getAttribute('aria-label'))).toStrictEqual([
      "C'est payé : Je dois 13,00\u00a0€ à Alice",
      "C'est payé : Chloé doit 10,00\u00a0€ à Alice",
    ]);
    expect(screen.getByRole('link', { name: 'Déclarer un autre remboursement' }).getAttribute('href')).toBe(
      `/g/${token}/nouveau-remboursement?retour=%2Fsoldes%2Fremboursements`,
    );
    expect(screen.queryByText(/^Ces soldes comptent/)).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Retour aux soldes' }));
    expect(location.history.at(-1)).toBe(`/g/${token}/soldes`);
  });

  it("opens a member's sheet from the ranking: who owes them, or what they owe, in my words on mine", async () => {
    const { user, location } = await openAsBruno(`/g/${token}/soldes`);
    await user.click(screen.getByRole('link', { name: /^Alice,/ }));
    expect(location.history.at(-1)).toBe(`/g/${token}/membres/m1?retour=%2Fsoldes`);
    // The sheet takes the whole screen, the group's title in its bar.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Week-end');
    expect(screen.queryByRole('navigation', { name: 'Sections du groupe' })).toBeNull();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Alice');
    expect(screen.getByText(/^en positif de/).textContent).toBe('en positif de 23,00\u00a0€');
    const owed = within(screen.getByRole('region', { name: 'Lui doivent' }));
    expect(owed.getAllByRole('listitem').map((line) => line.textContent)).toStrictEqual([
      "BMoi13,00\u00a0€C'est payé",
      "CChloé10,00\u00a0€C'est payé",
    ]);
    expect(screen.getByRole('link', { name: 'Déclarer un remboursement' }).getAttribute('href')).toBe(
      `/g/${token}/nouveau-remboursement?a=m1&retour=%2Fmembres%2Fm1%3Fretour%3D%252Fsoldes`,
    );
    expect(screen.queryByText(/^Ces soldes comptent/)).toBeNull();

    await user.click(screen.getByRole('link', { name: 'Retour aux soldes' }));
    await user.click(screen.getByRole('link', { name: /^Chloé,/ }));
    expect(screen.getByRole('region', { name: 'Ses remboursements à faire' }).textContent).toContain('à Alice');
    expect(screen.getByRole('link', { name: 'Déclarer un remboursement' }).getAttribute('href')).toBe(
      `/g/${token}/nouveau-remboursement?de=m3&retour=%2Fmembres%2Fm3%3Fretour%3D%252Fsoldes`,
    );

    await user.click(screen.getByRole('link', { name: 'Retour aux soldes' }));
    await user.click(screen.getByRole('link', { name: /^Bruno \(moi\),/ }));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Bruno (moi)');
    expect(screen.getByText(/^Je dois/).textContent).toBe('Je dois 13,00\u00a0€');
    const mine = within(screen.getByRole('region', { name: 'Mes remboursements à faire' }));
    expect(mine.getAllByRole('listitem').map((line) => line.textContent)).toStrictEqual(["Aà Alice13,00\u00a0€C'est payé"]);
    expect(screen.getByRole('link', { name: 'Déclarer un remboursement' }).getAttribute('href')).toBe(
      `/g/${token}/nouveau-remboursement?de=m2&retour=%2Fmembres%2Fm2%3Fretour%3D%252Fsoldes`,
    );
  });

  it('declares as the receiver when the group owes me, and nothing for a member who left the group', async () => {
    const user = userEvent.setup();
    await rememberMember(token, 'm2');
    // Bruno paid 5,00 € for Alice; a member who left paid 3,00 € for Chloé.
    const owedToMe = [
      change({ id: 'op-mine', date: '2026-11-02', payer: 'm2', lines: [['m1', 500]] }),
      change({ id: 'op-left', date: '2026-11-03', payer: 'gone', lines: [['m3', 300]] }),
      change({ id: 'op-left-owes', date: '2026-11-04', payer: 'm1', lines: [['gone-too', 100]] }),
    ];
    renderApp(`/g/${token}/membres/m2?retour=%2Fsoldes`, fakeServer({ token, group, changes: owedToMe }).fetch);
    expect((await screen.findByText(/^On me doit/)).textContent).toBe('On me doit 5,00\u00a0€');
    expect(screen.getByRole('region', { name: 'Me doivent' }).textContent).toContain('Alice');
    expect(screen.getByRole('link', { name: 'Déclarer un remboursement' }).getAttribute('href')).toBe(
      `/g/${token}/nouveau-remboursement?a=m2&retour=%2Fmembres%2Fm2%3Fretour%3D%252Fsoldes`,
    );
    await user.click(screen.getByRole('link', { name: 'Retour aux soldes' }));
    expect(screen.getByText('On me doit 5,00 €')).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'gone, en positif, 3,00\u00a0€' }));
    // The reimbursement page does not offer them: the server would refuse a reimbursement naming them.
    expect(screen.queryByRole('link', { name: 'Déclarer un remboursement' })).toBeNull();
    // Chloé's transfer to them is shown, without “C'est payé”, which the server would refuse.
    expect(screen.getByRole('region', { name: 'Lui doivent' }).textContent).toBe('Lui doiventCChloé3,00\u00a0€');
    // Nor on the transfer of a member who left and owes.
    await user.click(screen.getByRole('link', { name: 'Retour aux soldes' }));
    await user.click(screen.getByRole('link', { name: 'gone-too, doit, 1,00\u00a0€' }));
    expect(screen.getByRole('region', { name: 'Ses remboursements à faire' }).textContent).toBe('Ses remboursements à faireBà moi1,00\u00a0€');
  });

  it('says so for a member who is not in the group', async () => {
    await rememberMember(token, 'm2');
    for (const id of ['nobody', 'not%20an%20id']) {
      renderApp(`/g/${token}/membres/${id}`, fakeServer({ token, group, changes }).fetch);
      expect(await screen.findByText("Ce membre n'est pas dans le groupe.")).toBeDefined();
      expect(screen.getByRole('link', { name: 'Retour aux soldes' })).toBeDefined();
      cleanup();
    }
    // An unknown path under the balances keeps the group's band, a way out included.
    renderApp(`/g/${token}/soldes/membres`, fakeServer({ token, group, changes }).fetch);
    expect(await screen.findByText('Je suis Bruno')).toBeDefined();
    cleanup();
    // The sheet's former address leads to its new one, back to the balances.
    const location = renderApp(`/g/${token}/soldes/membres/m1`, fakeServer({ token, group, changes }).fetch);
    expect(await screen.findByRole('heading', { level: 2, name: 'Alice' })).toBeDefined();
    expect(location.history.at(-1)).toBe(`/g/${token}/membres/m1`);
    expect(screen.getByRole('link', { name: 'Retour aux soldes' }).getAttribute('href')).toBe(`/g/${token}/soldes`);
    cleanup();
    // So does the former address of the suggested reimbursements.
    const transfers = renderApp(`/g/${token}/soldes/virements`, fakeServer({ token, group, changes }).fetch);
    expect(await screen.findByRole('heading', { name: 'Remboursements suggérés' })).toBeDefined();
    expect(transfers.history.at(-1)).toBe(`/g/${token}/soldes/remboursements`);
  });

  it('tells an empty group, settled', async () => {
    const user = userEvent.setup();
    await rememberMember(token, 'm2');
    renderApp(`/g/${token}`);
    expect(await screen.findByText("Aucune dépense pour l'instant.")).toBeDefined();
    // No balance over a list without anything in it.
    expect(screen.queryByRole('link', { name: /voir les soldes$/ })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    // No amounts, and no transfers to open.
    const balances = within(screen.getByRole('region', { name: 'Soldes' }));
    expect(balances.getAllByRole('link').map((line) => line.getAttribute('aria-label'))).toStrictEqual([
      'Alice, à jour',
      'Bruno (moi), à jour',
      'Chloé, à jour',
    ]);
    expect(screen.getByText('Je suis à jour')).toBeDefined();
    expect(screen.getByText('Tout est soldé').tagName).toBe('P');
    await user.click(screen.getByRole('link', { name: 'Chloé, à jour' }));
    expect(screen.getByText('À jour')).toBeDefined();
    expect(screen.getByText('Rien à rembourser.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Déclarer un remboursement' }).getAttribute('href')).toBe(
      `/g/${token}/nouveau-remboursement?de=m3&retour=%2Fmembres%2Fm3%3Fretour%3D%252Fsoldes`,
    );
    cleanup();
    renderApp(`/g/${token}/soldes/remboursements`);
    expect(await screen.findByText('Tout le monde est à jour : aucun remboursement à faire.')).toBeDefined();
  });
});

describe('an expense entered in version 2', () => {
  // Alice pays 60,00 €: wine 10,00 € for Bruno and Chloé, 5,00 € unnamed for all three, the rest by shares, Alice counting one and a half.
  // Exact shares 20,952 for Alice, 19,524 for Bruno and Chloé (rest 45,00 by 150 / 100 / 100, wine 5,00 each, the unnamed 1,667 each): the cent
  // left goes to Bruno or Chloé, the largest remainders, Bruno first as hash("op-dinner") % 3 = 0.
  const dinner = change({
    id: 'op-dinner',
    date: '2026-11-09',
    title: 'Dîner',
    entry: {
      version: 2,
      kind: 'expense',
      payer: 'm1',
      total: 6_000,
      lines: [
        { member: 'm1', weightHundredths: 150 },
        { member: 'm2', weightHundredths: 100 },
        { member: 'm3', weightHundredths: 100 },
      ],
      items: [
        { id: 'wine', label: 'Vin', amount: 1_000, members: ['m3', 'm2'] },
        { id: 'bread', amount: 500, members: ['m1', 'm2', 'm3'] },
      ],
    },
  });

  async function openAsBruno(path: string, fetchFn: Fetch = fakeServer({ token, group, changes: [dinner] }).fetch) {
    await rememberMember(token, 'm2');
    renderApp(`/g/${token}${path}`, fetchFn);
    await screen.findByText(/^(Je suis Bruno|Dépense|Modifier la dépense)$/);
    return userEvent.setup();
  }

  it('lists it with my share, from its effect', async () => {
    await openAsBruno('');
    expect(screen.getByRole('link', { name: /^Dîner Alice a payé 60,00\s€ Je dois 19,53\s€$/ })).toBeDefined();
  });

  it('shows the separate amounts first, “Sans nom” for one without, then what is left in shares and each member’s total and part apart', async () => {
    await openAsBruno('/operations/op-dinner');
    const split = within(screen.getByRole('region', { name: 'Répartition' }));
    expect(
      split.getAllByRole('list', { name: 'Montants à part' }).flatMap((list) => within(list).getAllByRole('listitem').map(spokenText)),
    ).toStrictEqual(['Vinpour Chloé et moi 5,00\u00a0€ chacun10,00\u00a0€', 'Sans nompour Alice, Chloé et moi 1,67\u00a0€ chacun5,00\u00a0€']);
    expect(split.getByText('Reste 45,00 € en 3,5 parts · 12,86 € la part')).toBeDefined();
    // Totals are the shares of the effect, to the cent; the part apart is a hint, rounded as each separate amount.
    expect(
      within(split.getByRole('list', { name: 'Part de chacun' }))
        .getAllByRole('listitem')
        .map(spokenText),
    ).toStrictEqual([
      'Moidont 6,67\u00a0€ à part1 part19,53\u00a0€',
      'Alicedont 1,67\u00a0€ à part1,5 part20,95\u00a0€',
      'Chloédont 6,67\u00a0€ à part1 part19,52\u00a0€',
    ]);
  });

  it('counts it in the balances to the cent', async () => {
    const user = await openAsBruno('');
    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    const balances = within(screen.getByRole('region', { name: 'Soldes' }));
    expect(balances.getAllByRole('link').map((line) => line.getAttribute('aria-label'))).toStrictEqual([
      'Alice, en positif, 39,05\u00a0€',
      'Chloé, doit, 19,52\u00a0€',
      'Bruno (moi), doit, 19,53\u00a0€',
    ]);
    expect(screen.getByText('Je dois 19,53 €')).toBeDefined();
  });

  it('keeps it in the copy of the phone, read again without network', async () => {
    await openAsBruno('/operations/op-dinner');
    // Shown once the read is complete, and saved on the phone before it shows.
    await screen.findByRole('list', { name: 'Montants à part' });
    cleanup();
    renderApp(`/g/${token}/operations/op-dinner`, () => Promise.reject(new TypeError('Failed to fetch')));
    await screen.findByText('Dépense');
    expect(screen.getByText(spoken('Payé par Alice'))).toBeDefined();
    expect(within(screen.getByRole('list', { name: 'Montants à part' })).getAllByRole('listitem')).toHaveLength(2);
    expect(
      within(screen.getByRole('list', { name: 'Part de chacun' }))
        .getAllByRole('listitem')
        .map(spokenText),
    ).toStrictEqual([
      'Moidont 6,67\u00a0€ à part1 part19,53\u00a0€',
      'Alicedont 1,67\u00a0€ à part1,5 part20,95\u00a0€',
      'Chloédont 6,67\u00a0€ à part1 part19,52\u00a0€',
    ]);
  });

  it('opens its form with its separate amounts and shares, saved unchanged as the same entry, and lets it be deleted', async () => {
    const posted: unknown[] = [];
    const dinnerServer = fakeServer({ token, group, changes: [dinner] });
    const record: Fetch = (url, init) => {
      if (init?.method === 'POST' && typeof init.body === 'string') {
        posted.push(...(JSON.parse(init.body) as { operations: unknown[] }).operations);
      }
      return dinnerServer.fetch(url, init);
    };
    let user = await openAsBruno('/operations/op-dinner/modifier', record);
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toStrictEqual([expect.objectContaining({ id: 'op-dinner', entry: 'entry' in dinner ? dinner.entry : undefined })]);
    cleanup();
    posted.length = 0;

    user = await openAsBruno('/operations/op-dinner', record);
    await user.click(screen.getByRole('button', { name: 'Supprimer la dépense' }));
    await user.click(screen.getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => {
      expect(posted).toStrictEqual([expect.objectContaining({ id: 'op-dinner', deleted: true })]);
    });
  });
});

describe('an expense paid by several', () => {
  // e4: Alice pays what Bruno's 40,00 leave of 100,00, shared by the three: 33,33 / 33,33 / 33,34 to Chloé.
  const together = change({
    id: 'e4',
    date: '2026-11-09',
    title: 'Courses',
    entry: {
      version: 2,
      kind: 'expense',
      payer: 'm1',
      coPayers: [{ member: 'm2', amount: 4_000 }],
      total: 10_000,
      lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 })),
    },
  });
  // All three paid 3,00 of 9,00 for Chloé alone: two faces, then « +1 ».
  const taxi = change({
    id: 'taxi',
    date: '2026-11-08',
    title: 'Taxi',
    entry: {
      version: 2,
      kind: 'expense',
      payer: 'm3',
      coPayers: [
        { member: 'm2', amount: 300 },
        { member: 'm1', amount: 300 },
      ],
      total: 900,
      lines: [{ member: 'm3', amount: 900 }],
    },
  });

  async function openAs(member: string, path: string) {
    await rememberMember(token, member);
    renderApp(`/g/${token}${path}`, fakeServer({ token, group, changes: [together, taxi] }).fetch);
    await screen.findAllByText(/^(Je suis |Dépense$|Modifier la dépense)/);
    return userEvent.setup();
  }

  it('lists it with its payers, me last, and what I paid minus my share', async () => {
    await openAs('m2', '');
    expect(screen.getByRole('link', { name: /^Courses Alice et moi avons payé 100,00\s€ J'ai avancé 6,67\s€$/ })).toBeDefined();
    expect(screen.getByRole('link', { name: /^Taxi \+1 Alice, Chloé et moi avons payé 9,00\s€ J'ai avancé 3,00\s€$/ })).toBeDefined();
    cleanup();
    await openAs('m3', '');
    expect(screen.getByRole('link', { name: /^Courses Alice et Bruno ont payé 100,00\s€ Je dois 33,34\s€$/ })).toBeDefined();
  });

  it('says what each payer paid in its detail, me last and marked', async () => {
    const payments = () =>
      within(screen.getByRole('region', { name: 'Paiements' }))
        .getAllByRole('listitem')
        .map((line) => [spokenText(line), line.classList.contains(detailStyles.mineRow ?? '')]);
    await openAs('m3', '/operations/e4');
    expect(payments()).toStrictEqual([
      ['Alice60,00 €', false],
      ['Bruno40,00 €', false],
    ]);
    // Several payers have their section, not the line of a single payer.
    expect(screen.queryByText(/^Payé par/)).toBeNull();
    cleanup();
    await openAs('m2', '/operations/e4');
    expect(payments()).toStrictEqual([
      ['Alice60,00 €', false],
      ['Moi40,00 €', true],
    ]);
  });

  it('counts what each paid in the balances, to the cent', async () => {
    const user = await openAs('m2', '');
    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    // Courses: Alice +26,67, Bruno +6,67, Chloé -33,34; taxi: Alice and Bruno +3,00, Chloé -6,00.
    const balances = within(screen.getByRole('region', { name: 'Soldes' }));
    expect(balances.getAllByRole('link').map((line) => line.getAttribute('aria-label'))).toStrictEqual([
      'Alice, en positif, 29,67 €',
      'Bruno (moi), en positif, 9,67\u00a0€',
      'Chloé, doit, 39,34\u00a0€',
    ]);
    expect(screen.getByText('On me doit 9,67 €')).toBeDefined();
  });

  it('opens its form with its payers, me last', async () => {
    await openAs('m2', '/operations/e4/modifier');
    expect(screen.getByRole('button', { name: 'Payé par Alice et moi' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDefined();
  });

  it('keeps it for a co-payer chosen in « Payé par »', async () => {
    const user = await openAs('m2', '');
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter un payeur' }));
    const grid = screen.getByRole('dialog', { name: 'Payé par' });
    await user.click(within(grid).getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(within(grid).getByRole('button', { name: 'Valider · 1 personne' }));
    expect(screen.getAllByRole('link', { name: /avons payé/ })).toHaveLength(2);
    expect(screen.getByRole('link', { name: /^Courses Alice et moi avons payé/ })).toBeDefined();
    expect(screen.getByRole('link', { name: /^Taxi \+1 Alice, Chloé et moi avons payé/ })).toBeDefined();
  });
});
