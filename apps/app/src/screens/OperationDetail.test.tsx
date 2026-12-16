import { groupResponseSchema } from '@la-pince/core';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, refundedChalet, testGroup, testTaggedGroup } from '../testing/group.ts';
import { spoken, spokenText } from '../testing/text.ts';
import glyph from './EmojiGlyph.module.css';
import operations from './Operations.module.css';

const token = 'demo-token-of-the-operation-detail-tests';
// A link of its own for each income opened: the copy an earlier test kept would show first.
let tests = 0;
const nextToken = () => `demo-token-of-the-income-detail-${String((tests += 1))}`.padEnd(40, '0');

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
    expect(await screen.findByText("Cette dépense n'existe pas.")).toBeDefined();
    expect(screen.getByRole('link', { name: 'Retour aux dépenses' })).toBeDefined();
    expect(screen.queryByRole('link', { name: 'Modifier' })).toBeNull();
  });
});

describe('split of an operation opened', () => {
  /** What the split says above its lines, then each line as spoken: name, part apart, shares or amount typed, total. */
  const splitOf = async (entry: object, id = 'op-split') => {
    await openAsBruno(token, `/operations/${id}`, { more: [change({ id, date: '2026-11-06', title: 'Repas', entry })] });
    const lines = await screen.findByRole('list', { name: 'Part de chacun' });
    const heading = lines.previousElementSibling?.firstElementChild;
    return { heading: heading?.textContent, lines: [...lines.children].map(spokenText) };
  };

  it('says equal shares and the amount of each, the leftover cent as two amounts, who I am first', async () => {
    const equal = await splitOf({
      version: 1,
      kind: 'expense',
      payer: 'm1',
      total: 4_500,
      lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weight: 1 })),
    });
    expect(equal.heading).toBe('À parts égales · 15,00 € chacun');
    expect(equal.lines).toStrictEqual(['Moi15,00 €', 'Alice15,00 €', 'Chloé15,00 €']);
    cleanup();
    const odd = await splitOf(
      {
        version: 1,
        kind: 'expense',
        payer: 'm1',
        total: 4_501,
        lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weight: 1 })),
      },
      'op-odd',
    );
    expect(odd.heading).toBe('À parts égales · 15,00 € ou 15,01 € chacun');
  });

  it('says what amounts typed for some leave to the others, the amount typed grey before the total', async () => {
    const split = await splitOf({
      version: 1,
      kind: 'expense',
      payer: 'm1',
      total: 4_500,
      lines: [
        { member: 'm2', amount: 2_000 },
        { member: 'm1', weight: 1 },
        { member: 'm3', weight: 1 },
      ],
    });
    expect(split.heading).toBe('Reste 25,00 € à 2');
    expect(split.lines).toStrictEqual(['Moi20,00 €20,00 €', 'Alice12,50 €', 'Chloé12,50 €']);
  });

  it('says amounts typed beside a separate amount by their sum, and names the one member of a separate amount', async () => {
    const split = await splitOf({
      version: 2,
      kind: 'expense',
      payer: 'm2',
      total: 3_850,
      lines: [
        { member: 'm2', amount: 1_200 },
        { member: 'm1', amount: 1_150 },
        { member: 'm3', amount: 900 },
      ],
      items: [{ label: 'Boissons', amount: 600, members: ['m3'] }],
    });
    expect(split.heading).toBe('En montants · 32,50 €');
    expect(spokenText(screen.getByRole('list', { name: 'Montants à part' }))).toBe('Boissonspour Chloé6,00 €');
    expect(split.lines).toStrictEqual(['Moi12,00 €12,00 €', 'Alice11,50 €11,50 €', 'Chloédont 6,00 € à part9,00 €15,00 €']);
  });

  // 30,00 € for the three paid by Alice, a promo code of 15,00 € for Chloé alone: 15,00 € paid, Chloé's share -5,00 € (decision 14).
  const discounted = (members: readonly string[]) => ({
    version: 2,
    kind: 'expense',
    payer: 'm1',
    total: 3_000,
    lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weightHundredths: 100 })),
    items: [{ label: 'Code promo', amount: -1_500, members }],
  });

  it('says the amount entered and what was paid, a discount without a minus, and what the expense owes a member whose share it outweighs', async () => {
    const split = await splitOf(discounted(['m3']));
    expect(spokenText(screen.getByRole('heading', { level: 2, name: 'Repas' }).closest('header') ?? document.body)).toBe(
      'RepasMontant 30,00 €ven. 6 novembre 202615,00 € payés',
    );
    expect(split.heading).toBe('Reste 30,00 € à 3 · 10,00 € chacun');
    expect(spokenText(screen.getByRole('list', { name: 'Montants à part' }))).toBe('Code promo remisepour Chloé15,00 €');
    expect(split.lines).toStrictEqual(['Moi10,00 €', 'Alice10,00 €', 'Chloéon lui doit 5,00 €−5,00 €']);
  });

  it('says each one’s part of a discount for everyone', async () => {
    const split = await splitOf(discounted(['m1', 'm2', 'm3']), 'op-all');
    expect(spokenText(screen.getByRole('list', { name: 'Montants à part' }))).toBe(
      'Code promo remisepour Alice, Chloé et moi 5,00 € de moins chacun15,00 €',
    );
    expect(split.lines).toStrictEqual(['Moidont 5,00 € de remise5,00 €', 'Alicedont 5,00 € de remise5,00 €', 'Chloédont 5,00 € de remise5,00 €']);
  });

  it('shows the description of a separate amount in full under its label, « Sans nom » staying without a label', async () => {
    const description = 'Cheddar, Bacon, Oignons frits, Sauce barbecue, Frites maison ×2, Salade sans tomate, Pain brioché, Cuisson à point';
    await splitOf({
      version: 2,
      kind: 'expense',
      payer: 'm2',
      total: 3_000,
      lines: [],
      items: [
        { label: 'Burger', description, amount: 2_000, members: ['m3'] },
        { description: 'Pression', amount: 1_000, members: ['m1'] },
      ],
    });
    expect([...screen.getByRole('list', { name: 'Montants à part' }).children].map(spokenText)).toStrictEqual([
      `Burger${description}pour Chloé20,00\u00a0€`,
      'Sans nomPressionpour Alice10,00 €',
    ]);
  });

  it('names the one member an expense is for', async () => {
    const split = await splitOf({ version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm2', amount: 2_000 }] });
    expect(split.heading).toBe('Pour moi');
    expect(split.lines).toStrictEqual(['Moi20,00 €']);
  });

  it('counts shares as one part under two, as parts from two', async () => {
    const split = await splitOf({
      version: 1,
      kind: 'expense',
      payer: 'm1',
      total: 3_000,
      lines: [
        { member: 'm1', weight: 2 },
        { member: 'm2', weight: 1 },
      ],
    });
    expect(split.heading).toBe('3 parts · 10,00 € la part');
    expect(split.lines).toStrictEqual(['Moi1 part10,00 €', 'Alice2 parts20,00 €']);
  });
});

describe('a deleted operation opened', () => {
  // Tests run at UTC-10, on the 5th of December 2026.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T20:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // The pizzas of the mock-ups, Bruno (who I am) in Agathe's place: added by him, modified by Alice (38,50 €, drinks apart for her and Chloé),
  // deleted by Alice.
  const pizzas = () => {
    const entry = (total: number) => ({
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
    const base = { id: 'op-pizzas', date: '2026-11-28', title: 'Pizzas' };
    const added = change({ ...base, author: 'm2', recordedAt: '2026-11-28T19:00:00Z', entry: entry(3_550) });
    const { createdSeq } = added;
    return [
      added,
      change({ ...base, author: 'm1', recordedAt: '2026-11-29T06:15:00Z', entry: entry(3_850), createdSeq }),
      change({ ...base, author: 'm1', recordedAt: '2026-11-30T03:40:00Z', deleted: true, createdSeq }),
    ];
  };

  it('shows its last version struck, who deleted it and when, « Restaurer » in place of « Modifier », as the mock-up', async () => {
    const { user, location } = await openAsBruno(token, '/operations/op-pizzas', { more: pizzas() });
    expect(await screen.findByRole('heading', { level: 1, name: 'Dépense supprimée' })).toBeDefined();
    const restore = screen.getByRole('button', { name: 'Restaurer' });
    expect(restore.getAttribute('aria-haspopup')).toBe('dialog');
    expect(screen.queryByRole('link', { name: 'Modifier' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Supprimer/ })).toBeNull();
    const title = screen.getByRole('heading', { level: 2, name: 'Pizzas' });
    expect(title.firstElementChild?.tagName).toBe('S');
    expect(screen.getByText(spoken('Montant 38,50 €')).lastElementChild?.tagName).toBe('S');
    expect(title.closest('header')?.classList.contains(operations.deletedHeader ?? '')).toBe(true);
    // Who paid and the split of the version deleted; no line of who added or modified it.
    expect(spokenText(screen.getByText(spoken(/^Payé par/)).parentElement ?? document.body)).toBe('Payé par Alice38,50 €');
    expect([...screen.getByRole('list', { name: 'Part de chacun' }).children].map(spokenText)).toStrictEqual([
      'Moi12,00 €12,00 €',
      'Alicedont 3,00 € à part11,50 €14,50 €',
      'Chloédont 3,00 € à part9,00 €12,00 €',
    ]);
    expect(screen.queryByText(spoken(/^(Ajoutée|Modifiée) par/))).toBeNull();
    const deletion = screen.getByRole('link', { name: /^Supprimée par/ });
    expect(spokenText(deletion)).toBe('Supprimée par Alice · dim. 29 nov. à 17:40Historique');
    await user.click(deletion);
    expect(location.history.at(-1)).toBe(`/g/${token}/operations/op-pizzas/historique`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Historique' })).toBeDefined();
  });

  it('agrees with a reimbursement deleted in Tricount', async () => {
    const imported = change({ id: 'op-gone', date: '2026-11-07', title: 'Rendu', payer: 'm3', lines: [['m1', 500]], kind: 'reimbursement' });
    const deleted = change({ id: 'op-gone', date: '2026-11-07', title: 'Rendu', deleted: true, createdSeq: imported.createdSeq });
    await openAsBruno(token, '/operations/op-gone', { more: [imported, deleted] });
    expect(await screen.findByRole('heading', { level: 1, name: 'Remboursement supprimé' })).toBeDefined();
    expect(spokenText(screen.getByRole('link', { name: /^Supprimé dans Tricount/ }))).toBe('Supprimé dans TricountHistorique');
    expect(screen.getByText('Chloé a remboursé Alice')).toBeDefined();
  });
});

describe('an income opened', () => {
  const article = () => screen.getByRole('article');
  const refundLink = () => within(article()).getByRole('link', { name: /^Pour / });

  it('says who received it and leads to its expense, without « Modifier », the address of its form giving no form', async () => {
    const { chalet, refund } = refundedChalet();
    const { user, location } = await openAsBruno(nextToken(), '/operations/op-refund', { more: [chalet, refund] });
    expect(screen.getByRole('heading', { level: 1, name: 'Revenu' })).toBeDefined();
    expect(screen.queryByRole('link', { name: 'Modifier' })).toBeNull();
    expect(within(article()).getByText(spoken('Reçu par Alice'))).toBeDefined();
    expect(within(article()).getByText('Ajouté par', { exact: false })).toBeDefined();
    expect(within(article()).getByRole('button', { name: 'Supprimer le revenu' })).toBeDefined();
    expect(spokenText(refundLink()).replace(/\s/g, ' ')).toBe('Pour « Chalet », 90,00 €');
    await user.click(refundLink());
    expect(await screen.findByRole('heading', { level: 1, name: 'Dépense' })).toBeDefined();
    expect(location.history.at(-1)).toMatch(/\/operations\/op-chalet$/);
  });

  it('has no form at the address that modifies it', async () => {
    const { chalet, refund } = refundedChalet();
    await openAsBruno(nextToken(), '/operations/op-refund/modifier', { more: [chalet, refund] });
    expect(screen.getByRole('heading', { level: 1, name: 'Revenu' })).toBeDefined();
    expect(screen.getByText('Un revenu ne se modifie pas dans cette version, seulement se supprime.')).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  });

  it('says an expense the phone does not know, without a link, and nothing without one', async () => {
    await openAsBruno(nextToken(), '/operations/op-refund', { more: [refundedChalet().refund] });
    expect(within(article()).getByText('Pour une dépense introuvable').closest('a')).toBeNull();
    cleanup();
    const alone = change({ id: 'op-sale', date: '2026-12-02', title: 'Vente', kind: 'income', payer: 'm2', lines: [['m1', 1_000]] });
    await openAsBruno(nextToken(), '/operations/op-sale', { more: [alone] });
    expect(within(article()).getByText(spoken('Reçu par moi'))).toBeDefined();
    expect(within(article()).queryByText(/^Pour (une|«)/)).toBeNull();
  });

  it('says what each received when several did, and what a member owes whose share is below zero', async () => {
    const entry = {
      version: 2,
      kind: 'income',
      payer: 'm1',
      coPayers: [{ member: 'm2', amount: 500 }],
      total: 2_000,
      lines: ['m1', 'm3'].map((member) => ({ member, weightHundredths: 100 })),
      items: [{ amount: -600, members: ['m2'] }],
    };
    await openAsBruno(nextToken(), '/operations/op-back', { more: [change({ id: 'op-back', date: '2026-12-02', title: 'Rendu', entry })] });
    expect(screen.getByRole('heading', { level: 2, name: 'Rendu' }).nextElementSibling?.textContent).toMatch(/14,00\s€$/);
    const received = within(article()).getByRole('region', { name: 'Argent reçu' });
    expect(within(received).getAllByRole('listitem').map(spokenText)).toStrictEqual(['Alice9,00\u00a0€', 'Moi5,00\u00a0€']);
    // The 5,00 € I received, and the 6,00 € my share is below zero.
    expect(within(article()).getByText(/^je dois 11,00\s€$/)).toBeDefined();
  });

  it('is deleted by its button, then restored, as any operation', async () => {
    const { chalet, refund } = refundedChalet();
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-refund', { more: [chalet, refund] });
    await user.click(screen.getByRole('button', { name: 'Supprimer le revenu' }));
    const sheet = screen.getByRole('dialog', { name: 'Supprimer « Geste commercial » ?' });
    expect(within(sheet).getByText('Il disparaît de la liste et des soldes de tous.')).toBeDefined();
    await user.click(within(sheet).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => {
      expect(posted).toMatchObject([{ id: 'op-refund', deleted: true, author: 'm2' }]);
    });
  });

  it('deleted with its expense, says so and leads to it, with its history and without « Restaurer »', async () => {
    const { chalet, chaletDeleted, refund } = refundedChalet();
    const { user, location } = await openAsBruno(nextToken(), '/operations/op-refund', { more: [chalet, refund, chaletDeleted] });
    expect(await screen.findByRole('heading', { level: 1, name: 'Revenu supprimé' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Restaurer' })).toBeNull();
    expect(within(article()).queryByText(/^Pour (une|«)/)).toBeNull();
    expect(
      within(article())
        .getByRole('link', { name: /Historique$/ })
        .getAttribute('href'),
    ).toMatch(/op-refund\/historique$/);
    await user.click(within(article()).getByRole('link', { name: 'Supprimé avec « Chalet »' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dépense supprimée' })).toBeDefined();
    expect(location.history.at(-1)).toMatch(/\/operations\/op-chalet$/);
    // The expense back brings it back.
    await user.click(screen.getByRole('button', { name: 'Restaurer' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Restaurer « Chalet » ?' })).getByRole('button', { name: 'Restaurer' }));
    expect(await screen.findByText('Dépense restaurée')).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(await screen.findByRole('link', { name: /^Geste commercial/ })).toBeDefined();
  });

  it('deleted itself, keeps its own deletion and leads to its deleted expense, « Restaurer » only once that expense is back', async () => {
    const { chalet, chaletDeleted, refund, refundDeleted } = refundedChalet();
    const gone = [chalet, refund, refundDeleted, chaletDeleted];
    await openAsBruno(nextToken(), '/operations/op-refund', { more: gone });
    expect(await screen.findByRole('link', { name: /^Supprimé par Chloé/ })).toBeDefined();
    expect(spokenText(refundLink())).toBe('Pour « Chalet », dépense supprimée');
    expect(screen.queryByRole('button', { name: 'Restaurer' })).toBeNull();
    cleanup();
    const { user } = await openAsBruno(nextToken(), '/operations/op-refund', { more: [chalet, refund, refundDeleted] });
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    const sheet = screen.getByRole('dialog', { name: 'Restaurer « Geste commercial » ?' });
    expect(within(sheet).getByText(/^Le revenu revient tel que Chloé l'avait laissé avant de le supprimer/)).toBeDefined();
    expect(within(sheet).getByText(/^Tout le groupe verra le revenu revenir/)).toBeDefined();
    await user.click(within(sheet).getByRole('button', { name: 'Restaurer' }));
    expect(await screen.findByText('Revenu restauré')).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'Revenu' })).toBeDefined();
  });
});

describe('tags of an operation opened', () => {
  const base = { id: 'op-pizza', date: '2026-11-21', title: 'Pizzas', payer: 'm1', author: 'm1' };
  /** The tags under the day, as they read, or none without their list. */
  const tagsShown = () => {
    const list = screen.queryByRole('list', { name: 'Étiquettes' });
    return list === null ? null : [...list.children].map(spokenText);
  };

  it('shows them under the day in the order of the types, an archived one as the others, none the group no longer has, nothing to touch', async () => {
    const tagged = change({ ...base, tags: { place: 't-mountain', category: 't-cinema', gone: 't-gone' } });
    await openAsBruno(token, '/operations/op-pizza', { more: [tagged], group: testTaggedGroup });
    await screen.findByRole('heading', { level: 2, name: 'Pizzas' });
    expect(tagsShown()).toStrictEqual(['Cinéma', 'Montagne']);
    expect(screen.getByRole('list', { name: 'Étiquettes' }).querySelector('button, a')).toBeNull();
  });

  it('shows no list without a tag the group has, nor on a reimbursement', async () => {
    const more = [
      change({ ...base, tags: { gone: 't-gone' } }),
      // Tags sent on a reimbursement, which the app drops as it reads them.
      change({
        id: 'op-back',
        date: '2026-11-07',
        title: 'Rendu',
        payer: 'm2',
        lines: [['m1', 500]],
        kind: 'reimbursement',
        tags: { category: 't-groceries' },
      }),
    ];
    await openAsBruno(token, '/operations/op-pizza', { more, group: testTaggedGroup });
    await screen.findByRole('heading', { level: 2, name: 'Pizzas' });
    expect(tagsShown()).toBeNull();
    cleanup();
    await openAsBruno(token, '/operations/op-back', { more, group: testTaggedGroup });
    await screen.findByRole('heading', { level: 2, name: 'Rendu' });
    expect(tagsShown()).toBeNull();
  });

  it('shows those of a deleted expense, and those of each version on its screen', async () => {
    const first = change({ ...base, tags: { category: 't-groceries' } });
    const second = change({ ...base, tags: { category: 't-restaurant', place: 't-mountain' }, createdSeq: first.createdSeq });
    const deleted = change({ ...base, deleted: true, createdSeq: first.createdSeq });
    await openAsBruno(token, '/operations/op-pizza', { more: [first, second, deleted], group: testTaggedGroup });
    await screen.findByRole('heading', { level: 1, name: 'Dépense supprimée' });
    expect(tagsShown()).toStrictEqual(['Restaurant', 'Montagne']);
    cleanup();
    await openAsBruno(token, `/operations/op-pizza/versions/${first.revisionId}`, { more: [first, second, deleted], group: testTaggedGroup });
    await screen.findByRole('heading', { level: 1, name: 'Version 1 / 3' });
    expect(tagsShown()).toStrictEqual(['Courses']);
  });
});
