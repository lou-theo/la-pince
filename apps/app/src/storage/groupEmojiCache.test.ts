import { afterEach, describe, expect, it, vi } from 'vitest';

import { memoryCache } from '../testing/photo.ts';
import {
  groupEmojiPreloader,
  isGroupEmojiRequest,
  keepSentEmoji,
  MAX_GROUP_EMOJI_IMAGES,
  preloadGroupEmoji,
  serveGroupEmoji,
} from './groupEmojiCache.ts';

const origin = 'https://la-pince.example';
const path = (version: string, token = 'token', emoji = 'e1') => `/api/groups/${token}/emoji/${emoji}/images/${version}`;
const address = (version: string, token = 'token', emoji = 'e1') => `${origin}${path(version, token, emoji)}`;
const png = (body = 'image') => new Response(body, { status: 200, headers: { 'Content-Type': 'image/png' } });
const keptPaths = (cache: ReturnType<typeof memoryCache>) => cache.urls().map((url) => new URL(url).pathname);

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A cache in memory that the page's `caches.open` hands. */
function stubCache(): ReturnType<typeof memoryCache> {
  const cache = memoryCache();
  vi.stubGlobal('caches', { open: () => Promise.resolve(cache) });
  return cache;
}

describe('isGroupEmojiRequest', () => {
  it('takes a GET of a version of an image of an emoji of the group on the app’s origin, nothing else', () => {
    expect(isGroupEmojiRequest(new Request(address('v1')), origin)).toBe(true);
    expect(isGroupEmojiRequest(new Request(address('v1'), { method: 'PUT' }), origin)).toBe(false);
    expect(isGroupEmojiRequest(new Request(`${origin}/api/groups/token/emoji/e1/image`), origin)).toBe(false);
    expect(isGroupEmojiRequest(new Request(`${origin}/api/groups/token/emoji`), origin)).toBe(false);
    expect(isGroupEmojiRequest(new Request(`${origin}/api/groups/token/members/m1/photos/v1`), origin)).toBe(false);
    expect(isGroupEmojiRequest(new Request(`https://elsewhere.example${path('v1')}`), origin)).toBe(false);
  });
});

describe('serveGroupEmoji', () => {
  it('keeps an image answered by the network, then serves it from the cache without asking again', async () => {
    const cache = memoryCache();
    let asked = 0;
    const fetchFn = () => {
      asked += 1;
      return Promise.resolve(png());
    };
    expect(await (await serveGroupEmoji(new Request(address('v1')), cache, fetchFn)).text()).toBe('image');
    expect(await (await serveGroupEmoji(new Request(address('v1')), cache, fetchFn)).text()).toBe('image');
    expect(asked).toBe(1);
  });

  it('never keeps a missing image, which may be there at the next try, nor an answer that is not a PNG', async () => {
    const cache = memoryCache();
    const missing = await serveGroupEmoji(new Request(address('v1')), cache, () =>
      Promise.resolve(new Response('{"error":"emoji_not_found"}', { status: 404, headers: { 'Content-Type': 'application/json' } })),
    );
    expect(missing.status).toBe(404);
    await serveGroupEmoji(new Request(address('v2')), cache, () =>
      Promise.resolve(new Response('<html>', { headers: { 'Content-Type': 'text/html' } })),
    );
    expect(cache.urls()).toStrictEqual([]);
    await serveGroupEmoji(new Request(address('v1')), cache, () => Promise.resolve(png()));
    expect(cache.urls()).toStrictEqual([address('v1')]);
  });

  it('answers a network error without network and without a copy', async () => {
    const answer = await serveGroupEmoji(new Request(address('v1')), memoryCache(), () => Promise.reject(new TypeError('Failed to fetch')));
    expect(answer.type).toBe('error');
  });

  it('drops the oldest images past the most it keeps', async () => {
    const cache = memoryCache();
    // Filled directly rather than through `serveGroupEmoji`: each call lists the whole cache, and a thousand of them overran the test's delay in CI.
    for (let index = 0; index < MAX_GROUP_EMOJI_IMAGES; index += 1) {
      await cache.put(address(`v${String(index)}`), png());
    }
    await serveGroupEmoji(new Request(address(`v${String(MAX_GROUP_EMOJI_IMAGES)}`)), cache, () => Promise.resolve(png()));
    expect(cache.urls()).toHaveLength(MAX_GROUP_EMOJI_IMAGES);
    expect(cache.urls()[0]).toBe(address('v1'));
  });
});

describe('keepSentEmoji', () => {
  it('keeps the image sent under its address as a PNG, never over a copy already kept', async () => {
    const cache = stubCache();
    await keepSentEmoji(path('v1', 'kept'), new Blob(['sent']));
    await keepSentEmoji(path('v1', 'kept'), new Blob(['again']));
    const kept = await cache.match(path('v1', 'kept'));
    expect(kept?.headers.get('Content-Type')).toBe('image/png');
    expect(await kept?.text()).toBe('sent');
  });

  it('does nothing where the browser has no cache', async () => {
    vi.stubGlobal('caches', { open: () => Promise.reject(new DOMException('', 'SecurityError')) });
    await expect(keepSentEmoji(path('v1', 'kept'), new Blob(['sent']))).resolves.toBeUndefined();
  });
});

describe('preloadGroupEmoji', () => {
  it('asks one image at a time for those the cache lacks, and asks again next time for one that failed', async () => {
    stubCache();
    const asked: string[] = [];
    let pending = 0;
    let most = 0;
    const fetchFn = async (request: Request) => {
      pending += 1;
      most = Math.max(most, pending);
      asked.push(new URL(request.url).pathname);
      await Promise.resolve();
      pending -= 1;
      return request.url.endsWith('v2') ? new Response('', { status: 404 }) : png();
    };
    const urls = [path('v1', 'token', 'e1'), path('v2', 'token', 'e2'), path('v3', 'token', 'e3')];
    await preloadGroupEmoji('token', urls, fetchFn);
    expect(most).toBe(1);
    await preloadGroupEmoji('token', urls, fetchFn);
    expect(asked).toStrictEqual([urls[0], urls[1], urls[2], urls[1]]);
  });

  it('looks up no image when all are kept, and asks again for one lost since or that could not be kept', async () => {
    const cache = stubCache();
    const asked: string[] = [];
    const fetchFn = (request: Request) => {
      asked.push(new URL(request.url).pathname);
      return Promise.resolve(png());
    };
    const urls = [path('v1', 'token', 'e1'), path('v2', 'token', 'e2')];
    const put = vi.spyOn(cache, 'put').mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'));
    await preloadGroupEmoji('token', urls, fetchFn);
    put.mockRestore();
    const match = vi.spyOn(cache, 'match');
    await preloadGroupEmoji('token', urls, fetchFn);
    expect(asked).toStrictEqual([urls[0], urls[1], urls[0]]);
    match.mockClear();
    await preloadGroupEmoji('token', urls, fetchFn);
    expect(match).not.toHaveBeenCalled();
    await cache.delete(urls[1] ?? '');
    await preloadGroupEmoji('token', urls, fetchFn);
    expect(asked).toStrictEqual([urls[0], urls[1], urls[0], urls[1]]);
  });

  it('drops the images its group no longer shows, and never another group’s', async () => {
    const cache = stubCache();
    const fetchFn = () => Promise.resolve(png());
    await preloadGroupEmoji('token', [path('v1', 'token', 'e1'), path('v2', 'token', 'e2')], fetchFn);
    await preloadGroupEmoji('other', [path('w1', 'other', 'e1')], fetchFn);
    // e1's image replaced, e2 deleted, e3 imported.
    await preloadGroupEmoji('token', [path('v9', 'token', 'e1'), path('v3', 'token', 'e3')], fetchFn);
    expect(keptPaths(cache)).toStrictEqual([path('w1', 'other', 'e1'), path('v9', 'token', 'e1'), path('v3', 'token', 'e3')]);
  });

  it('leaves alone a group whose token starts like this one', async () => {
    const cache = stubCache();
    const fetchFn = () => Promise.resolve(png());
    await preloadGroupEmoji('token2', [path('v1', 'token2')], fetchFn);
    await preloadGroupEmoji('token', [], fetchFn);
    expect(keptPaths(cache)).toStrictEqual([path('v1', 'token2')]);
  });

  it('keeps an image just sent through a list read before it, then drops it once a list has named it and another no longer does', async () => {
    const cache = stubCache();
    const fetchFn = () => Promise.resolve(png());
    const sent = path('s1', 'sender', 'e1');
    await keepSentEmoji(sent, new Blob(['sent']));
    await preloadGroupEmoji('sender', [], fetchFn);
    expect(keptPaths(cache)).toStrictEqual([sent]);
    await preloadGroupEmoji('sender', [sent], fetchFn);
    await preloadGroupEmoji('sender', [], fetchFn);
    expect(keptPaths(cache)).toStrictEqual([]);
  });

  it('keeps an image sent while a preload of a list read before it is under way, and through that list again', async () => {
    const cache = stubCache();
    const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
    const asked: string[] = [];
    const fetchFn = async (request: Request) => {
      asked.push(new URL(request.url).pathname);
      await held;
      return png();
    };
    const before = path('b1', 'sender', 'e1');
    const sent = path('s1', 'sender', 'e2');
    const preloading = preloadGroupEmoji('sender', [before], fetchFn);
    await vi.waitFor(() => {
      expect(asked).toStrictEqual([before]);
    });
    await keepSentEmoji(sent, new Blob(['sent']));
    release(undefined);
    await preloading;
    expect(keptPaths(cache).toSorted()).toStrictEqual([before, sent]);
    await preloadGroupEmoji('sender', [before], fetchFn);
    expect(keptPaths(cache).toSorted()).toStrictEqual([before, sent]);
    expect(await (await cache.match(sent))?.text()).toBe('sent');
  });

  it('asks for nothing where the browser has no cache', async () => {
    vi.stubGlobal('caches', { open: () => Promise.reject(new DOMException('', 'SecurityError')) });
    let asked = 0;
    const fetchFn = () => {
      asked += 1;
      return Promise.resolve(png());
    };
    await preloadGroupEmoji('token', [path('v1')], fetchFn);
    expect(asked).toBe(0);
  });
});

describe('groupEmojiPreloader', () => {
  it('runs one preload at a time, and only the latest of the lists given meanwhile', async () => {
    stubCache();
    const asked: string[] = [];
    const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
    const preload = groupEmojiPreloader(async (request) => {
      asked.push(new URL(request.url).pathname);
      await held;
      return png();
    });
    const first = preload('token', [path('v1')]);
    await vi.waitFor(() => {
      expect(asked).toStrictEqual([path('v1')]);
    });
    void preload('token', [path('v2')]);
    const last = preload('token', [path('v3')]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked).toStrictEqual([path('v1')]);
    release(undefined);
    await Promise.all([first, last]);
    expect(asked).toStrictEqual([path('v1'), path('v3')]);
  });
});
