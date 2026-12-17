import { describe, expect, it } from 'vitest';

import { refundSuggester } from './refundSuggestion.ts';

// From the newest to the oldest.
const suggest = (titles: readonly string[], typed: string) => refundSuggester(titles.map((title) => ({ title })))(typed).map(({ title }) => title);

describe('refundSuggester', () => {
  it('finds an expense by one word of the title, being typed or not', () => {
    const titles = ['Courses', 'Chalet', 'Train'];
    expect(suggest(titles, 'cha')).toStrictEqual(['Chalet']);
    expect(suggest(titles, 'Remboursement chalet')).toStrictEqual(['Chalet']);
    expect(suggest(titles, 'Concert')).toStrictEqual([]);
    expect(suggest(titles, '')).toStrictEqual([]);
  });

  it('offers two at most, the newest first when nothing else tells them apart', () => {
    const suggester = refundSuggester([
      { title: 'Chalet', day: 3 },
      { title: 'Chalet', day: 2 },
      { title: 'Chalet', day: 1 },
    ]);
    expect(suggester('chalet').map(({ day }) => day)).toStrictEqual([3, 2]);
  });

  it('puts first the expense that meets the most words, then the one most of whose words are met', () => {
    expect(suggest(['Péage du chalet', 'Caution du chalet'], 'caution chalet')).toStrictEqual(['Caution du chalet', 'Péage du chalet']);
    expect(suggest(['Caution', 'Caution du chalet'], 'caution cha')).toStrictEqual(['Caution du chalet', 'Caution']);
    expect(suggest(['Caution voiture', 'Chalet'], 'Caution chalet')).toStrictEqual(['Chalet', 'Caution voiture']);
    expect(suggest(['Chaletière', 'Chalet'], 'chalet')).toStrictEqual(['Chalet', 'Chaletière']);
  });

  it('leaves the linking words out, in the title and in the expense', () => {
    expect(suggest(['Courses de la semaine'], 'Billet de la loterie')).toStrictEqual([]);
    expect(suggest(['Caution voiture rouge', 'Caution de la voiture'], 'caution ')).toStrictEqual(['Caution de la voiture', 'Caution voiture rouge']);
    // An expense named by a linking word alone is met while it is typed.
    expect(suggest(['La'], 'la')).toStrictEqual(['La']);
  });
});
