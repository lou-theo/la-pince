import { type Change, groupResponseSchema } from '@la-pince/core';
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, refundedChalet, testGroup, testTaggedGroup } from '../testing/group.ts';
import { spoken, spokenText } from '../testing/text.ts';
import styles from './OperationHistory.module.css';
import { OperationHistory } from './OperationHistory.tsx';
import type { GroupView } from './view.ts';

// Each test its own link: the copy an earlier test kept would show first.
let tests = 0;
const nextToken = () => `demo-token-of-the-history-tests-${String((tests += 1))}`.padEnd(40, '0');

// Tests run at UTC-10, on the 5th of December 2026.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T20:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

// The dinner of the mock-ups, Bruno (who I am) in Agathe's place: 1,5 part for him, one for Alice and Chloé, wine for him and Chloé, then a
// separate amount for the three of them, added by Chloé, then a new title by him.
const wine = { label: 'Vin', amount: 2_400, members: ['m2', 'm3'] };
const dinnerEntry = (total: number, items: readonly object[]) => ({
  version: 2,
  kind: 'expense',
  payer: 'm1',
  total,
  lines: [
    { member: 'm2', weightHundredths: 150 },
    { member: 'm1', weightHundredths: 100 },
    { member: 'm3', weightHundredths: 100 },
  ],
  items,
});
const dinner = (): Change[] => {
  const added = change({
    id: 'op-dinner',
    date: '2026-11-21',
    title: 'Dîner',
    author: 'm1',
    recordedAt: '2026-11-22T09:12:00Z',
    entry: dinnerEntry(8_401, [wine]),
  });
  const items = [wine, { amount: 600, members: ['m1', 'm2', 'm3'] }];
  const { createdSeq } = added;
  return [
    added,
    change({
      id: 'op-dinner',
      date: '2026-11-21',
      title: 'Dîner',
      author: 'm3',
      recordedAt: '2026-11-22T20:05:00Z',
      entry: dinnerEntry(9_001, items),
      createdSeq,
    }),
    change({
      id: 'op-dinner',
      date: '2026-11-21',
      title: 'Dîner du samedi',
      author: 'm2',
      recordedAt: '2026-11-23T04:30:00Z',
      entry: dinnerEntry(9_001, items),
      createdSeq,
    }),
  ];
};

/** Each version of the thread, as spoken: who and what, then the number and when, then what it did to my share. */
const versions = async () => {
  const thread = await screen.findByRole('list', { name: '' });
  return [...thread.children].map((version) => [...version.querySelectorAll(`.${styles.text ?? ''}, .${styles.badge ?? ''}`)].map(spokenText));
};

describe('history of an operation', () => {
  it('shows the versions of the mock-up, the latest first, with their number, author, fields, time and my share', async () => {
    await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: dinner() });
    expect(screen.getByRole('heading', { level: 1, name: 'Historique' })).toBeDefined();
    expect(screen.getByText(spoken('Dîner du samedi · 90,01 € · version 3'))).toBeDefined();
    expect(await versions()).toStrictEqual([
      ['Moi · le titreVersion 3 · dim. 22 nov. à 18:30'],
      ['Chloé · le montant, la répartitionVersion 2 · dim. 22 nov. à 10:05', 'Ma part 37,72 € devient 39,72 €'],
      ['Alice a ajouté la dépenseVersion 1 · sam. 21 nov. à 23:12 · 84,01 €', 'Ma part 37,72 €'],
    ]);
  });

  it('unfolds a version on its differences: the former value struck, the share of each member who I am first, the separate amount added', async () => {
    const { user } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: dinner() });
    const second = await screen.findByRole('button', { name: /^Chloé · le montant, la répartition/ });
    expect(second.getAttribute('aria-expanded')).toBe('false');
    await user.click(second);
    expect(second.getAttribute('aria-expanded')).toBe('true');
    const card = second.parentElement ?? document.body;
    expect(spokenText(within(card).getByText('Le montant').parentElement ?? document.body)).toBe('Le montant84,01 € devient 90,01 €');
    expect(within(card).getByText(spoken('84,01 €')).tagName).toBe('S');
    const [shares, items] = within(card).getAllByRole('list');
    expect([...(shares?.children ?? [])].map(spokenText)).toStrictEqual([
      'Moi37,72 € devient 39,72 €',
      'Alice17,15 € devient 19,15 €',
      'Chloé29,14 € devient 31,14 €',
    ]);
    expect(spokenText(items ?? document.body)).toBe('Montant à part ajouté : « Sans nom », 6,00 € pour Alice, Chloé et moi');
    // The dot of the version unfolded turns brown, the one that added the operation green.
    const dots = [...document.querySelectorAll(`.${styles.dot ?? ''}`)];
    expect(dots.map((dot) => dot.classList.contains(styles.dotUnfolded ?? ''))).toStrictEqual([false, true, false]);
    expect(dots.map((dot) => dot.classList.contains(styles.dotAdded ?? ''))).toStrictEqual([false, false, true]);
    expect(within(card).getByRole('link', { name: 'Voir la version 2' }).textContent).toBe('Voir');
    await user.click(second);
    expect(within(card).queryByText('Le montant')).toBeNull();
    expect(within(card).queryByRole('link', { name: 'Voir la version 2' })).toBeNull();
  });

  it('says the amount entered in its header and a discount added by its word, never a minus', async () => {
    const [added] = dinner();
    if (added === undefined) {
      throw new Error('the dinner has a first version');
    }
    const code = { label: 'Code promo', amount: -1_500, members: ['m1', 'm2', 'm3'] };
    const discounted = change({
      id: 'op-dinner',
      date: '2026-11-21',
      title: 'Dîner',
      author: 'm3',
      recordedAt: '2026-11-22T20:05:00Z',
      entry: dinnerEntry(8_401, [wine, code]),
      createdSeq: added.createdSeq,
    });
    const { user } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', {
      more: [added, discounted],
    });
    expect(screen.getByText(spoken('Dîner · 84,01 € · version 2'))).toBeDefined();
    const second = await screen.findByRole('button', { name: /^Chloé · la répartition/ });
    await user.click(second);
    const [, items] = within(second.parentElement ?? document.body).getAllByRole('list');
    expect(spokenText(items ?? document.body)).toBe('Remise ajoutée : « Code promo », remise de 15,00 € pour Alice, Chloé et moi');
  });

  it('says the description under each separate amount added and removed, a description changed alone telling the two lines apart', async () => {
    const [added] = dinner();
    if (added === undefined) {
      throw new Error('the dinner has a first version');
    }
    const described = change({
      id: 'op-dinner',
      date: '2026-11-21',
      title: 'Dîner',
      author: 'm3',
      recordedAt: '2026-11-22T20:05:00Z',
      entry: dinnerEntry(8_401, [{ ...wine, description: 'Côtes du Rhône' }]),
      createdSeq: added.createdSeq,
    });
    const { user } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: [added, described] });
    const second = await screen.findByRole('button', { name: /^Chloé · la répartition/ });
    await user.click(second);
    const [items] = within(second.parentElement ?? document.body).getAllByRole('list');
    expect([...(items?.children ?? [])].map(spokenText)).toStrictEqual([
      `Montant à part ajouté : « Vin », 24,00\u00a0€Côtes du Rhône pour Chloé et moi`,
      `Montant à part retiré : « Vin », 24,00\u00a0€ pour Chloé et moi`,
    ]);
  });

  it('says a version that changed only the captures, unfolds the captures added and removed, and restores it', async () => {
    const [added] = dinner();
    if (added === undefined) {
      throw new Error('the dinner has a first version');
    }
    const capture = (letter: string) => ({ version: letter.repeat(22) });
    const base = { id: 'op-dinner', date: '2026-11-21', title: 'Dîner', entry: dinnerEntry(8_401, [wine]), createdSeq: added.createdSeq };
    const { user } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', {
      more: [
        added,
        change({ ...base, author: 'm3', captures: [capture('a'), capture('b')] }),
        change({ ...base, author: 'm1', captures: [capture('b')] }),
      ],
    });
    expect(await versions()).toStrictEqual([
      ['Alice · les capturesVersion 3'],
      ['Chloé · les capturesVersion 2'],
      ['Alice a ajouté la dépenseVersion 1 · sam. 21 nov. à 23:12 · 84,01 €', 'Ma part 37,72 €'],
    ]);
    const third = screen.getByRole('button', { name: /^Alice · les captures/ });
    await user.click(third);
    expect(spokenText(within(third.parentElement ?? document.body).getByText('Les captures').parentElement ?? document.body)).toBe(
      'Les captures1 capture retirée',
    );
    const second = screen.getByRole('button', { name: /^Chloé · les captures/ });
    await user.click(second);
    expect(spokenText(within(second.parentElement ?? document.body).getByText('Les captures').parentElement ?? document.body)).toBe(
      'Les captures2 captures ajoutées',
    );
    // The same dinner but for its captures: restorable, the sheet saying the capture it brings back.
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 2' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer la version 2 ?' });
    expect(spokenText(within(sheet).getByText('Les captures').parentElement ?? document.body)).toBe('Les captures1 capture ajoutée');
  });

  it('says a version that changed the tags the group has, unfolds them type by type, and restores it', async () => {
    const [added] = dinner();
    if (added === undefined) {
      throw new Error('the dinner has a first version');
    }
    const base = { id: 'op-dinner', date: '2026-11-21', title: 'Dîner', entry: dinnerEntry(8_401, [wine]), createdSeq: added.createdSeq };
    const { user } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', {
      group: testTaggedGroup,
      more: [
        change({ ...base, author: 'm1', tags: { category: 't-groceries' } }),
        change({ ...base, author: 'm3', tags: { category: 't-groceries', place: 't-mountain' } }),
        change({ ...base, author: 'm2', tags: { category: 't-restaurant' } }),
        // A tag of a type the group no longer has: nothing that shows.
        change({ ...base, author: 'm1', tags: { category: 't-restaurant', gone: 't-gone' } }),
      ],
    });
    expect((await versions()).map(([text]) => text?.split(' · 84')[0])).toStrictEqual([
      'Alice · aucun changementVersion 4',
      'Moi · les étiquettesVersion 3',
      'Chloé · les étiquettesVersion 2',
      'Alice a ajouté la dépenseVersion 1',
    ]);
    const unfolded = async (name: RegExp) => {
      const card = screen.getByRole('button', { name });
      await user.click(card);
      return spokenText(within(card.parentElement ?? document.body).getByText('Les étiquettes').parentElement ?? document.body);
    };
    // In the order of the types: « Catégorie » replaced, then « Lieu » removed.
    expect(await unfolded(/^Moi · les étiquettes/)).toBe('Les étiquettesCourses devient RestaurantÉtiquette retirée : Montagne');
    expect(await unfolded(/^Chloé · les étiquettes/)).toBe('Les étiquettesÉtiquette ajoutée : Montagne');
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 2' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer la version 2 ?' });
    expect(spokenText(within(sheet).getByText('Les étiquettes').parentElement ?? document.body)).toBe(
      'Les étiquettesRestaurant devient CoursesÉtiquette ajoutée : Montagne',
    );
  });

  it('unfolds the version that added the operation on the way to its screen, named by its id', async () => {
    const thread = dinner();
    const { user, location } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: thread });
    const first = await screen.findByRole('button', { name: /^Alice a ajouté la dépense/ });
    await user.click(first);
    expect(first.getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByRole('link', { name: 'Voir la version 1' }));
    expect(location.history.at(-1)).toMatch(new RegExp(`/operations/op-dinner/versions/${thread[0]?.revisionId ?? ''}$`));
    expect(await screen.findByRole('heading', { level: 1, name: 'Version 1 / 3' })).toBeDefined();
  });

  it('says a deletion, my share going to 0, and a version saved without change', async () => {
    const added = change({
      id: 'op-pizza',
      date: '2026-11-21',
      title: 'Pizzas',
      payer: 'm1',
      lines: [
        ['m2', 1_200],
        ['m1', 2_000],
      ],
      author: 'm1',
    });
    const { createdSeq } = added;
    const same = { ...added, revisionId: 'rev-same', seq: added.seq + 100, author: 'm2' } as Change;
    const deleted = change({ id: 'op-pizza', date: '2026-11-21', title: 'Pizzas', author: 'm3', deleted: true, createdSeq });
    const { user } = await openAsBruno(nextToken(), '/operations/op-pizza/historique', {
      more: [added, same, { ...deleted, seq: deleted.seq + 200 }],
    });
    expect(await versions()).toStrictEqual([
      ['Chloé a supprimé la dépenseVersion 3', 'Ma part 12,00 € devient 0,00 €'],
      ['Moi · aucun changementVersion 2'],
      ['Alice a ajouté la dépenseVersion 1 · 32,00 €', 'Ma part 12,00 €'],
    ]);
    // A deletion unfolds on the way to its screen alone, having no field to show.
    await user.click(screen.getByRole('button', { name: /^Chloé a supprimé la dépense/ }));
    expect(screen.getByRole('link', { name: 'Voir la version 3' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Moi · aucun changement/ }));
    expect(screen.getByRole('link', { name: 'Voir la version 2' })).toBeDefined();
  });

  it('unfolds no deletion written before any entry, which has nothing to show', async () => {
    const deleted = change({ id: 'op-late', date: '2026-11-21', title: 'Tard', author: 'm3', deleted: true });
    const added = change({
      id: 'op-late',
      date: '2026-11-21',
      title: 'Tard',
      payer: 'm1',
      lines: [['m2', 500]],
      author: 'm1',
      createdSeq: deleted.createdSeq,
    });
    await openAsBruno(nextToken(), '/operations/op-late/historique', { more: [deleted, added] });
    expect(await versions()).toStrictEqual([
      ['Alice a restauré la dépenseVersion 2', 'Ma part 0,00 € devient 5,00 €'],
      ['Chloé a supprimé la dépenseVersion 1'],
    ]);
    expect(screen.queryByRole('button', { name: /^Chloé a supprimé/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Alice a restauré/ })).toBeDefined();
  });

  it('says in the first person what I added, deleted and restored, like the rest of the app', async () => {
    const added = change({ id: 'op-taxi', date: '2026-11-21', title: 'Taxi', payer: 'm2', lines: [['m2', 1_500]], author: 'm2' });
    const { createdSeq } = added;
    const deleted = change({ id: 'op-taxi', date: '2026-11-21', title: 'Taxi', author: 'm2', deleted: true, createdSeq });
    const restored = change({ id: 'op-taxi', date: '2026-11-21', title: 'Taxi', payer: 'm2', lines: [['m2', 1_500]], author: 'm2', createdSeq });
    await openAsBruno(nextToken(), '/operations/op-taxi/historique', {
      more: [added, { ...deleted, seq: deleted.seq + 100 }, { ...restored, seq: restored.seq + 200 }],
    });
    expect(await versions()).toStrictEqual([
      ["J'ai restauré la dépenseVersion 3", 'Ma part 0,00 € devient 15,00 €'],
      ["J'ai supprimé la dépenseVersion 2", 'Ma part 15,00 € devient 0,00 €'],
      ["J'ai ajouté la dépenseVersion 1 · 15,00 €", 'Ma part 15,00 €'],
    ]);
  });

  it('says Tricount for the versions of the import, its mascot in place of an avatar, and no day without time', async () => {
    const imported = change({ id: 'op-import', date: '2026-11-21', title: 'Courses', payer: 'm1', lines: [['m2', 4_500]] });
    const emoji = change({ id: 'op-import', date: '2026-11-21', title: 'Courses', payer: 'm1', lines: [['m2', 4_500]], emoji: '🛒' });
    await openAsBruno(nextToken(), '/operations/op-import/historique', { more: [imported, { ...emoji, createdSeq: imported.createdSeq }] });
    expect(await versions()).toStrictEqual([["Tricount · l'emojiVersion 2"], ['Tricount a ajouté la dépenseVersion 1 · 45,00 €', 'Ma part 45,00 €']]);
    const mascots = [...document.querySelectorAll(`.${styles.mascot ?? ''}`)].map((image) => image.getAttribute('src'));
    expect(mascots).toStrictEqual(['/icon.svg', '/icon.svg']);
  });

  it('names who reimburses and who receives on a reimbursement, and what I received', async () => {
    const back = change({
      id: 'op-back',
      date: '2026-11-07',
      title: 'Rendu',
      payer: 'm3',
      lines: [['m2', 500]],
      kind: 'reimbursement',
      author: 'm3',
    });
    const more = change({
      id: 'op-back',
      date: '2026-11-07',
      title: 'Rendu',
      payer: 'm1',
      lines: [['m2', 700]],
      kind: 'reimbursement',
      author: 'm3',
    });
    await openAsBruno(nextToken(), '/operations/op-back/historique', { more: [back, { ...more, createdSeq: back.createdSeq }] });
    expect(await versions()).toStrictEqual([
      ['Chloé · le montant, qui rembourseVersion 2', 'Reçu 5,00 € devient 7,00 €'],
      ['Chloé a ajouté le remboursementVersion 1 · 5,00 €', 'Reçu 5,00 €'],
    ]);
    expect(screen.getByRole('link', { name: 'Retour au remboursement' })).toBeDefined();
  });

  it('says of an income who received it, what I received and my share, and the expense it gives money back on when it changes', async () => {
    const { chalet, refund } = refundedChalet({ payer: 'm2' });
    const { createdSeq } = refund;
    const version = (fields: object) => ({ ...refundedChalet({ createdSeq, ...fields }).refund });
    const unlinked = change({
      ...{ id: 'op-refund', date: '2026-12-02', title: 'Geste commercial', author: 'm3', kind: 'income', payer: 'm1', createdSeq },
      lines: [
        ['m1', 1_000],
        ['m2', 1_000],
        ['m3', 1_000],
      ],
    });
    const unknown = version({ payer: 'm1', refundOf: 'op-nowhere' });
    const { user } = await openAsBruno(nextToken(), '/operations/op-refund/historique', { more: [chalet, refund, unlinked, unknown] });
    expect(await versions()).toStrictEqual([
      ["Chloé · la dépense d'origineVersion 3"],
      ["Chloé · la dépense d'origine, qui a reçuVersion 2", 'Reçu 30,00 € devient 0,00 €'],
      ['Chloé a ajouté le revenuVersion 1 · 30,00 €', 'Reçu 30,00 €', 'Ma part 10,00 €'],
    ]);
    const unfolded = async (name: RegExp) => {
      const card = screen.getByRole('button', { name });
      await user.click(card);
      return spokenText(within(card.parentElement ?? document.body).getByText("La dépense d'origine").parentElement ?? document.body);
    };
    expect(await unfolded(/Version 3/)).toBe("La dépense d'origineaucune devient dépense introuvable");
    expect(await unfolded(/Version 2/)).toBe("La dépense d'origine« Chalet » devient aucune");
    expect(screen.getByRole('link', { name: 'Retour au revenu' })).toBeDefined();
    await user.click(
      within(screen.getByRole('button', { name: /Version 2/ }).parentElement ?? document.body).getByRole('button', { name: /^Restaurer/ }),
    );
    const sheet = screen.getByRole('dialog', { name: 'Restaurer la version 2 ?' });
    expect(within(sheet).getByText(/^Le revenu redevient celui saisi par Chloé/)).toBeDefined();
  });

  it('names the expense of an income by its current title, waiting to be sent or deleted included', async () => {
    const { chalet, refund } = refundedChalet({ refundOf: 'op-nowhere' });
    const linked = refundedChalet({ createdSeq: refund.createdSeq }).refund;
    const named = async (expense: { operations?: object[]; outbox?: object[] }) => {
      const view = {
        me: 'm2',
        members: testGroup.members,
        history: new Map([
          [refund.id, [refund, linked]],
          [chalet.id, [chalet]],
        ]),
        historyComplete: true,
        operations: [],
        outbox: [],
        groupEmoji: [],
        photoOf: () => undefined,
        ...expense,
      } as unknown as GroupView;
      render(<OperationHistory view={view} id={refund.id} handoffRef={{ current: undefined }} />);
      await userEvent.click(screen.getByRole('button', { name: /Version 2/ }));
      const text = spokenText(screen.getByText("La dépense d'origine").parentElement ?? document.body);
      cleanup();
      return text;
    };
    const renamed = { ...chalet, title: 'Chalet Alpes', revisionId: 'rev-renamed' };
    expect(await named({ operations: [renamed], outbox: [renamed] })).toMatch(/« Chalet Alpes »$/);
    const deleted = { id: chalet.id, revisionId: 'rev-deleted', title: 'Chalet Alpes', date: chalet.date, deleted: true };
    expect(await named({ outbox: [deleted] })).toMatch(/« Chalet Alpes »$/);
  });

  it('offers to restore no version of an income deleted with its expense', async () => {
    const { chalet, chaletDeleted, refund } = refundedChalet();
    const raised = { ...refundedChalet({ createdSeq: refund.createdSeq, payer: 'm3' }).refund };
    const { user } = await openAsBruno(nextToken(), '/operations/op-refund/historique', { more: [chalet, refund, raised, chaletDeleted] });
    expect(await versions()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: /Version 1/ }));
    expect(screen.queryByRole('button', { name: /^Restaurer/ })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Voir la version 1' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Version 1 / 2' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Restaurer cette version' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Pour « Chalet », dépense supprimée' })).toBeDefined();
  });

  it('leads from the line of the detail, and back to it', async () => {
    const { user, location } = await openAsBruno(nextToken(), '/operations/op-dinner', { more: dinner() });
    await user.click(await screen.findByRole('link', { name: /^Modifiée par moi · .* Historique$/ }));
    expect(location.history.at(-1)).toMatch(/\/operations\/op-dinner\/historique$/);
    expect(await screen.findByText(spoken('Dîner du samedi · 90,01 € · version 3'))).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour à la dépense' }));
    expect(location.history.at(-1)).toMatch(/\/operations\/op-dinner$/);
  });

  it('numbers nothing until the phone has read every version, the current one alone standing for them', () => {
    const [, , current] = dinner();
    if (current === undefined) {
      throw new Error('three versions');
    }
    // Only what the screen reads of the group: the copy kept on the phone, shown before its versions are read.
    const view = {
      me: 'm2',
      members: testGroup.members,
      history: new Map([[current.id, [current]]]),
      historyComplete: false,
      outbox: [],
      groupEmoji: [],
    } as unknown as GroupView;
    render(<OperationHistory view={view} id="op-dinner" handoffRef={{ current: undefined }} />);
    expect(screen.getByText("L'historique n'est pas encore lu : il arrive à la prochaine synchronisation.")).toBeDefined();
    expect(screen.queryByText(/Version 1/)).toBeNull();
  });

  it('says so for an operation it does not know', async () => {
    await openAsBruno(nextToken(), '/operations/op-nowhere/historique', { group: groupResponseSchema.parse(testGroup) });
    expect(await screen.findByText("Cette dépense n'existe pas.")).toBeDefined();
    expect(screen.getByRole('link', { name: 'Retour à la dépense' })).toBeDefined();
  });
});
