import { type Change, memberIdSchema, type Operation, operationIdSchema, revisionIdSchema } from '@la-pince/core';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, refundedChalet, testGroup, testTaggedGroup } from '../testing/group.ts';
import { refuseOutbox } from '../testing/outbox.ts';
import { spoken, spokenText } from '../testing/text.ts';
import styles from './OperationHistory.module.css';
import { OperationHistory } from './OperationHistory.tsx';
import type { Restored } from './RestoreSheet.tsx';
import type { GroupView } from './view.ts';

// Each test its own link: the copy an earlier test kept would show first.
let tests = 0;
const nextToken = () => `demo-token-of-the-restore-tests-${String((tests += 1))}`.padEnd(40, '0');

// Tests run at UTC-10, on the 5th of December 2026, 10:00 on the phone's clock.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T20:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// The dinner of the mock-ups, Bruno (who I am) in Agathe's place: added by Alice (84,01 €, wine for him and Chloé), a separate amount of 6,00 €
// for the three of them added by Chloé (90,01 €), then a new title by him.
const wine = { label: 'Vin', amount: 2_400, members: ['m2', 'm3'] };
const items = [wine, { amount: 600, members: ['m1', 'm2', 'm3'] }];
const dinnerEntry = (total: number, separate: readonly object[]) => ({
  version: 2,
  kind: 'expense',
  payer: 'm1',
  total,
  lines: [
    { member: 'm2', weightHundredths: 150 },
    { member: 'm1', weightHundredths: 100 },
    { member: 'm3', weightHundredths: 100 },
  ],
  items: separate,
});
const dinner = (): [Change, Change, Change] => {
  const added = change({
    id: 'op-dinner',
    date: '2026-11-21',
    title: 'Dîner',
    author: 'm1',
    recordedAt: '2026-11-22T09:12:00Z',
    emoji: '🍽️',
    entry: dinnerEntry(8_401, [wine]),
  });
  const { createdSeq } = added;
  const base = { id: 'op-dinner', date: '2026-11-21', emoji: '🍽️', createdSeq };
  return [
    added,
    change({ ...base, title: 'Dîner', author: 'm3', recordedAt: '2026-11-22T20:05:00Z', entry: dinnerEntry(9_001, items) }),
    change({ ...base, title: 'Dîner du samedi', author: 'm2', recordedAt: '2026-11-23T04:30:00Z', entry: dinnerEntry(9_001, items) }),
  ];
};

/** The versions of the thread, as spoken: who and what, then the number and when, then what it did to my share. */
const thread = () =>
  [...(screen.getAllByRole('list')[0]?.children ?? [])].map((version) =>
    [...version.querySelectorAll(`.${styles.text ?? ''}, .${styles.badge ?? ''}`)].map(spokenText),
  );

/** The band at the bottom of the history. */
const band = () => screen.getByRole('status');
/** What the band says, without its button. */
const bandTitle = () => band().querySelector('strong')?.textContent;

/** What becomes of my share, at the top of the sheet. */
const figures = (sheet: HTMLElement) =>
  [...sheet.querySelectorAll(`.${styles.figureLabel ?? ''}`)].map((label) => spokenText(label.parentElement ?? sheet));

/** What a restoration of `source` sends: a copy of its title, day, emoji and entry, by who I am, at the time of the phone, naming it. */
const restorationSent = (source: Change) => {
  if (!('entry' in source)) {
    throw new Error('a version with an entry');
  }
  return {
    id: source.id,
    revisionId: expect.any(String) as unknown,
    title: source.title,
    date: source.date,
    author: 'm2',
    recordedAt: '2026-12-05T20:00:00.000Z',
    emoji: source.emoji,
    restoredFrom: source.revisionId,
    entry: source.entry,
  };
};

describe('restoring a version', () => {
  it('asks from the card of the version, saying what changes and my share, as the mock-up of the confirmation', async () => {
    const { user } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: dinner() });
    await user.click(screen.getByRole('button', { name: /^Alice a ajouté la dépense/ }));
    const restore = screen.getByRole('button', { name: 'Restaurer la version 1' });
    expect(restore.textContent).toBe('Restaurer');
    await user.click(restore);
    const sheet = screen.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
    expect(figures(sheet)).toStrictEqual(['Ma part39,72 € devient 37,72 €']);
    // The figure says enough: neither a sentence, nor my line among the shares.
    expect(within(sheet).queryByText('Ce qui change :')).toBeNull();
    expect(spokenText(within(sheet).getByText('Le titre').parentElement ?? document.body)).toBe('Le titreDîner du samedi devient Dîner');
    expect(spokenText(within(sheet).getByText('Le montant').parentElement ?? document.body)).toBe('Le montant90,01 € devient 84,01 €');
    const [shares, removed] = within(sheet).getAllByRole('list');
    expect([...(shares?.children ?? [])].map(spokenText)).toStrictEqual(['Alice19,15 € devient 17,15 €', 'Chloé31,14 € devient 29,14 €']);
    expect(spokenText(removed ?? document.body)).toBe('Montant à part retiré : « Sans nom », 6,00 € pour Alice, Chloé et moi');
    // Annuler closes it, nothing sent.
    await user.click(within(sheet).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('sends a copy of the version, stays on the history with « Version 1 restaurée », and « Annuler » restores the version before', async () => {
    const versions = dinner();
    const [first, , third] = versions;
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: versions });
    await user.click(screen.getByRole('button', { name: /^Alice a ajouté la dépense/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 1' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restaurer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted[0]).toStrictEqual(restorationSent(first));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bandTitle()).toBe('Version 1 restaurée');
    expect(within(band()).getByRole('button', { name: 'Annuler cette restauration' }).textContent).toBe('Annuler');
    // The card of the mock-up: who restored which version, the fields it changed, my share; its dot green.
    await waitFor(() => {
      expect(thread()[0]).toStrictEqual([
        "J'ai restauré la version 1Version 4 · sam. 5 déc. à 10:00 · le titre, le montant, la répartition",
        'Ma part 39,72 € devient 37,72 €',
      ]);
    });
    expect(screen.getByText(spoken('Dîner · 84,01 €'))).toBeDefined();
    expect(document.querySelector(`.${styles.dot ?? ''}`)?.classList.contains(styles.dotAdded ?? '')).toBe(true);
    // Version 1 is now the current one's equal: restoring it again would change nothing.
    expect(screen.queryByRole('button', { name: 'Restaurer la version 1' })).toBeNull();

    await user.click(within(band()).getByRole('button', { name: 'Annuler cette restauration' }));
    await waitFor(() => {
      expect(posted).toHaveLength(2);
    });
    expect(posted[1]).toStrictEqual(restorationSent(third));
    expect(screen.queryByRole('status')).toBeNull();
    await waitFor(() => {
      expect(thread()[0]?.[0]).toBe("J'ai restauré la version 3Version 5 · sam. 5 déc. à 10:00 · le titre, le montant, la répartition");
    });
  });

  it('restores offline, the version waiting in the outbox', async () => {
    const versions = dinner();
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', {
      more: versions,
      down: (_, init) => init?.method === 'POST',
    });
    await user.click(screen.getByRole('button', { name: /^Chloé · le montant, la répartition/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 2' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restaurer' }));
    await screen.findByRole('status');
    expect(bandTitle()).toBe('Version 2 restaurée');
    expect(thread()[0]?.[0]).toBe("J'ai restauré la version 2Version 4 · sam. 5 déc. à 10:00 · le titre · en attente d'envoi");
    expect(posted).toStrictEqual([]);
  });

  it('says in the sheet that the phone could not keep the restoration, « Restaurer » offered again', async () => {
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: dinner() });
    await user.click(screen.getByRole('button', { name: /^Alice a ajouté la dépense/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 1' }));
    refuseOutbox();
    const sheet = screen.getByRole('dialog');
    await user.click(within(sheet).getByRole('button', { name: 'Restaurer' }));
    expect((await within(sheet).findByRole('alert')).textContent).toBe(
      "Ce téléphone n'a pas pu garder la saisie (stockage plein ou refusé) : libère de la place, puis réessaie.",
    );
    expect(within(sheet).getByRole('button', { name: 'Restaurer' }).hasAttribute('disabled')).toBe(false);
    expect(screen.queryByRole('status')).toBeNull();
    expect(posted).toStrictEqual([]);
  });

  it('keeps « Annuler » in the band, with why, when the phone could not keep the undoing', async () => {
    const { user } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: dinner() });
    await user.click(screen.getByRole('button', { name: /^Alice a ajouté la dépense/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 1' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restaurer' }));
    await screen.findByRole('status');
    refuseOutbox();
    await user.click(screen.getByRole('button', { name: 'Annuler cette restauration' }));
    expect((await within(band()).findByRole('alert')).textContent).toContain("Ce téléphone n'a pas pu garder la saisie");
    expect(within(band()).getByRole('button', { name: 'Annuler cette restauration' }).hasAttribute('disabled')).toBe(false);
  });

  it('restores the version shown on its screen, then leads back to the history in its place, with the band', async () => {
    const versions = dinner();
    const [first] = versions;
    const { user, location, posted } = await openAsBruno(nextToken(), `/operations/op-dinner/versions/${first.revisionId}`, { more: versions });
    const steps = location.history.length;
    await user.click(screen.getByRole('button', { name: 'Restaurer cette version' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
    await user.click(within(sheet).getByRole('button', { name: 'Restaurer' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Historique' })).toBeDefined();
    expect(location.history).toHaveLength(steps);
    expect(location.history.at(-1)).toMatch(/\/operations\/op-dinner\/historique$/);
    expect(bandTitle()).toBe('Version 1 restaurée');
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted[0]).toStrictEqual(restorationSent(first));
  });

  it('offers no restoration of the current version, of a deletion, nor of a version equal to the current one', async () => {
    const versions = dinner();
    const [first, , third] = versions;
    // A fourth version back to the first: the first is now the current one's equal.
    const back = change({
      id: 'op-dinner',
      date: '2026-11-21',
      title: 'Dîner',
      author: 'm1',
      emoji: '🍽️',
      entry: dinnerEntry(8_401, [wine]),
      createdSeq: first.createdSeq,
    });
    const { user } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: [...versions, back] });
    for (const name of [/^Alice · le titre, le montant/, /^Alice a ajouté la dépense/, /^Moi · le titre/]) {
      await user.click(screen.getByRole('button', { name }));
    }
    expect(screen.getAllByRole('button', { name: /^Restaurer la version/ }).map((button) => button.getAttribute('aria-label'))).toStrictEqual([
      'Restaurer la version 3',
    ]);
    // Nor « Restaurer cette version » on the screen of the first.
    await user.click(screen.getByRole('link', { name: 'Voir la version 1' }));
    await screen.findByRole('heading', { level: 1, name: 'Version 1 / 4' });
    expect(screen.queryByRole('button', { name: 'Restaurer cette version' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Version suivante' }));
    await screen.findByRole('heading', { level: 1, name: 'Version 2 / 4' });
    expect(screen.getByRole('button', { name: 'Restaurer cette version' })).toBeDefined();
    expect(third.title).toBe('Dîner du samedi');
  });

  it('restores the tags as written, one the group no longer has included, and « Annuler » brings back those of the version before', async () => {
    const [first] = dinner();
    const base = { id: 'op-dinner', date: '2026-11-21', title: 'Dîner', entry: dinnerEntry(8_401, [wine]), createdSeq: first.createdSeq };
    const versions = [
      change({ ...base, author: 'm1', tags: { category: 't-groceries', gone: 't-gone' } }),
      change({ ...base, author: 'm3', tags: { category: 't-restaurant' } }),
    ];
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-dinner/historique', { more: versions, group: testTaggedGroup });
    await user.click(screen.getByRole('button', { name: /^Alice a ajouté la dépense/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 1' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
    // My share stays: the line says that what follows changes.
    expect(figures(sheet)).toStrictEqual([]);
    expect(within(sheet).getByText('Ce qui change :')).toBeDefined();
    // Only the tags the group has: the one of a type deleted since is not said.
    expect(spokenText(within(sheet).getByText('Les étiquettes').parentElement ?? document.body)).toBe('Les étiquettesRestaurant devient Courses');
    await user.click(within(sheet).getByRole('button', { name: 'Restaurer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted[0]).toMatchObject({ restoredFrom: versions[0]?.revisionId });
    expect((posted[0] as { tags?: unknown }).tags).toStrictEqual({ category: 't-groceries', gone: 't-gone' });
    await user.click(within(band()).getByRole('button', { name: 'Annuler cette restauration' }));
    await waitFor(() => {
      expect(posted).toHaveLength(2);
    });
    expect(posted[1]).toMatchObject({ restoredFrom: versions[1]?.revisionId });
    expect((posted[1] as { tags?: unknown }).tags).toStrictEqual({ category: 't-restaurant' });
  });

  it('says of a reimbursement what I received, without my line', async () => {
    const imported = change({ id: 'op-back', date: '2026-11-07', title: 'Rendu', payer: 'm3', lines: [['m2', 500]], kind: 'reimbursement' });
    const raised = change({
      id: 'op-back',
      date: '2026-11-07',
      title: 'Rendu',
      payer: 'm3',
      lines: [['m2', 800]],
      kind: 'reimbursement',
      author: 'm1',
      createdSeq: imported.createdSeq,
    });
    const { user } = await openAsBruno(nextToken(), `/operations/op-back/versions/${imported.revisionId}`, { more: [imported, raised] });
    await user.click(screen.getByRole('button', { name: 'Restaurer cette version' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
    expect(figures(sheet)).toStrictEqual(['Reçu8,00 € devient 5,00 €']);
    expect(within(sheet).getByText('Le montant')).toBeDefined();
    expect(within(sheet).queryAllByRole('list')).toStrictEqual([]);
  });
});

describe('restoring a deleted operation', () => {
  // The pizzas of the mock-ups, Bruno (who I am) in Agathe's place: added by him, modified by Alice (38,50 €, drinks apart for her and Chloé),
  // deleted by `deleter`.
  const pizzaEntry = (total: number) => ({
    version: 2,
    kind: 'expense',
    payer: 'm1',
    total,
    lines: [
      { member: 'm2', amount: 1_200 },
      { member: 'm1', amount: total - 2_700 },
      { member: 'm3', amount: 900 },
    ],
    items: [{ label: 'Boissons', amount: 600, members: ['m1', 'm3'] }],
  });
  const pizzas = ({ modifier = 'm1', deleter = 'm1' }: { modifier?: string; deleter?: string } = {}): [Change, Change, Change] => {
    const base = { id: 'op-pizzas', date: '2026-11-28', title: 'Pizzas' };
    const added = change({ ...base, author: 'm2', recordedAt: '2026-11-28T19:00:00Z', emoji: '🍕', entry: pizzaEntry(3_550) });
    const { createdSeq } = added;
    return [
      added,
      change({ ...base, author: modifier, recordedAt: '2026-11-29T06:15:00Z', emoji: '🍕', entry: pizzaEntry(3_850), createdSeq }),
      change({ ...base, author: deleter, recordedAt: '2026-11-30T03:40:00Z', deleted: true, createdSeq }),
    ];
  };
  /** What deleting the pizzas again sends: a deletion of the same title and day, by who I am, at the time of the phone. */
  const deletionSent = {
    id: 'op-pizzas',
    revisionId: expect.any(String) as unknown,
    title: 'Pizzas',
    date: '2026-11-28',
    author: 'm2',
    recordedAt: '2026-12-05T20:00:00.000Z',
    deleted: true,
  };

  it('asks from the bar of its detail, saying my share alone, as the mock-up', async () => {
    const { user } = await openAsBruno(nextToken(), '/operations/op-pizzas', { more: pizzas() });
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer « Pizzas » ?' });
    // No field changes: the expense comes back as it was.
    expect(within(sheet).queryAllByRole('list')).toStrictEqual([]);
    expect(figures(sheet)).toStrictEqual(['Ma part0,00 € devient 12,00 €']);
    expect(within(sheet).queryByText(/soldes/)).toBeNull();
  });

  it('sends a copy of its last version, stays on its detail back alive with « Dépense restaurée », and « Annuler » deletes it again', async () => {
    const versions = pizzas();
    const [, kept] = versions;
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-pizzas', { more: versions });
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restaurer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted[0]).toStrictEqual(restorationSent(kept));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Dépense' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Modifier' })).toBeDefined();
    expect(bandTitle()).toBe('Dépense restaurée');
    await user.click(within(band()).getByRole('button', { name: 'Annuler cette restauration' }));
    await waitFor(() => {
      expect(posted).toHaveLength(2);
    });
    expect(posted[1]).toStrictEqual(deletionSent);
    expect(await screen.findByRole('heading', { level: 1, name: 'Dépense supprimée' })).toBeDefined();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('restores offline, the expense back alive and waiting in the outbox', async () => {
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-pizzas', {
      more: pizzas(),
      down: (_, init) => init?.method === 'POST',
    });
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restaurer' }));
    await screen.findByRole('status');
    expect(bandTitle()).toBe('Dépense restaurée');
    expect(screen.getByRole('heading', { level: 1, name: 'Dépense' })).toBeDefined();
    expect(screen.getByText("En attente d'envoi")).toBeDefined();
    expect(posted).toStrictEqual([]);
  });

  it('says that an expense I take no part in counts again, nothing of mine to show', async () => {
    const base = { id: 'op-pizzas', date: '2026-11-28', title: 'Pizzas' };
    const added = change({ ...base, author: 'm1', payer: 'm1', lines: [['m3', 3_550]] });
    const { user } = await openAsBruno(nextToken(), '/operations/op-pizzas', {
      more: [added, change({ ...base, author: 'm1', deleted: true, createdSeq: added.createdSeq })],
    });
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer « Pizzas » ?' });
    expect(figures(sheet)).toStrictEqual([]);
    expect(within(sheet).getByText('Elle compte de nouveau dans les soldes.')).toBeDefined();
  });

  it('says that a version before the last of a deleted expense counts again, even one that changes nothing to the last', async () => {
    const base = { id: 'op-pizzas', date: '2026-11-28', author: 'm1', payer: 'm1', lines: [['m3', 3_550]] as const };
    const added = change({ ...base, title: 'Pizzas' });
    const { createdSeq } = added;
    const more = [
      added,
      change({ ...base, title: 'Pizzas du soir', createdSeq }),
      change({ ...base, title: 'Pizzas', createdSeq }),
      change({ ...base, title: 'Pizzas', deleted: true, createdSeq }),
    ];
    const { user } = await openAsBruno(nextToken(), '/operations/op-pizzas/historique', { more });
    const open = async (version: number) => {
      await user.click(screen.getByRole('button', { name: new RegExp(`^Alice.* Version ${String(version)}`) }));
      await user.click(screen.getByRole('button', { name: `Restaurer la version ${String(version)}` }));
      return screen.getByRole('dialog', { name: `Restaurer la version ${String(version)} ?` });
    };
    const unchanged = await open(1);
    expect(within(unchanged).getByText('Elle compte de nouveau dans les soldes.')).toBeDefined();
    await user.click(within(unchanged).getByRole('button', { name: 'Annuler' }));
    const renamed = await open(2);
    expect(within(renamed).getByText('Elle compte de nouveau dans les soldes.')).toBeDefined();
    expect(within(renamed).getByText('Le titre')).toBeDefined();
  });

  it('keeps my line in a field no figure says: an income I received since, whose share alone comes back', async () => {
    const base = {
      id: 'op-back',
      date: '2026-11-28',
      title: 'Rendu',
      author: 'm1',
      kind: 'income' as const,
      lines: [
        ['m2', 500],
        ['m1', 500],
      ] as const,
    };
    const added = change({ ...base, payer: 'm1' });
    const { createdSeq } = added;
    const more = [added, change({ ...base, payer: 'm2', createdSeq }), change({ ...base, payer: 'm2', deleted: true, createdSeq })];
    const { user } = await openAsBruno(nextToken(), '/operations/op-back/historique', { more });
    await user.click(screen.getByRole('button', { name: /^Alice.* Version 1/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 1' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
    expect(figures(sheet)).toStrictEqual(['Ma part0,00 € devient 5,00 €']);
    expect(within(sheet).getAllByRole('listitem').map(spokenText)).toStrictEqual(expect.arrayContaining([expect.stringMatching(/^Moi/)]));
  });

  it('brings back a reimbursement of the import, what I received from 0', async () => {
    const imported = change({ id: 'op-back', date: '2026-11-07', title: 'Rendu', payer: 'm3', lines: [['m2', 500]], kind: 'reimbursement' });
    const deleted = change({ id: 'op-back', date: '2026-11-07', title: 'Rendu', author: 'm1', deleted: true, createdSeq: imported.createdSeq });
    const { user } = await openAsBruno(nextToken(), '/operations/op-back', { more: [imported, deleted] });
    expect(await screen.findByRole('heading', { level: 1, name: 'Remboursement supprimé' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Restaurer' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer « Rendu » ?' });
    expect(figures(sheet)).toStrictEqual(['Reçu0,00 € devient 5,00 €']);
    await user.click(within(sheet).getByRole('button', { name: 'Restaurer' }));
    await screen.findByRole('status');
    expect(bandTitle()).toBe('Remboursement restauré');
  });

  it('keeps the band of a restored expense off the detail of another operation', async () => {
    const token = nextToken();
    const { user, location } = await openAsBruno(token, '/operations/op-pizzas', { more: pizzas() });
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restaurer' }));
    expect(await screen.findByRole('status')).toBeDefined();
    act(() => {
      location.navigate(`/g/${token}/operations/op-shopping`);
    });
    expect(await screen.findByRole('heading', { level: 2, name: 'Courses' })).toBeDefined();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('restores an older version from its history, the fields against the last one before the deletion, and « Annuler » deletes it again', async () => {
    const versions = pizzas();
    const [first] = versions;
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-pizzas/historique', { more: versions });
    await user.click(await screen.findByRole('button', { name: /^J'ai ajouté la dépense/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 1' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
    expect(spokenText(within(sheet).getByText('Le montant').parentElement ?? document.body)).toBe('Le montant38,50 € devient 35,50 €');
    expect(figures(sheet)).toStrictEqual(['Ma part0,00 € devient 12,00 €']);
    await user.click(within(sheet).getByRole('button', { name: 'Restaurer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted[0]).toStrictEqual(restorationSent(first));
    expect(bandTitle()).toBe('Version 1 restaurée');
    await user.click(within(band()).getByRole('button', { name: 'Annuler cette restauration' }));
    await waitFor(() => {
      expect(posted).toHaveLength(2);
    });
    expect(posted[1]).toStrictEqual(deletionSent);
  });

  it('asks « Restaurer « Pizzas » ? » from the history too, for its last version before the deletion', async () => {
    const { user } = await openAsBruno(nextToken(), '/operations/op-pizzas/historique', { more: pizzas() });
    await user.click(await screen.findByRole('button', { name: /^Alice · le montant/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 2' }));
    expect(screen.getByRole('dialog', { name: 'Restaurer « Pizzas » ?' })).toBeDefined();
  });
});

describe('the band after a restoration', () => {
  const id = operationIdSchema.parse('op-dinner');
  /** The history of the dinner as a phone holds it, a band handed by the screen of a version. */
  const show = (versions: Change[], outbox: Operation[], restored: Restored) => {
    const view = {
      me: 'm2',
      members: testGroup.members,
      history: new Map([[id, versions]]),
      historyComplete: true,
      outbox,
      groupEmoji: [],
      photoOf: () => undefined,
    } as unknown as GroupView;
    render(<OperationHistory view={view} id="op-dinner" handoffRef={{ current: restored }} />);
  };
  const restoring = (versions: Change[]): Operation => {
    const [first] = versions;
    if (first === undefined || !('entry' in first)) {
      throw new Error('a version with an entry');
    }
    return { ...first, revisionId: revisionIdSchema.parse('rev-restoring'), author: memberIdSchema.parse('m2'), restoredFrom: first.revisionId };
  };

  it('offers « Annuler » while the restoration is the current version', () => {
    const versions = dinner();
    show(versions, [restoring(versions)], {
      operation: id,
      number: 1,
      revisionId: revisionIdSchema.parse('rev-restoring'),
      previous: versions[2].revisionId,
      undeleted: false,
    });
    expect(bandTitle()).toBe('Version 1 restaurée');
    expect(screen.getByRole('button', { name: 'Annuler cette restauration' })).toBeDefined();
  });

  it('hides « Annuler » once another version follows the restoration, which undoing would undo too', () => {
    const versions = dinner();
    // The restoration reached the server, then another phone's version came after it.
    const sent: Change = { ...change({ id: 'op-dinner', date: '2026-11-21' }), ...restoring(versions) };
    const later = change({ id: 'op-dinner', date: '2026-11-21', title: 'Dîner tardif', author: 'm3', entry: dinnerEntry(8_401, [wine]) });
    show([...versions, sent, later], [], {
      operation: id,
      number: 1,
      revisionId: revisionIdSchema.parse('rev-restoring'),
      previous: versions[2].revisionId,
      undeleted: false,
    });
    expect(bandTitle()).toBe('Version 1 restaurée');
    expect(screen.queryByRole('button', { name: 'Annuler cette restauration' })).toBeNull();
  });

  it('hides « Annuler » once another version comes in before the restoration still waiting, which undoing would undo too', () => {
    const versions = dinner();
    // Another phone's version reached the server while the restoration waited in the outbox: the server ranks it before.
    const meanwhile = change({ id: 'op-dinner', date: '2026-11-21', title: 'Dîner tardif', author: 'm3', entry: dinnerEntry(8_401, [wine]) });
    show([...versions, meanwhile], [restoring(versions)], {
      operation: id,
      number: 1,
      revisionId: revisionIdSchema.parse('rev-restoring'),
      previous: versions[2].revisionId,
      undeleted: false,
    });
    expect(bandTitle()).toBe('Version 1 restaurée');
    expect(screen.queryByRole('button', { name: 'Annuler cette restauration' })).toBeNull();
  });

  it('shows no band handed for another operation', () => {
    const versions = dinner();
    show(versions, [], {
      operation: operationIdSchema.parse('op-other'),
      number: 1,
      revisionId: revisionIdSchema.parse('rev-restoring'),
      previous: versions[2].revisionId,
      undeleted: false,
    });
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('an income to restore, its expense deleted meanwhile by another phone', () => {
  it('closes the sheet, the version restored leaving the income deleted', async () => {
    const { chalet, chaletDeleted, refund } = refundedChalet();
    const raised = refundedChalet({ createdSeq: refund.createdSeq, payer: 'm3' }).refund;
    const screenOf = (expense: Change[]) => {
      const view = {
        me: 'm2',
        members: testGroup.members,
        history: new Map([
          [refund.id, [refund, raised]],
          [chalet.id, expense],
        ]),
        historyComplete: true,
        operations: [],
        alive: [],
        waiting: [],
        outbox: [],
        groupEmoji: [],
        photoOf: () => undefined,
      } as unknown as GroupView;
      return <OperationHistory view={view} id={refund.id} handoffRef={{ current: undefined }} />;
    };
    const { rerender } = render(screenOf([chalet]));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Version 1/ }));
    await user.click(screen.getByRole('button', { name: /^Restaurer/ }));
    expect(screen.getByRole('dialog', { name: 'Restaurer la version 1 ?' })).toBeDefined();
    rerender(screenOf([chalet, chaletDeleted]));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
