import { describe, expect, it } from 'vitest';

import catalogData from '../generated/emoji-catalog.json' with { type: 'json' };
import { emojiSchema } from './emoji.ts';
import { type EmojiCatalog, emojiCatalogSchema, HOUSE_WORDS, type PastOperation, searchWords, suggestEmoji } from './emojiSuggestion.ts';
import { type GroupEmoji, groupEmojiSchema } from './groupEmoji.ts';

const catalog = emojiCatalogSchema.parse(catalogData);
const emoji = (value: unknown) => emojiSchema.parse(value);
const groupEmoji = (value: unknown): GroupEmoji => groupEmojiSchema.parse(value);
const image = 'AAAAAAAAAAAAAAAAAAAAAA';

const tinyCatalog: EmojiCatalog = emojiCatalogSchema.parse({
  source: 'test',
  sections: [{ fr: 'Nourriture', en: 'Food' }],
  emoji: [
    { emoji: '🍇', section: 0, version: 0.6, fr: ['raisin', 'fruit'], en: ['grapes', 'fruit'] },
    { emoji: '🍈', section: 0, version: 0.6, fr: ['melon', 'fruit'], en: ['melon'] },
    { emoji: '🥕', section: 0, version: 1, fr: ['carotte', 'légume'], en: ['carrot', 'vegetable'] },
    { emoji: '🗿', section: 0, version: 1, fr: ['moaï', 'de', 'la'], en: ['moai'] },
  ],
});

const first = (title: string, history: readonly PastOperation[] = [], extra: Partial<Parameters<typeof suggestEmoji>[1]> = {}) =>
  suggestEmoji(title, { history, groupEmoji: [], catalog, ...extra }).slice(0, 3);

describe('the generated catalog', () => {
  it('lists every emoji once, skin tones left out, with French and English words', () => {
    expect(catalog.source).toMatch(/^emojibase-data /);
    expect(new Set(catalog.emoji.map((entry) => entry.emoji)).size).toBe(catalog.emoji.length);
    expect(catalog.emoji.length).toBeGreaterThan(1800);
    expect(catalog.emoji.some((entry) => /[\u{1F3FB}-\u{1F3FF}]/u.test(entry.emoji))).toBe(false);
    expect(catalog.emoji.find((entry) => entry.emoji === '🧀')?.fr).toContain('fromage');
    expect(catalog.emoji.every((entry) => entry.section < catalog.sections.length)).toBe(true);
  });

  it('holds every emoji of the house words, so that the picker can show them', () => {
    const known = new Set<string>(catalog.emoji.map((entry) => entry.emoji));
    expect(HOUSE_WORDS.filter(([house]) => !known.has(house))).toStrictEqual([]);
  });
});

describe('searchWords', () => {
  it('compares words without case, accents, invisible characters nor plural', () => {
    expect(searchWords('Pâtes​ FRAÎCHES')).toStrictEqual(['pate', 'fraiche']);
    expect(searchWords('petit-déjeuner, 2 croissants')).toStrictEqual(['petit', 'dejeuner', '2', 'croissant']);
  });

  it('gives each house word as one search word, so that no part of it alone brings its emoji', () => {
    expect(HOUSE_WORDS.flatMap(([, words]) => words).filter((word) => searchWords(word).length !== 1)).toStrictEqual([]);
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

describe('suggestEmoji', () => {
  it('finds the words of expenses that Unicode misses, before Unicode', () => {
    expect(first('Resto').at(0)).toBe('🍽️');
    expect(first('Raclette chez Paul').at(0)).toBe('🧀');
    expect(first('Courses de la semaine').at(0)).toBe('🛒');
    expect(first('Péage A6').at(0)).toBe('🛣️');
    expect(first('Jeu vidéo').at(0)).toBe('🎮');
    expect(first('Petit cadeau').at(0)).toBe('🎁');
  });

  it('falls back on the names and keywords of Unicode, in French and in English', () => {
    expect(first('girafe')).toContain('🦒');
    expect(first('giraffe ')).toContain('🦒');
  });

  it('takes the last word as a prefix while it is typed, and whole once written in full', () => {
    expect(first('piz').at(0)).toBe('🍕');
    expect(suggestEmoji('piz', { history: [], groupEmoji: [], catalog }, true)).toStrictEqual([]);
    expect(first('piz ')).toStrictEqual([]);
    expect(first('piz\u200B')).toStrictEqual(first('piz'));
    expect(first('pe\u0301')).toStrictEqual(first('pé'));
    expect(first('pé')).not.toStrictEqual([]);
  });

  it('puts the candidates that meet more words in full first', () => {
    const suggestions = suggestEmoji('fruit melon', { history: [], groupEmoji: [], catalog: tinyCatalog }, true);
    // The house words come first whatever their score: 🍎 is theirs for “fruit”.
    expect(suggestions).toStrictEqual(['🍎', '🍈', '🍇']);
  });

  it('puts a word met in full before one met by its beginning only', () => {
    expect(suggestEmoji('fruit caro', { history: [], groupEmoji: [], catalog: tinyCatalog })).toStrictEqual(['🍎', '🍇', '🍈', '🥕']);
  });

  it('ignores the linking words of a title, even when Unicode lists them', () => {
    expect(suggestEmoji('de la', { history: [], groupEmoji: [], catalog: tinyCatalog }, true)).toStrictEqual([]);
  });

  it('brings back first the emoji of earlier operations whose title holds every word typed, the most used first', () => {
    const history: PastOperation[] = [
      { title: 'Courses Carrefour', emoji: emoji('🧺') },
      { title: 'Courses', emoji: emoji('🛍️') },
      { title: 'Courses Carrefour', emoji: emoji('🧺') },
      { title: 'Essence', emoji: emoji('🚙') },
      { title: 'Courses essence', emoji: emoji('🚚') },
      { title: 'Courses sans emoji' },
    ];
    expect(first('courses', history)).toStrictEqual(['🧺', '🚚', '🛍️']);
    expect(first('courses carre', history).slice(0, 2)).toStrictEqual(['🧺', '🛒']);
    expect(first('courses essence', history).at(0)).toBe('🚚');
  });

  it('breaks a tie of uses by the most recent', () => {
    const history: PastOperation[] = [
      { title: 'Pizza', emoji: emoji('🍕') },
      { title: 'Pizza', emoji: emoji('🫓') },
    ];
    expect(first('pizza', history).slice(0, 2)).toStrictEqual(['🫓', '🍕']);
  });

  it('offers the emoji of the group by their name and keywords, after the history and before the house words', () => {
    const chopin = groupEmoji({ id: 'chopin', name: 'Chop’in', keywords: ['bière', 'bar'], image });
    const gone = groupEmoji({ id: 'gone', name: 'Bar disparu', keywords: [], deleted: true });
    const sources = { history: [{ title: 'Bar du coin', emoji: emoji('🍸') }], groupEmoji: [chopin, gone], catalog };
    expect(suggestEmoji('bar', sources).slice(0, 3)).toStrictEqual(['🍸', { group: 'chopin' }, '🍻']);
    expect(suggestEmoji('chop', sources).at(0)).toStrictEqual({ group: 'chopin' });
  });

  it('follows a deleted emoji of the group to its replacement, and leaves out one deleted for none', () => {
    const groupEmojiList = [
      groupEmoji({ id: 'truck', name: 'Truck', keywords: [], image }),
      groupEmoji({ id: 'old', name: 'Old', keywords: [], deleted: true, replacement: { group: 'truck' } }),
      groupEmoji({ id: 'gone', name: 'Gone', keywords: [], deleted: true }),
    ];
    const history: PastOperation[] = [
      { title: 'Burger', emoji: emoji({ group: 'old' }) },
      { title: 'Burger', emoji: emoji({ group: 'gone' }) },
      { title: 'Burger', emoji: emoji({ group: 'unknown' }) },
    ];
    expect(suggestEmoji('burger', { history, groupEmoji: groupEmojiList, catalog }).slice(0, 2)).toStrictEqual([{ group: 'truck' }, '🍔']);
  });

  it('gives each emoji once', () => {
    const suggestions = first('pizza', [{ title: 'Pizza', emoji: emoji('🍕') }]);
    expect(suggestions.filter((entry) => entry === '🍕')).toHaveLength(1);
  });

  it('answers from the other sources while the catalog is not loaded', () => {
    expect(suggestEmoji('resto', { history: [], groupEmoji: [] })).toStrictEqual(['🍽️']);
    expect(suggestEmoji('girafe', { history: [], groupEmoji: [] })).toStrictEqual([]);
  });

  it('gives for an empty title the emoji the group uses most, then the most recent', () => {
    const history: PastOperation[] = [
      { title: 'Resto', emoji: emoji('🍽️') },
      { title: 'Courses', emoji: emoji('🛒') },
      { title: 'Courses', emoji: emoji('🛒') },
      { title: 'Apéro', emoji: emoji('🍻') },
      { title: 'Sans' },
    ];
    expect(suggestEmoji('', { history, groupEmoji: [], catalog })).toStrictEqual(['🛒', '🍻', '🍽️']);
    expect(suggestEmoji('  ', { history: [], groupEmoji: [], catalog })).toStrictEqual([]);
  });
});
