import { type FetchFn, isGetOf, isOkOfType, keepNewest, loadInTurn, openCache, type ResponseCache, serveCached } from './responseCache.ts';

/** Cache of the images of the groups' emoji, shared by the service worker, which serves them from it, and the page, which fills it. */
export const GROUP_EMOJI_CACHE = 'la-pince-group-emoji';

/**
 * Images kept at most, the oldest dropped first: a mere safety, five groups of `MAX_GROUP_EMOJI` (200) staying below, since each preload drops the
 * images its group no longer shows. Left to this ceiling alone, the images left behind would pile up, and groups would end up evicting each other.
 */
export const MAX_GROUP_EMOJI_IMAGES = 1000;

const GROUP_EMOJI_PATH = /^\/api\/groups\/[^/]+\/emoji\/[^/]+\/images\/[^/]+$/;
const PNG = 'image/png';

/** Whether a request asks for a version of the image of an emoji of a group (`groupEmojiImageUrl`), whose bytes never change. */
export function isGroupEmojiRequest(request: Request, origin: string): boolean {
  return isGetOf(request, origin, GROUP_EMOJI_PATH);
}

/**
 * An image from the cache, else from the network, kept only when answered 200 in PNG: never a 404, an image just sent from another phone being
 * possibly missing a minute from the server's store, as a photo is. Without network and without a copy, a network error.
 */
export async function serveGroupEmoji(request: Request, cache: ResponseCache, fetchFn: FetchFn): Promise<Response> {
  return serveCached(
    request,
    cache,
    fetchFn,
    (response) => isOkOfType(response, PNG),
    (copy) => keepNewest(cache, request, copy, MAX_GROUP_EMOJI_IMAGES),
  );
}

// Images this page sent that no list of the group has named yet: a preload of a list read before the import must not drop them, the server's
// store being possibly a minute late to show them.
const sentNotListed = new Set<string>();

/** Keeps the image this phone just sent under its address, so that the one who imports an emoji sees it at once, without waiting for the server's store. */
export async function keepSentEmoji(url: string, png: Blob): Promise<void> {
  const cache = await openCache(GROUP_EMOJI_CACHE);
  if (cache !== undefined && (await cache.match(url)) === undefined) {
    sentNotListed.add(new URL(url, location.href).href);
    await keepNewest(cache, url, new Response(png, { headers: { 'Content-Type': PNG } }), MAX_GROUP_EMOJI_IMAGES);
  }
}

/**
 * Drops the images of the group of `token` that `urls` no longer names (image replaced, emoji deleted), leaving the other groups' and those just
 * sent alone, then loads those the cache lacks, one after the other, so that they show offline. A single listing of the cache tells which: no lookup
 * per image when all are kept, and an image lost since (failure, eviction by the browser) is asked again.
 */
export async function preloadGroupEmoji(token: string, urls: readonly string[], fetchFn: FetchFn): Promise<void> {
  const cache = await openCache(GROUP_EMOJI_CACHE);
  if (cache === undefined) {
    return;
  }
  const prefix = `/api/groups/${encodeURIComponent(token)}/emoji/`;
  const shown = new Set(urls.map((url) => new URL(url, location.href).href));
  const kept = new Set<string>();
  for (const key of await cache.keys()) {
    if (new URL(key.url).pathname.startsWith(prefix) && !shown.has(key.url) && !sentNotListed.has(key.url)) {
      await cache.delete(key);
    } else {
      kept.add(key.url);
    }
  }
  for (const url of shown) {
    sentNotListed.delete(url);
  }
  const missing = urls.filter((url) => !kept.has(new URL(url, location.href).href));
  await loadInTurn(missing, (request) => serveGroupEmoji(request, cache, fetchFn));
}

/** Preloads the images of a group after each of its reads, one preload at a time, the latest list only. */
export function groupEmojiPreloader(fetchFn: FetchFn): (token: string, urls: readonly string[]) => Promise<void> {
  let latest: readonly string[] | undefined;
  let queue = Promise.resolve();
  return (token, urls) => {
    latest = urls;
    queue = queue.then(async () => {
      if (urls === latest) {
        await preloadGroupEmoji(token, urls, fetchFn).catch(() => undefined);
      }
    });
    return queue;
  };
}
