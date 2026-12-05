import { groupResponseSchema } from '@la-pince/core';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, testGroup } from '../testing/group.ts';
import { spoken, spokenText } from '../testing/text.ts';
import glyph from './EmojiGlyph.module.css';

const token = 'demo-token-of-the-operation-detail-tests';

/** What stands before the title of the detail: an emoji's characters or an image's address, and whether greyed as the default. */
const emojiBeforeTitle = (title: string) => {
  // The title sits in a row with the amount, under the block of the heading, after the tile.
  const cell = screen.getByRole('heading', { level: 2, name: title }).parentElement?.parentElement?.previousElementSibling;
  const shown = [...(cell?.querySelectorAll(`.${glyph.glyph ?? ''}, img`) ?? [])].map((element) =>
    element instanceof HTMLImageElement ? element.getAttribute('src') : element.textContent,
  );
  return { shown, faded: cell?.querySelector(`.${glyph.faded ?? ''}`) !== null };
};

describe('emoji of an operation opened', () => {
  const more = [
    change({ id: 'op-pizza', date: '2026-11-06', title: 'Pizzas', payer: 'm2', emoji: '🍕' }),
    change({ id: 'op-back', date: '2026-11-07', title: 'Rendu', payer: 'm2', lines: [['m1', 500]], kind: 'reimbursement' }),
  ];

  it('shows its emoji before its title, 🤝 for a reimbursement, the icon of the group greyed without one', async () => {
    const group = groupResponseSchema.parse({ ...testGroup, icon: '🏡' });
    await openAsBruno(token, '/operations/op-pizza', { more, group });
    expect(emojiBeforeTitle('Pizzas')).toStrictEqual({ shown: ['🍕'], faded: false });
    cleanup();
    await openAsBruno(token, '/operations/op-back', { more, group });
    expect(emojiBeforeTitle('Rendu')).toStrictEqual({ shown: ['🤝'], faded: false });
    cleanup();
    await openAsBruno(token, '/operations/op-shopping', { more, group });
    expect(emojiBeforeTitle('Courses')).toStrictEqual({ shown: ['🏡'], faded: true });
  });

  it('shows the mascot greyed in a group without an icon', async () => {
    await openAsBruno(token, '/operations/op-shopping');
    expect(emojiBeforeTitle('Courses')).toStrictEqual({ shown: ['/logo.svg'], faded: true });
  });
});

describe('who added or last modified an operation opened', () => {
  // Tests run at UTC-10, on the 5th of December 2026.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T20:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const added = change({ id: 'op-pizza', date: '2026-11-21', title: 'Pizzas', payer: 'm1', author: 'm1', recordedAt: '2026-11-22T07:12:00Z' });
  // Found once the read is over: the copy kept by an earlier test of the same link shows first.
  const revisionLine = async () => spokenText(await screen.findByText(spoken(/^(Ajouté|Modifié)/)));

  it('names the author of the only revision, with when the phone recorded it', async () => {
    await openAsBruno(token, '/operations/op-pizza', { more: [added] });
    expect(await revisionLine()).toBe('Ajoutée par Alice · sam. 21 nov. à 21:12');
  });

  it('names the author of the last revision once modified, “moi” for who I am, and no day without time', async () => {
    const mine = change({ id: 'op-pizza', date: '2026-11-21', title: 'Pizzas', payer: 'm1', author: 'm2', createdSeq: added.createdSeq });
    await openAsBruno(token, '/operations/op-pizza', { more: [added, mine] });
    expect(await revisionLine()).toBe('Modifiée par moi');
  });

  it('says Tricount for a revision without author, its mascot in place of the clock', async () => {
    const imported = change({ id: 'op-import', date: '2026-11-21', title: 'Import', payer: 'm1' });
    const reimported = change({ id: 'op-reimport', date: '2026-11-21', title: 'Import', payer: 'm1' });
    const emoji = change({ id: 'op-reimport', date: '2026-11-21', title: 'Import', payer: 'm1', createdSeq: reimported.createdSeq });
    const timed = change({ id: 'op-timed', date: '2026-11-21', title: 'Daté', payer: 'm1', recordedAt: '2026-11-22T09:12:00Z' });
    await openAsBruno(token, '/operations/op-import', { more: [imported] });
    expect(await revisionLine()).toBe('Ajoutée dans Tricount');
    expect(screen.getByText(spoken('Ajoutée dans Tricount')).parentElement?.querySelector('img')?.getAttribute('src')).toBe('/icon.svg');
    cleanup();
    await openAsBruno(token, '/operations/op-reimport', { more: [reimported, emoji] });
    expect(await revisionLine()).toBe('Modifiée dans Tricount');
    cleanup();
    await openAsBruno(token, '/operations/op-timed', { more: [timed] });
    expect(await revisionLine()).toBe('Ajoutée dans Tricount · sam. 21 nov. à 23:12');
  });

  it('agrees with a reimbursement, which keeps its sentence and has no line of payers', async () => {
    const back = change({
      id: 'op-back',
      date: '2026-11-07',
      title: 'Rendu',
      payer: 'm3',
      lines: [['m1', 500]],
      kind: 'reimbursement',
      author: 'm3',
    });
    await openAsBruno(token, '/operations/op-back', { more: [back] });
    expect(screen.getByRole('heading', { level: 1, name: 'Remboursement' })).toBeDefined();
    expect(screen.getByText('Chloé a remboursé Alice')).toBeDefined();
    expect(screen.queryByText(spoken(/^Payé par/))).toBeNull();
    expect(await revisionLine()).toBe('Ajouté par Chloé');
    expect(screen.getByRole('button', { name: 'Supprimer le remboursement' })).toBeDefined();
  });
});

describe('top of an operation opened', () => {
  it('has a bar back to the list with the way to edit, then the emoji, title, day and amount, then who paid alone in one line', async () => {
    const { user, location } = await openAsBruno(token, '/operations/op-shopping');
    expect(screen.getByRole('heading', { level: 1, name: 'Dépense' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Modifier' }).getAttribute('href')).toBe(`/g/${token}/operations/op-shopping/modifier`);
    expect(screen.getByText('jeu. 5 novembre 2026')).toBeDefined();
    expect(spokenText(screen.getByText(spoken(/^Payé par/)).parentElement ?? document.body)).toBe('Payé par Alice45,00 €');
    expect(screen.queryByRole('region', { name: 'Paiements' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(location.history.at(-1)).toBe(`/g/${token}/`);
  });

  it('says “moi” when I paid alone', async () => {
    const mine = change({ id: 'op-mine', date: '2026-11-06', title: 'Pain', payer: 'm2' });
    await openAsBruno(token, '/operations/op-mine', { more: [mine] });
    expect(screen.getByText(spoken('Payé par moi'))).toBeDefined();
  });

  it('says so for an operation it does not know, with the way back', async () => {
    await openAsBruno(token, '/operations/op-nowhere');
    expect(screen.getByText("Cette dépense n'existe pas, ou elle a été supprimée.")).toBeDefined();
    expect(screen.getByRole('link', { name: 'Retour aux dépenses' })).toBeDefined();
    expect(screen.queryByRole('link', { name: 'Modifier' })).toBeNull();
  });
});
