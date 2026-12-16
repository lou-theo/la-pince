import { emojiSchema, type GroupEmoji, groupEmojiSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { groupEmojiById, iconOf, resolvedEmoji, shownEmoji } from './emojiDisplay.ts';

const emoji = (value: unknown) => emojiSchema.parse(value);
const image = 'AAAAAAAAAAAAAAAAAAAAAA';
const groupEmoji: GroupEmoji[] = [
  groupEmojiSchema.parse({ id: 'e1', name: 'Tête de Basile', keywords: [], image }),
  groupEmojiSchema.parse({ id: 'e2', name: 'Vieux bar', keywords: [], deleted: true, replacement: '🍺' }),
  groupEmojiSchema.parse({ id: 'e3', name: 'Ancien logo', keywords: [], deleted: true, replacement: { group: 'e1' } }),
  groupEmojiSchema.parse({ id: 'e4', name: 'Oublié', keywords: [], deleted: true }),
];

describe('the emoji an operation shows', () => {
  it('shows 🤝 for a reimbursement, whatever it holds', () => {
    expect(shownEmoji({ kind: 'reimbursement', emoji: undefined }, groupEmoji)).toBe('🤝');
    expect(shownEmoji({ kind: 'reimbursement', emoji: emoji('🍕') }, groupEmoji)).toBe('🤝');
  });

  it('shows 💰 for an income, whatever it holds', () => {
    expect(shownEmoji({ kind: 'income', emoji: undefined }, groupEmoji)).toBe('💰');
    expect(shownEmoji({ kind: 'income', emoji: emoji('🍕') }, groupEmoji)).toBe('💰');
  });

  it('shows the emoji of an expense, a deleted emoji of the group by its replacement, nothing for none or one unknown', () => {
    expect(shownEmoji({ kind: 'expense', emoji: emoji('🍕') }, groupEmoji)).toBe('🍕');
    expect(shownEmoji({ kind: 'expense', emoji: emoji({ group: 'e1' }) }, groupEmoji)).toStrictEqual({ group: 'e1' });
    expect(shownEmoji({ kind: 'expense', emoji: emoji({ group: 'e2' }) }, groupEmoji)).toBe('🍺');
    expect(shownEmoji({ kind: 'expense', emoji: emoji({ group: 'e3' }) }, groupEmoji)).toStrictEqual({ group: 'e1' });
    expect(shownEmoji({ kind: 'expense', emoji: emoji({ group: 'e4' }) }, groupEmoji)).toBeUndefined();
    expect(shownEmoji({ kind: 'expense', emoji: emoji({ group: 'nobody' }) }, groupEmoji)).toBeUndefined();
    expect(shownEmoji({ kind: 'expense', emoji: undefined }, groupEmoji)).toBeUndefined();
  });
});

describe('the icon of the group', () => {
  it('shows the icon resolved, none for a group without one or whose emoji was deleted for none', () => {
    expect(iconOf(emoji('🏡'), groupEmoji)).toBe('🏡');
    expect(iconOf(emoji({ group: 'e2' }), groupEmoji)).toBe('🍺');
    expect(iconOf(emoji({ group: 'e4' }), groupEmoji)).toBeUndefined();
    expect(iconOf(undefined, groupEmoji)).toBeUndefined();
  });
});

describe('emoji resolved once per list of the group', () => {
  it('answers from the list it was first asked about, a new list of the group read afresh', () => {
    const before = [groupEmojiSchema.parse({ id: 'e1', name: 'Tête', keywords: [], image })];
    expect(resolvedEmoji(emoji({ group: 'e1' }), before)).toStrictEqual({ group: 'e1' });
    // The group read again after a deletion comes as a new list.
    const after = [groupEmojiSchema.parse({ id: 'e1', name: 'Tête', keywords: [], deleted: true, replacement: '🍕' })];
    expect(resolvedEmoji(emoji({ group: 'e1' }), after)).toBe('🍕');
    expect(resolvedEmoji(emoji({ group: 'e1' }), before)).toStrictEqual({ group: 'e1' });
    expect(resolvedEmoji(emoji({ group: 'nobody' }), before)).toBeUndefined();
    expect(resolvedEmoji(emoji({ group: 'nobody' }), before)).toBeUndefined();
  });

  it('finds an emoji of the group by its identifier', () => {
    expect(groupEmojiById('e2', groupEmoji)?.name).toBe('Vieux bar');
    expect(groupEmojiById('e1', groupEmoji)?.image).toBe(image);
    expect(groupEmojiById('nobody', groupEmoji)).toBeUndefined();
  });
});
