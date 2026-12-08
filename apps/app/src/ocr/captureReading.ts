import { readReceiptCapture, readReceiptOrder, type ReceiptCaptureOcr, type ReceiptCaptureRead, type ReceiptReading } from '@la-pince/core';

import type { CaptureToKeep } from '../sync/captures.ts';
import { reduceCapture } from './reduceCapture.ts';

// The reading of the captures, served with the reader of tickets under `/lecteur/<digest>/` and kept with it, out of the shell: built apart by
// `scripts/readerFiles.ts`, named by the digest of its bytes. It knows neither the digest nor the cache, which the app hands it.

export { createCaptureReader } from './engine.ts';

/**
 * The order read on the captures, in the order they were chosen, after those a saved expense keeps (`kept`, their readings kept with them, never
 * read again), so that the lines of a capture added after them come new.
 */
export function readTicket(captures: readonly ReceiptCaptureOcr[], today: string, kept: readonly ReceiptCaptureRead[] = []): ReceiptReading {
  return readReceiptOrder([...kept, ...captures.map((capture) => readReceiptCapture(capture, { today }))]);
}

/**
 * A capture made into the one kept with its expense: what was read on it, against the same `today` as the order, the width of the original read,
 * and its reduced JPEG; `undefined` when the browser cannot reduce it under the ceilings of the server.
 */
export async function keepCapture(file: Blob, ocr: ReceiptCaptureOcr, today: string): Promise<CaptureToKeep | undefined> {
  const reduced = await reduceCapture(file);
  if (!reduced.ok) {
    return undefined;
  }
  const { jpeg, width, height } = reduced;
  return { reading: readReceiptCapture(ocr, { today }), originalWidth: ocr.width, kept: { jpeg, width, height } };
}
