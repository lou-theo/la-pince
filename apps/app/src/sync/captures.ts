import { captureVersion, encodeStoredCapture, type ReceiptCaptureRead } from '@la-pince/core';

import { type EncodedCapture, readingInKeptPixels } from '../model/keptCaptures.ts';
import type { KeptCapture } from '../ocr/reduceCapture.ts';

/**
 * A capture of a receipt to keep with an expense: what the reader read on it (`readReceiptCapture`), its boxes in pixels of the original, the width
 * of the original the engine read (`ReceiptCaptureOcr.width`), and the JPEG kept (`reduceCapture`).
 */
export interface CaptureToKeep {
  readonly reading: ReceiptCaptureRead;
  readonly originalWidth: number;
  readonly kept: KeptCapture;
}

/**
 * Each capture encoded once (`encodeStoredCapture`), its boxes brought to the pixels of its JPEG, with its version; a capture given twice comes once.
 * The value is what the outbox sends, as is, every time: a JPEG encoded again would not give the same bytes, nor the version.
 */
export async function encodeCaptures(captures: readonly CaptureToKeep[]): Promise<EncodedCapture[]> {
  const encoded: EncodedCapture[] = [];
  for (const { reading, originalWidth, kept } of captures) {
    const value = encodeStoredCapture({ reading: readingInKeptPixels(reading, originalWidth, kept.width), jpeg: kept.jpeg });
    const version = await captureVersion(value);
    if (!encoded.some((capture) => capture.version === version)) {
      encoded.push({ version, value });
    }
  }
  return encoded;
}
