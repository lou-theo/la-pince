import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readerUrls } from '../model/readerFiles.ts';
import { memoryCache } from '../testing/photo.ts';
import { READER_DIGEST, READER_READING } from './readerDigest.generated.ts';

const support = { relaxedSimd: false, simd: true };
vi.mock('../storage/readerPreload.ts', () => ({ wasmSupport: () => Promise.resolve(support) }));

const reading = { createCaptureReader: () => ({ read: vi.fn(), close: vi.fn() }), readTicket: vi.fn() };
const script = () => new Response('', { status: 200, headers: { 'Content-Type': 'application/javascript' } });

// The module keeps its reader for the page: a fresh one per test.
const load = async (importReading: (url: string) => Promise<unknown>) => (await import('./ticketReader.ts')).loadTicketReader(importReading);

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('loadTicketReader', () => {
  it('imports the reading of the captures at its address beside the library', async () => {
    const importReading = vi.fn(() => Promise.resolve(reading));
    await load(importReading);
    expect(importReading).toHaveBeenCalledWith(`/lecteur/${READER_DIGEST}/${READER_READING}`);
  });

  it('tries the import again at the next call once it failed', async () => {
    const { loadTicketReader } = await import('./ticketReader.ts');
    const importReading = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(reading);
    await expect(loadTicketReader(importReading)).rejects.toThrow();
    await expect(loadTicketReader(importReading)).resolves.toBeDefined();
    expect(importReading).toHaveBeenCalledTimes(2);
  });

  it('offline without the reader kept, fails without trying the import', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('caches', { open: () => Promise.resolve(memoryCache()) });
    const importReading = vi.fn(() => Promise.resolve(reading));
    await expect(load(importReading)).rejects.toThrow();
    expect(importReading).not.toHaveBeenCalled();
  });

  it('offline with the reader kept, imports it from the cache', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const cache = memoryCache();
    for (const url of readerUrls(READER_DIGEST, READER_READING, support)) {
      await cache.put(url, script());
    }
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    const importReading = vi.fn(() => Promise.resolve(reading));
    await load(importReading);
    expect(importReading).toHaveBeenCalledTimes(1);
  });
});
