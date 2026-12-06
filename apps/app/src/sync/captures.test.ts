import { captureVersion, decodeStoredCapture } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { readingInKeptPixels } from '../model/keptCaptures.ts';
import { captureToKeep } from '../testing/capture.ts';
import { encodeCaptures } from './captures.ts';

describe('encodeCaptures', () => {
  it('encodes each capture as the server keeps it, its boxes in pixels of its JPEG, under the version drawn from the value', async () => {
    const captures = [captureToKeep(1), captureToKeep(2)];
    const encoded = await encodeCaptures(captures);
    expect(encoded).toHaveLength(2);
    for (const [index, { version, value }] of encoded.entries()) {
      const capture = captures[index];
      expect(version).toBe(await captureVersion(value));
      expect(decodeStoredCapture(value)).toStrictEqual({
        reading: capture && readingInKeptPixels(capture.reading, capture.originalWidth, capture.kept.width),
        jpeg: capture?.kept.jpeg,
      });
    }
  });

  it('gives the same version for the same capture, and keeps a capture given twice once', async () => {
    const [first] = await encodeCaptures([captureToKeep(1)]);
    const again = await encodeCaptures([captureToKeep(1), captureToKeep(1)]);
    expect(again).toStrictEqual([first]);
  });
});
