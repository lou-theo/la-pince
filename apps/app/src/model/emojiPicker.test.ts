import { type EmojiCatalog, emojiCatalogSchema, emojiSchema, type GroupEmoji, groupEmojiSchema, type SuggestionSources } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { drawnCatalog, emojiKey, emojiName, emojiRows, hasColor, historyOf, isSearch, pickerSections } from './emojiPicker.ts';
import { liveOperations } from './group.ts';

const emoji = (value: unknown) => emojiSchema.parse(value);
const image = 'AAAAAAAAAAAAAAAAAAAAAA';

const catalog: EmojiCatalog = emojiCatalogSchema.parse({
  source: 'test',
  sections: [
    { fr: 'smileys et émotions', en: 'smileys & emotion' },
    { fr: 'nourriture et boissons', en: 'food & drink' },
    { fr: 'composants', en: 'components' },
  ],
  emoji: [
    { emoji: '😀', section: 0, version: 1, fr: ['visage rieur'], en: ['grinning face'] },
    { emoji: '🥲', section: 0, version: 13, fr: ['visage souriant avec une larme'], en: ['smiling face with tear'] },
    { emoji: '🫠', section: 0, version: 14, fr: ['visage qui fond'], en: ['melting face'] },
    { emoji: '🍕', section: 1, version: 1, fr: ['pizza'], en: ['pizza'] },
    { emoji: '🍺', section: 1, version: 1, fr: ['chope de bière', 'bière'], en: ['beer mug', 'beer'] },
    { emoji: '🍻', section: 1, version: 1, fr: ['chopes de bière', 'bière'], en: ['clinking beer mugs'] },
    // Two characters: never the sample of its version.
    { emoji: '🫗', section: 1, version: 14, fr: ['verser un liquide'], en: ['pouring liquid'] },
    { emoji: '🧑‍🍳', section: 1, version: 12.1, fr: ['cuisinier'], en: ['cook'] },
  ],
});

const groupEmoji: GroupEmoji[] = [
  groupEmojiSchema.parse({ id: 'e1', name: 'Tête de Basile', keywords: ['pizzaiolo'], image }),
  groupEmojiSchema.parse({ id: 'e2', name: 'Vieux bar', keywords: [], deleted: true, replacement: '🍺' }),
];

const operations = liveOperations([
  change({ id: 'a', date: '2026-11-01', title: 'Pizza du vendredi', emoji: '🍕' }),
  change({ id: 'b', date: '2026-11-02', title: 'Bières', emoji: '🍻' }),
  change({ id: 'c', date: '2026-11-03', title: 'Bières au bar', emoji: '🍻' }),
  change({ id: 'd', date: '2026-11-04', title: 'Remboursement', kind: 'reimbursement', emoji: '🤝' }),
]);

const sources: SuggestionSources = { history: historyOf(operations), groupEmoji, catalog };

describe('historyOf', () => {
  it('gives the expenses the oldest first, a reimbursement left out', () => {
    expect(historyOf(operations)).toStrictEqual([
      { title: 'Pizza du vendredi', emoji: '🍕' },
      { title: 'Bières', emoji: '🍻' },
      { title: 'Bières au bar', emoji: '🍻' },
    ]);
  });
});

describe('emojiKey', () => {
  it('tells an emoji of Unicode from one of the group', () => {
    expect(emojiKey(emoji('🍕'))).toBe('🍕');
    expect(emojiKey(emoji({ group: 'e1' }))).toBe('group:e1');
  });
});

describe('emojiRows', () => {
  it('greys the emoji the group uses most while nothing is typed, none selected', () => {
    expect(emojiRows(sources)('', undefined)).toStrictEqual({ emoji: ['🍻', '🍕'], selected: undefined, faded: true });
    expect(emojiRows(sources)('  ', undefined).faded).toBe(true);
  });

  it('selects the first emoji the title suggests, the most used after it to keep the row full', () => {
    expect(emojiRows(sources)('Bière', undefined)).toStrictEqual({ emoji: ['🍻', '🍺', '🍕'], selected: '🍻', faded: false });
  });

  it('puts the emoji chosen first when the row lacks it and keeps it selected, whatever the title', () => {
    const chosen = emoji({ group: 'e1' });
    expect(emojiRows(sources)('Bière', chosen)).toStrictEqual({ emoji: [chosen, '🍻', '🍺', '🍕'], selected: chosen, faded: false });
    expect(emojiRows(sources)('', chosen).faded).toBe(false);
  });

  it('leaves the emoji chosen in the row at its place', () => {
    expect(emojiRows(sources)('Bière', emoji('🍕'))).toStrictEqual({ emoji: ['🍻', '🍺', '🍕'], selected: '🍕', faded: false });
  });

  it('selects nothing for a title that meets no emoji, the most used shown in color', () => {
    expect(emojiRows(sources)('Zzz', undefined)).toStrictEqual({ emoji: ['🍻', '🍕'], selected: undefined, faded: false });
  });

  it('keeps four emoji at most', () => {
    expect(emojiRows(sources)('pizza bière', emoji('😀')).emoji).toHaveLength(4);
  });

  it('reads a row again only when its title or its emoji changes', () => {
    const rowOf = emojiRows(sources);
    const row = rowOf('Bière', undefined);
    expect(rowOf('Bière', undefined)).toBe(row);
    expect(rowOf('Bières', undefined)).not.toBe(row);
    expect(rowOf('Bières', emoji('🍕')).selected).toBe('🍕');
  });
});

describe('pickerSections', () => {
  it('offers what the title suggests, the most used, the emoji of the group alive, then the sections of Unicode with an emoji', () => {
    expect(pickerSections('Pizza', '', sources)).toStrictEqual([
      { kind: 'title', emoji: ['🍕', { group: 'e1' }] },
      { kind: 'frequent', emoji: ['🍻', '🍕'] },
      { kind: 'group', emoji: [{ group: 'e1' }] },
      { kind: 'standard', section: 0, emoji: ['😀', '🥲', '🫠'] },
      { kind: 'standard', section: 1, emoji: ['🍕', '🍺', '🍻', '🫗', '🧑‍🍳'] },
    ]);
  });

  it('reads the sections of a catalog once', () => {
    const [, , , smileys] = pickerSections('', '', sources);
    expect(pickerSections('', '', sources)[3]).toBe(smileys);
  });

  it('leaves out the title without words and the sections of Unicode until the catalog is loaded', () => {
    expect(pickerSections(' ', '', { ...sources, catalog: undefined }).map((section) => section.kind)).toStrictEqual(['frequent', 'group']);
  });

  it('splits what a search finds between the emoji of the group and those of Unicode, in French or in English', () => {
    expect(pickerSections('Bières', 'piz', sources)).toStrictEqual([
      { kind: 'foundGroup', emoji: [{ group: 'e1' }] },
      { kind: 'found', emoji: ['🍕'] },
    ]);
    expect(pickerSections('', 'beer', sources)).toStrictEqual([{ kind: 'found', emoji: ['🍺', '🍻'] }]);
    expect(pickerSections('', 'xyz', sources)).toStrictEqual([]);
  });

  it('leaves out an excluded emoji from every section, a section it emptied included', () => {
    expect(pickerSections('Pizza', '', sources, emoji({ group: 'e1' }))).toStrictEqual([
      { kind: 'title', emoji: ['🍕'] },
      { kind: 'frequent', emoji: ['🍻', '🍕'] },
      { kind: 'standard', section: 0, emoji: ['😀', '🥲', '🫠'] },
      { kind: 'standard', section: 1, emoji: ['🍕', '🍺', '🍻', '🫗', '🧑‍🍳'] },
    ]);
    expect(pickerSections('', 'piz', sources, emoji('🍕'))).toStrictEqual([{ kind: 'foundGroup', emoji: [{ group: 'e1' }] }]);
    expect(pickerSections('', '', sources, emoji('🍺'))[3]).toStrictEqual({ kind: 'standard', section: 1, emoji: ['🍕', '🍻', '🫗', '🧑‍🍳'] });
  });
});

describe('emojiName', () => {
  it('names an emoji of the group by its name and one of Unicode by its French name', () => {
    expect(emojiName(emoji({ group: 'e1' }), groupEmoji, catalog)).toBe('Tête de Basile');
    expect(emojiName(emoji({ group: 'e9' }), groupEmoji, catalog)).toBe('');
    expect(emojiName(emoji('🍺'), groupEmoji, catalog)).toBe('chope de bière');
  });

  it('names an emoji by itself while the catalog is not loaded, or when the catalog lacks it', () => {
    expect(emojiName(emoji('🍺'), groupEmoji, undefined)).toBe('🍺');
    expect(emojiName(emoji('🦖'), groupEmoji, catalog)).toBe('🦖');
  });
});

describe('drawnCatalog', () => {
  const versions = (drawn: EmojiCatalog) => [...new Set(drawn.emoji.map((entry) => entry.version))];

  it('keeps the whole catalog when the phone draws the newest emoji, or none at all', () => {
    expect(drawnCatalog(catalog, () => true)).toBe(catalog);
    expect(drawnCatalog(catalog, () => false)).toBe(catalog);
  });

  it('leaves out the emoji of the versions after the newest drawn, a version without a sample following the one before it', () => {
    const drawn = drawnCatalog(catalog, (sample) => sample !== '🫠');
    expect(versions(drawn)).toStrictEqual([1, 13, 12.1]);
    expect(drawnCatalog(catalog, (sample) => sample === '😀').emoji.map((entry) => entry.emoji)).toStrictEqual(['😀', '🍕', '🍺', '🍻', '🧑‍🍳']);
  });
});

describe('hasColor', () => {
  it('tells pixels of a color from those of a grey or transparent', () => {
    expect(hasColor([0, 0, 0, 255, 128, 128, 128, 255])).toBe(false);
    expect(hasColor([200, 0, 0, 0])).toBe(false);
    expect(hasColor([0, 0, 0, 255, 200, 0, 0, 255])).toBe(true);
    expect(hasColor([10, 10, 20, 255])).toBe(true);
  });
});

describe('isSearch', () => {
  it('looks for words, not for an emoji or a sign typed alone', () => {
    expect(isSearch('pi')).toBe(true);
    expect(isSearch(' ? ')).toBe(false);
    expect(isSearch('🍕')).toBe(false);
  });
});
