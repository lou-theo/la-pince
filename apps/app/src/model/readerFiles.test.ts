import { describe, expect, it } from 'vitest';

import { coreFileFor, READER_CORES, readerDirectory, readerUrls } from './readerFiles.ts';

describe('coreFileFor', () => {
  it('takes relaxed SIMD first, then SIMD, else the core without SIMD', () => {
    expect(coreFileFor({ relaxedSimd: true, simd: true })).toBe(READER_CORES.relaxedSimd);
    expect(coreFileFor({ relaxedSimd: false, simd: true })).toBe(READER_CORES.simd);
    expect(coreFileFor({ relaxedSimd: false, simd: false })).toBe(READER_CORES.plain);
  });
});

describe('readerUrls', () => {
  it('names the library, the worker, the phone’s core and the language under the digest', () => {
    expect(readerDirectory('abc')).toBe('/lecteur/abc/');
    expect(readerUrls('abc', { relaxedSimd: false, simd: true })).toStrictEqual([
      '/lecteur/abc/tesseract.esm.min.js',
      '/lecteur/abc/worker.min.js',
      '/lecteur/abc/tesseract-core-simd-lstm.wasm.js',
      '/lecteur/abc/fra.traineddata.gz',
    ]);
  });
});
