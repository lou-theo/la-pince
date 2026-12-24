import type { Change } from '@la-pince/core';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';

// Tests run at UTC-10, on the 10th of December 2026.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T20:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

// A link of its own for each opening: the copy an earlier one kept would show first.
let tests = 0;
const open = (path: string, more: Change[], options: Omit<NonNullable<Parameters<typeof openAsBruno>[2]>, 'more'> = {}) =>
  openAsBruno(`demo-token-of-the-expense-to-complete-${String((tests += 1))}`.padEnd(40, '0'), path, { ...options, more });

/** A bar of 60,00 € Alice paid for her and me, its `lines` the amounts fixed, `entry` and `fields` over it. */
let bars = 0;
const bar = (lines: Record<string, number> = {}, entry: object = {}, fields: Partial<Parameters<typeof change>[0]> = {}) => {
  bars += 1;
  return change({
    id: 'op-bar',
    date: '2026-12-08',
    title: 'Bar',
    author: 'm1',
    recordedAt: `2026-12-08T20:00:${String(bars % 60).padStart(2, '0')}Z`,
    entry: {
      version: 3,
      kind: 'expense',
      payer: 'm1',
      total: 6_000,
      participants: ['m1', 'm2'],
      lines: Object.entries(lines).map(([member, amount]) => ({ member, amount })),
      ...entry,
    },
    ...fields,
  });
};
const complete = () => bar({ m1: 1_000, m2: 5_000 });
const gone = () => change({ id: 'op-bar', date: '2026-12-08', title: 'Bar', author: 'm1', deleted: true });
/** The changes as the versions of their operations, each created by its first. */
const versions = (...changes: Change[]): Change[] => {
  const created = new Map<string, number>();
  return changes.map((one) => {
    const createdSeq = created.get(one.id) ?? one.seq;
    created.set(one.id, createdSeq);
    return { ...one, createdSeq };
  });
};
/** 20,00 € given back on the bar, received by Alice for her and me. */
const refund = () =>
  change({
    id: 'op-refund',
    date: '2026-12-09',
    title: 'Geste',
    kind: 'income',
    refundOf: 'op-bar',
    payer: 'm1',
    lines: [
      ['m1', 1_000],
      ['m2', 1_000],
    ],
  });

const plain = (element: Element) => spokenText(element).replace(/\s+/g, ' ');
const line = (name: RegExp) => plain(screen.getByRole('link', { name }));
const page = () => plain(document.body);

describe('an expense to complete in the list', () => {
  it.each([
    ['I miss something', { m1: 1_000 }, {}, 'Je doiscompléter'],
    ['something is left though nobody is missing', { m1: 1_000, m2: 1_000 }, {}, 'Je doiscompléter'],
    ['the others miss something', { m2: 1_000 }, {}, 'En attente des autres'],
    ['I paid without taking part in it', { m1: 1_000 }, { payer: 'm2', participants: ['m1', 'm3'] }, 'En attente des autres'],
    ['it leaves me out', { m1: 1_000 }, { participants: ['m1', 'm3'] }, 'Pas concerné à compléter'],
  ])('says on its line what it expects when %s, after what was paid', async (_, lines, entry, words) => {
    await open('/', [bar(lines, entry)]);
    expect(line(/^Bar/)).toMatch(new RegExp(`60,00 €${words}$`));
  });

  it('has a « ? » on its emoji, the income given back on it none, saying what it waits for, nor once deleted', async () => {
    await open('/', [bar({ m1: 1_000 }), refund()]);
    expect(
      within(screen.getByRole('link', { name: /^Bar/ }))
        .getByText('?')
        .getAttribute('aria-hidden'),
    ).toBe('true');
    expect(within(screen.getByRole('link', { name: /^Geste/ })).queryByText('?')).toBeNull();
    expect(line(/^Geste/)).toMatch(/20,00 €En attente de « Bar »$/);
    cleanup();
    const { user } = await open('/', versions(bar({ m1: 1_000 }), gone()));
    await user.click(screen.getByRole('button', { name: /^Filtres/ }));
    await user.click(screen.getByRole('button', { name: 'Seules' }));
    expect(line(/^Bar/)).toMatch(/Supprimée$/);
    expect(within(screen.getByRole('link', { name: /^Bar/ })).queryByText('?')).toBeNull();
  });

  const figures = () => [...screen.getByRole('group', { name: 'Chiffres de la liste' }).querySelectorAll('span')].map(plain);
  const search = async (user: Awaited<ReturnType<typeof open>>['user'], title: string) => {
    await user.click(screen.getByRole('button', { name: /^Filtres/ }));
    await user.type(screen.getByRole('searchbox'), title);
  };

  it('is said after the expenses the heading counts, whose figures stay as without it', async () => {
    const { user } = await open('/', []);
    await user.click(screen.getByRole('button', { name: /Me concerne/ }));
    const [label, share, count = '', total] = figures();
    cleanup();
    const { user: later } = await open('/', [bar({ m1: 1_000 })]);
    await later.click(screen.getByRole('button', { name: /Me concerne/ }));
    expect(figures()).toStrictEqual([label, share, `${count}, et 1 à compléter`, total]);
  });

  it('has a heading of its own over expenses to complete alone, with how many expect me', async () => {
    const others = bar({}, { participants: ['m1', 'm3'], total: 1_005 }, { id: 'op-other', title: 'Bar sans moi' });
    const { user } = await open('/', [bar({ m1: 1_000 }), others, refund()]);
    await search(user, 'bar');
    expect(figures()).toStrictEqual(['Pas encore dans les soldes', '70,05 €', '2 dépenses', 'je dois en compléter 1']);
    await user.type(screen.getByRole('searchbox'), ' sans');
    expect(figures()).toStrictEqual(['Pas encore dans les soldes', '10,05 €', '1 dépense']);
    cleanup();
    const { user: alone } = await open('/', [bar({ m1: 1_000 })]);
    await search(alone, 'bar');
    expect(figures()).toStrictEqual(['Pas encore dans les soldes', '60,00 €', '1 dépense', 'je dois la compléter']);
  });

  it('is said once, on a line of its own, after the reimbursements and the incomes', async () => {
    const back = change({ id: 'op-back', date: '2026-12-09', title: 'Bar rendu', kind: 'reimbursement', payer: 'm1', lines: [['m2', 500]] });
    const gift = change({ id: 'op-gift', date: '2026-12-09', title: 'Bar offert', kind: 'income', payer: 'm1', lines: [['m2', 700]] });
    const { user } = await open('/', [bar({ m1: 1_000 }), back]);
    await search(user, 'bar');
    expect(figures()).toStrictEqual(['Remboursements', '5,00 €', '1 remboursement', 'et 1 dépense à compléter']);
    cleanup();
    const second = bar({ m1: 1_000 }, {}, { id: 'op-second' });
    const { user: both } = await open('/', [bar({ m1: 1_000 }), second, back, gift]);
    await search(both, 'bar');
    expect(figures()).toStrictEqual(['Remboursements', '5,00 €', '1 remboursement', 'Revenus', '7,00 €', '1 revenu', 'et 2 dépenses à compléter']);
  });

  it('is kept by « Me concerne », its result counted as a line', async () => {
    const { user } = await open('/', [bar({ m1: 1_000 }), bar({}, { participants: ['m1', 'm3'] }, { id: 'op-other', title: 'Sans moi' })]);
    await user.click(screen.getByRole('button', { name: /Me concerne/ }));
    expect(screen.getByRole('link', { name: /^Bar/ })).toBeDefined();
    expect(screen.queryByRole('link', { name: /^Sans moi/ })).toBeNull();
  });

  it('counts among the results of the list, not among those of the statistics', async () => {
    for (const [path, results] of [
      ['/', 'Voir 2 dépenses'],
      ['/statistiques', 'Voir 1 dépense'],
    ] as const) {
      const { user } = await open(path, [bar({ m1: 1_000 })]);
      await user.click(await screen.findByRole('button', { name: /^Filtres/ }));
      expect(screen.getByRole('button', { name: results })).toBeDefined();
      cleanup();
    }
  });

  it.each([
    ['/', false],
    ['/statistiques', true],
  ])('gives its month to the calendar of the list, not to that of the statistics: %s', async (path, oldest) => {
    // A month before the only expense that counts.
    const { user } = await open(path, [bar({}, {}, { date: '2026-10-08' })]);
    await user.click(await screen.findByRole('button', { name: /^Filtres/ }));
    await user.click(screen.getByRole('button', { name: 'Dates' }));
    const previous = within(screen.getByRole('dialog', { name: 'Choisir les dates' })).getByRole('button', { name: 'Mois précédent' });
    await user.click(previous);
    expect(screen.getByRole('heading', { name: 'Novembre 2026' })).toBeDefined();
    expect(previous).toHaveProperty('disabled', oldest);
  });

  it.each(['/soldes', '/statistiques'])('changes nothing of %s, with its income', async (path) => {
    await open(path, []);
    const without = page();
    // What the group has without it is on the screen: two empty pages would be alike.
    expect(without).toContain('20,00 €');
    cleanup();
    await open(path, [bar({ m1: 1_000 }), refund()]);
    expect(page()).toBe(without);
  });
});

describe('the filter « À compléter »', () => {
  // As who I am, Bruno: a bar and pizzas that expect me, burgers I paid that wait for Chloé, tacos that leave me out; a refund waits for the bar.
  const group = () => [
    bar({ m1: 1_000 }),
    bar({}, { payer: 'm3', total: 6_100, participants: ['m2', 'm3'] }, { id: 'op-pizzas', title: 'Pizzas', date: '2026-12-09' }),
    bar({ m2: 1_000 }, { payer: 'm2', total: 6_518, participants: ['m2', 'm3'] }, { id: 'op-burgers', title: 'Burgers', date: '2026-12-07' }),
    bar({}, { total: 4_687, participants: ['m1', 'm3'] }, { id: 'op-tacos', title: 'Tacos', date: '2025-12-06' }),
    refund(),
  ];
  const pill = () => screen.getByRole('button', { name: /^À compléter/ });
  const concerned = () => screen.getByRole('button', { name: 'Me concerne' });
  const banner = () => screen.queryByRole('button', { name: /^Je dois compléter/ });
  const figures = () => [...screen.getByRole('group', { name: 'Chiffres de la liste' }).querySelectorAll('span')].map(plain);
  /** The headings of the list, each followed by the titles under it. */
  const groups = () =>
    [...document.querySelectorAll('main section:has(a[href*="/operations/"])')].map((section) => [
      section.querySelector('h2')?.textContent,
      ...[...section.querySelectorAll('li > a > span:nth-child(2) > span:first-child')].map((title) => title.textContent),
    ]);

  it('is pressed with « Me concerne » by the banner, which leaves, the focus on its pill', async () => {
    const { user } = await open('/', group());
    expect(pill().getAttribute('aria-label')).toBe('À compléter, 4 dépenses');
    expect(pill().textContent).toBe('À compléter4');
    expect(plain(banner() ?? document.body)).toMatch(/Je dois compléter 2 dépenses.*Pizzas, Bar$/);
    await user.click(banner() ?? document.body);
    expect(banner()).toBeNull();
    expect([concerned(), pill()].map((one) => one.getAttribute('aria-pressed'))).toStrictEqual(['true', 'true']);
    expect(document.activeElement).toBe(pill());
    // The number would count more than what the two keep together.
    expect(pill().textContent).toBe('À compléter');
    expect(pill().getAttribute('aria-label')).toBeNull();
    expect(figures()).toStrictEqual(['Pas encore dans les soldes', '186,18 €', '3 dépenses', 'je dois en compléter 2']);
    expect(groups()).toStrictEqual([
      ['Je dois compléter · 2', 'Pizzas', 'Bar'],
      ['En attente des autres · 1', 'Burgers'],
    ]);
  });

  it('keeps those of the whole group alone, each line saying its day, and gives the list back', async () => {
    const { user } = await open('/', group());
    await user.click(pill());
    expect(figures()).toStrictEqual(['Pas encore dans les soldes', '233,05 €', '4 dépenses', 'je dois en compléter 2']);
    expect(groups()).toStrictEqual([
      ['Je dois compléter · 2', 'Pizzas', 'Bar'],
      ['En attente des autres · 2', 'Burgers', 'Tacos'],
    ]);
    expect(line(/^Bar/)).toContain('60,00 € · 8 déc.');
    // The dot holds to the amount, so that no line of a narrow screen starts with it.
    expect(screen.getByRole('link', { name: /^Bar/ }).textContent).toMatch(/€\u00a0· 8\u00a0déc\./);
    expect(line(/^Tacos/)).toContain('46,87 € · 6 déc. 2025');
    expect(pill().textContent).toBe('À compléter4');
    await user.click(pill());
    expect(screen.getByRole('link', { name: /^Courses/ })).toBeDefined();
    expect(line(/^Bar/)).not.toContain('8 déc.');
    expect(banner()).not.toBeNull();
  });

  it('gives back by each pill released what the other keeps', async () => {
    const { user } = await open('/', group());
    await user.click(banner() ?? document.body);
    await user.click(pill());
    // « Me concerne » alone: the banner is back.
    expect(figures()[0]).toBe('Ma part');
    expect(banner()).not.toBeNull();
    await user.click(pill());
    await user.click(concerned());
    expect(figures().slice(0, 3)).toStrictEqual(['Pas encore dans les soldes', '233,05 €', '4 dépenses']);
  });

  it('has no banner when nothing expects me nor under a criterion of the sheet, its summary naming the filter', async () => {
    await open('/', [bar({ m2: 1_000 })]);
    expect(banner()).toBeNull();
    expect(pill().getAttribute('aria-label')).toBe('À compléter, 1 dépense');
    cleanup();
    const { user } = await open('/', [bar({ m1: 1_000 })]);
    expect(plain(banner() ?? document.body)).toMatch(/Je dois compléter 1 dépense.*Bar$/);
    await user.click(pill());
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await user.type(screen.getByRole('searchbox'), 'bar');
    expect(screen.getByRole('button', { name: 'Modifier les filtres : À compléter, « bar »' })).toBeDefined();
    expect(banner()).toBeNull();
    expect(groups()).toStrictEqual([['Je dois compléter · 1', 'Bar']]);
    await user.type(screen.getByRole('searchbox'), ' inconnu');
    expect(screen.getByText('Aucune dépense ne correspond à ces filtres.')).toBeDefined();
  });

  it('has no banner over a search, which its touch would leave in force', async () => {
    const { user } = await open('/', group());
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await user.type(screen.getByRole('searchbox'), 'bar');
    expect(line(/^Bar/)).toContain('60,00 €');
    expect(banner()).toBeNull();
  });

  it('keeps the focus on a line when another phone completes the other one of its group', async () => {
    const before = bar({ m1: 1_000 });
    const { user, changes } = await open('/', [before, bar({}, { payer: 'm3', participants: ['m2', 'm3'] }, { id: 'op-pizzas', title: 'Pizzas' })]);
    await user.click(pill());
    const kept = screen.getByRole('link', { name: /^Pizzas/ });
    kept.focus();
    changes.push({ ...complete(), createdSeq: before.createdSeq });
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByRole('heading', { name: 'Je dois compléter · 1' })).toBeDefined();
    expect(document.activeElement).toBe(kept);
  });

  it('says there is none once the last one is completed', async () => {
    const before = bar({ m1: 1_000 });
    const { user, changes } = await open('/', [before]);
    await user.click(banner() ?? document.body);
    changes.push({ ...complete(), createdSeq: before.createdSeq });
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByText('Aucune dépense à compléter.')).toBeDefined();
    expect(pill().textContent).toBe('À compléter');
  });

  it('leaves the statistics nothing to count, said with a button that takes it alone out', async () => {
    const { user } = await open('/', group());
    await user.click(concerned());
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    const alone = page();
    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    await user.click(pill());
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    expect(page()).toContain(
      'Les dépenses à compléter ne comptent pas encore dans les statistiques : elles y entreront une fois complètes.Retirer « À compléter »',
    );
    expect(screen.getByRole('button', { name: 'Modifier les filtres : Me concerne, À compléter' })).toBeDefined();
    // Not even the card of the balances, which other filters that keep no expense leave under their message.
    expect(screen.queryByRole('region', { name: 'Les soldes dans le temps' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Les soldes, semaine par semaine' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Retirer « À compléter »' }));
    expect(page()).toBe(alone);
    expect(page()).toContain('20,00 €');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Modifier les filtres : Me concerne' }));
    // Alone, the summary gives its place to « Filtres ».
    await user.click(screen.getByRole('button', { name: 'Retirer les filtres' }));
    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    await user.click(pill());
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    await user.click(screen.getByRole('button', { name: 'Retirer « À compléter »' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filtres' }));
  });
});

describe('the detail of an expense to complete', () => {
  it('says what is left to give out, what is fixed and who has nothing yet, with « Modifier » and « Compléter », and no way to give money back', async () => {
    await open('/operations/op-bar', [bar({ m1: 1_000 })]);
    expect(page()).toContain('Reste à attribuer50,00 €Il ne manque que moi.');
    const lines = within(screen.getByRole('region', { name: 'Répartition' }))
      .getAllByRole('listitem')
      .map(plain);
    expect(lines).toStrictEqual(['Moià compléter', 'Alice10,00 €']);
    expect(screen.getByRole('link', { name: 'Modifier' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Compléter' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Partager/ })).toBeNull();
    expect(screen.queryByText(/Annulée ou remboursée/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Supprimer la dépense' })).toBeDefined();
  });

  const dish = (id: string, amount: number, members: string[], fields: object = {}) => ({ id, label: `Plat ${id}`, amount, members, ...fields });
  const trio = ['m1', 'm2', 'm3'];
  it.each([
    ["À compléter : Chloé n'a rien pris.", { items: [dish('a', 6_000, ['m1', 'm2'])], participants: trio }],
    ["À compléter : Alice et Chloé n'ont rien pris.", { items: [dish('a', 6_000, ['m2'])], participants: trio }],
    ["À compléter : je n'ai rien pris.", { items: [dish('a', 6_000, ['m1'])] }],
    ["À compléter : Chloé et moi n'avons rien pris.", { items: [dish('a', 6_000, ['m1'])], participants: trio }],
  ])('%s', async (text, entry) => {
    await open('/operations/op-bar', [bar({}, entry)]);
    expect(page()).toContain(`${text} Donner un plat ou un montant à chacun, ou décocher qui n'a rien pris.`);
  });

  it.each([
    ['il reste une remise à attribuer', ['r1']],
    ['il reste 2 remises à attribuer', ['r1', 'r2']],
  ])('%s', async (text, discounts) => {
    const items = [dish('a', 6_000 + 100 * discounts.length, ['m1', 'm2']), ...discounts.map((id) => dish(id, -100, []))];
    await open('/operations/op-bar', [bar({}, { total: 6_000 + 100 * discounts.length, items })]);
    expect(page()).toContain(`À compléter : ${text}.`);
  });

  it('closes the sheet to say it was given back when it comes to miss something', async () => {
    const before = complete();
    const { user, changes } = await open('/operations/op-bar', [before]);
    await user.click(screen.getByRole('button', { name: /Annulée ou remboursée/ }));
    expect(screen.getByRole('dialog')).toBeDefined();
    changes.push({ ...bar({ m1: 1_000 }), createdSeq: before.createdSeq });
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByRole('link', { name: 'Compléter' })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says a dish nobody took « à attribuer », and names who shares one whose parts are not exact', async () => {
    const items = [dish('a', 1_001, ['m1', 'm2']), dish('b', 1_000, ['m1', 'm2']), dish('c', 2_000, [])];
    await open('/operations/op-bar', [bar({}, { items })]);
    const dishes = within(screen.getByRole('region', { name: 'Répartition' }))
      .getAllByRole('listitem')
      .map(plain);
    expect(dishes).toHaveLength(3);
    expect(dishes[0]).toMatch(/pour Alice et moi/);
    expect(dishes[1]).toMatch(/5,00 € chacun/);
    expect(dishes[2]).toMatch(/à attribuer/);
  });

  it('is deleted from the list, the money given back with it, without a word of the balances', async () => {
    const { user, posted } = await open('/operations/op-bar', [bar(), refund()]);
    await user.click(screen.getByRole('button', { name: 'Supprimer la dépense' }));
    const sheet = screen.getByRole('dialog');
    expect(plain(sheet)).toContain('Elle disparaît de la liste pour tous. Les 20,00 € rendus seront supprimés aussi.');
    await user.click(within(sheet).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => {
      expect(posted).toMatchObject([{ id: 'op-bar', deleted: true }]);
    });
  });

  it('shows as any other expense once it misses nothing', async () => {
    await open('/operations/op-bar', [complete()]);
    expect(page()).toMatch(/Bar.*60,00/);
    expect(page()).not.toMatch(/compléter/);
    expect(screen.getByRole('link', { name: 'Modifier' })).toBeDefined();
  });
});

describe('the income given back on an expense to complete', () => {
  it('leads to the expense it waits for, and can still be modified', async () => {
    await open('/operations/op-refund', [bar(), refund()]);
    const link = screen.getByRole('link', { name: 'En attente de « Bar » : pas encore dans les soldes.' });
    expect(link.getAttribute('href')).toMatch(/\/operations\/op-bar$/);
    expect(screen.getByRole('link', { name: 'Modifier' })).toBeDefined();
  });

  it('names its expense in its form, not said deleted', async () => {
    await open('/operations/op-refund/modifier', [bar(), refund()]);
    expect(page()).toContain("Ce revenu ne compte pas tant qu'elle est à compléter.");
    expect(page()).not.toContain('dépense supprimée');
  });

  it('is deleted alone, without a word of the balances', async () => {
    const { user } = await open('/operations/op-refund', [bar(), refund()]);
    await user.click(screen.getByRole('button', { name: 'Supprimer le revenu' }));
    expect(plain(screen.getByRole('dialog'))).toContain('Il disparaît de la liste pour tous.');
  });
});

describe('the history of an expense to complete', () => {
  const delivery = { id: 'i1', label: 'Livraison', amount: 400, members: ['m1', 'm2'] };

  it('says each time it was completed or opened again, what was entered, and opens its versions', async () => {
    const changes = versions(bar({ m1: 1_000 }), complete(), bar({ m1: 1_000 }, { participants: ['m1', 'm2', 'm3'] }));
    const { user } = await open('/operations/op-bar/historique', changes);
    const cards = screen.getAllByRole('button', { name: /Version \d/ });
    expect(plain(cards[0] ?? document.body)).toMatch(/à compléter/);
    expect(plain(cards[1] ?? document.body)).toMatch(/complète/);
    await user.click(cards[0] ?? document.body);
    expect(page()).toMatch(/Participant ajouté : Chloé/);
    expect(page()).toMatch(/50,00 € devient non fixé/);
    await user.click(screen.getByRole('link', { name: /^Voir la version 3/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Version 3 / 3' })).toBeDefined();
    expect(page()).toMatch(/À compléter : il reste 50,00 € à attribuer\./);
    // What holds of the expense now is not said of a version.
    expect(page()).not.toMatch(/Pas encore dans les soldes/);
  });

  it.each([
    ['complete, over one to complete', () => [complete(), bar({ m1: 1_000 })], 'Elle est de nouveau complète et compte dans les soldes.'],
    ['to complete, over a complete one', () => [bar({ m1: 1_000 }), complete()], 'Elle redevient à compléter et sort des soldes.'],
    [
      'to complete, with money given back',
      () => [bar({ m1: 1_000 }), complete(), refund()],
      "Elle redevient à compléter et sort des soldes, l'argent rendu avec elle.",
    ],
    [
      'complete, with money given back',
      () => [complete(), bar({ m1: 1_000 }), refund()],
      "Elle est de nouveau complète et compte dans les soldes, l'argent rendu avec elle.",
    ],
    [
      'that changes only who may complete it',
      () => [bar({ m1: 5_000 }, { items: [delivery] }), bar({ m1: 5_000 }, { items: [{ ...delivery, common: true }] })],
      'Ce qui change : qui doit compléter.',
    ],
    ['to complete, once deleted', () => [bar({ m1: 1_000 }), complete(), gone()], 'Elle revient à compléter, hors des soldes.'],
  ])('asks to restore a version %s, saying what it does to the balances', async (_, changes, sentence) => {
    const { user, posted } = await open('/operations/op-bar/historique', versions(...changes()));
    await user.click(screen.getByRole('button', { name: /Version 1/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 1' }));
    const sheet = screen.getByRole('dialog');
    expect(plain(sheet)).toContain(sentence);
    await user.click(within(sheet).getByRole('button', { name: 'Restaurer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    // « Annuler » brings back what was there.
    await user.click(await screen.findByRole('button', { name: 'Annuler cette restauration' }));
    await waitFor(() => {
      expect(posted).toHaveLength(2);
    });
  });

  it('once deleted, comes back to complete, and its income waiting for it', async () => {
    const { user } = await open('/operations/op-bar', versions(bar(), gone()));
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    expect(plain(screen.getByRole('dialog'))).toContain('Elle revient à compléter, hors des soldes.');
  });

  it.each([
    ['linked to it', 'op-bar', undefined, 'Il attend que « Bar » soit complète pour compter dans les soldes.'],
    ['on its own', undefined, 'op-bar', 'Il compte alors dans les soldes.'],
  ])('asks to restore a version of an income %s, saying what it does to the balances', async (_, first, last, sentence) => {
    const gift = (expense: string | undefined) =>
      change({
        id: 'op-gift',
        date: '2026-12-09',
        title: 'Geste',
        kind: 'income',
        payer: 'm1',
        lines: [['m2', 1_000]],
        ...(expense !== undefined && { refundOf: expense }),
      });
    const { user } = await open('/operations/op-gift/historique', versions(bar(), gift(first), gift(last)));
    await user.click(screen.getByRole('button', { name: /Version 1/ }));
    await user.click(screen.getByRole('button', { name: 'Restaurer la version 1' }));
    expect(plain(screen.getByRole('dialog'))).toContain(sentence);
  });

  it('says of an income restored on it that it waits for it', async () => {
    const given = refund();
    const { user } = await open('/operations/op-refund', [
      bar(),
      given,
      change({ id: 'op-refund', date: '2026-12-09', title: 'Geste', author: 'm1', deleted: true, createdSeq: given.createdSeq }),
    ]);
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    expect(plain(screen.getByRole('dialog'))).toContain('Il attend que « Bar » soit complète pour compter dans les soldes.');
  });
});

describe('an expense to complete waiting to be sent', () => {
  it('is not among the entries the balances count', async () => {
    const { user } = await open('/operations/op-refund', [bar(), refund()], { down: (_, init) => init?.method === 'POST' });
    await user.click(screen.getByRole('button', { name: 'Supprimer le revenu' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
    await user.click(await screen.findByRole('link', { name: /Soldes/ }));
    expect(page()).not.toMatch(/Ces soldes comptent/);
  });
});
