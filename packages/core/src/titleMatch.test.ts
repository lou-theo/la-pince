import { describe, expect, it } from 'vitest';

import { holdsEveryTypedWord, searchWords, titleWords, wordsOf } from './titleMatch.ts';

describe('searchWords', () => {
  it('compares words without case, accents, invisible characters nor plural', () => {
    expect(searchWords('Pâtes​ FRAÎCHES')).toStrictEqual(['pate', 'fraiche']);
    expect(searchWords('petit-déjeuner, 2 croissants')).toStrictEqual(['petit', 'dejeuner', '2', 'croissant']);
  });

  it('writes ligatures apart and takes “-aux” for the plural of “-al”', () => {
    expect(searchWords('Bœuf, journaux, bateaux')).toStrictEqual(['boeuf', 'journal', 'bateau']);
  });

  it('keeps the last letter of short words, which a plural would not explain', () => {
    expect(searchWords('bus gaz')).toStrictEqual(['bus', 'gaz']);
  });

  it('gives no word for a text of spaces and signs', () => {
    expect(searchWords(' - ! ')).toStrictEqual([]);
  });
});

describe('holdsEveryTypedWord', () => {
  const holds = (title: string, text: string) => holdsEveryTypedWord(titleWords(title, false), wordsOf([text]));

  it('needs every word of the title, linking words left out', () => {
    expect(holds('courses de la semaine', 'Courses semaine')).toBe(true);
    expect(holds('courses essence ', 'Courses')).toBe(false);
  });

  it('reads the word being typed as the start of a word, and a word typed in full as a whole word', () => {
    expect(holds('Pé', 'Péages A7')).toBe(true);
    expect(holds('Pé ', 'Péages A7')).toBe(false);
    expect(holds('Péages', 'péage')).toBe(true);
  });
});
