import { groupResponseSchema } from '@la-pince/core';
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno } from '../testing/group.ts';

const token = 'demo-token-of-the-balance-weeks-tests-01';

// Beside Alice's shopping of 5 November: a train on Tuesday 20 October for the three, Chloé paying Bruno back, pizzas Chloé paid for Alice, a cinema
// Bruno paid for Chloé. At the end of 25 October: Bruno −10,00 €, Alice +20,00 €, Chloé −10,00 €; from 5 November: −30,00 €, +35,00 €, −5,00 €.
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
  change({ id: 'op-back', date: '2026-11-02', title: 'Remboursement cinéma', kind: 'reimbursement', payer: 'm3', lines: [['m2', 1_200]] }),
  change({ id: 'op-pizza', date: '2026-11-03', title: 'Pizzas', payer: 'm3', lines: [['m1', 2_000]] }),
  change({ id: 'op-cinema', date: '2026-11-04', title: 'Cinéma', payer: 'm2', lines: [['m3', 1_200]] }),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 29, 12));
});

afterEach(() => {
  vi.useRealTimers();
});

const open = (operations = more, options: Parameters<typeof openAsBruno>[2] = {}) =>
  openAsBruno(token, '/statistiques', { more: operations, ...options });

const plain = (text: string | null) => (text ?? '').replace(/\s/g, ' ');
const card = () => screen.getByRole('region', { name: 'Les soldes, semaine par semaine' });
const rows = () =>
  within(card())
    .getAllByRole('row')
    .map((row) => [...row.querySelectorAll('th, td')].map((cell) => plain(cell.textContent)));
/** The amounts at the end of the rows shown, as a screen reader says them. */
const amounts = () =>
  [...card().querySelectorAll('span')]
    .filter((span) => span.children.length === 0)
    .map((span) => plain(span.textContent))
    .filter((text) => /^[^,]+, (?:(?:doit|en positif), .*|à jour)$/.test(text));
const cursor = () => within(card()).getByRole('slider', { name: 'Semaine lue' });
/** The date the cursor reads, and touched the link beside it. */
const reading = () => plain(card().querySelector('[aria-live]')?.textContent ?? null);
const grid = () => card().querySelector('[data-chart-touch]') ?? card();
const filters = () => screen.getByRole('button', { name: /^Modifier les filtres : / }).getAttribute('aria-label');
const days = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);

describe('the card « Les soldes, semaine par semaine »', () => {
  it('follows the curve, a row a member, its cells the balances at the end of each week, the last week that of the screen of the balances', async () => {
    await open();
    expect([...document.querySelectorAll('main section > div > h2')].map((title) => title.textContent).slice(1, 4)).toStrictEqual([
      'Les soldes dans le temps',
      'Les soldes, semaine par semaine',
      'Qui a payé, pour quelle part',
    ]);
    // A young group: from its first operation, on a Tuesday; the others by the expenses they have a share of, Alice (95,00 €) then Chloé (87,00 €).
    expect(rows()).toStrictEqual([
      ['Semaine', 'Moi', 'Alice', 'Chloé'],
      ['Semaine du 20 au 25 octobre 2026', '−10,00 €', '+20,00 €', '−10,00 €'],
      ['Semaine du 26 octobre au 1 novembre 2026', '−10,00 €', '+20,00 €', '−10,00 €'],
      ['Semaine du 2 au 8 novembre 2026', '−30,00 €', '+35,00 €', '−5,00 €'],
      ['Semaine du 9 au 15 novembre 2026', '−30,00 €', '+35,00 €', '−5,00 €'],
      ['Semaine du 16 au 22 novembre 2026', '−30,00 €', '+35,00 €', '−5,00 €'],
      ['Semaine du 23 au 29 novembre 2026', '−30,00 €', '+35,00 €', '−5,00 €'],
    ]);
    expect(amounts()).toStrictEqual(['Moi, doit, 30,00 €', 'Alice, en positif, 35,00 €', 'Chloé, doit, 5,00 €']);
    expect(reading()).toBe('29 nov.');
    expect(cursor().getAttribute('aria-valuetext')).toBe('Semaine du 23 au 29 novembre 2026');
    expect(card().querySelector(':scope > p')).toBeNull();
    // No « Voir les N membres » up to five members.
    expect(within(card()).queryByRole('button', { name: /^Voir les / })).toBeNull();
  });

  it('moves the cursor to a week, its balances at the end of the rows, and opens every operation of the week alone, the other filters replaced', async () => {
    const { user, location } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    await user.click(within(within(sheet).getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Remboursements' }));
    await user.keyboard('{Escape}');
    // A tab whose filters keep no expense keeps the card, which says the filters do not change it.
    expect(screen.getByText('Les statistiques ne comptent que les dépenses : aucune dans ces filtres.')).toBeDefined();
    expect(card().querySelector(':scope > p')?.textContent).toBe('Les filtres ne changent pas les soldes, sauf la période.');

    fireEvent.change(cursor(), { target: { value: '0' } });
    expect(reading()).toBe('25 oct. · Voir cette semaine');
    expect(amounts()).toStrictEqual(['Moi, doit, 10,00 €', 'Alice, en positif, 20,00 €', 'Chloé, doit, 10,00 €']);
    fireEvent.change(cursor(), { target: { value: '2' } });
    expect(cursor().getAttribute('aria-valuetext')).toBe('Semaine du 2 au 8 novembre 2026');
    await user.click(within(card()).getByRole('link', { name: 'Voir cette semaine' }));
    expect(location.history.at(-1)).toMatch(/\/g\/[^/]+\/?$/);
    // The reimbursement too, without the type set before.
    expect(filters()).toBe('Modifier les filtres : Du 2 au 8 nov.');
    expect(days()).toStrictEqual(['Jeudi 5 novembre', 'Mercredi 4 novembre', 'Mardi 3 novembre', 'Lundi 2 novembre']);
  });

  it('touches a column, the week under way opening from its Monday without an end, an expense dated ahead counted in it', async () => {
    const { user } = await open([...more, change({ id: 'op-ski', date: '2027-01-15', title: 'Ski', payer: 'm1', lines: [['m2', 5_000]] })]);
    expect(amounts()[0]).toBe('Moi, doit, 80,00 €');
    expect(rows().at(-2)?.[1]).toBe('−30,00 €');
    // The last column: touched, the same week.
    fireEvent.click(grid().querySelectorAll('i')[Number(cursor().getAttribute('max'))] ?? grid());
    expect(reading()).toBe('29 nov. · Voir cette semaine');
    await user.click(within(card()).getByRole('link', { name: 'Voir cette semaine' }));
    expect(filters()).toBe('Modifier les filtres : Depuis le 23 nov.');
    expect(days()).toStrictEqual(['Vendredi 15 janvier 2027']);
  });

  it('lets the week go by a second touch, by Escape and by a touch on another chart, back to the last week', async () => {
    const { user } = await open();
    fireEvent.click(grid(), { clientX: 0 });
    expect(reading()).toBe('25 oct. · Voir cette semaine');
    fireEvent.click(grid(), { clientX: 0 });
    expect(reading()).toBe('29 nov.');
    fireEvent.click(grid(), { clientX: 0 });
    await user.keyboard('{Escape}');
    expect(reading()).toBe('29 nov.');
    // A week without an operation has no link.
    fireEvent.change(cursor(), { target: { value: '1' } });
    expect(reading()).toBe('1 nov.');
    fireEvent.change(cursor(), { target: { value: '2' } });
    expect(reading()).toBe('8 nov. · Voir cette semaine');
    await user.click(screen.getByRole('button', { name: 'novembre 2026' }));
    expect(reading()).toBe('29 nov.');
    expect(cursor()).toHaveProperty('value', '5');
    // Between cells, the abscissa: 2.5 weeks of 13 px; beyond the weeks, a touch elsewhere.
    fireEvent.click(grid(), { clientX: 32 });
    expect(reading()).toBe('8 nov. · Voir cette semaine');
    fireEvent.click(grid(), { clientX: 10_000 });
    expect(reading()).toBe('29 nov.');
    // A cell touched gives its own column, wherever the browser drew it.
    const third = grid().querySelectorAll('i')[2];
    fireEvent.click(third ?? grid(), { clientX: 0 });
    expect(reading()).toBe('8 nov. · Voir cette semaine');
  });

  it('shows every week « 30 jours » touches, narrow, and more than 53 weeks sideways', async () => {
    const { user } = await open([...more, change({ id: 'op-old', date: '2024-01-03', title: 'Vieux', payer: 'm1', lines: [['m2', 500]] })]);
    const row = () => card().querySelector<HTMLElement>('[aria-hidden="true"] > [style]');
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    await user.click(within(within(sheet).getByRole('region', { name: 'Période' })).getByRole('button', { name: 'Tout' }));
    await user.keyboard('{Escape}');
    // From Monday 1 January 2024: 152 weeks, 53 of them on the width of the box.
    expect(rows()).toHaveLength(153);
    expect(Number((row()?.style.width ?? '').replace('px', ''))).toBeGreaterThan(400);
    // The week read brought back into view once it moves out of it.
    fireEvent.change(cursor(), { target: { value: '0' } });
    const scrollTo = vi.spyOn(Element.prototype, 'scrollTo');
    fireEvent.change(cursor(), { target: { value: '151' } });
    expect(scrollTo.mock.calls.at(-1)?.[0]).toStrictEqual({ left: expect.any(Number) as number });
    // The box scrolled by the 99 weeks before the last 53.
    const drawn = Number((row()?.style.width ?? '').replace('px', ''));
    expect((scrollTo.mock.calls.at(-1)?.[0] as ScrollToOptions).left).toBeCloseTo((drawn * 99) / 152);
    scrollTo.mockRestore();

    await user.click(screen.getByRole('button', { name: /^Modifier les filtres : / }));
    await user.click(
      within(within(screen.getByRole('dialog', { name: 'Filtres' })).getByRole('region', { name: 'Période' })).getByRole('button', {
        name: '30 jours',
      }),
    );
    await user.keyboard('{Escape}');
    expect(
      rows()
        .slice(1)
        .map(([week]) => week),
    ).toStrictEqual([
      'Semaine du 31 octobre au 1 novembre 2026',
      'Semaine du 2 au 8 novembre 2026',
      'Semaine du 9 au 15 novembre 2026',
      'Semaine du 16 au 22 novembre 2026',
      'Semaine du 23 au 29 novembre 2026',
    ]);
    // Five weeks of 13 px at most, gaps included.
    expect(row()?.style.width).toBe('65px');
  });

  it('shows the person and the four others by the most they share, then all the members unfolded', async () => {
    const group = groupResponseSchema.parse({
      title: 'Week-end',
      members: ['Alice', 'Bruno', 'Chloé', 'Dan', 'Eve', 'Fanny', 'Gus'].map((name, index) => ({ id: `m${String(index + 1)}`, name })),
    });
    const { user } = await open(
      [
        change({
          id: 'op-a',
          date: '2026-11-02',
          title: 'Gîte',
          payer: 'm1',
          lines: [
            ['m4', 5_000],
            ['m5', 5_000],
          ],
        }),
        change({ id: 'op-b', date: '2026-11-03', title: 'Vin', payer: 'm1', lines: [['m6', 5_000]] }),
        change({ id: 'op-c', date: '2026-11-04', title: 'Pain', payer: 'm1', lines: [['m3', 3_000]] }),
        change({ id: 'op-d', date: '2026-11-05', title: 'Café', payer: 'm1', lines: [['m7', 1_000]] }),
      ],
      { group, withoutShopping: true },
    );
    // Dan and Eve tie on 100,00 €, in the order of the group; Alice, who only paid, last.
    expect(rows()[0]).toStrictEqual(['Semaine', 'Moi', 'Dan', 'Eve', 'Fanny', 'Chloé', 'Gus', 'Alice']);
    expect(amounts().map((text) => text.split(',')[0])).toStrictEqual(['Moi', 'Dan', 'Eve', 'Fanny', 'Chloé']);
    expect(amounts()[0]).toBe('Moi, à jour');
    await user.click(within(card()).getByRole('button', { name: 'Voir les 7 membres' }));
    expect(amounts().map((text) => text.split(',')[0])).toStrictEqual(['Moi', 'Dan', 'Eve', 'Fanny', 'Chloé', 'Gus', 'Alice']);
  });

  it('is left out of a group without an operation', async () => {
    await openAsBruno(token, '/statistiques', { more: [], withoutShopping: true });
    expect(screen.queryByRole('region', { name: 'Les soldes, semaine par semaine' })).toBeNull();
  });
});
