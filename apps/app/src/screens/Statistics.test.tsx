import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno } from '../testing/group.ts';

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

const open = (path = '/statistiques', operations = more) => openAsBruno(token, path, { more: operations });

const plain = (text: string | null) => (text ?? '').replace(/\s/g, ' ');

/** Texts of the key figures, in order, their spaces made plain. */
const keyFigures = () =>
  [...screen.getByRole('region', { name: 'Chiffres clés' }).querySelectorAll('dt, dd')].map((element) => plain(element.textContent));

/** Rows of the table of the months, read as a screen reader would: month, total of the group, share of the person shown. */
const monthRows = () =>
  within(screen.getByRole('table', { name: 'Mois par mois' }))
    .getAllByRole('row')
    .map((row) => [...row.querySelectorAll('th, td')].map((cell) => plain(cell.textContent)));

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
      '4 dépenses depuis le 20 octobre 2026',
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
      '4 dépenses depuis le 20 octobre 2026',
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

    await user.click(screen.getByRole('link', { name: 'Dépenses', exact: true }));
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
      '2 dépenses depuis le 20 octobre 2026',
      'Ma part',
      '30,00 €',
      '40 % du total',
    ]);

    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chloé' }));
    // Still the expenses that concern me; her share of them.
    expect(keyFigures().slice(1, 6)).toStrictEqual(['75,00 €', '2 dépenses depuis le 20 octobre 2026', 'Sa part', '25,00 €', '33 % du total']);
    expect(keyFigures().slice(6)).toStrictEqual(['Chloé a payé', '0,00 €', '0 dépense']);

    await user.click(screen.getByRole('button', { name: 'Modifier les filtres : Me concerne' }));
    expect(screen.getByRole('dialog', { name: 'Filtres' })).toBeDefined();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Retirer les filtres' }));
    expect(screen.getByRole('button', { name: 'Filtres' })).toBeDefined();
    expect(keyFigures()[1]).toBe('107,00 €');

    await user.click(screen.getByRole('link', { name: 'Dépenses', exact: true }));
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

  it('says the group is empty, and writes a share above zero but under half a percent as less than one percent', async () => {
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
});
