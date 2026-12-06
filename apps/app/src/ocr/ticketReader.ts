import { readReceipt, type ReceiptCaptureOcr, type ReceiptReading } from '@la-pince/core';

import { readerReady } from '../storage/readerCache.ts';
import { wasmSupport } from '../storage/readerPreload.ts';

// What the import of a receipt asks of the reader, imported when a first capture is chosen: the engine and the reading of the core load with the
// form of an expense with a receipt, never before.

export { closeCaptureReader, readCapture, type ReadCaptureResult } from './engine.ts';

/** The order read on the captures, in the order they were chosen. */
export function readTicket(captures: readonly ReceiptCaptureOcr[], today: string): ReceiptReading {
  return readReceipt(captures, { today });
}

/** Whether the reader's files are kept on this phone: without them, the first capture waits for their download (« Préparation de la lecture »). */
export async function readerKept(): Promise<boolean> {
  return readerReady(await wasmSupport());
}
