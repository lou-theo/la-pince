import { describe, expect, it } from 'vitest';

import { withoutAccents } from './text.ts';

describe('withoutAccents', () => {
  it.each([
    ['an accent typed as one character', 'Élodie', 'Elodie'],
    ['an accent typed as a letter and its mark', 'Élodie', 'Elodie'],
    ['a cedilla, a diaeresis and a circumflex', 'Ça Zoë côte', 'Ca Zoe cote'],
  ])('drops %s', (_, text, expected) => {
    expect(withoutAccents(text)).toBe(expected);
  });

  it('keeps the case, the spaces and the emoji', () => {
    expect(withoutAccents(' Pizza 🍕 ')).toBe(' Pizza 🍕 ');
  });
});
