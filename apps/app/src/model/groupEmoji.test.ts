import { type Emoji, emojiSchema, type GroupEmoji, groupEmojiIdSchema, groupEmojiSchema, MAX_EMOJI_KEYWORDS } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import type { OperationView } from './group.ts';
import {
  addKeyword,
  aliveByName,
  emojiUseOf,
  emojiUses,
  fitInSquare,
  hasOpaqueEdges,
  nameTakenBy,
  REPLACEMENT_CHOICES,
  replacementChoices,
  searchGroupEmoji,
} from './groupEmoji.ts';

const image = 'AAAAAAAAAAAAAAAAAAAAAA';
const id = (value: string) => groupEmojiIdSchema.parse(value);
const alive = (emojiId: string, name: string, keywords: string[] = []) => groupEmojiSchema.parse({ id: emojiId, name, keywords, image });
const groupEmoji: GroupEmoji[] = [
  alive('e1', 'Tête de Basile', ['chef']),
  alive('e2', 'canard de bain'),
  groupEmojiSchema.parse({ id: 'e3', name: 'Ancien logo', keywords: [], deleted: true, replacement: { group: 'e1' } }),
  groupEmojiSchema.parse({ id: 'e4', name: 'Vieux bar', keywords: [], deleted: true, replacement: '🍺' }),
  alive('e5', 'Éclair'),
];

describe('the square of the image', () => {
  it('brings the longest side down to 256 px, the other in proportion, centered', () => {
    expect(fitInSquare(600, 300)).toStrictEqual({ side: 256, x: 0, y: 64, width: 256, height: 128, reduced: true });
    expect(fitInSquare(300, 1200)).toStrictEqual({ side: 256, x: 96, y: 0, width: 64, height: 256, reduced: true });
  });

  it('never enlarges a smaller picture, and keeps a pixel of a very thin one', () => {
    expect(fitInSquare(80, 40)).toStrictEqual({ side: 80, x: 0, y: 20, width: 80, height: 40, reduced: false });
    expect(fitInSquare(256, 256)).toStrictEqual({ side: 256, x: 0, y: 0, width: 256, height: 256, reduced: false });
    expect(fitInSquare(5000, 2)).toStrictEqual({ side: 256, x: 0, y: 127, width: 256, height: 1, reduced: true });
  });
});

describe('the warning of a background', () => {
  /** The pixels of a square of `side`, transparent, with the rectangle `fitted` filled at `alpha` and `holes` of its pixels transparent. */
  const pixels = (fitted: ReturnType<typeof fitInSquare>, alpha: (column: number, row: number) => number) => {
    const rgba = new Uint8ClampedArray(fitted.side * fitted.side * 4);
    for (let row = fitted.y; row < fitted.y + fitted.height; row += 1) {
      for (let column = fitted.x; column < fitted.x + fitted.width; column += 1) {
        rgba[(row * fitted.side + column) * 4 + 3] = alpha(column, row);
      }
    }
    return rgba;
  };

  it('warns for a picture whose edge is opaque, the margins of the square aside', () => {
    const fitted = fitInSquare(600, 300);
    expect(
      hasOpaqueEdges(
        pixels(fitted, () => 255),
        fitted,
      ),
    ).toBe(true);
    expect(
      hasOpaqueEdges(
        pixels(fitted, () => 250),
        fitted,
      ),
    ).toBe(true);
  });

  it('does not warn for a cut-out picture, transparent or nearly along its edge', () => {
    const fitted = fitInSquare(10, 10);
    const disc = (column: number, row: number) => ((column - 4.5) ** 2 + (row - 4.5) ** 2 < 16 ? 255 : 0);
    expect(hasOpaqueEdges(pixels(fitted, disc), fitted)).toBe(false);
    expect(
      hasOpaqueEdges(
        pixels(fitted, () => 249),
        fitted,
      ),
    ).toBe(false);
  });

  it('warns from 90 % of the edge opaque, not below', () => {
    // An edge of 10 × 10 counts 36 pixels: 4 transparent leave 32 opaque (88.9 %), 3 leave 33 (91.7 %).
    const fitted = fitInSquare(10, 10);
    const holes = (count: number) => (column: number, row: number) => (row === 0 && column < count ? 0 : 255);
    expect(hasOpaqueEdges(pixels(fitted, holes(4)), fitted)).toBe(false);
    expect(hasOpaqueEdges(pixels(fitted, holes(3)), fitted)).toBe(true);
  });

  it('reads a picture of one pixel in width or in height without counting a pixel twice', () => {
    const line = fitInSquare(1, 5);
    expect(
      hasOpaqueEdges(
        pixels(line, (_column, row) => (row === 2 ? 0 : 255)),
        line,
      ),
    ).toBe(false);
    const dot = fitInSquare(1, 1);
    expect(
      hasOpaqueEdges(
        pixels(dot, () => 255),
        dot,
      ),
    ).toBe(true);
  });

  it('reads pixels missing from the data as transparent', () => {
    expect(hasOpaqueEdges(new Uint8ClampedArray(0), fitInSquare(10, 10))).toBe(false);
  });
});

describe('the uses of each emoji', () => {
  const operation = (kind: 'expense' | 'reimbursement', emoji: unknown, pending = false) =>
    ({ kind, emoji: emoji === undefined ? undefined : emojiSchema.parse(emoji), pending }) as OperationView;
  const operations = [
    operation('expense', { group: 'e1' }),
    operation('expense', { group: 'e1' }, true),
    // Deleted for e1: shown as e1.
    operation('expense', { group: 'e3' }),
    operation('expense', { group: 'e2' }),
    // A reimbursement shows 🤝 whatever it holds.
    operation('reimbursement', { group: 'e2' }),
    operation('expense', { group: 'e4' }),
    operation('expense', '🍕'),
    operation('expense', undefined),
    operation('expense', { group: 'unknown' }),
  ];

  it('counts the expenses that show it, those waiting and those of an emoji deleted for it included, reimbursements aside', () => {
    const uses = emojiUses(operations, groupEmoji, undefined);
    expect(emojiUseOf(uses, id('e1'))).toStrictEqual({ expenses: 3, icon: false });
    expect(emojiUseOf(uses, id('e2'))).toStrictEqual({ expenses: 1, icon: false });
    expect(emojiUseOf(uses, id('e5'))).toStrictEqual({ expenses: 0, icon: false });
    expect([...uses.keys()]).toStrictEqual(['e1', 'e2']);
  });

  it('counts the icon of the group, deleted for an emoji included, and no emoji for an icon of Unicode', () => {
    expect(emojiUseOf(emojiUses(operations, groupEmoji, emojiSchema.parse({ group: 'e5' })), id('e5'))).toStrictEqual({ expenses: 0, icon: true });
    expect(emojiUseOf(emojiUses(operations, groupEmoji, emojiSchema.parse({ group: 'e3' })), id('e1'))).toStrictEqual({ expenses: 3, icon: true });
    expect([...emojiUses(operations, groupEmoji, emojiSchema.parse('🏠')).values()].some((use) => use.icon)).toBe(false);
  });

  it('keeps the uses of the same lists and icon, and counts again when one changes', () => {
    const first = emojiUses(operations, groupEmoji, undefined);
    expect(emojiUses(operations, groupEmoji, undefined)).toBe(first);
    expect(emojiUses(operations, [...groupEmoji], undefined)).not.toBe(first);
    const icon = emojiSchema.parse({ group: 'e2' });
    const withIcon = emojiUses(operations, groupEmoji, icon);
    expect(withIcon).not.toBe(first);
    expect(emojiUses(operations, groupEmoji, icon)).toBe(withIcon);
  });
});

describe('the list of the emoji of the group', () => {
  it('keeps those alive, in the order of their names, accents and case aside', () => {
    expect(aliveByName(groupEmoji).map((emoji) => emoji.name)).toStrictEqual(['canard de bain', 'Éclair', 'Tête de Basile']);
  });

  it('finds an emoji by the start of the words of its name or keywords, every word searched, accents, case and plural aside', () => {
    const names = (query: string) => searchGroupEmoji(aliveByName(groupEmoji), query).map((emoji) => emoji.name);
    expect(names('tete bas')).toStrictEqual(['Tête de Basile']);
    expect(names('CHEFS')).toStrictEqual(['Tête de Basile']);
    expect(names('ecl')).toStrictEqual(['Éclair']);
    expect(names('bain tete')).toStrictEqual([]);
    expect(names('  ')).toStrictEqual(['canard de bain', 'Éclair', 'Tête de Basile']);
  });
});

describe('a name already taken', () => {
  it('names the emoji alive that has it, case, accents and spaces aside', () => {
    expect(nameTakenBy('  tete de BASILE ', groupEmoji)?.name).toBe('Tête de Basile');
    expect(nameTakenBy('eclair', groupEmoji)?.name).toBe('Éclair');
  });

  it('leaves out the emoji itself, the deleted ones and an empty name', () => {
    expect(nameTakenBy('Tête de Basile', groupEmoji, id('e1'))).toBeUndefined();
    expect(nameTakenBy('Ancien logo', groupEmoji)).toBeUndefined();
    expect(nameTakenBy('   ', groupEmoji)).toBeUndefined();
  });
});

describe('the keywords', () => {
  it('adds a keyword trimmed at the end', () => {
    expect(addKeyword(['apéro'], '  chef ')).toStrictEqual(['apéro', 'chef']);
  });

  it('cuts a keyword to 30 characters, never inside one', () => {
    expect(addKeyword([], `${'a'.repeat(29)}🍺🍺`)).toStrictEqual([`${'a'.repeat(29)}🍺`]);
  });

  it('keeps the list as it is for an empty text, a keyword already there, or a full list', () => {
    const keywords = ['Apéro'];
    expect(addKeyword(keywords, '   ')).toBe(keywords);
    expect(addKeyword(keywords, 'apero')).toBe(keywords);
    const full = Array.from({ length: MAX_EMOJI_KEYWORDS }, (_, index) => `mot ${String(index)}`);
    expect(addKeyword(full, 'encore')).toBe(full);
  });
});

describe('the replacements offered to an emoji deleted', () => {
  const bar = alive('e9', 'Bières', ['apéro']);
  const emoji = [...groupEmoji, bar, alive('e10', 'Bières du port')];
  const used = (times: number, value: Emoji) => Array.from({ length: times }, () => ({ title: 'Soirée', emoji: value }));
  const standard = (value: string) => emojiSchema.parse(value);
  const history = [...used(3, standard('🍕')), ...used(2, { group: id('e9') }), ...used(1, standard('🎳'))];

  it('offers what its name, then each keyword, suggests, then what the group uses most, each once and never itself', () => {
    expect(replacementChoices(bar, { history, groupEmoji: emoji })).toStrictEqual([
      { group: 'e10' },
      standard('🍺'),
      standard('🍻'),
      standard('🍕'),
      standard('🎳'),
    ]);
  });

  it(`offers ${String(REPLACEMENT_CHOICES)} at most, an emoji picked elsewhere first when they leave it out`, () => {
    const many = [...history, ...used(1, standard('🎉')), ...used(1, standard('🍷'))];
    expect(replacementChoices(bar, { history: many, groupEmoji: emoji })).toHaveLength(REPLACEMENT_CHOICES);
    expect(replacementChoices(bar, { history: many, groupEmoji: emoji }, standard('🦀'))).toStrictEqual([
      standard('🦀'),
      { group: 'e10' },
      standard('🍺'),
      standard('🍻'),
      standard('🍕'),
    ]);
    expect(replacementChoices(bar, { history, groupEmoji: emoji }, standard('🍻'))[2]).toBe(standard('🍻'));
  });
});
