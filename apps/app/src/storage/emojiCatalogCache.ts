import { type FetchFn, isGetOf, type ResponseCache, serveCached } from './responseCache.ts';

/** Cache of the catalog of emoji, which the service worker fills at the first read and serves from then on, offline too. */
export const EMOJI_CATALOG_CACHE = 'la-pince-emoji';

// Named by its digest (`assets/emoji-catalog-<digest>.json`): a new version of the app asks for a new address.
const CATALOG_PATH = /^\/assets\/emoji-catalog-[^/]+\.json$/;

/** Whether a request asks for the catalog of emoji, read when a form opens rather than with the shell (decision `docs/decisions/emoji.md`, point 6). */
export function isEmojiCatalogRequest(request: Request, origin: string): boolean {
  return isGetOf(request, origin, CATALOG_PATH);
}

/**
 * The catalog from the cache, else from the network, kept when answered 200 in JSON in place of the one of an older version, which nothing asks
 * for any more: a host that answers an unknown address by the app's page must not replace it. Without network and without a copy, a network
 * error, which the picker tells.
 */
export async function serveEmojiCatalog(request: Request, cache: ResponseCache, fetchFn: FetchFn): Promise<Response> {
  return serveCached(
    request,
    cache,
    fetchFn,
    (response) => response.status === 200 && response.headers.get('Content-Type')?.startsWith('application/json') === true,
    async (copy) => {
      for (const old of await cache.keys()) {
        await cache.delete(old);
      }
      await cache.put(request, copy);
    },
  );
}
