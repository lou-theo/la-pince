import { describe, expect, it } from 'vitest';

import { toBase64Url } from './base64url.ts';

describe('toBase64Url', () => {
  it.each([
    // The test vectors of RFC 4648, section 10, without padding.
    ['', ''],
    ['f', 'Zg'],
    ['fo', 'Zm8'],
    ['foo', 'Zm9v'],
    ['foob', 'Zm9vYg'],
    ['fooba', 'Zm9vYmE'],
    ['foobar', 'Zm9vYmFy'],
  ])('writes %j as %j', (text, encoded) => {
    expect(toBase64Url(new TextEncoder().encode(text))).toBe(encoded);
  });

  it('writes `-` and `_` for `+` and `/`', () => {
    expect(toBase64Url(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
  });
});
