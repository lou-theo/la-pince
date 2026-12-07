import { MAX_EMOJI_KEYWORDS } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { addKeyword, EMOJI_KEYWORDS } from './keywords.ts';

describe('the keywords', () => {
  it('adds a keyword trimmed at the end', () => {
    expect(addKeyword(['apéro'], '  chef ', EMOJI_KEYWORDS)).toStrictEqual(['apéro', 'chef']);
  });

  it('cuts a keyword to 30 characters, never inside one', () => {
    expect(addKeyword([], `${'a'.repeat(29)}🍺🍺`, EMOJI_KEYWORDS)).toStrictEqual([`${'a'.repeat(29)}🍺`]);
  });

  it('keeps the list as it is for an empty text, a keyword already there, or a full list', () => {
    const keywords = ['Apéro'];
    expect(addKeyword(keywords, '   ', EMOJI_KEYWORDS)).toBe(keywords);
    expect(addKeyword(keywords, 'apero', EMOJI_KEYWORDS)).toBe(keywords);
    const full = Array.from({ length: MAX_EMOJI_KEYWORDS }, (_, index) => `mot ${String(index)}`);
    expect(addKeyword(full, 'encore', EMOJI_KEYWORDS)).toBe(full);
  });

  it('follows the limits it is given', () => {
    const limits = { count: 2, length: 3 };
    expect(addKeyword(['a'], 'péage', limits)).toStrictEqual(['a', 'péa']);
    expect(addKeyword(['a', 'b'], 'c', limits)).toStrictEqual(['a', 'b']);
  });
});
