import { describe, expect, it } from 'vitest';

import { withoutAccents } from './text.ts';

describe('withoutAccents', () => {
  it.each([
    ['an accent typed as one character', '\u00C9lodie', 'Elodie'],
    ['an accent typed as a letter and its mark', 'E\u0301lodie', 'Elodie'],
    ['two marks on one letter', 'Vie\u0323\u0302t', 'Viet'],
    ['a cedilla, a diaeresis and a circumflex', '\u00C7a Zo\u00EB c\u00F4te', 'Ca Zoe cote'],
  ])('drops %s', (_, text, expected) => {
    expect(withoutAccents(text)).toBe(expected);
  });

  it('keeps the case, the spaces and the emoji', () => {
    expect(withoutAccents(' Pizza \u{1F355} ')).toBe(' Pizza \u{1F355} ');
  });

  it.each([
    ['a keycap emoji', '1\uFE0F\u20E3'],
    ['a mark that makes another letter in another script', '\u304B\u3099'],
    ['a vowel sign', '\u0915\u093F'],
  ])('keeps %s', (_, text) => {
    expect(withoutAccents(text)).toBe(text);
  });
});
