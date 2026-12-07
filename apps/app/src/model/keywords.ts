import { MAX_EMOJI_KEYWORD_LENGTH, MAX_EMOJI_KEYWORDS, MAX_TAG_KEYWORD_LENGTH, MAX_TAG_KEYWORDS, memberNameKey } from '@la-pince/core';

/** How many keywords the server takes for one item, and how long each may be. */
export interface KeywordLimits {
  readonly count: number;
  readonly length: number;
}

export const EMOJI_KEYWORDS: KeywordLimits = { count: MAX_EMOJI_KEYWORDS, length: MAX_EMOJI_KEYWORD_LENGTH };
export const TAG_KEYWORDS: KeywordLimits = { count: MAX_TAG_KEYWORDS, length: MAX_TAG_KEYWORD_LENGTH };

/**
 * The keywords with `typed` added at the end, trimmed and cut to the longest a keyword may be; unchanged for an empty text, for a keyword already
 * there (compared as names are), or once the list holds as many as the server takes.
 */
export function addKeyword(keywords: readonly string[], typed: string, limits: KeywordLimits): readonly string[] {
  // Cut by characters, as the server counts them, never inside one.
  const keyword = Array.from(typed.trim()).slice(0, limits.length).join('').trim();
  const key = memberNameKey(keyword);
  if (key === '' || keywords.length >= limits.count || keywords.some((kept) => memberNameKey(kept) === key)) {
    return keywords;
  }
  return [...keywords, keyword];
}
