import { memberIdSchema, tagTypeIdSchema } from '@la-pince/core';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { liveOperations } from '../model/group.ts';
import { NO_FILTER } from '../model/listFilter.ts';
import { tagSpending } from '../model/stats.ts';
import { change } from '../testing/fake-server.ts';
import { tag, tagType } from '../testing/group.ts';
import { ChartTouchProvider } from './chartTouch.tsx';
import { TagBars } from './StatsTags.tsx';

// The touch of the charts, around the block as the tab draws it; its links are those of the tab's tests.
const wrapper = ({ children }: { readonly children: ReactNode }) => (
  <ChartTouchProvider filter={NO_FILTER} person={memberIdSchema.parse('m2')} link={() => ({ filter: NO_FILTER, count: 0 })} follow={vi.fn()}>
    {children}
  </ChartTouchProvider>
);

// « Catégorie » with eight tags, from 8,00 € down to 1,00 €, « Lieu » with one, never carried, and an expense of 10,00 € without a tag.
const names = ['Courses', 'Resto', 'Transport', 'Bar', 'Sorties', 'Logement', 'Cadeaux', 'Santé'];
const groupTags = {
  tagTypes: [tagType('category', 'Catégorie', 215), tagType('place', 'Lieu', 15)],
  tags: [...names.map((name, index) => tag(`t-${String(index)}`, 'category', name)), tag('t-lake', 'place', 'Lac')],
};
const operations = liveOperations(
  [
    ...names.map((_name, index) =>
      change({ id: `op-${String(index)}`, date: '2026-11-01', lines: [['m1', (8 - index) * 100]], tags: { category: `t-${String(index)}` } }),
    ),
    change({ id: 'op-plain', date: '2026-11-02', lines: [['m1', 1_000]] }),
  ],
  new Set(),
  groupTags,
);
const blocks = groupTags.tagTypes.map((type) => ({ type, spending: tagSpending(operations, type.id, groupTags.tags) }));
const plain = (text: string | null) => (text ?? '').replace(/\s/g, ' ');
const rows = () =>
  within(screen.getByRole('region', { name: 'Par étiquette' }))
    .getAllByRole('listitem')
    .map((item) => plain(item.querySelector('span')?.textContent ?? ''));
const line = (name: string) =>
  plain(
    within(screen.getByRole('region', { name: 'Par étiquette' }))
      .getAllByRole('listitem')
      .find((item) => item.textContent.startsWith(name))?.textContent ?? null,
  );
/** The width of the bar of each line. */
const bars = () =>
  [...screen.getByRole('region', { name: 'Par étiquette' }).querySelectorAll<HTMLElement>('li [style*="width"]')].map((bar) => bar.style.width);

describe('the tags of a type', () => {
  it('folds the tags past the sixth into one line, unfolded in place, the table giving them all', async () => {
    const user = userEvent.setup();
    render(<TagBars blocks={blocks} chosen={undefined} onChoose={vi.fn()} />, { wrapper });
    expect(rows()).toStrictEqual(['Courses', 'Resto', 'Transport', 'Bar', 'Sorties', 'Logement', '2 autres étiquettes', 'Sans catégorie']);
    // 3,00 € of 46,00 €: the percents of Cadeaux and Santé in the table, 4 % and 2 %, each tag keeping its percent folded or not.
    expect(line('2 autres')).toBe('2 autres étiquettes3,00 €6 %');
    expect(line('Sorties')).toBe('Sorties4,00 €9 %');
    expect(plain(screen.getByRole('region', { name: 'Par étiquette' }).querySelector('p')?.textContent ?? null)).toBe('46,00 € 9 dépenses');
    // The longest bar, that of the 10,00 € without a tag, fills its line; the others by their amount.
    expect(bars()).toStrictEqual(['80%', '70%', '60%', '50%', '40%', '30%', '30%', '100%']);
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: 'Voir les 8 étiquettes' }));
    expect(rows()).toStrictEqual([...names, 'Sans catégorie']);
    expect([line('Sorties'), line('Cadeaux'), line('Santé')]).toStrictEqual(['Sorties4,00 €9 %', 'Cadeaux2,00 €4 %', 'Santé1,00 €2 %']);
    await user.click(screen.getByRole('button', { name: 'Voir moins' }));
    expect(rows()).toHaveLength(8);
  });

  it('opens every tag of the folded line', async () => {
    const user = userEvent.setup();
    const link = vi.fn(() => ({ filter: NO_FILTER, count: 2 }));
    render(<TagBars blocks={blocks} chosen={undefined} onChoose={vi.fn()} />, {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <ChartTouchProvider filter={NO_FILTER} person={memberIdSchema.parse('m2')} link={link} follow={vi.fn()}>
          {children}
        </ChartTouchProvider>
      ),
    });
    await user.click(screen.getByRole('button', { name: /^2 autres étiquettes : / }));
    expect(link).toHaveBeenLastCalledWith({ kind: 'tags', type: 'category', tags: ['t-6', 't-7'] });
    expect(screen.getByRole('link', { name: 'Voir ces 2 dépenses' })).toBeDefined();
  });

  it('shows a type chosen without a tag in the filters all in « Sans », and the first type with one when the chosen type is gone', () => {
    const { unmount } = render(<TagBars blocks={blocks} chosen={tagTypeIdSchema.parse('place')} onChoose={vi.fn()} />, { wrapper });
    expect(rows()).toStrictEqual(['Sans lieu']);
    expect(plain(within(screen.getByRole('table')).getAllByRole('row').at(-1)?.textContent ?? null)).toBe('Sans lieu946,00 €100 %');
    expect(bars()).toStrictEqual(['100%']);
    unmount();
    render(<TagBars blocks={blocks} chosen={tagTypeIdSchema.parse('gone')} onChoose={vi.fn()} />, { wrapper });
    expect(screen.getByRole('button', { name: 'Répartition par Catégorie, changer de type' })).toBeDefined();
  });

  it('keeps apart tags whose ids are those of the lines it adds', () => {
    const named = { tagTypes: groupTags.tagTypes, tags: [tag('without', 'category', 'Courses'), tag('others', 'category', 'Transport')] };
    const kept = liveOperations(
      [
        change({ id: 'op-a', date: '2026-11-01', lines: [['m1', 300]], tags: { category: 'without' } }),
        change({ id: 'op-b', date: '2026-11-01', lines: [['m1', 200]], tags: { category: 'others' } }),
        change({ id: 'op-c', date: '2026-11-01', lines: [['m1', 100]] }),
      ],
      new Set(),
      named,
    );
    const spending = tagSpending(kept, tagTypeIdSchema.parse('category'), named.tags);
    render(<TagBars blocks={[{ type: tagType('category', 'Catégorie', 215), spending }]} chosen={undefined} onChoose={vi.fn()} />, { wrapper });
    expect([line('Courses'), line('Transport'), line('Sans')]).toStrictEqual([
      'Courses3,00 €50 %',
      'Transport2,00 €33 %',
      'Sans catégorie1,00 €17 %',
    ]);
  });

  it('is left out when no expense carries a tag, whatever the type chosen', () => {
    const untagged = groupTags.tagTypes.map((type) => ({ type, spending: tagSpending(operations.slice(0, 1), type.id, []) }));
    const { container } = render(<TagBars blocks={untagged} chosen={tagTypeIdSchema.parse('place')} onChoose={vi.fn()} />, { wrapper });
    expect(container.childElementCount).toBe(0);
  });

  it('tells the type chosen in the sheet, which closes', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<TagBars blocks={blocks} chosen={undefined} onChoose={onChoose} />, { wrapper });
    await user.click(screen.getByRole('button', { name: 'Répartition par Catégorie, changer de type' }));
    const sheet = screen.getByRole('dialog', { name: 'Répartir par' });
    expect(
      within(sheet)
        .getAllByRole('button')
        .map((button) => plain(button.textContent)),
    ).toStrictEqual(['Catégorie8 étiquettes', 'LieuAucune dans ces filtres']);
    await user.click(within(sheet).getByRole('button', { name: /^Lieu/ }));
    expect(onChoose).toHaveBeenCalledWith('place');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
