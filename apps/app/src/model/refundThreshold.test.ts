import { DEFAULT_REFUND_THRESHOLD, MAX_CENTS } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { readThreshold, thresholdOf } from './refundThreshold.ts';

describe('thresholdOf', () => {
  it('reads the threshold the server sent, and the default for a copy saved before it', () => {
    expect(thresholdOf({ refundThreshold: 2_550 })).toBe(2_550);
    expect(thresholdOf({})).toBe(DEFAULT_REFUND_THRESHOLD);
    expect(thresholdOf({ refundThreshold: undefined })).toBe(5_000);
  });
});

describe('readThreshold', () => {
  it('reads a typed amount to the cent, never rounding it', () => {
    expect(readThreshold('50')).toStrictEqual({ ok: true, cents: 5_000 });
    expect(readThreshold(' 12,5 ')).toStrictEqual({ ok: true, cents: 1_250 });
    expect(readThreshold('0,01')).toStrictEqual({ ok: true, cents: 1 });
    expect(readThreshold('1 234,56')).toStrictEqual({ ok: true, cents: 123_456 });
    expect(readThreshold('99999999,99')).toStrictEqual({ ok: true, cents: MAX_CENTS });
  });

  it('refuses an empty, unreadable or zero threshold, as the forms refuse such an amount', () => {
    expect(readThreshold('  ')).toStrictEqual({ ok: false, error: 'required' });
    expect(readThreshold('12,345')).toStrictEqual({ ok: false, error: 'invalid' });
    expect(readThreshold('-5')).toStrictEqual({ ok: false, error: 'invalid' });
    expect(readThreshold('100000000')).toStrictEqual({ ok: false, error: 'invalid' });
    expect(readThreshold('0,00')).toStrictEqual({ ok: false, error: 'zero' });
  });
});
