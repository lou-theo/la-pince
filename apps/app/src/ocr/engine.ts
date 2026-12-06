import type { OcrLine, ReceiptCaptureOcr } from '@la-pince/core';

import { localInstant } from '../model/dates.ts';
import {
  adaptLines,
  captureSlices,
  drawingOf,
  type EngineBlock,
  joinSlices,
  pageArea,
  PRICE_BAND_SCALE,
  priceBandArea,
  type Slice,
} from '../model/ocrGeometry.ts';
import { coreFileFor, READER_LIBRARY, READER_WORKER, readerDirectory, type WasmSupport } from '../model/readerFiles.ts';
import type { Decoded } from '../screens/reducePhoto.ts';
import { readerReady } from '../storage/readerCache.ts';
import { wasmSupport } from '../storage/readerPreload.ts';
import { READER_DIGEST } from './readerDigest.generated.ts';
import { decodeCapture, drawArea, releaseCanvas } from './reduceCapture.ts';

/**
 * Why a capture was not read: `unreadable`, the browser cannot decode it (a HEIC capture outside Safari, a file that is no picture); `offline`, the
 * phone is offline and has not kept the reader yet; `failed`, the reader did not start or did not read, twice.
 */
export type ReadCaptureError = 'unreadable' | 'offline' | 'failed';
export type ReadCaptureResult = { readonly ok: true; readonly ocr: ReceiptCaptureOcr } | { readonly ok: false; readonly error: ReadCaptureError };

/** The part of a worker of Tesseract.js 7 the engine uses. */
export interface EngineWorker {
  readonly recognize: (
    image: HTMLCanvasElement,
    options: Record<string, never>,
    output: { readonly blocks: true },
  ) => Promise<{ readonly data: { readonly blocks: readonly EngineBlock[] | null } }>;
  readonly setParameters: (parameters: Readonly<Record<string, string>>) => Promise<unknown>;
  readonly terminate: () => Promise<unknown>;
}

/** What the engine asks of the browser, so that tests hand their own. */
export interface ReaderHost {
  readonly support: () => Promise<WasmSupport>;
  readonly online: () => boolean;
  /** Whether the reader's files are kept on the phone (`readerReady`). */
  readonly ready: (support: WasmSupport) => Promise<boolean>;
  readonly createWorker: (support: WasmSupport) => Promise<EngineWorker>;
}

/**
 * How long the worker may take to start, and to read one area or take a parameter: the library may leave either waiting forever (a start without the French data,
 * tried offline), and nothing else would stop the wait. Set by judgement: a start that downloads the 2.2 MB of the reader on a slow network, a pass on a slow phone, fit in them.
 */
export const START_TIMEOUT_MS = 30_000;
export const PASS_TIMEOUT_MS = 30_000;

/** What the band of the prices is read with: digits, separators, euro, minus and space (docs/architecture/ticket.md). */
const PRICE_CHARACTERS = '0123456789,.€- ';

/** Engine of Tesseract.js: LSTM only, the one of the cores served. */
const LSTM_ONLY = 1;

class OfflineError extends Error {}

/** `promise`, or an error past `ms`; a value that comes too late goes to `late`. */
function withTimeout<T>(promise: Promise<T>, ms: number, late: (value: T) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('timeout'));
    }, ms);
    promise.then(
      (value) => {
        if (expired) {
          late(value);
        } else {
          clearTimeout(timer);
          resolve(value);
        }
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export interface CaptureReader {
  /** Reads a capture twice, the whole page then the band of the prices; captures are read one after the other, by one worker. */
  readonly read: (file: File) => Promise<ReadCaptureResult>;
  /** Stops the worker, which the next reading starts again. */
  readonly close: () => Promise<void>;
}

/**
 * The reader of captures (docs/decisions/import-de-ticket.md, point 3): one worker of Tesseract.js, started at the first capture and kept for the
 * next ones; each capture read whole, then its band of the prices enlarged with digits only, a very tall one in overlapping slices, in its memory
 * only. A reading that fails starts a new worker and is tried once more without a word.
 */
export function createCaptureReader(host: ReaderHost): CaptureReader {
  let worker: Promise<EngineWorker> | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const start = async () => {
    const support = await host.support();
    if (!host.online() && !(await host.ready(support))) {
      throw new OfflineError();
    }
    return withTimeout(host.createWorker(support), START_TIMEOUT_MS, (late) => void late.terminate().catch(() => undefined));
  };

  const discard = async () => {
    const current = worker;
    worker = undefined;
    await current?.then((started) => started.terminate()).catch(() => undefined);
  };

  const pass = async (engine: EngineWorker, capture: Decoded, slice: Slice, band: boolean): Promise<OcrLine[]> => {
    const drawing = band
      ? drawingOf(priceBandArea(capture.width, slice.top, slice.bottom), PRICE_BAND_SCALE)
      : drawingOf(pageArea(capture.width, slice.top, slice.bottom), 1);
    const canvas = drawArea(capture, drawing);
    try {
      const { data } = await withTimeout(engine.recognize(canvas, {}, { blocks: true }), PASS_TIMEOUT_MS, () => undefined);
      return adaptLines(data.blocks ?? [], drawing, slice);
    } finally {
      releaseCanvas(canvas);
    }
  };

  const readOnce = async (capture: Decoded, modifiedAt: string | undefined): Promise<ReceiptCaptureOcr> => {
    worker ??= start();
    const engine = await worker;
    const slices = captureSlices(capture.height);
    const page: OcrLine[][] = [];
    for (const slice of slices) {
      page.push(await pass(engine, capture, slice, false));
    }
    let prices: ReceiptCaptureOcr['prices'] = null;
    try {
      await withTimeout(engine.setParameters({ tessedit_char_whitelist: PRICE_CHARACTERS }), PASS_TIMEOUT_MS, () => undefined);
      const band: OcrLine[][] = [];
      for (const slice of slices) {
        band.push(await pass(engine, capture, slice, true));
      }
      prices = { area: priceBandArea(capture.width, 0, capture.height), lines: joinSlices(band) };
      // Set back for the page of the next capture, read by the same worker.
      await withTimeout(engine.setParameters({ tessedit_char_whitelist: '' }), PASS_TIMEOUT_MS, () => undefined);
    } catch {
      // What was read stays, the page at least, which the core reads alone. The worker may be left reading digits only: the next capture starts another.
      await discard();
    }
    return {
      width: capture.width,
      height: capture.height,
      page: { area: pageArea(capture.width, 0, capture.height), lines: joinSlices(page) },
      prices,
      ...(modifiedAt === undefined ? {} : { modifiedAt }),
    };
  };

  const read = async (file: File): Promise<ReadCaptureResult> => {
    const capture = await decodeCapture(file);
    if (capture === undefined) {
      return { ok: false, error: 'unreadable' };
    }
    const modifiedAt = localInstant(new Date(file.lastModified));
    try {
      for (let attempt = 1; ; attempt += 1) {
        try {
          return { ok: true, ocr: await readOnce(capture, modifiedAt) };
        } catch (error) {
          await discard();
          if (error instanceof OfflineError) {
            return { ok: false, error: 'offline' };
          }
          if (attempt === 2) {
            return { ok: false, error: 'failed' };
          }
        }
      }
    } finally {
      capture.close();
    }
  };

  return {
    read: (file) => {
      const next = queue.then(() => read(file));
      queue = next.catch(() => undefined);
      return next;
    },
    close: () => {
      // After the readings under way: stopping the worker under one would only start another for its second try.
      const next = queue.then(discard);
      queue = next;
      return next;
    },
  };
}

interface ReaderLibrary {
  readonly createWorker: (language: string, oem: number, options: Readonly<Record<string, unknown>>) => Promise<EngineWorker>;
}

/**
 * The browser's reader: the library imported from the instance (`/lecteur/<digest>/`, out of the shell), its worker handed the core the page chose
 * and preloaded (`corePath`), loaded at its address under the service worker (`workerBlobURL: false`), without a second copy of the French data in
 * IndexedDB (`cacheMethod: 'none'`).
 */
export function browserReaderHost(): ReaderHost {
  const directory = readerDirectory(READER_DIGEST);
  return {
    support: wasmSupport,
    online: () => navigator.onLine,
    ready: readerReady,
    createWorker: async (support) => {
      const library = (await import(/* @vite-ignore */ `${directory}${READER_LIBRARY}`)) as { readonly default: ReaderLibrary };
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

let shared: CaptureReader | undefined;

/** Reads a capture with the reader of the page, started at the first capture. */
export function readCapture(file: File): Promise<ReadCaptureResult> {
  shared ??= createCaptureReader(browserReaderHost());
  return shared.read(file);
}

/** Stops the worker of the page, once the captures of an expense are read, to give its memory back. */
export async function closeCaptureReader(): Promise<void> {
  await shared?.close();
}
