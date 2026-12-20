import { memberIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { addedMembers, dayAt, NO_CURVES, toggleCurve, withoutCurve } from './balanceCurves.ts';

const a = memberIdSchema.parse('m1');
const b = memberIdSchema.parse('m2');
const c = memberIdSchema.parse('m3');
const d = memberIdSchema.parse('m4');
const e = memberIdSchema.parse('m5');

describe('the curves added', () => {
  it('give each member the next color, four at most', () => {
    const four = [a, b, c, d].reduce(toggleCurve, NO_CURVES);
    expect(four).toStrictEqual([a, b, c, d]);
    expect(toggleCurve(four, e)).toBe(four);
  });

  it('free the color of a member taken away for the next added, the others keeping theirs', () => {
    const three = [a, b, c].reduce(toggleCurve, NO_CURVES);
    const freed = toggleCurve(three, a);
    expect(freed).toStrictEqual([undefined, b, c]);
    expect(addedMembers(freed)).toStrictEqual([b, c]);
    expect(toggleCurve(freed, d)).toStrictEqual([d, b, c]);
  });

  it('take a member away, as when they become the person shown, and stay the same without them', () => {
    const two = [a, b].reduce(toggleCurve, NO_CURVES);
    expect(withoutCurve(two, b)).toStrictEqual([a, undefined]);
    expect(withoutCurve(two, c)).toBe(two);
  });
});

describe('dayAt', () => {
  const axis = { from: '2026-06-01', to: '2026-06-11' };

  it('reads the nearest day under a place of the axis', () => {
    expect(dayAt(axis, 0)).toBe('2026-06-01');
    expect(dayAt(axis, 0.44)).toBe('2026-06-05');
    expect(dayAt(axis, 1)).toBe('2026-06-11');
  });

  it('keeps a place beyond an end on that end', () => {
    expect(dayAt(axis, -0.2)).toBe('2026-06-01');
    expect(dayAt(axis, 1.3)).toBe('2026-06-11');
  });
});
