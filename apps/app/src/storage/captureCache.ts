import { splitStoredCapture } from '@la-pince/core';

import { type FetchFn, isGetOf, isOkOfType, loadInTurn, openCache, type ResponseCache, serveCached } from './responseCache.ts';

/** Cache of the captures of receipts, image and reading apart, shared by the service worker, which serves them from it, and the page, which fills it. */
export const CAPTURE_CACHE = 'la-pince-captures';

/**
 * Captures kept at most, the oldest dropped first (« ne garder que les 100 plus récentes », decision 50 of the import of a receipt); a capture is its
 * image and its reading, which leave together, whichever of the two came first.
 */
export const MAX_CAPTURES = 100;

const CAPTURE_PATH = /^\/api\/groups\/[^/]+\/operations\/[^/]+\/captures\/[^/]+(?:\/reading)?$/;
const JPEG = 'image/jpeg';
const JSON_TYPE = 'application/json';
const READING_SUFFIX = '/reading';

/** Whether a request asks for the image or the reading of a capture (`captureUrl`, `captureReadingUrl`), whose bytes never change. */
export function isCaptureRequest(request: Request, origin: string): boolean {
  return isGetOf(request, origin, CAPTURE_PATH);
}

/** The capture an address belongs to: the path of its image, the same for its reading. */
function captureOf(url: string): string {
  const { pathname } = new URL(url, location.href);
  return pathname.endsWith(READING_SUFFIX) ? pathname.slice(0, -READING_SUFFIX.length) : pathname;
}

/** Keeps an answer, then drops the captures put first, image and reading together, past `MAX_CAPTURES` (the keys come in the order they were put). */
async function keepNewestCaptures(cache: ResponseCache, request: Request | string, response: Response): Promise<void> {
  await cache.put(request, response);
  const keys = await cache.keys();
  const captures = [...new Set(keys.map((key) => captureOf(key.url)))];
  const dropped = new Set(captures.slice(0, Math.max(0, captures.length - MAX_CAPTURES)));
  for (const key of keys) {
    if (dropped.has(captureOf(key.url))) {
      await cache.delete(key);
    }
  }
}

/**
 * The image or the reading of a capture from the cache, else from the network, kept only when answered 200 in its type: never a 404, a capture
 * just sent from another phone being possibly missing a minute from the server's store, nor a 503. Without network and without a copy, a network
 * error, which the loader of a capture tells as offline.
 */
export async function serveCapture(request: Request, cache: ResponseCache, fetchFn: FetchFn): Promise<Response> {
  const type = new URL(request.url).pathname.endsWith(READING_SUFFIX) ? JSON_TYPE : JPEG;
  return serveCached(
    request,
    cache,
    fetchFn,
    (response) => isOkOfType(response, type),
    (copy) => keepNewestCaptures(cache, request, copy),
  );
}

// Captures this page put in the queue that no list of the group has named yet: a preload of a list read before must not drop them.
const queuedNotListed = new Set<string>();

/**
 * Keeps the capture this phone just put in the queue under the address of its image (`captureUrl`) and that of its reading, known before it is
 * sent, so that its author sees it offline, before the server has it; the value is the one the queue sends (`encodeStoredCapture`), its two parts
 * cut as the server cuts them.
 */
export async function keepSentCapture(url: string, value: Uint8Array<ArrayBuffer>): Promise<void> {
  const parts = splitStoredCapture(value);
  const cache = await openCache(CAPTURE_CACHE);
  if (parts === undefined || cache === undefined) {
    return;
  }
  queuedNotListed.add(captureOf(url));
  // Copied out of the value, so that each answer holds its own part alone.
  for (const [address, bytes, type] of [
    [`${url}${READING_SUFFIX}`, parts.reading.slice(), JSON_TYPE],
    [url, parts.jpeg.slice(), JPEG],
  ] as const) {
    if ((await cache.match(address)) === undefined) {
      await keepNewestCaptures(cache, address, new Response(bytes, { headers: { 'Content-Type': type } }));
    }
  }
}

/**
 * Drops the captures of the group of `token` that `urls` no longer names (expense changed or deleted, capture past the newest of the group), leaving
 * the other groups' and those just queued alone, then loads those the cache lacks, one after the other, so that they show offline. Dropping them
 * first keeps a group of more than `MAX_CAPTURES` captures from loading again, at every read, the captures its own load evicted.
 */
export async function preloadCaptures(token: string, urls: readonly string[], fetchFn: FetchFn): Promise<void> {
  const cache = await openCache(CAPTURE_CACHE);
  if (cache === undefined) {
    return;
  }
  const prefix = `/api/groups/${encodeURIComponent(token)}/operations/`;
  const listed = new Set(urls.map(captureOf));
  const kept = new Set<string>();
  for (const key of await cache.keys()) {
    const capture = captureOf(key.url);
    if (capture.startsWith(prefix) && !listed.has(capture) && !queuedNotListed.has(capture)) {
      await cache.delete(key);
    } else {
      kept.add(key.url);
    }
  }
  for (const capture of listed) {
    queuedNotListed.delete(capture);
  }
  const missing = urls.filter((url) => !kept.has(new URL(url, location.href).href));
  await loadInTurn(missing, (request) => serveCapture(request, cache, fetchFn));
}

/** Preloads the captures of a group after each of its reads, one preload at a time, the latest list only. */
export function capturePreloader(fetchFn: FetchFn): (token: string, urls: readonly string[]) => Promise<void> {
  let latest: readonly string[] | undefined;
  let queue = Promise.resolve();
  return (token, urls) => {
    latest = urls;
    queue = queue.then(async () => {
      if (urls === latest) {
        await preloadCaptures(token, urls, fetchFn).catch(() => undefined);
      }
    });
    return queue;
  };
}
