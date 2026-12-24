import { groupResponseSchema } from '@la-pince/core';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, testGroup } from '../testing/group.ts';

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
/** The line of the day read, then the line of the person shown after its face: the name and the amount shown, and what a screen reader says instead. */
const reading = () => [
  plain(card().querySelector('[aria-live] > p')?.textContent ?? null),
  ...[...(card().querySelector('li')?.children ?? [])].slice(1).map((part) => plain(part.textContent)),
];

describe('the card « Les soldes dans le temps »', () => {
  it('follows « Mois par mois », my balance on each day of an operation since the first, today’s that of the screen of the balances', async () => {
    await open();
    expect([...document.querySelectorAll('main section > div > h2')].map((title) => title.textContent).slice(0, 3)).toStrictEqual([
      'Mois par mois',
      'Les soldes dans le temps',
      'Les soldes, semaine par semaine',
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

/** The lines under the chart: their name, the amount shown and what a screen reader says, and the color of their curve. */
const lines = () =>
  [...card().querySelectorAll('ul[aria-live] > li')].map(
    (line) => [[...line.children].slice(1, 4).map((part) => plain(part.textContent)), /added\d|person/.exec(line.className)?.[0]] as const,
  );

describe('touching the curves', () => {
  const slider = () => within(card()).getByRole('slider', { name: 'Jour lu sur les courbes' });
  /** The day of the slider, as a screen reader says it, and the amounts of the lines. */
  const read = () => [slider().getAttribute('aria-valuetext'), ...lines().map(([parts]) => parts[1])];
  const filterTags = () => screen.getByRole('button', { name: /^Modifier les filtres : / }).getAttribute('aria-label');
  const titles = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
  const press = async (user: Awaited<ReturnType<typeof open>>['user'], keys: string) => {
    act(() => {
      slider().focus();
    });
    await user.keyboard(keys);
  };

  it('reads a day chosen by the keys in the lines, with a dotted line and a dot on the curve, until Escape', async () => {
    const { user } = await open();
    await press(user, '{Home}');
    expect(reading()[0]).toBe('Au 20 octobre 2026, le jour touché :Voir ce jour');
    expect(card().querySelector('[aria-live] > p b')?.textContent).toBe('20 octobre 2026');
    expect(read()).toStrictEqual(['20 octobre 2026', '−10,00 €']);
    expect(card().querySelectorAll('svg line[class*="cursor"]')).toHaveLength(1);
    expect(card().querySelectorAll('svg circle[r="4.5"]')).toHaveLength(1);
    // Day by day: the balance holds between two operations.
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(read()).toStrictEqual(['22 octobre 2026', '−10,00 €']);
    await user.keyboard('{End}{ArrowLeft}');
    expect(read()).toStrictEqual(['28 novembre 2026', '−30,00 €']);
    // Never beyond the days shown.
    await user.keyboard('{End}{ArrowRight}');
    expect(read()).toStrictEqual(['29 novembre 2026', '−30,00 €']);
    await user.keyboard('{Escape}');
    expect(reading()[0]).toBe("Aujourd'hui :");
    expect(card().querySelectorAll('svg circle[r="4.5"]')).toHaveLength(0);
  });

  it('chooses the day under a finger that touches or slides, and lets it go on a touch elsewhere', async () => {
    const { user } = await open();
    vi.spyOn(slider(), 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 100, width: 400 }));
    // 20 October to 29 November: 40 days on 400 pixels.
    fireEvent.pointerDown(slider(), { clientX: 100 });
    expect(read()[0]).toBe('20 octobre 2026');
    fireEvent.pointerMove(slider(), { clientX: 240, buttons: 1 });
    expect(read()).toStrictEqual(['3 novembre 2026', '−22,00 €']);
    // A mouse passing over, no button pressed.
    fireEvent.pointerMove(slider(), { clientX: 500, buttons: 0 });
    expect(read()[0]).toBe('3 novembre 2026');
    // A press that turns into a scroll of the page gives back the day touched before it.
    fireEvent.pointerDown(slider(), { clientX: 500 });
    expect(read()[0]).toBe('29 novembre 2026');
    fireEvent.pointerCancel(slider());
    expect(read()[0]).toBe('3 novembre 2026');
    await user.click(slider());
    expect(reading()[0]).toMatch(/le jour touché/);
    await user.click(screen.getByRole('heading', { name: 'Les soldes dans le temps' }));
    expect(reading()[0]).toBe("Aujourd'hui :");
  });

  it('opens every operation of the day touched, in place of the filters set, reimbursements included', async () => {
    const { user, location } = await open();
    await user.click(screen.getByRole('button', { name: 'Filtres' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtres' });
    await user.click(within(within(sheet).getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Dépenses' }));
    await user.type(within(sheet).getByRole('searchbox'), 'a');
    await user.keyboard('{Escape}');
    // 2 November, the reimbursement alone, which the filters leave out.
    await press(user, '{Home}');
    for (let day = 0; day < 13; day += 1) {
      await user.keyboard('{ArrowRight}');
    }
    expect(read()).toStrictEqual(['2 novembre 2026', '−22,00 €']);
    await user.click(screen.getByRole('link', { name: 'Voir ce jour' }));
    expect(location.history.at(-1)).toMatch(/\/g\/[^/]+\/?$/);
    expect(filterTags()).toBe('Modifier les filtres : Le 2 nov.');
    expect(titles()).toStrictEqual(['Lundi 2 novembre']);
    expect(screen.getByRole('link', { name: /^Remboursement cinéma/ })).toBeDefined();
  });

  it('opens today without an end, an operation dated ahead with it, which today counts', async () => {
    const { user } = await open([...more, change({ id: 'op-ski', date: '2027-01-15', title: 'Ski', payer: 'm1', lines: [['m2', 5_000]] })]);
    await press(user, '{End}');
    expect(read()).toStrictEqual(['29 novembre 2026', '−80,00 €']);
    await user.click(screen.getByRole('link', { name: 'Voir ce jour' }));
    expect(filterTags()).toBe('Modifier les filtres : Depuis le 29 nov.');
    expect(screen.getByRole('link', { name: /^Ski/ })).toBeDefined();
  });

  it('has no link on a day without an operation', async () => {
    const { user } = await open();
    await press(user, '{End}{ArrowLeft}');
    expect(reading()[0]).toBe('Au 28 novembre 2026, le jour touché :');
    expect(within(card()).queryByRole('link')).toBeNull();
  });
});

describe('the curves added', () => {
  const grid = () => screen.getByRole('dialog', { name: 'Quelles courbes ajouter ?' });
  const add = async (user: Awaited<ReturnType<typeof open>>['user'], ...names: string[]) => {
    await user.click(within(card()).getByRole('button', { name: 'Ajouter des courbes' }));
    for (const name of names) {
      await user.click(within(grid()).getByRole('button', { name }));
    }
    await user.click(within(grid()).getByRole('button', { name: 'OK' }));
  };

  it('shows each member added in the next color, on a scale fitted to every curve, and reads the day touched for each', async () => {
    const { user } = await open();
    await add(user, 'Chloé', 'Alice');
    expect(lines()).toStrictEqual([
      [['Moi', '−30,00 €', 'Moi, doit, 30,00 €'], 'person'],
      [['Chloé', '−5,00 €', 'Chloé, doit, 5,00 €'], 'added1'],
      [['Alice', '+35,00 €', 'Alice, en positif, 35,00 €'], 'added2'],
    ]);
    // Alice at +35,00 € on 5 November: the scale reaches 40 €.
    expect([...card().querySelectorAll('svg text')].map((text) => text.textContent)).toContain('40');
    expect(rows().slice(0, 2)).toStrictEqual([
      ['Jour', 'Moi', 'Chloé', 'Alice'],
      ['20 octobre 2026', '−10,00 €', '−10,00 €', '+20,00 €'],
    ]);
    expect(card().querySelectorAll('svg path[class*="curve"]')).toHaveLength(3);
    act(() => {
      within(card()).getByRole('slider').focus();
    });
    await user.keyboard('{Home}');
    expect(card().querySelectorAll('svg circle[r="4.5"]')).toHaveLength(3);
  });

  it('takes away a member unticked, the color freed going to the next added', async () => {
    const { user } = await open();
    await add(user, 'Chloé', 'Alice');
    await add(user, 'Chloé');
    expect(lines().map(([, color]) => color)).toStrictEqual(['person', 'added2']);
    await add(user, 'Chloé');
    expect(lines().map(([[name], color]) => [name, color])).toStrictEqual([
      ['Moi', 'person'],
      ['Chloé', 'added1'],
      ['Alice', 'added2'],
    ]);
  });

  it('takes a curve away by the cross of its line, mine without one, the day touched still read and the focus on « Ajouter »', async () => {
    const { user } = await open();
    await add(user, 'Chloé', 'Alice');
    act(() => {
      within(card()).getByRole('slider').focus();
    });
    await user.keyboard('{Home}');
    expect(within(card()).getAllByRole('button', { name: /^Retirer / })).toHaveLength(2);
    await user.click(within(card()).getByRole('button', { name: 'Retirer Chloé' }));
    expect(lines().map(([[name], color]) => [name, color])).toStrictEqual([
      ['Moi', 'person'],
      ['Alice', 'added2'],
    ]);
    expect(reading()[0]).toBe('Au 20 octobre 2026, le jour touché :Voir ce jour');
    expect(document.activeElement).toBe(within(card()).getByRole('button', { name: 'Ajouter des courbes' }));
  });

  it('lets the person shown leave the curves added, and keeps them from tab to tab', async () => {
    const { user } = await open();
    await add(user, 'Chloé', 'Alice');
    await user.click(screen.getByRole('button', { name: 'Statistiques de moi, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chloé' }));
    expect(lines().map(([[name]]) => name)).toStrictEqual(['Chloé', 'Alice']);
    // The grid leaves the person shown out.
    await user.click(within(card()).getByRole('button', { name: 'Ajouter des courbes' }));
    expect(within(grid()).queryByRole('button', { name: 'Chloé' })).toBeNull();
    await user.click(within(grid()).getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    await user.click(screen.getByRole('link', { name: 'Stats' }));
    expect(lines().map(([[name]]) => name)).toStrictEqual(['Chloé', 'Alice']);
    // Back to me: Chloé is no longer added.
    await user.click(screen.getByRole('button', { name: 'Statistiques de Chloé, changer de personne' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Bruno (moi)' }));
    expect(lines().map(([[name]]) => name)).toStrictEqual(['Moi', 'Alice']);
  });

  it('adds four members at most, the others unavailable', async () => {
    const group = groupResponseSchema.parse({
      ...testGroup,
      members: [...testGroup.members, ...['Denis', 'Emma', 'Fanny'].map((name, index) => ({ id: `m${String(index + 4)}`, name }))],
    });
    const { user } = await openAsBruno(token, '/statistiques', { more, group });
    await add(user, 'Alice', 'Chloé', 'Denis');
    await user.click(within(card()).getByRole('button', { name: 'Ajouter des courbes' }));
    expect(within(grid()).queryByText('4 au plus')).toBeNull();
    await user.click(within(grid()).getByRole('button', { name: 'Emma' }));
    expect(within(grid()).getByText('4 au plus')).toBeDefined();
    expect(within(grid()).getByRole('button', { name: 'Fanny' }).hasAttribute('disabled')).toBe(true);
    expect(within(grid()).getByRole('button', { name: 'Alice' }).hasAttribute('disabled')).toBe(false);
    await user.click(within(grid()).getByRole('button', { name: 'OK' }));
    expect(lines().map(([, color]) => color)).toStrictEqual(['person', 'added1', 'added2', 'added3', 'added4']);
  });
});
