import { receiptCaptureOcrSchema } from '@la-pince/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EngineBlock } from '../model/ocrGeometry.ts';
import { stubPicture } from '../testing/photo.ts';
import { createCaptureReader, type EngineWorker, PASS_TIMEOUT_MS, type ReaderHost, START_TIMEOUT_MS } from './engine.ts';

// Tesseract.js is not run here (see `engine.browser.test.ts`): a worker of our own answers a line per canvas, at its top, and logs what it is asked.
interface Log {
  readonly calls: string[];
  started: number;
  terminated: number;
}

function fakeWorker(log: Log, fail: () => boolean = () => false): EngineWorker {
  let whitelist = '';
  return {
    recognize: (canvas) => {
      log.calls.push(`${whitelist === '' ? 'page' : 'band'} ${String(canvas.width)}x${String(canvas.height)}`);
      if (fail()) {
        return Promise.reject(new Error('worker error'));
      }
      const read: EngineBlock[] = [
        {
          paragraphs: [
            { lines: [{ text: whitelist === '' ? 'Total 22,39 €' : '22,39', confidence: 91, bbox: { x0: 10, y0: 10, x1: 200, y1: 50 }, words: [] }] },
          ],
        },
      ];
      return Promise.resolve({ data: { blocks: read } });
    },
    setParameters: (parameters) => {
      whitelist = parameters.tessedit_char_whitelist ?? whitelist;
      log.calls.push(`whitelist "${whitelist}"`);
      return Promise.resolve();
    },
    terminate: () => {
      log.terminated += 1;
      return Promise.resolve();
    },
  };
}

function fakeHost(log: Log, overrides: Partial<ReaderHost> = {}, fail?: () => boolean): ReaderHost {
  return {
    support: () => Promise.resolve({ relaxedSimd: true, simd: true }),
    online: () => true,
    ready: () => Promise.resolve(false),
    createWorker: () => {
      log.started += 1;
      return Promise.resolve(fakeWorker(log, fail));
    },
    ...overrides,
  };
}

/** `worker`, each line it reads made of one word, at the line's place. */
function withWords(worker: EngineWorker): EngineWorker {
  return {
    ...worker,
    recognize: async (canvas, options, output) => {
      const { data } = await worker.recognize(canvas, options, output);
      const blocks = (data.blocks ?? []).map((block) => ({
        paragraphs: block.paragraphs.map((paragraph) => ({
          lines: paragraph.lines.map((line) => ({ ...line, words: [{ text: line.text, confidence: line.confidence, bbox: line.bbox }] })),
        })),
      }));
      return { data: { blocks } };
    },
  };
}

const newLog = (): Log => ({ calls: [], started: 0, terminated: 0 });
// 4 December 2026 at 20:41 in Paris, 09:41 at UTC-10 where the tests run.
const file = (name = 'capture.png') => new File([new Uint8Array([1])], name, { type: 'image/png', lastModified: Date.UTC(2026, 11, 4, 19, 41) });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('createCaptureReader', () => {
  it('reads the page, then the band of the prices enlarged with digits only, and sets the worker back for the next capture', async () => {
    stubPicture({ width: 1170, height: 2532 });
    const log = newLog();
    const result = await createCaptureReader(fakeHost(log)).read(file());
    expect(log.calls).toStrictEqual(['page 1170x2532', 'whitelist "0123456789,.€- "', 'band 1052x5064', 'whitelist ""']);
    if (!result.ok) {
      throw new Error(result.error);
    }
    const { ocr } = result;
    expect(receiptCaptureOcrSchema.parse(ocr)).toStrictEqual(ocr);
    expect(ocr.page).toStrictEqual({
      area: { x0: 0, y0: 0, x1: 1170, y1: 2532 },
      lines: [{ text: 'Total 22,39 €', box: { x0: 10, y0: 10, x1: 200, y1: 50 }, confidence: 91, words: [] }],
    });
    // The band's box halved and moved to the band's left edge, 55 % of the width.
    expect(ocr.prices).toStrictEqual({
      area: { x0: 644, y0: 0, x1: 1170, y1: 2532 },
      lines: [{ text: '22,39', box: { x0: 649, y0: 5, x1: 744, y1: 25 }, confidence: 91, words: [] }],
    });
    expect(ocr.modifiedAt).toBe('2026-12-04T09:41:00-10:00');
  });

  it('measures the ink of the words of the page, a line of pixels at a time, never of the band', async () => {
    const { read } = stubPicture({ width: 1170, height: 2532 });
    const log = newLog();
    const result = await createCaptureReader(fakeHost(log, { createWorker: () => Promise.resolve(withWords(fakeWorker(log))) })).read(file());
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(read).toStrictEqual([[0, 0, 210, 60]]);
    // The stubbed canvas gives black pixels only: a word without text.
    expect(result.ocr.page.lines[0]?.words[0]?.ink).toStrictEqual({ contrast: 0, chroma: 0, fill: 0 });
    expect(result.ocr.prices?.lines[0]?.words[0]).not.toHaveProperty('ink');
    expect(receiptCaptureOcrSchema.parse(result.ocr)).toStrictEqual(result.ocr);
  });

  it('fails a reading whose measure breaks otherwise than by pixels refused, rather than read it without its ink', async () => {
    stubPicture();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: () => undefined,
      drawImage: () => undefined,
      getImageData: () => null,
    } as unknown as CanvasRenderingContext2D);
    const log = newLog();
    const result = await createCaptureReader(fakeHost(log, { createWorker: () => Promise.resolve(withWords(fakeWorker(log))) })).read(file());
    expect(result).toStrictEqual({ ok: false, error: 'failed' });
  });

  it('reads the page without its ink when the browser does not give its pixels', async () => {
    stubPicture({ readable: false });
    const log = newLog();
    const result = await createCaptureReader(fakeHost(log, { createWorker: () => Promise.resolve(withWords(fakeWorker(log))) })).read(file());
    expect(result.ok && result.ocr.page.lines[0]?.words).toStrictEqual([
      { text: 'Total 22,39 €', box: { x0: 10, y0: 10, x1: 200, y1: 50 }, confidence: 91 },
    ]);
  });

  it('reads a very tall capture slice by slice, both passes, each line in the pixels of the whole capture', async () => {
    stubPicture({ width: 1170, height: 6600 });
    const log = newLog();
    const result = await createCaptureReader(fakeHost(log)).read(file());
    expect(log.calls.filter((call) => call.startsWith('page') || call.startsWith('band'))).toStrictEqual([
      'page 1170x3000',
      'page 1170x3000',
      'page 1170x900',
      'band 1052x6000',
      'band 1052x6000',
      'band 1052x1800',
    ]);
    // The line at the top of each slice: the second and third ones fall in the share of the slice above, which had read them whole.
    expect(result.ok && result.ocr.page.lines.map((line) => line.box.y0)).toStrictEqual([10]);
  });

  it('keeps the page when the band fails, and starts another worker for the next capture', async () => {
    stubPicture();
    const log = newLog();
    let recognitions = 0;
    const reader = createCaptureReader(
      fakeHost(log, {}, () => {
        recognitions += 1;
        return recognitions === 2;
      }),
    );
    const first = await reader.read(file());
    expect(first.ok && first.ocr.prices).toBeNull();
    expect(first.ok && first.ocr.page.lines).toHaveLength(1);
    expect(log.terminated).toBe(1);
    const second = await reader.read(file());
    expect(second.ok && second.ocr.prices).not.toBeNull();
    expect(log.started).toBe(2);
  });

  it('keeps the band read when only setting the worker back fails, and starts another worker for the next capture', async () => {
    stubPicture();
    const log = newLog();
    const worker = fakeWorker(log);
    const stuck = fakeHost(log, {
      createWorker: () => {
        log.started += 1;
        return Promise.resolve({
          ...worker,
          setParameters: (parameters) =>
            parameters.tessedit_char_whitelist === '' ? Promise.reject(new Error('worker error')) : worker.setParameters(parameters),
        });
      },
    });
    const result = await createCaptureReader(stuck).read(file());
    expect(result.ok && result.ocr.prices?.lines.map((line) => line.text)).toStrictEqual(['22,39']);
    expect(log.terminated).toBe(1);
  });

  it('closes after the reading under way, without starting another worker for it', async () => {
    const { closed } = stubPicture();
    const log = newLog();
    const reader = createCaptureReader(fakeHost(log));
    const reading = reader.read(file());
    await reader.close();
    expect((await reading).ok).toBe(true);
    expect([log.started, log.terminated, closed()]).toStrictEqual([1, 1, 1]);
  });

  it('keeps one worker for the captures that follow, read one after the other, until closed', async () => {
    stubPicture();
    const log = newLog();
    const reader = createCaptureReader(fakeHost(log));
    await Promise.all([reader.read(file('a.png')), reader.read(file('b.png'))]);
    expect(log.started).toBe(1);
    expect(log.calls.filter((call) => call.startsWith('whitelist'))).toStrictEqual([
      'whitelist "0123456789,.€- "',
      'whitelist ""',
      'whitelist "0123456789,.€- "',
      'whitelist ""',
    ]);
    await reader.close();
    expect(log.terminated).toBe(1);
  });

  it('tries a failed reading once more without a word, then says it failed, the capture closed once', async () => {
    const { closed } = stubPicture();
    const log = newLog();
    let starts = 0;
    const flaky = fakeHost(log, {
      createWorker: () => {
        starts += 1;
        return starts === 1 ? Promise.reject(new Error('network')) : Promise.resolve(fakeWorker(log));
      },
    });
    expect((await createCaptureReader(flaky).read(file())).ok).toBe(true);
    const broken = fakeHost(log, { createWorker: () => Promise.reject(new Error('network')) });
    expect(await createCaptureReader(broken).read(file())).toStrictEqual({ ok: false, error: 'failed' });
    const failing = fakeHost(newLog(), {}, () => true);
    expect(await createCaptureReader(failing).read(file())).toStrictEqual({ ok: false, error: 'failed' });
    expect(closed()).toBe(3);
  });

  it('stops waiting for a worker that never starts (French data missing), and stops the one that starts too late', async () => {
    stubPicture();
    vi.useFakeTimers();
    const log = newLog();
    const late: ((worker: EngineWorker) => void)[] = [];
    const host = fakeHost(log, { createWorker: () => new Promise((resolve) => late.push(resolve)) });
    const result = createCaptureReader(host).read(file());
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS * 2);
    expect(await result).toStrictEqual({ ok: false, error: 'failed' });
    late[0]?.(fakeWorker(log));
    await vi.advanceTimersByTimeAsync(0);
    expect(log.terminated).toBe(1);
  });

  it('stops waiting for a worker that never takes its parameters, and keeps the page read', async () => {
    stubPicture();
    vi.useFakeTimers();
    const log = newLog();
    const worker = fakeWorker(log);
    const host = fakeHost(log, { createWorker: () => Promise.resolve({ ...worker, setParameters: () => new Promise<never>(() => undefined) }) });
    const result = createCaptureReader(host).read(file());
    await vi.advanceTimersByTimeAsync(PASS_TIMEOUT_MS);
    const read = await result;
    expect(read.ok && [read.ocr.page.lines.length, read.ocr.prices]).toStrictEqual([1, null]);
  });

  it('stops waiting for a reading that never ends, and reads again with another worker', async () => {
    stubPicture();
    vi.useFakeTimers();
    const log = newLog();
    let starts = 0;
    const host = fakeHost(log, {
      createWorker: () => {
        starts += 1;
        const worker = fakeWorker(log);
        return Promise.resolve(starts === 1 ? { ...worker, recognize: () => new Promise<never>(() => undefined) } : worker);
      },
    });
    const result = createCaptureReader(host).read(file());
    await vi.advanceTimersByTimeAsync(PASS_TIMEOUT_MS);
    expect((await result).ok).toBe(true);
    expect(starts).toBe(2);
  });

  it('says the phone is offline without the reader kept, at once, and reads offline once it is kept', async () => {
    stubPicture();
    const log = newLog();
    const offline = { online: () => false };
    expect(await createCaptureReader(fakeHost(log, offline)).read(file())).toStrictEqual({ ok: false, error: 'offline' });
    expect(log.started).toBe(0);
    expect((await createCaptureReader(fakeHost(log, { ...offline, ready: () => Promise.resolve(true) })).read(file())).ok).toBe(true);
  });

  it('says a capture the browser cannot decode is unreadable, without starting the reader', async () => {
    stubPicture({ decodes: false });
    const log = newLog();
    expect(await createCaptureReader(fakeHost(log)).read(file())).toStrictEqual({ ok: false, error: 'unreadable' });
    expect(log.started).toBe(0);
  });

  it('leaves out the date of a file the browser gives no usable date for', async () => {
    stubPicture();
    const undated = new File([new Uint8Array([1])], 'capture.png', { lastModified: -62_198_755_200_000 });
    const result = await createCaptureReader(fakeHost(newLog())).read(undated);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect('modifiedAt' in result.ocr).toBe(false);
  });
});
