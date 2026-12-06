import { readReceipt, type ReceiptCaptureOcr, type ReceiptReading } from '@la-pince/core';

// The reading of the captures, served with the reader of tickets under `/lecteur/<digest>/` and kept with it, out of the shell: built apart by
// `scripts/reader-files.ts` (`pnpm generate`), its bytes in the digest. It knows neither the digest nor the cache, which the app hands it.

export { createCaptureReader } from './engine.ts';

/** The order read on the captures, in the order they were chosen. */
export function readTicket(captures: readonly ReceiptCaptureOcr[], today: string): ReceiptReading {
  return readReceipt(captures, { today });
}
