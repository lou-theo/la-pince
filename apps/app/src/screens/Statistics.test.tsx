import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, testTaggedGroup } from '../testing/group.ts';

const token = 'demo-token-of-the-statistics-tests-01234';

// Beside Alice's shopping of 5 November (45,00 €: 10,00 on her, 20,00 on Bruno, 15,00 on Chloé): a train in October for the three, a cinema Bruno
// paid for Chloé alone, pizzas Chloé paid for Alice, and Chloé paying Bruno back.
const more = [
  change({
    id: 'op-train',
    date: '2026-10-20',
    title: 'Train',
    payer: 'm1',
    lines: [
      ['m1', 1_000],
      ['m2', 1_000],
      ['m3', 1_000],
    ],
  }),
  change({ id: 'op-cinema', date: '2026-11-04', title: 'Cinéma', payer: 'm2', lines: [['m3', 1_200]] }),
  change({ id: 'op-pizza', date: '2026-11-03', title: 'Pizzas', payer: 'm3', lines: [['m1', 2_000]] }),
  change({ id: 'op-back', date: '2026-11-02', title: 'Remboursement cinéma', kind: 'reimbursement', payer: 'm3', lines: [['m2', 1_200]] }),
];

// The statistics start from « 12 mois »: a fixed day keeps every operation of these tests in them, from 30 November 2025 on.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 29, 12));
});

afterEach(() => {
  vi.useRealTimers();
});

const open = (path = '/statistiques', operations = more, withoutShopping = false) => openAsBruno(token, path, { more: operations, withoutShopping });

const plain = (text: string | null) => (text ?? '').replace(/\s/g, ' ');

/** Texts of the key figures, in order, their spaces made plain. */
const keyFigures = () =>
  [...screen.getByRole('region', { name: 'Chiffres clés' }).querySelectorAll('dt, dd')].map((element) => plain(element.textContent));

/** Rows of the table of the months, read as a screen reader would: month, total of the group, share of the person shown. */
const monthRows = () =>
  within(screen.getByRole('table', { name: 'Mois par mois' }))
    .getAllByRole('row')
    .map((row) => [...row.querySelectorAll('th, td')].map((cell) => plain(cell.textContent)));

/** Rows of the hidden table of a block, read as a screen reader would, its header row first. */
const tableRows = (name: string) =>
  within(screen.getByRole('table', { name }))
    .getAllByRole('row')
    .map((row) => [...row.querySelectorAll('th, td')].map((cell) => plain(cell.textContent)));

/** Length of each bar of each row of a block, as a share of the longest, read from its style. */
const barWidths = (block: string) =>
  [
    ...(within(screen.getByRole('region', { name: block }))
      .getAllByRole('list')
      .at(-1)
      ?.querySelectorAll('li') ?? []),
  ].map((row) => [...row.querySelectorAll<HTMLElement>('[aria-hidden="true"][style]')].map((bar) => /\* ([\d.]+)\)$/.exec(bar.style.width)?.[1]));

/** Texts of the rows of a block, as shown: its last list, after the legend of its colors. */
const listRows = (block: string) =>
  within(screen.getByRole('region', { name: block }))
    .getAllByRole('list')
    .at(-1)
    ?.querySelectorAll('li')
    .values()
    .map((item) => plain(item.textContent))
    .toArray();

describe('statistics tab', () => {
  it('is the third tab of the menu, marked, and adds up my figures and the months to the cent, without a native select', async () => {
    await open();
    const tab = screen.getByRole('link', { name: 'Stats' });
    expect(tab.getAttribute('aria-current')).toBe('page');
    expect(screen.getAllByRole('link', { name: /^(Dépenses|Soldes|Stats)$/ }).map((link) => link.textContent)).toStrictEqual([
      'Dépenses',
      'Soldes',
      'Stats',
    ]);
    // 45,00 + 30,00 + 12,00 + 20,00, the reimbursement left out; my share 20,00 + 10,00 of 107,00, 28 %.
    expect(keyFigures()).toStrictEqual([
      'Dépensé par le groupe',
      '107,00 €',
      '4 dépenses sur les 12 derniers mois',
      'Ma part',
      '30,00 €',
      '28 % du total',
      "J'ai payé",
      '12,00 €',
      '1 dépense',
    ]);
    expect(monthRows()).toStrictEqual([
      ['Mois', 'Dépensé par le groupe', 'Ma part'],
      ['octobre 2026', '30,00 €', '10,00 €'],
      ['novembre 2026', '77,00 €', '20,00 €'],
    ]);
    expect(screen.getByRole('region', { name: 'Mois par mois' })).toBeDefined();
    expect(document.querySelector('select')).toBeNull();
  });

  it('shows another member chosen in the grid, in the third person, kept from tab to tab', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    const grid = screen.getByRole('dialog', { name: 'Les statistiques de qui ?' });
    // Who I am first, the one shown pressed.
    expect(within(grid).getAllByRole('button')[0]?.getAttribute('aria-label')).toBe('Bruno (moi)');
    expect(within(grid).getByRole('button', { name: 'Bruno (moi)' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(within(grid).getByRole('button', { name: 'Chloé' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // 15,00 + 10,00 + 12,00 of 107,00, 35 %; she paid the pizzas.
    expect(keyFigures()).toStrictEqual([
      'Dépensé par le groupe',
      '107,00 €',
      '4 dépenses sur les 12 derniers mois',
      'Sa part',
      '37,00 €',
      '35 % du total',
      'Chloé a payé',
      '20,00 €',
      '1 dépense',
    ]);
    expect(monthRows()).toStrictEqual([
      ['Mois', 'Dépensé par le groupe', 'La part de Chloé'],
      ['octobre 2026', '30,00 €', '10,00 €'],
      ['novembre 2026', '77,00 €', '27,00 €'],
    ]);
    const legend = within(screen.getByRole('region', { name: 'Mois par mois' })).getByRole('list');
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toStrictEqual(['La part de Chloé', 'Le reste du groupe']);

    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    await user.click(screen.getByRole('link', { name: /^Courses/ }));
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    expect(screen.getByRole('button', { name: 'Statistiques de Chloé, changer de personne' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Statistiques de Chloé, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Bruno (moi)' }));
    expect(keyFigures()[3]).toBe('Ma part');
  });

  it('keeps the filter set in the list, as tags, mine while another member is shown, and clears it', async () => {
    const { user } = await open('/');
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    // No pills here: « Me concerne » alone shows as a tag.
    expect(screen.queryByRole('group', { name: 'Filtrer la liste' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Modifier les filtres : Me concerne' })).toBeDefined();
    // The shopping and the train, which I have a share of.
    expect(keyFigures().slice(0, 6)).toStrictEqual([
      'Dépensé par le groupe',
      '75,00 €',
      '2 dépenses sur les 12 derniers mois',
      'Ma part',
      '30,00 €',
      '40 % du total',
    ]);

    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chloé' }));
    // Still the expenses that concern me; her share of them.
    expect(keyFigures().slice(1, 6)).toStrictEqual(['75,00 €', '2 dépenses sur les 12 derniers mois', 'Sa part', '25,00 €', '33 % du total']);
    expect(keyFigures().slice(6)).toStrictEqual(['Chloé a payé', '0,00 €', '0 dépense']);

    await user.click(screen.getByRole('button', { name: 'Modifier les filtres : Me concerne' }));
    expect(screen.getByRole('dialog', { name: 'Filtres' })).toBeDefined();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Retirer les filtres' }));
    expect(screen.getByRole('button', { name: 'Filtres' })).toBeDefined();
    expect(keyFigures()[1]).toBe('107,00 €');

    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    expect(screen.getByRole('button', { name: 'Me concerne' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('says that only expenses count when the filters keep reimbursements alone, and when they keep nothing', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    await user.click(within(within(sheet).getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Remboursements' }));
    expect(screen.getByText('Les statistiques ne comptent que les dépenses : aucune dans ces filtres.')).toBeDefined();
    expect(screen.queryByRole('region', { name: 'Chiffres clés' })).toBeNull();
    await user.type(within(sheet).getByRole('searchbox'), 'nulle part');
    expect(screen.getByText('Aucune dépense ne correspond à ces filtres.')).toBeDefined();
  });

  it('writes a share above zero but under half a percent as less than one percent', async () => {
    await open('/statistiques', [
      change({
        id: 'op-flat',
        date: '2026-11-06',
        title: 'Loyer',
        payer: 'm1',
        lines: [
          ['m1', 1_000_000],
          ['m2', 1],
        ],
      }),
    ]);
    expect(keyFigures().slice(4, 6)).toStrictEqual(['20,01 €', 'moins de 1 % du total']);
  });

  it('counts the expenses alone beside a reimbursement, and says the filters keep none under « Me concerne » alone', async () => {
    const { user } = await open(
      '/',
      [
        change({ id: 'op-pizza', date: '2026-11-03', title: 'Pizzas', payer: 'm3', lines: [['m1', 2_000]] }),
        change({ id: 'op-back', date: '2026-11-02', title: 'Remboursement', kind: 'reimbursement', payer: 'm3', lines: [['m1', 1_200]] }),
      ],
      true,
    );
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    expect(keyFigures().slice(1, 3)).toStrictEqual(['20,00 €', '1 dépense sur les 12 derniers mois']);
    // Pizzas Chloé paid for Alice, and Chloé paying Alice back: nothing that concerns me.
    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    expect(screen.getByText('Aucune dépense ne correspond à ces filtres.')).toBeDefined();
  });

  it('says there is no expense in the 12 months in a group of reimbursements alone, or of expenses older than them', async () => {
    await open(
      '/statistiques',
      [change({ id: 'op-back', date: '2026-11-02', title: 'Remboursement cinéma', kind: 'reimbursement', payer: 'm3', lines: [['m2', 1_200]] })],
      true,
    );
    expect(screen.getByText('Aucune dépense sur les 12 derniers mois.')).toBeDefined();
  });

  it('counts only the 12 months by default, the day after the same day a year before included, and every day under « Tout »', async () => {
    const { user } = await open(
      '/statistiques',
      [
        change({ id: 'op-first', date: '2025-11-30', title: 'Premier jour', payer: 'm1', lines: [['m2', 1_000]] }),
        change({ id: 'op-before', date: '2025-11-29', title: 'Un an pile', payer: 'm1', lines: [['m2', 500]] }),
      ],
      true,
    );
    expect(keyFigures().slice(1, 3)).toStrictEqual(['10,00 €', '1 dépense sur les 12 derniers mois']);
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await user.click(within(screen.getByRole('region', { name: 'Période' })).getByRole('button', { name: 'Tout' }));
    await user.keyboard('{Escape}');
    expect(keyFigures().slice(1, 3)).toStrictEqual(['15,00 €', '2 dépenses depuis le 29 novembre 2025']);
    expect(screen.getByRole('button', { name: "Modifier les filtres : Tout l'historique" })).toBeDefined();
  });

  it('writes the year under the first month of the chart, a December before a January included, apart from the year of the January', async () => {
    await open('/statistiques', [
      change({ id: 'op-dec', date: '2025-12-06', title: 'Bières', payer: 'm1', lines: [['m2', 1_000]] }),
      // Twelve months on the phone's width: no room to center the year of December.
      ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((month) =>
        change({ id: `op-${month}`, date: `${month}-10`, title: 'Courses', payer: 'm1', lines: [['m2', 1_000]] }),
      ),
    ]);
    const years = [...document.querySelectorAll('svg text')].filter((text) => /^\d{4}$/.test(text.textContent));
    expect(years.map((text) => [text.textContent, text.getAttribute('text-anchor')])).toStrictEqual([
      ['2025', 'end'],
      ['2026', 'middle'],
    ]);
    // The year of December ends 5 px before that of January starts, 12 px being half a year's width.
    const [december, january] = years.map((text) => Number(text.getAttribute('x')));
    expect((december ?? 0) + 5).toBeLessThanOrEqual((january ?? 0) - 12);
  });

  it('draws a month per column beyond two years, the latest in view once the card is measured', async () => {
    // A train every month from October 2024 to November 2026: 26 months.
    const trains = Array.from({ length: 26 }, (_, index) => {
      const month = new Date(Date.UTC(2024, 9 + index, 1)).toISOString().slice(0, 7);
      return change({ id: `op-train-${month}`, date: `${month}-15`, title: 'Train', payer: 'm1', lines: [['m2', 1_000]] });
    });
    // A card wider than the phone's, which the chart only knows once measured: 24 months on 580 px, 26 drawn wider.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(580);
    const drawnWhenScrolled: (string | null)[] = [];
    vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(function (this: Element) {
      // The chart of the months alone, the weeks of the balances scrolling too.
      if (this.closest('section')?.querySelector('h2')?.textContent === 'Mois par mois') {
        drawnWhenScrolled.push(this.querySelector('svg')?.getAttribute('width') ?? null);
      }
    });
    try {
      const { user } = await open('/statistiques', trains);
      // Beyond the 12 months the statistics start from: « Tout ».
      await user.click(screen.getByRole('button', { name: 'Filtres' }));
      await user.click(within(screen.getByRole('region', { name: 'Période' })).getByRole('button', { name: 'Tout' }));
      await user.keyboard('{Escape}');
      await act(async () => {
        await Promise.resolve();
      });
      expect(monthRows()).toHaveLength(27);
      expect(monthRows()[1]).toStrictEqual(['octobre 2024', '10,00 €', '10,00 €']);
      // (580 - 40) / 24 × 26 + 40
      expect(drawnWhenScrolled.at(-1)).toBe('625');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('shows who paid for what share, who I share the most with and the sizes of the expenses, to the cent', async () => {
    await open();
    expect(tableRows('Qui a payé, pour quelle part')).toStrictEqual([
      ['Membre', 'A payé', 'Sa part des dépenses'],
      ['Alice', '75,00 €', '40,00 €'],
      ['Chloé', '20,00 €', '37,00 €'],
      ['Moi', '12,00 €', '30,00 €'],
    ]);
    expect(listRows('Qui a payé, pour quelle part')).toStrictEqual(['AAlice75 €40 €', 'CChloé20 €37 €', 'BMoi12 €30 €']);
    // The shopping and the train with both; the cinema I paid for Chloé, who has no share in mine.
    const partners = screen.getByRole('region', { name: 'Avec qui je partage le plus' });
    expect(within(partners).getByText('Nombre de dépenses en commun, sur mes 2. Hors remboursements et revenus.')).toBeDefined();
    expect(tableRows('Avec qui je partage le plus')).toStrictEqual([
      ['Membre', 'Dépenses en commun', "J'ai payé pour lui ou elle", 'A payé pour moi'],
      ['Alice', '2', '0,00 €', '30,00 €'],
      ['Chloé', '2', '12,00 €', '0,00 €'],
    ]);
    expect(tableRows('La taille des dépenses')).toStrictEqual([
      ['Montant', 'Dépenses', 'Part des dépenses'],
      ['Moins de 10 €', '0', '0 %'],
      ['10 à 25 €', '2', '50 %'],
      ['25 à 50 €', '2', '50 %'],
      ['50 à 100 €', '0', '0 %'],
      ['100 € et plus', '0', '0 %'],
    ]);
    // 12, 20, 30 and 45 €: the mean of the two in the middle.
    expect(screen.getByText('La dépense du milieu fait 25,00 €, la moyenne 26,75 €.')).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Voir les/ })).toBeNull();

    // One scale a block, Alice's 75,00 € the longest bar; none at zero; the band without a segment for an empty size.
    expect(barWidths('Qui a payé, pour quelle part')).toStrictEqual([
      ['1', '0.5333'],
      ['0.2667', '0.4933'],
      ['0.16', '0.4'],
    ]);
    expect(barWidths('Avec qui je partage le plus')).toStrictEqual([['1'], ['0.4']]);
    expect(
      [...screen.getByRole('region', { name: 'La taille des dépenses' }).querySelectorAll('[aria-hidden="true"] > span')].map(
        (segment) => (segment as HTMLElement).style.flexGrow,
      ),
    ).toStrictEqual(['2', '2']);
  });

  it('writes the blocks of another member in the third person, me as « Moi »', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chloé' }));
    // The cinema I paid for her alone counts among her expenses, not among those in common with me; Alice first, 45,00 € between them.
    const partners = screen.getByRole('region', { name: 'Avec qui Chloé partage le plus' });
    expect(within(partners).getByText('Nombre de dépenses en commun, sur ses 3. Hors remboursements et revenus.')).toBeDefined();
    expect(tableRows('Avec qui Chloé partage le plus')).toStrictEqual([
      ['Membre', 'Dépenses en commun', 'Chloé a payé pour lui ou elle', 'A payé pour Chloé'],
      ['Alice', '2', '20,00 €', '25,00 €'],
      ['Moi', '2', '0,00 €', '12,00 €'],
    ]);
    expect(listRows('Avec qui Chloé partage le plus')).toStrictEqual(['AAlice2 dépenses20 €25 €', 'BMoi2 dépenses0 €12 €']);
    // The same members whoever is shown.
    expect(tableRows('Qui a payé, pour quelle part')[3]).toStrictEqual(['Moi', '12,00 €', '30,00 €']);
  });

  it('shows eight members, me in place of the last when further, and unfolds the others in place', async () => {
    // Nine members out of the group's list, each paying a little more than 100 € for themselves.
    const big = Array.from({ length: 9 }, (_, index) =>
      change({
        id: `op-big-${String(index)}`,
        date: '2026-11-10',
        payer: `m${String(index + 4)}`,
        lines: [[`m${String(index + 4)}`, 10_001 + index]],
      }),
    );
    const { user } = await open('/statistiques', [...more, ...big]);
    const rows = listRows('Qui a payé, pour quelle part');
    expect(rows).toHaveLength(8);
    expect(rows?.[0]).toMatch(/^Mm12/);
    expect(rows?.at(-1)).toMatch(/Moi/);
    const toggle = within(screen.getByRole('region', { name: 'Qui a payé, pour quelle part' })).getByRole('button', { name: 'Voir les 12 membres' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);
    expect(listRows('Qui a payé, pour quelle part')).toHaveLength(12);
    expect(screen.getByRole('button', { name: 'Voir moins' }).getAttribute('aria-expanded')).toBe('true');
    expect(tableRows('Qui a payé, pour quelle part')).toHaveLength(13);
    expect(tableRows('La taille des dépenses')[5]).toStrictEqual(['100 € et plus', '9', '69 %']);

    // A row touched among the unfolded ones lets go as they fold back, a row still shown too.
    await user.click(screen.getByRole('button', { name: /^Alice : / }));
    await user.click(screen.getByRole('button', { name: 'Voir moins' }));
    expect(screen.queryAllByRole('button', { pressed: true })).toStrictEqual([]);
  });

  it('writes an amount under half a euro beside its bar as less than one euro', async () => {
    await open(
      '/statistiques',
      [
        change({
          id: 'op-stamp',
          date: '2026-11-06',
          title: 'Timbre',
          payer: 'm1',
          lines: [
            ['m1', 1_000],
            ['m2', 1],
          ],
        }),
      ],
      true,
    );
    expect(listRows('Qui a payé, pour quelle part')).toStrictEqual(['AAlice10 €10 €', 'BMoi0 €moins de 1 €']);
    expect(barWidths('Qui a payé, pour quelle part')[1]).toStrictEqual(['0.001']);
  });

  it('says another member shares nothing under filters that keep none of their expenses', async () => {
    const { user } = await open('/');
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter un payeur' }));
    const grid = screen.getByRole('dialog', { name: 'Payé par' });
    await user.click(within(grid).getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(within(grid).getByRole('button', { name: 'Valider · 1 personne' }));
    await user.click(screen.getByRole('button', { name: 'Voir 1 dépense' }));
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    // The cinema I paid for Chloé without a share of my own: no expense of mine to count the shared ones on, so no line saying so.
    const mine = screen.getByRole('region', { name: 'Avec qui je partage le plus' });
    expect(within(mine).queryByText(/^Nombre de dépenses en commun/)).toBeNull();
    expect(tableRows('Avec qui je partage le plus')[1]).toStrictEqual(['Chloé', '0', '12,00 €', '0,00 €']);
    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Alice' }));
    // The cinema I paid for Chloé alone.
    const partners = screen.getByRole('region', { name: 'Avec qui Alice partage le plus' });
    expect(within(partners).getByText('Aucune dépense partagée dans ces filtres.')).toBeDefined();
    expect(within(partners).queryByRole('table')).toBeNull();
  });
});

describe('the block « Par étiquette »', () => {
  // Beside Alice's shopping (45,00 €, no tag): a supermarket in « Courses » at « Montagne », a restaurant, a film under « Cinéma », archived, an
  // expense under a tag the group deleted, and a reimbursement.
  const tagged = [
    change({
      id: 'op-market',
      date: '2026-11-06',
      title: 'Supermarché',
      lines: [['m2', 3_000]],
      tags: { category: 't-groceries', place: 't-mountain' },
    }),
    change({ id: 'op-dinner', date: '2026-11-07', title: 'Resto', payer: 'm2', lines: [['m1', 2_400]], tags: { category: 't-restaurant' } }),
    change({ id: 'op-film', date: '2026-11-08', title: 'Film', lines: [['m3', 1_200]], tags: { category: 't-cinema' } }),
    change({ id: 'op-old', date: '2026-11-09', title: 'Ancienne', lines: [['m3', 800]], tags: { category: 't-deleted' } }),
    change({ id: 'op-back', date: '2026-11-10', title: 'Remboursement', kind: 'reimbursement', payer: 'm3', lines: [['m1', 1_000]] }),
  ];
  const openTagged = (operations = tagged) => openAsBruno(token, '/statistiques', { more: operations, group: testTaggedGroup });
  const ring = () => screen.queryByRole('region', { name: 'Par étiquette' });

  it('is left out of a group without tags, and of expenses that carry none', async () => {
    await open();
    expect(ring()).toBeNull();
    // The key figures, the months, the two cards of the balances and the three blocks under them.
    expect(screen.getAllByRole('region')).toHaveLength(7);
  });

  it('is left out while no expense kept carries a tag', async () => {
    await openTagged(more);
    expect(screen.getByRole('region', { name: 'La taille des dépenses' })).toBeDefined();
    expect(ring()).toBeNull();
  });

  it('splits the expenses by the first type to the cent, its total that of the key figures, an archived tag shown, a deleted one in « Sans »', async () => {
    await openTagged();
    // 45,00 + 30,00 + 24,00 + 12,00 + 8,00, the reimbursement left out.
    expect(keyFigures().slice(1, 3)).toStrictEqual(['119,00 €', '5 dépenses sur les 12 derniers mois']);
    const block = ring();
    expect([...(block?.querySelectorAll('svg text') ?? [])].map((text) => plain(text.textContent))).toStrictEqual(['119,00 €', '5 dépenses']);
    expect(block?.querySelector('p')?.textContent).toBe('Dépenses du groupe, hors remboursements et revenus.');
    expect(tableRows('Par étiquette, Catégorie')).toStrictEqual([
      ['Étiquette', 'Dépenses', 'Montant', 'Part du total'],
      ['Courses', '1', '30,00 €', '25 %'],
      ['Restaurant', '1', '24,00 €', '20 %'],
      ['Cinéma, archivée', '1', '12,00 €', '10 %'],
      ['Sans catégorie', '2', '53,00 €', '45 %'],
    ]);
    expect(listRows('Par étiquette')).toStrictEqual([
      'Courses1 dépense30,00 €25 %',
      'Restaurant1 dépense24,00 €20 %',
      'Cinéma1 dépensearchivée12,00 €10 %',
      'Sans catégorie2 dépenses53,00 €45 %',
    ]);
    // Four slices, the shades of the type then the grey of the rest.
    expect(block?.querySelectorAll('circle')).toHaveLength(4);
  });

  it('changes the type from the sheet, keeps it from tab to tab and whoever is shown, the amounts of the group alike', async () => {
    const { user } = await openTagged();
    await user.click(screen.getByRole('button', { name: 'Répartition par Catégorie, changer de type' }));
    const sheet = screen.getByRole('dialog', { name: 'Répartir par' });
    const types = within(sheet).getAllByRole('button');
    expect(types.map((type) => plain(type.textContent))).toStrictEqual(['Catégorie3 étiquettes', 'Lieu1 étiquette']);
    expect(types[0]?.getAttribute('aria-current')).toBe('true');
    await user.click(within(sheet).getByRole('button', { name: /^Lieu/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const place = [
      ['Étiquette', 'Dépenses', 'Montant', 'Part du total'],
      ['Montagne', '1', '30,00 €', '25 %'],
      ['Sans lieu', '4', '89,00 €', '75 %'],
    ];
    expect(tableRows('Par étiquette, Lieu')).toStrictEqual(place);

    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    expect(tableRows('Par étiquette, Lieu')).toStrictEqual(place);
    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chloé' }));
    expect(tableRows('Par étiquette, Lieu')).toStrictEqual(place);
  });

  it('touches a tag by its line or its slice, and opens the list on its expenses, « Sans <type> » included', async () => {
    const { user } = await openTagged();
    const block = ring();
    if (block === null) {
      throw new Error('no block « Par étiquette »');
    }
    await user.click(within(block).getByRole('button', { name: /^Courses : / }));
    expect(listRows('Par étiquette')?.[0]).toBe('Courses1 dépense30,00 €25 %Voir cette dépense');
    // The slice of « Sans catégorie », the fourth and last, in a wider band, the others dimmed.
    const slice = block.querySelectorAll('circle').item(3);
    await user.click(slice);
    expect(plain(within(block).getByRole('button', { pressed: true }).getAttribute('aria-label'))).toBe('Sans catégorie : 2 dépenses, 53,00 €, 45 %');
    expect(slice.getAttribute('stroke-width')).toBe('28');
    await user.click(within(block).getByRole('link', { name: 'Voir ces 2 dépenses' }));
    expect(plain(screen.getByRole('button', { name: /^Modifier les filtres : / }).getAttribute('aria-label'))).toBe(
      'Modifier les filtres : Dépenses, Sans catégorie',
    );
    // Alice's shopping and the expense under a tag the group deleted.
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toStrictEqual([
      'Lundi 9 novembre',
      'Jeudi 5 novembre',
    ]);
  });

  it('follows the filter: « Me concerne » keeps the amounts of the group of my expenses alone', async () => {
    const { user } = await openAsBruno(token, '/', { more: tagged, group: testTaggedGroup });
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    // Bruno has a share of the shopping (45,00) and of the supermarket (30,00) alone.
    expect(tableRows('Par étiquette, Catégorie')).toStrictEqual([
      ['Étiquette', 'Dépenses', 'Montant', 'Part du total'],
      ['Courses', '1', '30,00 €', '40 %'],
      ['Sans catégorie', '1', '45,00 €', '60 %'],
    ]);
  });
});

describe('touching the charts', () => {
  /** The buttons pressed on the screen, by their names. */
  const pressed = () =>
    screen.queryAllByRole('button', { pressed: true }).map((button) => plain(button.getAttribute('aria-label') ?? button.textContent));
  const reading = () => plain(screen.getByRole('region', { name: 'Mois par mois' }).querySelector('[aria-live]')?.textContent ?? null);

  it('reads a month touched to the cent above the chart, framed, and opens the list on its expenses', async () => {
    const { user, location } = await open();
    expect(reading()).toBe('');
    await user.click(screen.getByRole('button', { name: 'novembre 2026' }));
    expect(pressed()).toStrictEqual(['novembre 2026']);
    // The shopping, the cinema and the pizzas; my share of the shopping.
    expect(reading()).toBe('Novembre 2026 · 77,00 € · ma part 20,00 €Ses 3 dépenses');
    await user.click(screen.getByRole('link', { name: 'Ses 3 dépenses' }));
    expect(location.history.at(-1)).toMatch(/\/g\/[^/]+\/?$/);
    // The month as days, the expenses alone: the reimbursement of 2 November left out.
    expect(screen.getByRole('button', { name: /^Modifier les filtres : / }).getAttribute('aria-label')).toBe(
      'Modifier les filtres : Dépenses, Du 1 au 30 nov.',
    );
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toStrictEqual([
      'Jeudi 5 novembre',
      'Mercredi 4 novembre',
      'Mardi 3 novembre',
    ]);
  });

  it('says a month without an expense touched, without a link, in the third person for another member', async () => {
    const { user } = await open('/statistiques', [
      ...more,
      change({ id: 'op-august', date: '2026-08-14', title: 'Bougies', payer: 'm1', lines: [['m3', 500]] }),
    ]);
    await user.click(screen.getByRole('button', { name: 'septembre 2026' }));
    expect(reading()).toBe('Septembre 2026 · aucune dépense');
    expect(within(screen.getByRole('main')).queryByRole('link', { name: /dépense/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chloé' }));
    // Another person forgets the month touched.
    expect(pressed()).toStrictEqual([]);
    await user.click(screen.getByRole('button', { name: 'août 2026' }));
    expect(reading()).toBe('Août 2026 · 5,00 € · sa part 5,00 €Sa dépense');
  });

  it('shows a row of « Qui a payé » touched to the cent, and opens the list on the expenses the member paid', async () => {
    const { user } = await open();
    const block = screen.getByRole('region', { name: 'Qui a payé, pour quelle part' });
    await user.click(within(block).getByRole('button', { name: /^Chloé : / }));
    expect(listRows('Qui a payé, pour quelle part')).toStrictEqual([
      'AAlice75 €40 €',
      'CChloé20,00 €37,00 €Voir la dépense payée par Chloé',
      'BMoi12 €30 €',
    ]);
    await user.click(screen.getByRole('link', { name: 'Voir la dépense payée par Chloé' }));
    // The pizzas, her reimbursement of me left out.
    expect(screen.getByRole('button', { name: /^Modifier les filtres : / }).getAttribute('aria-label')).toBe(
      'Modifier les filtres : Dépenses, De Chloé',
    );
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toStrictEqual(['Mardi 3 novembre']);

    await user.click(screen.getByRole('link', { name: 'Stats' }));
    // The filter of the link stays, the row touched is forgotten.
    expect(pressed()).toStrictEqual([]);
    await user.click(screen.getByRole('button', { name: /^Moi : / }));
    expect(screen.getByRole('link', { name: "Voir la dépense que j'ai payée" })).toBeDefined();
  });

  it('touches one element of one chart at a time, let go by a touch elsewhere, again, or Escape', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'octobre 2026' }));
    await user.click(screen.getByRole('button', { name: /^Alice : / }));
    expect(pressed()).toStrictEqual(['Alice : a payé 75,00 €, part des dépenses 40,00 €']);
    expect(reading()).toBe('');
    await user.click(screen.getByRole('button', { name: /^Alice : / }));
    expect(pressed()).toStrictEqual([]);

    await user.click(screen.getByRole('button', { name: 'octobre 2026' }));
    await user.click(screen.getByRole('heading', { name: 'Qui a payé, pour quelle part' }));
    expect(pressed()).toStrictEqual([]);

    await user.click(screen.getByRole('button', { name: 'octobre 2026' }));
    await user.keyboard('{Escape}');
    expect(pressed()).toStrictEqual([]);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('octobre 2026');
  });

  it('forgets the month touched under another filter', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    // Touched while the sheet is open, as a keyboard can, then the filter changes.
    await user.click(screen.getByRole('button', { name: 'octobre 2026' }));
    expect(screen.getByRole('button', { name: 'octobre 2026' }).getAttribute('aria-pressed')).toBe('true');
    await user.type(within(screen.getByRole('dialog', { name: 'Filtres' })).getByRole('searchbox'), 'Train');
    // The train alone is left, in October: the same month, another filter.
    expect(screen.getByRole('button', { name: 'octobre 2026' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('makes each chart a single stop of the tab key, its arrows moving from one element to the next and touching it', async () => {
    const { user } = await open();
    const months = screen.getAllByRole('button', { name: /2026$/ });
    expect(months.map((button) => button.tabIndex)).toStrictEqual([0, -1]);
    months[0]?.focus();
    await user.keyboard('{ArrowRight}');
    expect(pressed()).toStrictEqual(['novembre 2026']);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('novembre 2026');
    expect(months.map((button) => button.tabIndex)).toStrictEqual([-1, 0]);
    // Past the last month, nothing moves; the arrows of the rows are up and down.
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(pressed()).toStrictEqual(['novembre 2026']);
    await user.keyboard('{Enter}');
    expect(pressed()).toStrictEqual([]);

    const rows = within(screen.getByRole('region', { name: 'Qui a payé, pour quelle part' })).getAllByRole('button', { pressed: false });
    rows[0]?.focus();
    await user.keyboard('{ArrowDown}');
    expect(pressed()).toStrictEqual(['Chloé : a payé 20,00 €, part des dépenses 37,00 €']);
  });
});

describe('touching the blocks under the months and the key figures', () => {
  const pressed = () =>
    screen.queryAllByRole('button', { pressed: true }).map((button) => plain(button.getAttribute('aria-label') ?? button.textContent));
  const summary = () => plain(screen.getByRole('button', { name: /^Modifier les filtres : / }).getAttribute('aria-label'));
  const days = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
  const headline = () => screen.getByRole('group', { name: 'Chiffres de la liste' }).querySelector('span')?.textContent;
  const showChloe = async (user: Awaited<ReturnType<typeof open>>['user']) => {
    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chloé' }));
  };

  it('shows a partner touched to the cent, and opens the list on our expenses in common', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: /^Chloé, / }));
    expect(listRows('Avec qui je partage le plus')).toStrictEqual([
      'AAlice2 dépenses0 €30 €',
      'CChloé2 dépenses12,00 €0,00 €Voir nos 2 dépenses en commun',
    ]);
    await user.click(screen.getByRole('link', { name: 'Voir nos 2 dépenses en commun' }));
    expect(summary()).toBe('Modifier les filtres : Dépenses, Pour Chloé, moi');
    // The shopping and the train; not the cinema I paid for her alone.
    expect(days()).toStrictEqual(['Jeudi 5 novembre', 'Mardi 20 octobre']);
  });

  it('opens their expenses in common for another member shown, ours with me', async () => {
    const { user } = await open();
    await showChloe(user);
    await user.click(screen.getByRole('button', { name: /^Alice, / }));
    expect(screen.getByRole('link', { name: 'Voir leurs 2 dépenses en commun' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Moi, / }));
    await user.click(screen.getByRole('link', { name: 'Voir nos 2 dépenses en commun' }));
    expect(summary()).toBe('Modifier les filtres : Dépenses, Pour Chloé, moi');
  });

  it('touches a size by its line or its segment of the band, and opens the list on its expenses, bounds included', async () => {
    const { user } = await open();
    const block = screen.getByRole('region', { name: 'La taille des dépenses' });
    // An empty size reads, without a link.
    await user.click(within(block).getByRole('button', { name: /^Moins de 10/ }));
    expect(pressed()).toStrictEqual(['Moins de 10 € : 0 dépense, 0 %']);
    expect(within(block).queryByRole('link')).toBeNull();
    const segments = block.querySelectorAll<HTMLElement>('[aria-hidden="true"] > span');
    await user.click(segments.item(1));
    expect(pressed()).toStrictEqual(['25 à 50 € : 2 dépenses, 50 %']);
    await user.click(within(block).getByRole('link', { name: 'Voir ces 2 dépenses' }));
    expect(summary()).toBe('Modifier les filtres : Dépenses, ≥ 25,00 €, ≤ 49,99 €');
    // The shopping of 45,00 € and the train of 30,00 €.
    expect(days()).toStrictEqual(['Jeudi 5 novembre', 'Mardi 20 octobre']);
  });

  it("opens the list from « Ma part » and « J'ai payé », the list then putting them first, without a link for no expense", async () => {
    const { user } = await open();
    await user.click(screen.getByRole('link', { name: 'Ma part' }));
    expect(summary()).toBe('Modifier les filtres : Dépenses, Pour moi');
    expect(headline()).toBe('Ma part');
    // The shopping and the train.
    expect(days()).toStrictEqual(['Jeudi 5 novembre', 'Mardi 20 octobre']);
    // Back in the tab under « Pour moi »: I paid none of my expenses, « J'ai payé » at 0,00 € opens nothing.
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    expect(keyFigures().slice(6, 9)).toStrictEqual(["J'ai payé", '0,00 €', '0 dépense']);
    expect(screen.queryByRole('link', { name: "J'ai payé" })).toBeNull();
  });

  it("opens the list from « J'ai payé » on the expenses I paid", async () => {
    const { user } = await open();
    await user.click(screen.getByRole('link', { name: "J'ai payé" }));
    expect(summary()).toBe('Modifier les filtres : Dépenses, De moi');
    expect(headline()).toBe("J'ai payé");
    // The cinema, not my reimbursement.
    expect(days()).toStrictEqual(['Mercredi 4 novembre']);
  });

  it('opens the key figures of another member shown on that member', async () => {
    const { user } = await open();
    await showChloe(user);
    await user.click(screen.getByRole('link', { name: 'Sa part' }));
    expect(summary()).toBe('Modifier les filtres : Dépenses, Pour Chloé');
    // The heading puts first the total, a figure of mine alone taking its place.
    expect(headline()).toBe('Total');
    // The shopping, the cinema and the train.
    expect(days()).toStrictEqual(['Jeudi 5 novembre', 'Mercredi 4 novembre', 'Mardi 20 octobre']);
  });

  it('opens « Chloé a payé » on what Chloé paid', async () => {
    const { user } = await open();
    await showChloe(user);
    await user.click(screen.getByRole('link', { name: 'Chloé a payé' }));
    expect(summary()).toBe('Modifier les filtres : Dépenses, De Chloé');
    // The pizzas, not her reimbursement of me.
    expect(days()).toStrictEqual(['Mardi 3 novembre']);
  });
});
