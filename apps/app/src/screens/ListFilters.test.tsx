import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change, fakeServer } from '../testing/fake-server.ts';
import { openAsBruno, refundedChalet, testTaggedGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-list-filter-tests-0123';

// Beside Alice's shopping (45,00 €, 20,00 on Bruno): a cinema Bruno paid for Chloé alone, pizzas Chloé paid for Alice, and Chloé paying Bruno back.
const more = [
  change({ id: 'op-cinema', date: '2026-11-04', title: 'Cinéma', payer: 'm2', lines: [['m3', 1_200]] }),
  change({ id: 'op-pizza', date: '2026-11-03', title: 'Pizzas', payer: 'm3', lines: [['m1', 2_000]] }),
  change({ id: 'op-back', date: '2026-11-02', title: 'Remboursement cinéma', kind: 'reimbursement', payer: 'm3', lines: [['m2', 1_200]] }),
];

const open = (path = '/') => openAsBruno(token, path, { more });

/** Titles of the lines of the list, in its order. */
const titles = () =>
  [...screen.getByRole('main').querySelectorAll('a[href*="/operations/"]')].flatMap((link) => {
    // The emoji first, then the title over who paid.
    const title = link.querySelector(':scope > span + span > span');
    return title === null ? [] : [title.textContent];
  });

/** What stands over a filtered list, each label before its amount, their spaces made plain; none without them. */
const heading = () => {
  const figures = screen.queryByRole('group', { name: 'Chiffres de la liste' });
  return figures === null ? undefined : [...figures.querySelectorAll('span')].map((text) => text.textContent.replace(/\s/g, ' '));
};

/** Me as the only payer, chosen in the sheet, then the sheet closed. */
const payerMe = async (user: Awaited<ReturnType<typeof open>>['user']) => {
  await user.click(screen.getByRole('button', { name: 'Filtres' }));
  const sheet = screen.getByRole('dialog', { name: 'Filtres' });
  await user.click(within(sheet).getByRole('button', { name: 'Ajouter un payeur' }));
  const grid = screen.getByRole('dialog', { name: 'Payé par' });
  await user.click(within(grid).getByRole('button', { name: 'Bruno (moi)' }));
  await user.click(within(grid).getByRole('button', { name: 'Valider · 1 personne' }));
  fireEvent.keyDown(within(sheet).getByRole('searchbox'), { key: 'Escape' });
};

describe('pills of the list', () => {
  it('shows every operation without a heading at first, nothing pressed', async () => {
    await open();
    expect(titles()).toStrictEqual(['Courses', 'Cinéma', 'Pizzas', 'Remboursement cinéma']);
    const pills = screen.getByRole('group', { name: 'Filtrer la liste' });
    expect(
      within(pills)
        .getAllByRole('button')
        .map((pill) => [pill.getAttribute('aria-label') ?? pill.textContent, pill.getAttribute('aria-pressed')]),
    ).toStrictEqual([
      ['Filtres', null],
      ['Me concerne', 'false'],
      ['À compléter', 'false'],
    ]);
    expect(heading()).toBeUndefined();
  });

  it('keeps what I have a share of, and counts the expenses with my share', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    expect(screen.getByRole('button', { name: 'Me concerne' }).getAttribute('aria-pressed')).toBe('true');
    expect(titles()).toStrictEqual(['Courses', 'Remboursement cinéma']);
    // The reimbursement is shown but not counted: expenses only.
    expect(heading()).toStrictEqual(['Total · 1 dépense', '45,00 €', 'Ma part', '20,00 €']);
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    expect(titles()).toHaveLength(4);
    expect(heading()).toBeUndefined();
  });

  it('finds what I paid from the sheet, said in the summary, and with « Me concerne » only what meets both', async () => {
    const { user } = await open();
    await payerMe(user);
    expect(titles()).toStrictEqual(['Cinéma']);
    expect(heading()).toStrictEqual(['Total · 1 dépense', '12,00 €', 'Ma part', '0,00 €']);
    expect(screen.getByRole('button', { name: 'Modifier les filtres : De moi' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Retirer les filtres' }));
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    await payerMe(user);
    // The cinema I advanced for Chloé alone does not concern me, and Alice paid the shopping.
    expect(titles()).toStrictEqual([]);
    expect(screen.getByText('Aucune dépense ne correspond à ces filtres.')).toBeDefined();
  });

  it('keeps the filters while an operation is open, and back on the list', async () => {
    const { user, location } = await open();
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    await user.click(screen.getByRole('link', { name: /^Courses/ }));
    expect(location.history.at(-1)).toBe(`/g/${token}/operations/op-shopping`);
    // No filters in the band of an operation.
    expect(screen.queryByRole('group', { name: 'Filtrer la liste' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(screen.getByRole('button', { name: 'Me concerne' }).getAttribute('aria-pressed')).toBe('true');
    expect(titles()).toStrictEqual(['Courses', 'Remboursement cinéma']);
  });

  it('keeps the payer chosen after I said I am someone else, a person picked in the grid', async () => {
    const { user } = await open();
    await payerMe(user);
    await user.click(screen.getByRole('link', { name: 'Je suis Bruno' }));
    await user.click(screen.getByRole('button', { name: "Ce n'est pas moi" }));
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(screen.getByRole('button', { name: 'Modifier les filtres : De Bruno' })).toBeDefined();
    expect(titles()).toStrictEqual(['Cinéma']);
  });

  it('opens the whole list when the app opens again, its filters kept nowhere on the phone', async () => {
    const { user } = await open();
    await payerMe(user);
    expect(titles()).toStrictEqual(['Cinéma']);
    cleanup();
    await open();
    expect(titles()).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'À compléter' }).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('sheet of the filters', () => {
  it('searches a title whatever its accents, by kind, and turns the pills into a summary that opens it again or clears it all', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    await user.type(within(sheet).getByRole('searchbox', { name: 'Chercher un titre' }), 'CINEMA');
    expect(titles()).toStrictEqual(['Cinéma', 'Remboursement cinéma']);
    // An expense and a reimbursement: results, as the heading counts the expense alone.
    expect(within(sheet).getByRole('button', { name: 'Voir 2 résultats' })).toBeDefined();

    const kind = within(sheet).getByRole('group', { name: 'Type' });
    await user.click(within(kind).getByRole('button', { name: 'Remboursements' }));
    expect(within(kind).getByRole('button', { name: 'Remboursements' }).getAttribute('aria-pressed')).toBe('true');
    expect(titles()).toStrictEqual(['Remboursement cinéma']);
    expect(heading()).toStrictEqual(['Total · 1 remboursement', '12,00 €']);
    await user.click(within(sheet).getByRole('button', { name: 'Voir 1 remboursement' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // The summary, in place of the pills.
    expect(screen.queryByRole('group', { name: 'Filtrer la liste' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Modifier les filtres : « CINEMA », Remboursements' }));
    await user.click(within(screen.getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Tout' }));
    expect(heading()).toStrictEqual(['Total · 1 dépense', '12,00 €', 'Ma part', '0,00 €']);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Retirer les filtres' }));
    expect(titles()).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Filtres' })).toBeDefined();
  });

  it('keeps the incomes alone by their type, counted apart from the reimbursements, and never under me as the payer', async () => {
    const { chalet, refund } = refundedChalet({ payer: 'm2' });
    const { user } = await openAsBruno(token, '/', { more: [...more, chalet, refund] });
    await payerMe(user);
    expect(titles()).toStrictEqual(['Cinéma']);
    await user.click(screen.getByRole('button', { name: 'Retirer les filtres' }));
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    const types = within(sheet).getByRole('group', { name: 'Type' });
    expect(
      within(types)
        .getAllByRole('button')
        .map((choice) => choice.textContent),
    ).toStrictEqual(['Tout', 'Dépenses', 'Remboursements', 'Revenus']);
    await user.click(within(types).getByRole('button', { name: 'Revenus' }));
    expect(titles()).toStrictEqual(['Geste commercial']);
    expect(heading()).toStrictEqual(['Total · 1 revenu', '30,00 €']);
    await user.click(within(sheet).getByRole('button', { name: 'Voir 1 revenu' }));
    expect(screen.getByRole('button', { name: 'Modifier les filtres : Revenus' })).toBeDefined();
    // Reimbursements and incomes side by side, never added together.
    await user.click(screen.getByRole('button', { name: 'Modifier les filtres : Revenus' }));
    await user.click(within(types).getByRole('button', { name: 'Tout' }));
    await user.type(within(sheet).getByRole('searchbox', { name: 'Chercher un titre' }), 'me');
    expect(titles()).toStrictEqual(['Geste commercial', 'Remboursement cinéma']);
    expect(heading()).toStrictEqual(['Total · 1 remboursement', '12,00 €', 'Total · 1 revenu', '30,00 €']);
  });

  it('closes the grid, then the sheet, by a touch on their backdrop, the filters staying', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    await user.click(within(sheet).getByRole('button', { name: 'Dépenses' }));
    await user.click(within(sheet).getByRole('button', { name: 'Ajouter un payeur' }));
    const grid = screen.getByRole('dialog', { name: 'Payé par' });
    await user.click(within(grid).getByRole('button', { name: 'Alice' }));
    // A touch on the backdrop lands on the dialog itself.
    fireEvent.pointerDown(grid);
    fireEvent.click(grid);
    expect(screen.queryByRole('dialog', { name: 'Payé par' })).toBeNull();
    fireEvent.pointerDown(sheet);
    fireEvent.click(sheet);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Modifier les filtres : Dépenses' })).toBeDefined();
    expect(titles()).toStrictEqual(['Courses', 'Cinéma', 'Pizzas']);
  });

  it('chooses the payers in the grid of the group, applied by « Valider » only, each removed by its cross', async () => {
    const { user } = await open();
    await payerMe(user);
    await user.click(screen.getByRole('button', { name: 'Modifier les filtres : De moi' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    const payers = within(sheet).getByRole('region', { name: 'Payé par' });
    expect(
      within(payers)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Me retirer', 'Ajouter un payeur']);

    await user.click(within(payers).getByRole('button', { name: 'Ajouter un payeur' }));
    const grid = screen.getByRole('dialog', { name: 'Payé par' });
    expect(
      within(grid)
        .getAllByRole('button', { pressed: true })
        .map((cell) => cell.getAttribute('aria-label')),
    ).toStrictEqual(['Bruno (moi)']);
    await user.click(within(grid).getByRole('button', { name: 'Chloé' }));
    // Left by Escape: nothing changes.
    fireEvent.keyDown(within(grid).getByRole('button', { name: 'Chloé' }), { key: 'Escape' });
    expect(titles()).toStrictEqual(['Cinéma']);

    await user.click(within(payers).getByRole('button', { name: 'Ajouter un payeur' }));
    expect(within(grid).getByRole('button', { name: 'Chloé' }).getAttribute('aria-pressed')).toBe('false');
    await user.click(within(grid).getByRole('button', { name: 'Chloé' }));
    await user.click(within(grid).getByRole('button', { name: 'Valider · 2 personnes' }));
    expect(titles()).toStrictEqual(['Cinéma', 'Pizzas', 'Remboursement cinéma']);
    // The grid closing leaves the sheet open, the focus not sent behind it.
    expect(screen.getByRole('dialog', { name: 'Filtres' })).toBeDefined();
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: /^Modifier les filtres :/ }));
    // Who I am comes last in a list of people.
    expect(screen.getByRole('button', { name: 'Modifier les filtres : De Chloé, moi' })).toBeDefined();

    await user.click(within(payers).getByRole('button', { name: 'Me retirer' }));
    expect(titles()).toStrictEqual(['Pizzas', 'Remboursement cinéma']);
    await user.click(within(payers).getByRole('button', { name: 'Ajouter un payeur' }));
    await user.click(within(grid).getByRole('button', { name: 'Aucun' }));
    expect(within(grid).getByRole('button', { name: 'Valider · personne' })).toBeDefined();
    await user.click(within(grid).getByRole('button', { name: 'Chloé' }));
    await user.click(within(grid).getByRole('button', { name: 'Valider · 1 personne' }));
    await user.click(within(sheet).getByRole('button', { name: 'Voir 2 résultats' }));
    // Chloé as a payer is a criterion of the sheet: the summary names her.
    expect(screen.getByRole('button', { name: 'Modifier les filtres : De Chloé' })).toBeDefined();
  });

  it('offers « Tous » or « Au moins un » from two members involved, and bounds the amount', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    const involved = within(sheet).getByRole('region', { name: 'Concernés' });
    await user.click(within(involved).getByRole('button', { name: 'Ajouter un concerné' }));
    const grid = screen.getByRole('dialog', { name: 'Concernés' });
    await user.click(within(grid).getByRole('button', { name: 'Alice' }));
    await user.click(within(grid).getByRole('button', { name: 'Valider · 1 personne' }));
    expect(within(involved).queryByRole('group')).toBeNull();
    expect(titles()).toStrictEqual(['Courses', 'Pizzas']);

    await user.click(within(involved).getByRole('button', { name: 'Ajouter un concerné' }));
    await user.click(within(grid).getByRole('button', { name: 'Chloé' }));
    await user.click(within(grid).getByRole('button', { name: 'Valider · 2 personnes' }));
    const mode = within(involved).getByRole('group', { name: 'Concernés' });
    expect(within(mode).getByRole('button', { name: 'Tous' }).getAttribute('aria-pressed')).toBe('true');
    expect(titles()).toStrictEqual(['Courses']);
    await user.click(within(mode).getByRole('button', { name: 'Au moins un' }));
    expect(titles()).toStrictEqual(['Courses', 'Cinéma', 'Pizzas']);

    await user.type(within(sheet).getByRole('textbox', { name: 'Montant au moins' }), '12');
    expect(titles()).toStrictEqual(['Courses', 'Cinéma', 'Pizzas']);
    await user.type(within(sheet).getByRole('textbox', { name: 'Montant au plus' }), '19,99');
    expect(titles()).toStrictEqual(['Cinéma']);
    await user.clear(within(sheet).getByRole('textbox', { name: 'Montant au plus' }));
    await user.type(within(sheet).getByRole('textbox', { name: 'Montant au plus' }), 'abc');
    expect(within(sheet).getByRole('textbox', { name: 'Montant au plus' }).getAttribute('aria-invalid')).toBe('true');
    expect(titles()).toStrictEqual(['Courses', 'Cinéma', 'Pizzas']);

    await user.clear(within(sheet).getByRole('textbox', { name: 'Montant au plus' }));
    await user.type(within(sheet).getByRole('textbox', { name: 'Montant au plus' }), '12');
    expect(titles()).toStrictEqual(['Cinéma']);
    expect(heading()).toStrictEqual(['Total · 1 dépense', '12,00 €', 'Ma part', '0,00 €']);
    await user.click(within(sheet).getByRole('button', { name: 'Voir 1 dépense' }));
    const summary = screen.getByRole('button', { name: /^Modifier les filtres :/ });
    expect(summary.getAttribute('aria-label')?.replace(/\s/g, ' ')).toBe("Modifier les filtres : Pour l'un de Alice, Chloé, ≥ 12,00 €, ≤ 12,00 €");

    await user.click(summary);
    await user.click(within(sheet).getByRole('button', { name: 'Tout effacer' }));
    expect(titles()).toHaveLength(4);
    // Nothing left to clear: the button leaves, the focus on the one that shows the list.
    expect(within(sheet).queryByRole('button', { name: 'Tout effacer' })).toBeNull();
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Voir 4 résultats' }));
    expect(within(sheet).getByRole('button', { name: 'Voir 4 résultats' })).toBeDefined();
    await user.click(within(within(sheet).getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Dépenses' }));
    expect(within(sheet).getByRole('button', { name: 'Voir 3 dépenses' })).toBeDefined();
    await user.type(within(sheet).getByRole('textbox', { name: 'Montant au moins' }), '100');
    expect(within(sheet).getByRole('button', { name: 'Aucun résultat' })).toBeDefined();
    expect(screen.getByText('Aucune dépense ne correspond à ces filtres.')).toBeDefined();
    expect(heading()).toBeUndefined();
  });
});

describe('period of the filters', () => {
  // The phone's clock on Thursday 3 December 2026 at noon: « 30 jours » goes back to the 4th of November.
  beforeEach(() => {
    // Only the date: the user events wait on real timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 3, 12));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const openSheet = async () => {
    const opened = await open();
    await opened.user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    return { ...opened, sheet, period: within(sheet).getByRole('region', { name: 'Période' }) };
  };

  it('starts from « 12 mois », without a cross, and chooses « 30 jours » or « Tout », dropped back to it by its cross or a second touch, and tagged in the summary', async () => {
    const { user, sheet, period } = await openSheet();
    expect(
      within(period)
        .getAllByRole('button')
        .map((choice) => [choice.textContent, choice.getAttribute('aria-pressed')]),
    ).toStrictEqual([
      ['30 jours', 'false'],
      ['12 mois', 'true'],
      ['Tout', 'false'],
      ['Dates', 'false'],
    ]);
    expect(within(period).queryByRole('button', { name: 'Effacer la période' })).toBeNull();
    // A touch on « 12 mois » in force changes nothing.
    await user.click(within(period).getByRole('button', { name: '12 mois' }));
    expect(within(period).getByRole('button', { name: '12 mois' }).getAttribute('aria-pressed')).toBe('true');
    expect(titles()).toHaveLength(4);
    await user.click(within(period).getByRole('button', { name: '30 jours' }));
    expect(within(period).getByRole('button', { name: '30 jours' }).getAttribute('aria-pressed')).toBe('true');
    expect(titles()).toStrictEqual(['Courses', 'Cinéma']);
    expect(heading()).toStrictEqual(['Total · 2 dépenses', '57,00 €', 'Ma part', '20,00 €']);

    await user.click(within(period).getByRole('button', { name: 'Tout' }));
    expect(within(period).getByRole('button', { name: '30 jours' }).getAttribute('aria-pressed')).toBe('false');
    expect(titles()).toHaveLength(4);
    // « Tout » is a filter set: the figures of a filtered list.
    expect(heading()).toStrictEqual(['Total · 3 dépenses', '77,00 €', 'Ma part', '20,00 €']);
    // A second touch goes back to « 12 mois », not a filter.
    await user.click(within(period).getByRole('button', { name: 'Tout' }));
    expect(
      within(period)
        .getAllByRole('button', { pressed: true })
        .map((choice) => choice.textContent),
    ).toStrictEqual(['12 mois']);
    expect(screen.queryByRole('group', { name: 'Chiffres de la liste' })).toBeNull();

    await user.click(within(period).getByRole('button', { name: '30 jours' }));
    await user.click(within(period).getByRole('button', { name: 'Effacer la période' }));
    expect(titles()).toHaveLength(4);
    expect(within(period).getByRole('button', { name: '12 mois' }).getAttribute('aria-pressed')).toBe('true');

    // A period alone turns the pills into the summary.
    await user.click(within(period).getByRole('button', { name: '30 jours' }));
    await user.click(within(sheet).getByRole('button', { name: 'Voir 2 dépenses' }));
    expect(screen.queryByRole('group', { name: 'Filtrer la liste' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Modifier les filtres : 30 jours' })).toBeDefined();
  });

  it('counts « 30 jours » from the new day once the app comes back to the screen past midnight', async () => {
    const { user, sheet, period } = await openSheet();
    await user.click(within(period).getByRole('button', { name: '30 jours' }));
    await user.click(within(sheet).getByRole('button', { name: 'Voir 2 dépenses' }));
    expect(titles()).toStrictEqual(['Courses', 'Cinéma']);
    // The next day, the 4th of November drops out of the last 30 days.
    vi.setSystemTime(new Date(2026, 11, 4, 8));
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(titles()).toStrictEqual(['Courses']);
    expect(heading()).toStrictEqual(['Total · 1 dépense', '45,00 €', 'Ma part', '20,00 €']);
  });

  it('picks days in the calendar, applied by its button only, shown on the choice and in the summary', async () => {
    const { user, sheet, period } = await openSheet();
    await user.click(within(period).getByRole('button', { name: 'Dates' }));
    const calendar = screen.getByRole('dialog', { name: 'Choisir les dates' });
    // This month, which the group's operations do not pass.
    expect(within(calendar).getByRole('heading', { name: 'Décembre 2026' })).toBeDefined();
    expect(within(calendar).getByRole('button', { name: 'jeudi 3 décembre 2026' }).getAttribute('aria-current')).toBe('date');
    expect(within(calendar).getByRole('button', { name: 'Mois suivant' })).toHaveProperty('disabled', true);
    await user.click(within(calendar).getByRole('button', { name: 'Mois précédent' }));
    expect(within(calendar).getByRole('heading', { name: 'Novembre 2026' })).toBeDefined();
    // The oldest operation's month.
    expect(within(calendar).getByRole('button', { name: 'Mois précédent' })).toHaveProperty('disabled', true);

    await user.click(within(calendar).getByRole('button', { name: 'mardi 3 novembre 2026' }));
    expect(within(calendar).getByRole('button', { name: 'Au Choisir' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(within(calendar).getByRole('button', { name: 'mercredi 4 novembre 2026' }));
    expect(
      within(calendar)
        .getAllByRole('button', { pressed: true })
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Du 3 nov.', 'mardi 3 novembre 2026', 'mercredi 4 novembre 2026']);
    // Left by Escape: nothing changes.
    fireEvent.keyDown(calendar, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Choisir les dates' })).toBeNull();
    expect(titles()).toHaveLength(4);

    // Opened again, on this month, with nothing picked.
    await user.click(within(period).getByRole('button', { name: 'Dates' }));
    expect(within(calendar).getByRole('heading', { name: 'Décembre 2026' })).toBeDefined();
    expect(within(calendar).getByRole('button', { name: 'Revenir aux 12 mois' })).toBeDefined();
    await user.click(within(calendar).getByRole('button', { name: 'Mois précédent' }));
    await user.click(within(calendar).getByRole('button', { name: 'mercredi 4 novembre 2026' }));
    // A day before the first while the last is set becomes the first.
    await user.click(within(calendar).getByRole('button', { name: 'mardi 3 novembre 2026' }));
    await user.click(within(calendar).getByRole('button', { name: 'mercredi 4 novembre 2026' }));
    await user.click(within(calendar).getByRole('button', { name: 'Du 3 au 4 novembre' }));
    expect(screen.queryByRole('dialog', { name: 'Choisir les dates' })).toBeNull();
    expect(titles()).toStrictEqual(['Cinéma', 'Pizzas']);
    const chosen = within(period).getByRole('button', { name: 'Dates : 3 → 4 nov.' });
    expect(chosen.textContent).toBe('3 → 4 nov.');
    await user.click(within(sheet).getByRole('button', { name: 'Voir 2 dépenses' }));
    expect(screen.getByRole('button', { name: 'Modifier les filtres : Du 3 au 4 nov.' })).toBeDefined();
  });

  it('opens the calendar again on the days chosen, a single day meaning since then, « Effacer » dropping them', async () => {
    const { user, period } = await openSheet();
    await user.click(within(period).getByRole('button', { name: 'Dates' }));
    const calendar = screen.getByRole('dialog', { name: 'Choisir les dates' });
    await user.click(within(calendar).getByRole('button', { name: 'Mois précédent' }));
    await user.click(within(calendar).getByRole('button', { name: 'mercredi 4 novembre 2026' }));
    await user.click(within(calendar).getByRole('button', { name: 'Depuis le 4 novembre' }));
    expect(titles()).toStrictEqual(['Courses', 'Cinéma']);

    // A touch on the days chosen opens the calendar on their month.
    await user.click(within(period).getByRole('button', { name: 'Dates : Depuis le 4 nov.' }));
    expect(within(calendar).getByRole('heading', { name: 'Novembre 2026' })).toBeDefined();
    expect(within(calendar).getByRole('button', { name: 'mercredi 4 novembre 2026' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(within(calendar).getByRole('button', { name: 'Effacer' }));
    expect(
      within(calendar)
        .getAllByRole('button', { pressed: true })
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Du Choisir']);
    // Without a first day, « Au » cannot be framed.
    expect(within(calendar).getByRole('button', { name: 'Au Choisir' })).toHaveProperty('disabled', true);
    await user.click(within(calendar).getByRole('button', { name: 'Revenir aux 12 mois' }));
    expect(titles()).toHaveLength(4);
    expect(within(period).getByRole('button', { name: 'Dates' }).getAttribute('aria-pressed')).toBe('false');
    expect(within(period).getByRole('button', { name: '12 mois' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('the end of the list under « 12 mois »', () => {
  // The day of the tests, 20 December 2026: the 12 months start on 21 December 2025. A dinner a year before to the day, on Bruno, and a train
  // in June 2025 Alice paid for Chloé are older.
  const dinner = change({ id: 'op-dinner', date: '2025-12-20', title: 'Dîner', payer: 'm1', lines: [['m2', 1_500]] });
  const older = [dinner, change({ id: 'op-train', date: '2025-06-01', title: 'Train', payer: 'm1', lines: [['m3', 4_000]] })];
  const openOld = () => openAsBruno(token, '/', { more: [...more, ...older] });
  const end = () => screen.getByRole('button', { name: /plus ancien/ });

  it('counts the older operations, keeps the pills and my balance, and shows them all under « Tout », whose cross goes back', async () => {
    const { user } = await openOld();
    expect(titles()).toStrictEqual(['Courses', 'Cinéma', 'Pizzas', 'Remboursement cinéma']);
    expect(screen.getByRole('group', { name: 'Filtrer la liste' })).toBeDefined();
    expect(screen.getByRole('link', { name: /^Je dois .*, voir les soldes$/ })).toBeDefined();
    expect(screen.getByRole('heading', { name: "Plus d'un an" })).toBeDefined();
    expect(end().textContent).toBe('2 dépenses plus anciennesAfficher');

    await user.click(end());
    expect(titles()).toStrictEqual(['Courses', 'Cinéma', 'Pizzas', 'Remboursement cinéma', 'Dîner', 'Train']);
    // The focus goes with the button to the first line it showed.
    expect(document.activeElement?.getAttribute('href')).toMatch(/\/operations\/op-dinner$/);
    expect(screen.queryByRole('heading', { name: "Plus d'un an" })).toBeNull();
    expect(screen.getByRole('button', { name: "Modifier les filtres : Tout l'historique" })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Retirer les filtres' }));
    expect(titles()).toHaveLength(4);
    expect(end()).toBeDefined();
  });

  it('names the older operations by their kind when they all have one, « résultats » otherwise, as the button of the sheet', async () => {
    const { user } = await openAsBruno(token, '/', {
      more: [
        ...more,
        dinner,
        change({ id: 'op-back-old', date: '2025-07-01', title: 'Remboursement train', kind: 'reimbursement', payer: 'm3', lines: [['m1', 4_000]] }),
        change({ id: 'op-gift-old', date: '2025-05-01', title: 'Bar offert', kind: 'income', payer: 'm1', lines: [['m2', 700]] }),
      ],
    });
    expect(end().textContent).toContain('3 résultats plus anciens');
    const sheetType = async (name: string) => {
      await user.click(screen.getByRole('button', { name: /^(Filtres|Modifier les filtres)/ }));
      await user.click(within(screen.getByRole('group', { name: 'Type' })).getByRole('button', { name }));
      await user.keyboard('{Escape}');
    };
    await sheetType('Dépenses');
    expect(end().textContent).toContain('1 dépense plus ancienne');
    await sheetType('Remboursements');
    expect(end().textContent).toContain('1 remboursement plus ancien');
    await sheetType('Revenus');
    expect(end().textContent).toContain('1 revenu plus ancien');
  });

  it('counts the older operations the pills keep, and none once they keep none', async () => {
    const { user } = await openOld();
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    // The dinner alone concerns me.
    expect(end().textContent).toContain('1 dépense plus ancienne');
    await user.click(screen.getByRole('button', { name: 'Me concerne' }));
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await user.type(within(screen.getByRole('dialog', { name: 'Filtres' })).getByRole('searchbox'), 'pizza');
    expect(screen.queryByRole('heading', { name: "Plus d'un an" })).toBeNull();
  });
});

describe('deleted operations', () => {
  // A concert Alice paid, 30,00 € on Bruno, deleted by her; a bill of 99,00 € on Bruno that the import deleted.
  const concertAdded = change({ id: 'op-concert', date: '2026-11-04', title: 'Concert', payer: 'm1', lines: [['m2', 3_000]] });
  const billAdded = change({ id: 'op-bill', date: '2026-11-03', title: 'Facture', payer: 'm1', lines: [['m2', 9_900]] });
  const deletions = [
    concertAdded,
    change({
      ...{ id: 'op-concert', date: '2026-11-04', title: 'Concert' },
      author: 'm1',
      recordedAt: '2026-11-06T08:00:00Z',
      deleted: true,
      createdSeq: concertAdded.createdSeq,
    }),
    billAdded,
    change({ id: 'op-bill', date: '2026-11-03', title: 'Facture', deleted: true, createdSeq: billAdded.createdSeq }),
  ];
  const openWithDeleted = (path = '/') => openAsBruno(token, path, { more: [...more, ...deletions] });
  const choose = async (user: Awaited<ReturnType<typeof openWithDeleted>>['user'], setting: 'Cachées' | 'Avec' | 'Seules') => {
    await user.click(within(screen.getByRole('group', { name: 'Supprimées' })).getByRole('button', { name: setting }));
  };

  it('shows those a member deleted among the others, struck, or alone, never those of the import, and counts none in the heading', async () => {
    const { user, location } = await openWithDeleted();
    expect(titles()).toStrictEqual(['Courses', 'Cinéma', 'Pizzas', 'Remboursement cinéma']);
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    const settings = within(sheet).getByRole('group', { name: 'Supprimées' });
    expect(within(settings).getByRole('button', { name: 'Cachées' }).getAttribute('aria-pressed')).toBe('true');

    await choose(user, 'Avec');
    // The concert at its day, after the cinema entered before it; the bill deleted by the import stays hidden.
    expect(await screen.findByRole('link', { name: /^Concert/ })).toBeDefined();
    expect(titles()).toStrictEqual(['Courses', 'Concert', 'Cinéma', 'Pizzas', 'Remboursement cinéma']);
    // The heading counts the live expenses alone: 45,00 + 12,00 + 20,00, my share the shopping's.
    expect(heading()).toStrictEqual(['Total · 3 dépenses, hors supprimées', '77,00 €', 'Ma part', '20,00 €']);
    // What is shown, the deleted one included.
    expect(within(sheet).getByRole('button', { name: 'Voir 5 résultats' })).toBeDefined();

    await choose(user, 'Seules');
    expect(titles()).toStrictEqual(['Concert']);
    expect(heading()).toBeUndefined();
    expect(within(sheet).getByRole('button', { name: 'Voir 1 dépense' })).toBeDefined();
    await user.click(within(sheet).getByRole('button', { name: 'Voir 1 dépense' }));

    const line = screen.getByRole('link', { name: /^Concert/ });
    expect(line.textContent.replace(/\s/g, ' ')).toBe('ConcertASupprimée par Alice, jeu. 5 nov.');
    expect(line.querySelector(':scope > span + span > span')?.textContent).toBe('Concert');
    // The tag of the setting, in the summary.
    await user.click(screen.getByRole('button', { name: 'Modifier les filtres : Seules les supprimées' }));
    await user.keyboard('{Escape}');
    await user.click(line);
    expect(location.history.at(-1)).toBe(`/g/${token}/operations/op-concert`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Dépense supprimée' })).toBeDefined();
  });

  it('shows an income deleted with its expense by that expense, with the face of who deleted it, none when the import did', async () => {
    const { chalet, chaletDeleted, refund } = refundedChalet();
    const { user } = await openAsBruno(token, '/', { more: [chalet, refund, chaletDeleted] });
    expect(titles()).toStrictEqual(['Courses']);
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await choose(user, 'Seules');
    expect(titles()).toStrictEqual(['Geste commercial', 'Chalet']);
    const line = () => screen.getByRole('link', { name: /^Geste commercial/ }).textContent.replace(/\s/g, ' ');
    expect(line()).toMatch(/^💰Geste commercialCSupprimé avec « Chalet »(, .+)?$/);
  });

  it('shows an income whose expense the import deleted, which the list leaves out, without a face', async () => {
    const { chalet, refund } = refundedChalet();
    const byImport = change({ id: 'op-chalet', date: '2026-12-01', title: 'Chalet', deleted: true, createdSeq: chalet.createdSeq });
    const { user } = await openAsBruno('demo-token-of-the-list-filter-import-01', '/', { more: [chalet, refund, byImport] });
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await choose(user, 'Seules');
    expect(titles()).toStrictEqual(['Geste commercial']);
    expect(screen.getByRole('link', { name: /^Geste commercial/ }).textContent).toMatch(/^💰Geste commercialSupprimé avec « Chalet »/);
  });

  it('applies the other filters to the last version of a deleted one, and « Tout effacer » hides them again', async () => {
    const { user } = await openWithDeleted();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await choose(user, 'Avec');
    await screen.findByRole('link', { name: /^Concert/ });
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    await user.type(within(sheet).getByRole('searchbox', { name: 'Chercher un titre' }), 'conc');
    expect(titles()).toStrictEqual(['Concert']);
    // The concert alone: no live expense to count.
    expect(heading()).toBeUndefined();
    await user.click(within(within(sheet).getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Remboursements' }));
    expect(titles()).toStrictEqual([]);
    await user.click(within(sheet).getByRole('button', { name: 'Tout effacer' }));
    expect(
      within(screen.getByRole('group', { name: 'Supprimées' }))
        .getByRole('button', { name: 'Cachées' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(titles()).toStrictEqual(['Courses', 'Cinéma', 'Pizzas', 'Remboursement cinéma']);
  });

  it('leaves the balances, my summary in the sheet of my groups and the statistics as they are, and keeps the setting for the list', async () => {
    const { user } = await openWithDeleted();
    expect(screen.getByRole('link', { name: /^Je dois 20,00\s€, voir les soldes$/ })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await choose(user, 'Avec');
    await screen.findByRole('link', { name: /^Concert/ });
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    expect((await screen.findAllByText(/20,00/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/50,00/)).toBeNull();

    await user.click(screen.getByRole('link', { name: 'Stats' }));
    // No tag of the setting here, which the statistics ignore: the button « Filtres » alone.
    expect(screen.queryByRole('button', { name: /^Modifier les filtres/ })).toBeNull();
    const figures = screen.getByRole('region', { name: 'Chiffres clés' });
    expect(within(figures).getByText(/^77,00/)).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    expect(within(screen.getByRole('dialog', { name: 'Filtres' })).queryByRole('group', { name: 'Supprimées' })).toBeNull();
    // « Tout effacer » here leaves the setting, which it does not show.
    await user.type(within(screen.getByRole('dialog', { name: 'Filtres' })).getByRole('searchbox'), 'pizza');
    await user.click(within(screen.getByRole('dialog', { name: 'Filtres' })).getByRole('button', { name: 'Tout effacer' }));
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    expect(titles()).toStrictEqual(['Courses', 'Concert', 'Cinéma', 'Pizzas', 'Remboursement cinéma']);
    expect(screen.getByRole('button', { name: 'Modifier les filtres : Avec les supprimées' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: /changer de groupe$/ }));
    expect(within(screen.getByRole('dialog', { name: 'Mes groupes' })).getByText(/Je dois 20,00/)).toBeDefined();
  });
});

describe('tags of the filters', () => {
  // Bread without a tag, groceries in the mountains, a restaurant, a cinema whose tag is archived, and a reimbursement.
  const tagged = [
    change({ id: 'op-bread', date: '2026-11-05', title: 'Pain', payer: 'm2', lines: [['m2', 300]] }),
    change({
      id: 'op-market',
      date: '2026-11-04',
      title: 'Marché',
      payer: 'm1',
      lines: [['m2', 1_000]],
      tags: { category: 't-groceries', place: 't-mountain' },
    }),
    change({ id: 'op-dinner', date: '2026-11-03', title: 'Dîner', payer: 'm2', lines: [['m1', 2_400]], tags: { category: 't-restaurant' } }),
    change({ id: 'op-film', date: '2026-11-02', title: 'Film', payer: 'm3', lines: [['m2', 900]], tags: { category: 't-cinema' } }),
    change({ id: 'op-back', date: '2026-11-01', title: 'Remboursement', kind: 'reimbursement', payer: 'm3', lines: [['m2', 500]] }),
  ];

  async function openTagged() {
    const server = fakeServer({ token, group: testTaggedGroup, changes: tagged });
    await rememberMember(token, 'm2');
    renderApp(`/g/${token}/`, server.fetch);
    await screen.findByRole('link', { name: /^Marché/ });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    return { server, user, sheet: screen.getByRole('dialog', { name: 'Filtres' }) };
  }
  const tagsLine = (sheet: HTMLElement) => within(sheet).getByRole('region', { name: 'Étiquettes' });
  const chips = (root: HTMLElement) =>
    within(root)
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'))
      .map((button) => [button.textContent, button.getAttribute('aria-pressed')]);

  it('leaves the line out for a group without a tag', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    expect(within(screen.getByRole('dialog', { name: 'Filtres' })).queryByRole('region', { name: 'Étiquettes' })).toBeNull();
  });

  it('chooses tags in their sheet, an archived one and « Sans catégorie » included, at once, and drops one from the line', async () => {
    const { user, sheet } = await openTagged();
    expect(within(tagsLine(sheet)).getByRole('button', { name: 'Toutes, Choisir les étiquettes' }).textContent).toBe('Toutes');
    await user.click(within(sheet).getByRole('button', { name: /Choisir les étiquettes$/ }));
    const choice = screen.getByRole('dialog', { name: 'Étiquettes' });
    // A section per type, its tags by name, the archived one after them, « Sans <type> » last.
    expect(chips(within(choice).getByRole('region', { name: 'Catégorie' }))).toStrictEqual([
      ['Courses', 'false'],
      ['Restaurant', 'false'],
      ['Cinémaarchivée', 'false'],
      ['Sans catégorie', 'false'],
    ]);
    expect(chips(within(choice).getByRole('region', { name: 'Lieu' }))).toStrictEqual([
      ['Montagne', 'false'],
      ['Sans lieu', 'false'],
    ]);

    await user.click(within(choice).getByRole('button', { name: 'Restaurant' }));
    expect(titles()).toStrictEqual(['Dîner']);
    expect(within(sheet).getByRole('button', { name: 'Voir 1 dépense' })).toBeDefined();
    // One or another within a type: the archived cinema, then the expenses without a category, the reimbursement never.
    await user.click(within(choice).getByRole('button', { name: 'Cinéma, archivée' }));
    expect(titles()).toStrictEqual(['Dîner', 'Film']);
    await user.click(within(choice).getByRole('button', { name: 'Sans catégorie' }));
    expect(titles()).toStrictEqual(['Pain', 'Dîner', 'Film']);
    expect(within(choice).getByRole('button', { name: 'Sans catégorie, choisie, toucher pour retirer' }).getAttribute('aria-pressed')).toBe('true');
    // Both types at once.
    await user.click(within(choice).getByRole('button', { name: 'Sans lieu' }));
    expect(titles()).toStrictEqual(['Pain', 'Dîner', 'Film']);
    await user.click(within(choice).getByRole('button', { name: 'Montagne' }));
    expect(titles()).toStrictEqual(['Pain', 'Dîner', 'Film']);
    await user.click(within(choice).getByRole('button', { name: 'Sans lieu, choisie, toucher pour retirer' }));
    expect(titles()).toStrictEqual([]);
    await user.click(within(choice).getByRole('button', { name: 'Montagne, choisie, toucher pour retirer' }));

    await user.click(within(choice).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog', { name: 'Étiquettes' })).toBeNull();
    // The line by type, then by name, archived or not, « Sans <type> » last.
    expect(chips(tagsLine(sheet))).toStrictEqual([
      ['Cinéma', 'true'],
      ['Restaurant', 'true'],
      ['Sans catégorie', 'true'],
    ]);
    await user.click(within(tagsLine(sheet)).getByRole('button', { name: 'Restaurant, choisie, toucher pour retirer' }));
    expect(titles()).toStrictEqual(['Pain', 'Film']);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Modifier les filtres : Cinéma, Sans catégorie' })).toBeDefined();
  });

  it('finds a tag by its name or keywords, archived ones included, without « Sans <type> », and forgets the search once closed', async () => {
    const { user, sheet } = await openTagged();
    await user.click(within(sheet).getByRole('button', { name: /Choisir les étiquettes$/ }));
    const choice = screen.getByRole('dialog', { name: 'Étiquettes' });
    await user.type(within(choice).getByRole('searchbox', { name: 'Chercher' }), 'supermar');
    expect(within(choice).queryByRole('region', { name: 'Lieu' })).toBeNull();
    expect(chips(choice)).toStrictEqual([['Courses', 'false']]);
    await user.clear(within(choice).getByRole('searchbox', { name: 'Chercher' }));
    await user.type(within(choice).getByRole('searchbox', { name: 'Chercher' }), 'c');
    // The archived one after the others, as without a search.
    expect(chips(choice)).toStrictEqual([
      ['Courses', 'false'],
      ['Cinémaarchivée', 'false'],
    ]);
    await user.clear(within(choice).getByRole('searchbox', { name: 'Chercher' }));
    await user.type(within(choice).getByRole('searchbox', { name: 'Chercher' }), 'zzz');
    expect(within(choice).getByText('Aucune étiquette pour « zzz »')).toBeDefined();
    await user.keyboard('{Escape}');
    await user.click(within(sheet).getByRole('button', { name: /Choisir les étiquettes$/ }));
    expect(within(screen.getByRole('dialog', { name: 'Étiquettes' })).getByRole<HTMLInputElement>('searchbox').value).toBe('');
  });

  it('shows the tag in the summary of the list and narrows the statistics the same way', async () => {
    const { user, sheet } = await openTagged();
    await user.click(within(sheet).getByRole('button', { name: /Choisir les étiquettes$/ }));
    await user.click(within(screen.getByRole('dialog', { name: 'Étiquettes' })).getByRole('button', { name: 'Restaurant' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Étiquettes' })).getByRole('button', { name: 'OK' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Modifier les filtres : Restaurant' }).textContent).toBe('Restaurant');
    // The tag narrows what is counted, to the dinner.
    expect(heading()).toStrictEqual(['Total · 1 dépense', '24,00 €', 'Ma part', '0,00 €']);

    await user.click(screen.getByRole('link', { name: 'Stats' }));
    expect(screen.getByRole('button', { name: 'Modifier les filtres : Restaurant' })).toBeDefined();
    // The dinner alone.
    expect(
      [...screen.getByRole('region', { name: 'Chiffres clés' }).querySelectorAll('dt, dd')]
        .slice(0, 3)
        .map((element) => element.textContent.replace(/\s/g, ' ')),
    ).toStrictEqual(['Dépensé par le groupe', '24,00 €', '1 dépense sur les 12 derniers mois']);
  });

  it('drops from the filter a type deleted by another phone, the list widening as much', async () => {
    const { server, user, sheet } = await openTagged();
    await user.click(within(sheet).getByRole('button', { name: /Choisir les étiquettes$/ }));
    await user.click(within(screen.getByRole('dialog', { name: 'Étiquettes' })).getByRole('button', { name: 'Montagne' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Étiquettes' })).getByRole('button', { name: 'OK' }));
    await user.keyboard('{Escape}');
    expect(titles()).toStrictEqual(['Marché']);

    await server.fetch(`/api/groups/${token}/tag-types/place`, { method: 'DELETE' });
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByRole('group', { name: 'Filtrer la liste' })).toBeDefined();
    expect(titles()).toStrictEqual(['Pain', 'Marché', 'Dîner', 'Film', 'Remboursement']);
  });

  it('keeps the sheet of the tags open while its last choice is dropped in a group left without a tag', async () => {
    // A place without any tag: once another phone deletes the categories, « Sans lieu » is the only choice left.
    const group = { ...testTaggedGroup, tags: (testTaggedGroup.tags ?? []).filter((tag) => tag.type === 'category') };
    const server = fakeServer({ token, group, changes: tagged });
    await rememberMember(token, 'm2');
    renderApp(`/g/${token}/`, server.fetch);
    await screen.findByRole('link', { name: /^Marché/ });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await user.click(screen.getByRole('button', { name: /Choisir les étiquettes$/ }));
    await user.click(within(screen.getByRole('dialog', { name: 'Étiquettes' })).getByRole('button', { name: 'Sans lieu' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Étiquettes' })).getByRole('button', { name: 'OK' }));

    await server.fetch(`/api/groups/${token}/tag-types/category`, { method: 'DELETE' });
    window.dispatchEvent(new Event('online'));
    await user.click(screen.getByRole('button', { name: /Choisir les étiquettes$/ }));
    const choice = screen.getByRole('dialog', { name: 'Étiquettes' });
    await waitFor(() => {
      expect(chips(choice)).toStrictEqual([['Sans lieu', 'true']]);
    });
    await user.click(within(choice).getByRole('button', { name: 'Sans lieu, choisie, toucher pour retirer' }));
    expect(screen.getByRole('dialog', { name: 'Étiquettes' })).toBe(choice);
    expect(within(screen.getByRole('dialog', { name: 'Filtres' })).queryByRole('region', { name: 'Étiquettes' })).toBeNull();
  });
});
