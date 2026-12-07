import type { ReceiptCaptureOcr, ReceiptReading } from '@la-pince/core';

import { coreFileFor, READER_LIBRARY, READER_WORKER, type WasmSupport } from '../model/readerFiles.ts';
import { CURRENT_READER_DIRECTORY, CURRENT_READING, readerReady } from '../storage/readerCache.ts';
import { wasmSupport } from '../storage/readerPreload.ts';
import type { CaptureToKeep } from '../sync/captures.ts';
import type * as CaptureReading from './captureReading.ts';
import type { EngineWorker, ReadCaptureResult, ReaderHost } from './engine.ts';

export type { ReadCaptureResult } from './engine.ts';

/** What the import of a receipt asks of the reader, loaded when a first capture is chosen. */
export interface TicketReader {
  /** The order read on the captures, in the order they were chosen. */
  readonly readTicket: (captures: readonly ReceiptCaptureOcr[], today: string) => ReceiptReading;
  /** Reads a capture with the reader of the page, started at the first capture. */
  readonly readCapture: (file: File) => Promise<ReadCaptureResult>;
  /** Stops the worker of the page, once the captures of an expense are read, to give its memory back. */
  readonly closeCaptureReader: () => Promise<void>;
  /** Whether the reader's files are kept on this phone: without them, the first capture waits for their download (« Préparation de la lecture »). */
  readonly readerKept: () => Promise<boolean>;
  /** A capture read made into the one kept with the expense (`reduceCapture`), `undefined` when it cannot be reduced. */
  readonly keepCapture: (file: Blob, ocr: ReceiptCaptureOcr, today: string) => Promise<CaptureToKeep | undefined>;
}

interface ReaderLibrary {
  readonly createWorker: (language: string, oem: number, options: Readonly<Record<string, unknown>>) => Promise<EngineWorker>;
}

/** Engine of Tesseract.js: LSTM only, the one of the cores served. */
const LSTM_ONLY = 1;

/**
 * The browser's reader: the library imported from the instance (`/lecteur/<digest>/`, out of the shell), its worker handed the core the page chose
 * and preloaded (`corePath`), loaded at its address under the service worker (`workerBlobURL: false`), without a second copy of the French data in
 * IndexedDB (`cacheMethod: 'none'`).
 */
export function browserReaderHost(): ReaderHost {
  const directory = CURRENT_READER_DIRECTORY;
  return {
    support: wasmSupport,
    online: () => navigator.onLine,
    ready: readerReady,
    createWorker: async (support: WasmSupport) => {
      const library = (await import(/* @vite-ignore */ absolute(`${directory}${READER_LIBRARY}`))) as { readonly default: ReaderLibrary };
      // The library leaves its start waiting forever when the French data fails to load, and only tells `errorHandler`, which ends the wait at
      // once. shortcut: the web worker it spawned (two for a reading that fails, with its second try) stays alive, with its core, out of reach until the page reloads; a rare case (online, the data
      // failing); to stop it, the library would have to hand it over before its start ends.
      let failed: (error: Error) => void = () => undefined;
      const failure = new Promise<never>((_, reject) => {
        failed = reject;
      });
      const started = library.default.createWorker('fra', LSTM_ONLY, {
        workerPath: `${directory}${READER_WORKER}`,
        corePath: `${directory}${coreFileFor(support)}`,
        langPath: directory,
        workerBlobURL: false,
        cacheMethod: 'none',
        errorHandler: (error: unknown) => {
          failed(new Error(String(error)));
        },
      });
      return Promise.race([started, failure]);
    },
  };
}

// The dev server adds `?import` to a dynamic import of a path starting with `/`, and then refuses it as a file of `public/`; a whole address it leaves.
const absolute = (path: string) => new URL(path, window.location.href).href;

let loaded: Promise<TicketReader> | undefined;

/**
 * The reader of the page: the reading of the captures imported at its address beside the library (`captureReading.ts`, out of the shell), one
 * worker for the page, started at the first capture. A failed import is tried again at the next call. Offline without the reader kept, it fails
 * without trying the import, which a browser may remember as failed for that address once the network is back.
 */
export function loadTicketReader(
  importReading: (url: string) => Promise<unknown> = (url) => import(/* @vite-ignore */ absolute(url)),
): Promise<TicketReader> {
  loaded ??= (async (): Promise<TicketReader> => {
    const support = await wasmSupport();
    if (!navigator.onLine && !(await readerReady(support))) {
      throw new Error('offline without the reader kept');
    }
    const reading = (await importReading(CURRENT_READING)) as typeof CaptureReading;
    const reader = reading.createCaptureReader(browserReaderHost());
    return {
      readTicket: reading.readTicket,
      readCapture: (file) => reader.read(file),
      closeCaptureReader: () => reader.close(),
      readerKept: () => readerReady(support),
      keepCapture: reading.keepCapture,
    };
  })().catch((error: unknown) => {
    loaded = undefined;
    throw error;
  });
  return loaded;
}
