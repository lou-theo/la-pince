import { encodeStoredCapture } from '@la-pince/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readingOf } from '../testing/capture.ts';
import { memoryCache, syntheticJpeg } from '../testing/photo.ts';
import { capturePreloader, isCaptureRequest, keepSentCapture, MAX_CAPTURES, preloadCaptures, serveCapture } from './captureCache.ts';

const { origin } = location;
const path = (version: string, token = 'token', operation = 'op-1') => `/api/groups/${token}/operations/${operation}/captures/${version}`;
const image = (version: string) => `${origin}${path(version)}`;
const reading = (version: string) => `${image(version)}/reading`;
const jpeg = (body = 'image') => new Response(body, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
const json = (body = '{}') => new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
const answer = (request: Request) => Promise.resolve(request.url.endsWith('/reading') ? json() : jpeg());

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isCaptureRequest', () => {
  it('takes a GET of the image or the reading of a capture on the app’s origin, nothing else', () => {
    expect(isCaptureRequest(new Request(image('v1')), origin)).toBe(true);
    expect(isCaptureRequest(new Request(reading('v1')), origin)).toBe(true);
    expect(isCaptureRequest(new Request(image('v1'), { method: 'PUT' }), origin)).toBe(false);
    expect(isCaptureRequest(new Request(`${image('v1')}/other`), origin)).toBe(false);
    expect(isCaptureRequest(new Request(`${origin}/api/groups/token/operations`), origin)).toBe(false);
    expect(isCaptureRequest(new Request(`https://elsewhere.example${path('v1')}`), origin)).toBe(false);
    // Sent by the page to fill the cache itself: left to the network.
    expect(isCaptureRequest(new Request(image('v1'), { headers: { 'X-La-Pince-Preload': '1' } }), origin)).toBe(false);
  });
});

describe('serveCapture', () => {
  it('keeps an image and a reading answered by the network, then serves them from the cache without asking again', async () => {
    const cache = memoryCache();
    let asked = 0;
    const fetchFn = (request: Request) => {
      asked += 1;
      return answer(request);
    };
    for (let round = 0; round < 2; round += 1) {
      expect(await (await serveCapture(new Request(image('v1')), cache, fetchFn)).text()).toBe('image');
      expect(await (await serveCapture(new Request(reading('v1')), cache, fetchFn)).text()).toBe('{}');
    }
    expect(asked).toBe(2);
  });

  it('never keeps a missing capture, which may be there at the next try, a failure, nor an answer of another type', async () => {
    const cache = memoryCache();
    const missing = await serveCapture(new Request(image('v1')), cache, () =>
      Promise.resolve(new Response('{"error":"capture_not_found"}', { status: 404, headers: { 'Content-Type': 'application/json' } })),
    );
    expect(missing.status).toBe(404);
    await serveCapture(new Request(image('v1')), cache, () =>
      Promise.resolve(new Response('{"error":"photos_unavailable"}', { status: 503, headers: { 'Content-Type': 'application/json' } })),
    );
    // A reading must be JSON, an image a JPEG.
    await serveCapture(new Request(reading('v1')), cache, () => Promise.resolve(jpeg()));
    await serveCapture(new Request(image('v1')), cache, () => Promise.resolve(json()));
    expect(cache.urls()).toStrictEqual([]);
    await serveCapture(new Request(image('v1')), cache, answer);
    expect(cache.urls()).toStrictEqual([image('v1')]);
  });

  it('answers a network error without network and without a copy', async () => {
    const answered = await serveCapture(new Request(reading('v1')), memoryCache(), () => Promise.reject(new TypeError('Failed to fetch')));
    expect(answered.type).toBe('error');
  });

  it('drops the captures put first past the most it keeps, image and reading together', async () => {
    const cache = memoryCache();
    await serveCapture(new Request(image('v0')), cache, answer);
    for (let index = 1; index < MAX_CAPTURES; index += 1) {
      await serveCapture(new Request(reading(`v${String(index)}`)), cache, answer);
    }
    // Its reading put last does not make the capture newer: it keeps the rank of its first answer, and leaves first, whole.
    await serveCapture(new Request(reading('v0')), cache, answer);
    expect(cache.urls()).toHaveLength(MAX_CAPTURES + 1);
    await serveCapture(new Request(image(`v${String(MAX_CAPTURES)}`)), cache, answer);
    expect(cache.urls()).toHaveLength(MAX_CAPTURES);
    expect(cache.urls()).not.toContain(image('v0'));
    expect(cache.urls()).not.toContain(reading('v0'));
    expect(cache.urls()[0]).toBe(reading('v1'));
  });
});

describe('keepSentCapture', () => {
  const value = encodeStoredCapture({ reading: readingOf(1), jpeg: syntheticJpeg(1, 720) });

  it('keeps the image and the reading of the capture queued under their addresses, never over a copy already kept', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    await cache.put(path('v1'), jpeg('served'));
    await keepSentCapture(path('v1'), value);
    expect(cache.urls()).toStrictEqual([image('v1'), reading('v1')]);
    expect(await (await cache.match(path('v1')))?.text()).toBe('served');
    const kept = await cache.match(`${path('v1')}/reading`);
    expect(kept?.headers.get('Content-Type')).toBe('application/json');
    expect(readingOf(1)).toStrictEqual(await kept?.json());
  });

  it('keeps its image as a JPEG, alone in its answer', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    await keepSentCapture(path('v1'), value);
    const kept = await cache.match(path('v1'));
    expect(kept?.headers.get('Content-Type')).toBe('image/jpeg');
    expect(new Uint8Array((await kept?.arrayBuffer()) ?? new ArrayBuffer(0))).toStrictEqual(syntheticJpeg(1, 720));
  });

  it('keeps nothing of a value that is not a stored capture, nor where the browser has no cache', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    await keepSentCapture(path('v1'), new Uint8Array([0, 0]));
    expect(cache.urls()).toStrictEqual([]);
    vi.stubGlobal('caches', { open: () => Promise.reject(new DOMException('', 'SecurityError')) });
    await expect(keepSentCapture(path('v1'), value)).resolves.toBeUndefined();
  });
});

describe('preloadCaptures', () => {
  it('asks only for what the cache lacks, and asks again next time for what failed', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    const asked: string[] = [];
    const fetchFn = (request: Request) => {
      asked.push(new URL(request.url).pathname);
      return request.url.endsWith('v2') ? Promise.resolve(new Response('', { status: 404 })) : answer(request);
    };
    const urls = [`${path('v1')}/reading`, `${path('v2')}/reading`, path('v1'), path('v2')];
    await preloadCaptures('token', urls, fetchFn);
    await preloadCaptures('token', urls, fetchFn);
    expect(asked).toStrictEqual([...urls, path('v2')]);
  });

  it('drops the captures of the group it no longer names, image and reading, leaving the other groups’ and those just queued', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    const other = `${origin}${path('v9', 'other')}`;
    await cache.put(image('old'), jpeg());
    await cache.put(reading('old'), json());
    await cache.put(other, jpeg());
    await keepSentCapture(path('queued'), encodeStoredCapture({ reading: readingOf(1), jpeg: syntheticJpeg(1, 720) }));
    await preloadCaptures('token', [path('v1')], answer);
    expect(cache.urls()).toStrictEqual([other, reading('queued'), image('queued'), image('v1')]);
    // Once a list named it, a capture queued is the group's as any other.
    await preloadCaptures('token', [path('queued')], answer);
    await preloadCaptures('token', [path('v1')], answer);
    expect(cache.urls()).toStrictEqual([other, image('v1')]);
  });

  it('asks for nothing where the browser has no cache', async () => {
    vi.stubGlobal('caches', { open: () => Promise.reject(new DOMException('', 'SecurityError')) });
    let asked = 0;
    await preloadCaptures('token', [path('v1')], () => {
      asked += 1;
      return Promise.resolve(jpeg());
    });
    expect(asked).toBe(0);
  });
});

describe('a group of 100 captures beside another group', () => {
  it('loads again the one capture another group pushed out, the other group’s leaving rather than another of its own', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    const urls = Array.from({ length: MAX_CAPTURES }, (_, index) => path(`v${String(index)}`));
    await preloadCaptures('token', urls, answer);
    // Another group's capture, put since, pushed out the oldest of this group.
    const other = `${origin}${path('v9', 'other')}`;
    await serveCapture(new Request(other), cache, answer);
    expect(cache.urls()).not.toContain(image('v0'));
    const asked: string[] = [];
    const fetchFn = (request: Request) => {
      asked.push(new URL(request.url).pathname);
      return answer(request);
    };
    await preloadCaptures('token', urls, fetchFn);
    await preloadCaptures('token', urls, fetchFn);
    expect(asked).toStrictEqual([path('v0')]);
    expect(cache.urls()).not.toContain(other);
  });

  it('keeps a capture queued over the other groups’ captures', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
    for (let index = 0; index < MAX_CAPTURES; index += 1) {
      await cache.put(path(`v${String(index)}`), jpeg());
    }
    await cache.put(`${origin}${path('v0', 'other')}`, jpeg());
    await keepSentCapture(path('queued'), encodeStoredCapture({ reading: readingOf(1), jpeg: syntheticJpeg(1, 720) }));
    expect(cache.urls().filter((url) => url.includes('/groups/other/'))).toStrictEqual([]);
    expect(cache.urls()).toContain(image('queued'));
    expect(cache.urls()).toContain(reading('queued'));
    // Its own group past the most kept: the oldest of its own leaves.
    expect(cache.urls()).not.toContain(image('v0'));
  });
});

describe('capturePreloader', () => {
  it('runs one preload at a time, the latest list only', async () => {
    vi.stubGlobal('caches', { open: () => Promise.resolve(memoryCache()) });
    const asked: string[] = [];
    const preload = capturePreloader((request) => {
      asked.push(new URL(request.url).pathname);
      return answer(request);
    });
    void preload('token', [path('v1')]);
    void preload('token', [path('v2')]);
    await preload('token', [path('v3')]);
    expect(asked).toStrictEqual([path('v3')]);
  });

  it('swallows a preload that fails, the next one running', async () => {
    let calls = 0;
    const cache = memoryCache();
    vi.stubGlobal('caches', {
      open: () => {
        calls += 1;
        return Promise.resolve(calls === 1 ? { ...cache, keys: () => Promise.reject(new Error('broken')) } : cache);
      },
    });
    const preload = capturePreloader(answer);
    await expect(preload('token', [path('v1')])).resolves.toBeUndefined();
    await preload('token', [path('v2')]);
    expect(cache.urls()).toStrictEqual([image('v2')]);
  });
});
