import { describe, expect, it } from 'vitest';

import { fitting } from './fit.ts';

describe('fitting', () => {
  const line = { gap: 10, room: 200, more: 30 };

  it('keeps every item when they hold, gaps included, to the pixel', () => {
    expect(fitting([90, 100], line)).toBe(2);
    expect(fitting([], line)).toBe(0);
  });

  it('leaves the place of « +N » and its gap as soon as one is left out', () => {
    // 90 + 10 + 101 is a pixel too long: the first stays, with room for « +1 ».
    expect(fitting([90, 101], line)).toBe(1);
    // Two hold in 160, « +2 » after them ending on 200; a pixel more and only one does.
    expect(fitting([70, 80, 60, 20], line)).toBe(2);
    expect(fitting([70, 81, 60, 20], line)).toBe(1);
  });

  it('never leaves the first one out, however long', () => {
    expect(fitting([500], line)).toBe(1);
    expect(fitting([195, 40], line)).toBe(1);
  });
});
