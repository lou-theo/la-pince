/** The library the page loads, then hands the worker, the core and the language below (Tesseract.js, Apache-2.0). */
export const READER_LIBRARY = 'tesseract.esm.min.js';
export const READER_WORKER = 'worker.min.js';
/** The reading of the captures, built apart beside the library (`src/ocr/captureReading.ts`), out of the shell. */
export const READER_READING = 'lecture.js';
/** French data of Tesseract, its compact model (`4.0.0_best_int`), served compressed as it comes: the worker unzips it by its magic bytes. */
export const READER_LANGUAGE = 'fra.traineddata.gz';

/** The cores the host serves, one per level of WebAssembly support, LSTM only (the engine reads without the legacy one); a phone needs one. */
export const READER_CORES = {
  relaxedSimd: 'tesseract-core-relaxedsimd-lstm.wasm.js',
  simd: 'tesseract-core-simd-lstm.wasm.js',
  plain: 'tesseract-core-lstm.wasm.js',
} as const;

/** What the phone's WebAssembly supports, as `wasm-feature-detect` tells it. */
export interface WasmSupport {
  readonly relaxedSimd: boolean;
  readonly simd: boolean;
}

/**
 * The core this phone runs, by the rule the library's worker would apply by itself (`getCore.js` of Tesseract.js 7): chosen by the page and handed
 * to the worker, so that the file preloaded is the one the worker asks for.
 */
export function coreFileFor(support: WasmSupport): string {
  if (support.relaxedSimd) {
    return READER_CORES.relaxedSimd;
  }
  return support.simd ? READER_CORES.simd : READER_CORES.plain;
}

/** The directory of the reader's files, named by their digest: another version of them is another address. */
export function readerDirectory(digest: string): string {
  return `/lecteur/${digest}/`;
}

/** The addresses of the five files this phone needs to read a capture, offline once kept. */
export function readerUrls(digest: string, support: WasmSupport): readonly string[] {
  return [READER_LIBRARY, READER_WORKER, coreFileFor(support), READER_LANGUAGE, READER_READING].map((file) => `${readerDirectory(digest)}${file}`);
}
