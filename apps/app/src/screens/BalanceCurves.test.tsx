import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno } from '../testing/group.ts';

const token = 'demo-token-of-the-balance-curve-tests-01';

// Beside Alice's shopping of 5 November (Bruno's share 20,00 €): a train in October for the three, a cinema Bruno paid for Chloé, pizzas Chloé paid
// for Alice, and Chloé paying Bruno back. Bruno's balance: −10,00 € on 20 October, −22,00 € on the 2nd, −10,00 € on the 4th, −30,00 € on the 5th.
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 29, 12));
});

afterEach(() => {
  vi.useRealTimers();
});

const open = (operations = more) => openAsBruno(token, '/statistiques', { more: operations });

const plain = (text: string | null) => (text ?? '').replace(/\s/g, ' ');
const card = () => screen.getByRole('region', { name: 'Les soldes dans le temps' });
/** Rows of the hidden table of the card, as a screen reader reads them: the day, then the balance of each curve. */
const rows = () =>
  within(card())
    .getAllByRole('row')
    .map((row) => [...row.querySelectorAll('th, td')].map((cell) => plain(cell.textContent)));
/** The line of the day read, then the pill after its face: the name and the amount shown, and what a screen reader says instead. */
const reading = () => [
  plain(card().querySelector('[aria-live] > p')?.textContent ?? null),
  ...[...(card().querySelector('li')?.children ?? [])].slice(1).map((part) => plain(part.textContent)),
];

describe('the card « Les soldes dans le temps »', () => {
  it('follows « Mois par mois », my balance on each day of an operation since the first, today’s that of the screen of the balances', async () => {
    await open();
    expect([...document.querySelectorAll('main section h2')].map((title) => title.textContent).slice(0, 3)).toStrictEqual([
      'Mois par mois',
      'Les soldes dans le temps',
      'Qui a payé, pour quelle part',
    ]);
    expect(reading()).toStrictEqual(["Aujourd'hui :", 'Moi', '−30,00 €', 'Moi, doit, 30,00 €']);
    // A young group: from its first operation, the reimbursement and the pizzas, which leave me as I was, included.
    expect(rows()).toStrictEqual([
      ['Jour', 'Moi'],
      ['20 octobre 2026', '−10,00 €'],
      ['2 novembre 2026', '−22,00 €'],
      ['3 novembre 2026', '−22,00 €'],
      ['4 novembre 2026', '−10,00 €'],
      ['5 novembre 2026', '−30,00 €'],
      ['29 novembre 2026', '−30,00 €'],
    ]);
    // No filter: no word on them.
    expect(card().querySelector(':scope > p')).toBeNull();
    // The curve is drawn, hidden from screen readers.
    expect(card().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    // In steps from −10,00 € down to −30,00 €, on a scale from −30 € at the bottom (164) to 0 € at the top (10), where zero is marked.
    const d = card().querySelector('path')?.getAttribute('d') ?? '';
    expect(d).toMatch(/^M44 61\.3(H[\d.]+V[\d.]+){5}$/);
    expect(d.endsWith('V164')).toBe(true);
    expect(card().querySelector('line[y1="10"]')?.getAttribute('class')).toMatch(/zero/);
  });

  it('counts an expense dated ahead today, not the day before', async () => {
    const { user } = await open([...more, change({ id: 'op-ski', date: '2027-01-15', title: 'Ski', payer: 'm1', lines: [['m2', 5_000]] })]);
    expect(reading()[3]).toBe('Moi, doit, 80,00 €');
    expect(rows().slice(-2)).toStrictEqual([
      ['5 novembre 2026', '−30,00 €'],
      ['29 novembre 2026', '−80,00 €'],
    ]);
    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    expect(screen.getAllByRole('link', { name: /, doit, 80,00\s€$/ })).toHaveLength(1);
  });

  it('shows another member chosen, in the third person, and a balance of zero as settled', async () => {
    const { user } = await open([change({ id: 'op-even', date: '2026-11-10', title: 'Gâteau', payer: 'm1', lines: [['m1', 1_000]] })]);
    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chloé' }));
    // The shopping alone: Chloé owes her 15,00 €.
    expect(reading()).toStrictEqual(["Aujourd'hui :", 'Chloé', '−15,00 €', 'Chloé, doit, 15,00 €']);
    expect(rows()[0]).toStrictEqual(['Jour', 'Chloé']);
    await user.click(screen.getByRole('button', { name: 'Statistiques de Chloé, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Bruno (moi)' }));
    expect(reading()[3]).toBe('Moi, doit, 20,00 €');
  });

  it('ends the label of a Monday on the last day on the edge of the card', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await user.click(within(screen.getByRole('region', { name: 'Période' })).getByRole('button', { name: 'Dates' }));
    const calendar = screen.getByRole('dialog', { name: 'Choisir les dates' });
    await user.click(within(calendar).getByRole('button', { name: 'lundi 2 novembre 2026' }));
    await user.click(within(calendar).getByRole('button', { name: 'lundi 9 novembre 2026' }));
    await user.click(within(calendar).getByRole('button', { name: 'Du 2 au 9 novembre' }));
    await user.keyboard('{Escape}');
    const labels = [...card().querySelectorAll('svg text')].map((text) => [text.textContent, text.getAttribute('text-anchor')]);
    expect(labels).toContainEqual(['2 nov.', 'middle']);
    expect(labels).toContainEqual(['9', 'end']);
  });

  it('reads the last of days from the calendar already past, without a word on the period', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    await user.click(within(screen.getByRole('region', { name: 'Période' })).getByRole('button', { name: 'Dates' }));
    const calendar = screen.getByRole('dialog', { name: 'Choisir les dates' });
    await user.click(within(calendar).getByRole('button', { name: 'mardi 3 novembre 2026' }));
    await user.click(within(calendar).getByRole('button', { name: 'mercredi 4 novembre 2026' }));
    await user.click(within(calendar).getByRole('button', { name: 'Du 3 au 4 novembre' }));
    await user.keyboard('{Escape}');
    expect(reading()).toStrictEqual(['Au 4 novembre 2026 :', 'Moi', '−10,00 €', 'Moi, doit, 10,00 €']);
    expect(rows().slice(1)).toStrictEqual([
      ['3 novembre 2026', '−22,00 €'],
      ['4 novembre 2026', '−10,00 €'],
    ]);
    expect(card().querySelector(':scope > p')).toBeNull();
  });

  it('says that the filters do not change it, and stays under a tab whose filters keep no expense', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    await user.click(within(within(sheet).getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Remboursements' }));
    await user.keyboard('{Escape}');
    expect(screen.getByText('Les statistiques ne comptent que les dépenses : aucune dans ces filtres.')).toBeDefined();
    expect(card().querySelector(':scope > p')?.textContent).toBe('Les filtres ne changent pas les soldes, sauf la période.');
    expect(reading()[3]).toBe('Moi, doit, 30,00 €');
  });

  it('is left out of a group without an operation', async () => {
    await openAsBruno(token, '/statistiques', { more: [], withoutShopping: true });
    expect(screen.queryByRole('region', { name: 'Les soldes dans le temps' })).toBeNull();
  });
});
