import { type FetchFn, isGetOf, isOkOfType, keepNewest, loadInTurn, openCache, type ResponseCache, serveCached } from './responseCache.ts';

/** Cache of the images of the groups' emoji, shared by the service worker, which serves them from it, and the page, which fills it. */
export const GROUP_EMOJI_CACHE = 'la-pince-group-emoji';

/**
 * Images kept at most, the oldest dropped first: a mere safety, five groups of `MAX_GROUP_EMOJI` (200) staying below, since each preload drops the
 * images its group no longer shows rather than leaving them to this ceiling, which two full groups would otherwise make evict each other.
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

/** Keeps the image this phone just sent under its address, so that the one who imports an emoji sees it at once, without waiting for the server's store. */
export async function keepSentEmoji(url: string, png: Blob): Promise<void> {
  const cache = await openCache(GROUP_EMOJI_CACHE);
  if (cache !== undefined && (await cache.match(url)) === undefined) {
    await keepNewest(cache, url, new Response(png, { headers: { 'Content-Type': PNG } }), MAX_GROUP_EMOJI_IMAGES);
  }
}

/**
 * Drops the images of the group of `token` that `urls` no longer names (image replaced, emoji deleted), leaving the other groups' alone, then loads
 * those the cache lacks, one after the other, so that they show offline. Whether every image of `urls` answered, from the cache or the network.
 */
export async function preloadGroupEmoji(token: string, urls: readonly string[], fetchFn: FetchFn): Promise<boolean> {
  const cache = await openCache(GROUP_EMOJI_CACHE);
  if (cache === undefined) {
    return true;
  }
  const prefix = `/api/groups/${encodeURIComponent(token)}/emoji/`;
  const shown = new Set(urls.map((url) => new URL(url, location.href).href));
  for (const key of await cache.keys()) {
    if (new URL(key.url).pathname.startsWith(prefix) && !shown.has(key.url)) {
      await cache.delete(key);
    }
  }
  return loadInTurn(urls, (request) => serveGroupEmoji(request, cache, fetchFn), PNG);
}

/**
 * Preloads the images of a group after each of its reads, one preload at a time, the latest list only: a list whose images are all kept is not
 * asked again, so that a read every 30 s costs no lookup in the cache, and a list with a failure is tried again at the next read.
 */
export function groupEmojiPreloader(fetchFn: FetchFn): (token: string, urls: readonly string[]) => Promise<void> {
  let loaded: string | undefined;
  let latest: string | undefined;
  let queue = Promise.resolve();
  return (token, urls) => {
    const key = JSON.stringify([token, urls]);
    latest = key;
    queue = queue.then(async () => {
      if (key !== latest || key === loaded) {
        return;
      }
      if (await preloadGroupEmoji(token, urls, fetchFn).catch(() => false)) {
        loaded = key;
      }
    });
    return queue;
  };
}
