import { describe, expect, it } from 'vitest';

import { coreFileFor, isReadingPath, READER_CORES, readerDirectory, readerUrls, readingFile } from './readerFiles.ts';

describe('coreFileFor', () => {
  it('takes relaxed SIMD first, then SIMD, else the core without SIMD', () => {
    expect(coreFileFor({ relaxedSimd: true, simd: true })).toBe(READER_CORES.relaxedSimd);
    expect(coreFileFor({ relaxedSimd: false, simd: true })).toBe(READER_CORES.simd);
    expect(coreFileFor({ relaxedSimd: false, simd: false })).toBe(READER_CORES.plain);
  });
});

describe('readerUrls', () => {
  it('names the library, the worker, the phone’s core, the language and the reading of the captures under the digest', () => {
    expect(readerDirectory('abc')).toBe('/lecteur/abc/');
    expect(readerUrls('abc', readingFile('def'), { relaxedSimd: false, simd: true })).toStrictEqual([
      '/lecteur/abc/tesseract.esm.min.js',
      '/lecteur/abc/worker.min.js',
      '/lecteur/abc/tesseract-core-simd-lstm.wasm.js',
      '/lecteur/abc/fra.traineddata.gz',
      '/lecteur/abc/lecture-def.js',
    ]);
  });
});

describe('isReadingPath', () => {
  it('tells a reading of the captures of any version from the other files', () => {
    expect(isReadingPath('/lecteur/abc/lecture-def.js')).toBe(true);
    expect(isReadingPath('/lecteur/abc/worker.min.js')).toBe(false);
    expect(isReadingPath('/lecteur/lecture-x/worker.min.js')).toBe(false);
  });
});
