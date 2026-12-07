import { describe, expect, it } from 'vitest';

import { emojiKey, emojiSchema, readEmojiSchema } from './emoji.ts';

describe('emojiSchema', () => {
  it.each([
    ['a pictograph', '🍕'],
    ['a pictograph with its variation selector', '❤️'],
    ['a skin tone', '\u{1f44d}\u{1f3fd}'],
    ['a sequence joined by zero-width joiners', '\u{1f468}‍\u{1f469}‍\u{1f467}‍\u{1f466}'],
    ['a flag of two regional indicators', '\u{1f1eb}\u{1f1f7}'],
    ['a subdivision flag of tags', '\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}'],
    ['a keycap', '1️⃣'],
    ['a pictograph not yet given to an emoji, which a newer Unicode may give', '\u{1fadf}'],
    ['64 code points, counted as code points rather than UTF-16 units', '🍕'.repeat(64)],
    // Checked by the characters, not as one emoji of Unicode: a text emoji, a lone regional indicator or a few emoji in a row pass; the app sends one.
    ['a text emoji', '\u00a9'],
    ['a lone regional indicator', '\u{1f1eb}'],
  ])('accepts %s', (_, emoji) => {
    expect(emojiSchema.parse(emoji)).toBe(emoji);
  });

  it('accepts an emoji of the group by its identifier', () => {
    expect(emojiSchema.parse({ group: 'raclette-1' })).toStrictEqual({ group: 'raclette-1' });
  });

  it.each([
    ['an empty text', ''],
    ['a digit alone', '1'],
    ['a letter', 'a'],
    ['an emoji followed by a word', '🍕pizza'],
    ['an emoji followed by a space', '🍕 '],
    ['a text over 64 code points', '🍕'.repeat(65)],
    ['a malformed identifier of the group', { group: 'not an id' }],
    ['an unknown field next to the group', { group: 'raclette', name: 'Raclette' }],
    ['another kind of emoji', { image: 'x' }],
  ])('rejects %s', (_, emoji) => {
    expect(emojiSchema.safeParse(emoji).success).toBe(false);
  });
});

describe('readEmojiSchema', () => {
  it('keeps an emoji it knows, and leaves out one it does not know rather than refusing', () => {
    expect(readEmojiSchema.parse('🍕')).toBe('🍕');
    expect(readEmojiSchema.parse({ group: 'raclette' })).toStrictEqual({ group: 'raclette' });
    expect(readEmojiSchema.parse({ image: 'x' })).toBeUndefined();
    expect(readEmojiSchema.parse(undefined)).toBeUndefined();
  });
});

describe('emojiKey', () => {
  it('tells an emoji of Unicode from one of the group', () => {
    expect(emojiKey(emojiSchema.parse('🍕'))).toBe('🍕');
    expect(emojiKey(emojiSchema.parse({ group: 'e1' }))).toBe('group:e1');
  });
});
