import { afterEach, describe, expect, it, vi } from 'vitest';

import { readerUrls } from '../model/readerFiles.ts';
import { READER_DIGEST, READER_READING } from '../ocr/readerDigest.generated.ts';
import { memoryCache } from '../testing/photo.ts';
import { isReaderRequest, preloadReader, readerReady, serveReaderFile } from './readerCache.ts';

const origin = 'https://la-pince.example';
const address = (digest: string, file = 'worker.min.js') => `${origin}/lecteur/${digest}/${file}`;
const script = (body: string) => new Response(body, { status: 200, headers: { 'Content-Type': 'application/javascript' } });
const appPage = () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isReaderRequest', () => {
  it('takes a GET of a file of the reader on the app’s origin, nothing else', () => {
    expect(isReaderRequest(new Request(address('abc')), origin)).toBe(true);
    expect(isReaderRequest(new Request(address('abc'), { method: 'POST' }), origin)).toBe(false);
    expect(isReaderRequest(new Request(`${origin}/lecteur/abc`), origin)).toBe(false);
    expect(isReaderRequest(new Request(`${origin}/assets/worker.min.js`), origin)).toBe(false);
    expect(isReaderRequest(new Request('https://elsewhere.example/lecteur/abc/worker.min.js'), origin)).toBe(false);
  });
});

describe('serveReaderFile', () => {
  const dir = (digest: string, reading = 'lecture-1.js') => ({ directory: `/lecteur/${digest}/`, reading: `/lecteur/${digest}/${reading}` });

  it('keeps a file answered by the network, then serves it from the cache without asking again', async () => {
    const cache = memoryCache();
    let asked = 0;
    const fetchFn = () => {
      asked += 1;
      return Promise.resolve(script('v1'));
    };
    expect(await (await serveReaderFile(new Request(address('a')), cache, fetchFn, dir('a'))).text()).toBe('v1');
    expect(await (await serveReaderFile(new Request(address('a')), cache, fetchFn, dir('a'))).text()).toBe('v1');
    expect(asked).toBe(1);
  });

  it('keeps the files of one version together, and drops those of the others once a file of the current one is kept', async () => {
    const cache = memoryCache();
    const fetchFn = () => Promise.resolve(script('file'));
    await serveReaderFile(new Request(address('a', 'worker.min.js')), cache, fetchFn, dir('a'));
    await serveReaderFile(new Request(address('a', 'fra.traineddata.gz')), cache, fetchFn, dir('a'));
    expect(cache.urls()).toStrictEqual([address('a', 'worker.min.js'), address('a', 'fra.traineddata.gz')]);
    await serveReaderFile(new Request(address('b', 'worker.min.js')), cache, fetchFn, dir('b'));
    expect(cache.urls()).toStrictEqual([address('b', 'worker.min.js')]);
  });

  it('keeps a file of an older version, asked by a page not yet reloaded, without dropping the current one', async () => {
    const cache = memoryCache();
    const fetchFn = () => Promise.resolve(script('file'));
    await serveReaderFile(new Request(address('b')), cache, fetchFn, dir('b'));
    await serveReaderFile(new Request(address('a')), cache, fetchFn, dir('b'));
    expect(cache.urls()).toStrictEqual([address('b'), address('a')]);
  });

  it('drops the other readings of the captures once the current one is kept, not when a page not yet reloaded asks for an older one', async () => {
    const cache = memoryCache();
    const fetchFn = () => Promise.resolve(script('file'));
    await serveReaderFile(new Request(address('a', 'lecture-1.js')), cache, fetchFn, dir('a', 'lecture-1.js'));
    await serveReaderFile(new Request(address('a')), cache, fetchFn, dir('a', 'lecture-2.js'));
    await serveReaderFile(new Request(address('a', 'lecture-2.js')), cache, fetchFn, dir('a', 'lecture-2.js'));
    // The library and the others stay: a new reading downloads only itself.
    expect(cache.urls()).toStrictEqual([address('a'), address('a', 'lecture-2.js')]);
    await serveReaderFile(new Request(address('a', 'lecture-1.js')), cache, fetchFn, dir('a', 'lecture-2.js'));
    expect(cache.urls()).toStrictEqual([address('a'), address('a', 'lecture-2.js'), address('a', 'lecture-1.js')]);
  });

  it('keeps the older version when the current file cannot be kept (answer cut, storage full)', async () => {
    const cache = memoryCache();
    await serveReaderFile(new Request(address('a')), cache, () => Promise.resolve(script('file')), dir('a'));
    const cut = new ReadableStream({
      pull: (controller) => {
        controller.error(new TypeError('network error'));
      },
    });
    const answer = new Response(cut, { status: 200, headers: { 'Content-Type': 'application/javascript' } });
    await serveReaderFile(new Request(address('b')), cache, () => Promise.resolve(answer), dir('b'));
    expect(cache.urls()).toStrictEqual([address('a')]);
  });

  it('passes on, without keeping it, the app’s page the host answers for a missing file, and a failure', async () => {
    const cache = memoryCache();
    await serveReaderFile(new Request(address('a')), cache, () => Promise.resolve(script('file')), dir('a'));
    const page = await serveReaderFile(new Request(address('b')), cache, () => Promise.resolve(appPage()), dir('b'));
    expect(page.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    const missing = await serveReaderFile(new Request(address('c')), cache, () => Promise.resolve(new Response('', { status: 404 })), dir('c'));
    expect(missing.status).toBe(404);
    expect(cache.urls()).toStrictEqual([address('a')]);
  });

  it('answers a network error without network nor copy', async () => {
    const response = await serveReaderFile(
      new Request(address('a')),
      memoryCache(),
      () => Promise.reject(new TypeError('Failed to fetch')),
      dir('a'),
    );
    expect(response.type).toBe('error');
  });
});

describe('preloadReader', () => {
  it('asks for the five files of this phone, only those the cache lacks, and again next time for one that failed', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    const support = { relaxedSimd: false, simd: true };
    const urls = readerUrls(READER_DIGEST, READER_READING, support);
    const asked: string[] = [];
    const fetchFn = (request: Request) => {
      const path = new URL(request.url).pathname;
      asked.push(path);
      // The core fails at the first round only (five files asked, then the core again).
      return Promise.resolve(path === urls[2] && asked.length <= urls.length ? appPage() : script(path));
    };
    await preloadReader(support, fetchFn);
    await preloadReader(support, fetchFn);
    expect(asked).toStrictEqual([...urls, urls[2]]);
    expect(cache.urls()).toHaveLength(5);
  });

  it('asks for files the service worker leaves to the network, the page keeping them itself', async () => {
    vi.stubGlobal('caches', { open: () => Promise.resolve(memoryCache()) });
    const sent: Request[] = [];
    await preloadReader({ relaxedSimd: true, simd: true }, (request) => {
      sent.push(request);
      return Promise.resolve(script(''));
    });
    expect(sent).toHaveLength(5);
    expect(sent.filter((request) => isReaderRequest(request, location.origin))).toStrictEqual([]);
    // The same address asked by the reader's worker stays the service worker's.
    expect(sent.filter((request) => isReaderRequest(new Request(request.url), location.origin))).toHaveLength(5);
  });

  it('does nothing where the browser has no cache', async () => {
    vi.stubGlobal('caches', { open: () => Promise.reject(new DOMException('', 'SecurityError')) });
    const fetchFn = vi.fn(() => Promise.resolve(script('')));
    await preloadReader({ relaxedSimd: true, simd: true }, fetchFn);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('readerReady', () => {
  it('says the reader is ready once the five files of this phone are kept, those of another core not counting', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    const support = { relaxedSimd: false, simd: true };
    const urls = readerUrls(READER_DIGEST, READER_READING, support);
    // Every file but the language.
    for (const url of urls.filter((_, index) => index !== 3)) {
      await cache.put(url, script(url));
    }
    await cache.put(readerUrls(READER_DIGEST, READER_READING, { relaxedSimd: true, simd: true })[2] ?? '', script('other core'));
    expect(await readerReady(support)).toBe(false);
    await cache.put(urls[3] ?? '', script('language'));
    expect(await readerReady(support)).toBe(true);
  });

  it('says the reader is not ready without its reading of the captures, the library kept', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    const support = { relaxedSimd: false, simd: true };
    const urls = readerUrls(READER_DIGEST, READER_READING, support);
    for (const url of urls.slice(0, 4)) {
      await cache.put(url, script(url));
    }
    expect(await readerReady(support)).toBe(false);
    await cache.put(urls[4] ?? '', script('reading'));
    expect(await readerReady(support)).toBe(true);
  });

  it('says it is not ready where the browser has no cache', async () => {
    vi.stubGlobal('caches', { open: () => Promise.reject(new DOMException('', 'SecurityError')) });
    expect(await readerReady({ relaxedSimd: true, simd: true })).toBe(false);
  });
});
