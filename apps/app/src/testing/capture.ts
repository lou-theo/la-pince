import { type ReceiptCaptureRead, receiptCaptureReadSchema } from '@la-pince/core';

import type { CaptureToKeep } from '../sync/captures.ts';
import { syntheticJpeg } from './photo.ts';

/** A reading of an invented order, its boxes in pixels of an original 1 440 px wide, `seed` in the dish so that two readings differ. */
export function readingOf(seed: number): ReceiptCaptureRead {
  return receiptCaptureReadSchema.parse({
    status: 'read',
    platform: 'unknown',
    rows: [
      { role: 'dish', box: { x0: 40, y0: 300, x1: 1400, y1: 361 }, text: `Plat ${String(seed)}`, amount: 1250, quantity: 1 },
      { role: 'total', box: { x0: 40, y0: 900, x1: 1401, y1: 950 }, text: 'Total 12,50 €', amount: 1250 },
    ],
  });
}

/** A capture to keep: the reading of `readingOf`, on an original 1 440 px wide reduced to a synthetic JPEG of 720 px. */
export function captureToKeep(seed: number): CaptureToKeep {
  return { reading: readingOf(seed), originalWidth: 1440, kept: { jpeg: syntheticJpeg(seed, 720), width: 720, height: 720 } };
}
