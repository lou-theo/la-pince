import { describe, expect, it } from 'vitest';

import { memoryCache } from '../testing/photo.ts';
import { isEmojiCatalogRequest, serveEmojiCatalog } from './emojiCatalogCache.ts';

const origin = 'https://la-pince.example';
const address = (digest: string) => `${origin}/assets/emoji-catalog-${digest}.json`;
const json = (body: string) => new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('isEmojiCatalogRequest', () => {
  it('takes a GET of the catalog on the app’s origin, nothing else', () => {
    expect(isEmojiCatalogRequest(new Request(address('abc')), origin)).toBe(true);
    expect(isEmojiCatalogRequest(new Request(address('abc'), { method: 'POST' }), origin)).toBe(false);
    expect(isEmojiCatalogRequest(new Request(`${origin}/assets/index-abc.js`), origin)).toBe(false);
    expect(isEmojiCatalogRequest(new Request(`https://elsewhere.example/assets/emoji-catalog-abc.json`), origin)).toBe(false);
  });
});

describe('serveEmojiCatalog', () => {
  it('keeps the catalog answered by the network, then serves it from the cache without asking again', async () => {
    const cache = memoryCache();
    let asked = 0;
    const fetchFn = () => {
      asked += 1;
      return Promise.resolve(json('v1'));
    };
    expect(await (await serveEmojiCatalog(new Request(address('a')), cache, fetchFn)).text()).toBe('v1');
    expect(await (await serveEmojiCatalog(new Request(address('a')), cache, fetchFn)).text()).toBe('v1');
    expect(asked).toBe(1);
  });

  it('keeps only the catalog of the version that asked last, and nothing that failed or is not JSON', async () => {
    const cache = memoryCache();
    await serveEmojiCatalog(new Request(address('a')), cache, () => Promise.resolve(json('v1')));
    await serveEmojiCatalog(new Request(address('b')), cache, () => Promise.resolve(json('v2')));
    expect(cache.urls()).toStrictEqual([address('b')]);
    const missing = await serveEmojiCatalog(new Request(address('c')), cache, () => Promise.resolve(new Response('', { status: 404 })));
    expect(missing.status).toBe(404);
    const page = new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    await serveEmojiCatalog(new Request(address('d')), cache, () => Promise.resolve(page));
    expect(cache.urls()).toStrictEqual([address('b')]);
  });

  it('answers a network error without network nor copy', async () => {
    const response = await serveEmojiCatalog(new Request(address('a')), memoryCache(), () => Promise.reject(new TypeError('Failed to fetch')));
    expect(response.type).toBe('error');
  });
});
