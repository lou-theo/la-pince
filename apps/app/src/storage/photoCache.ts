import { type FetchFn, isGetOf, isOkOfType, keepNewest, loadInTurn, openCache, type ResponseCache, serveCached } from './responseCache.ts';

/** Cache of the members' photos, shared by the service worker, which serves them from it, and the page, which fills it. */
export const PHOTO_CACHE = 'la-pince-photos';

/** Photos kept at most, the oldest dropped first: a phone with a few groups of a dozen members, whose photos change now and then, stays far below. */
export const MAX_PHOTOS = 300;

const PHOTO_PATH = /^\/api\/groups\/[^/]+\/members\/[^/]+\/photos\/[^/]+$/;
const PHOTO_TYPE = 'image/jpeg';

/** Whether a request asks for a version of a member's photo (`photoUrl`), whose bytes never change. */
export function isPhotoRequest(request: Request, origin: string): boolean {
  return isGetOf(request, origin, PHOTO_PATH);
}

/**
 * A photo from the cache, else from the network, kept when it is one: a JPEG answered 200. Nothing else is kept, a 404 above all: a photo just
 * changed elsewhere may be missing a moment from the server's store (docs/decisions/photos-stockage.md, point a), and must load at the next try.
 * Without network and without a copy, a network error, which the image shows by its `onError`.
 */
export async function servePhoto(request: Request, cache: ResponseCache, fetchFn: FetchFn): Promise<Response> {
  return serveCached(
    request,
    cache,
    fetchFn,
    (response) => isOkOfType(response, PHOTO_TYPE),
    (copy) => keepNewest(cache, request, copy, MAX_PHOTOS),
  );
}

/**
 * Keeps the photo this phone just sent under its address, before the screens show it: the one who changed it sees it at once, offline too, without
 * waiting for the server's store to show it (docs/decisions/photos-stockage.md, point a).
 */
export async function keepSentPhoto(url: string, photo: Blob): Promise<void> {
  const cache = await openCache(PHOTO_CACHE);
  if (cache !== undefined && (await cache.match(url)) === undefined) {
    await keepNewest(cache, url, new Response(photo, { headers: { 'Content-Type': PHOTO_TYPE } }), MAX_PHOTOS);
  }
}

/**
 * Loads into the cache the photos it lacks, one after the other, so that every member's photo shows offline, those never seen on this phone
 * included; one that fails is tried again at the next call.
 */
export async function preloadPhotos(urls: readonly string[], fetchFn: FetchFn): Promise<void> {
  const cache = await openCache(PHOTO_CACHE);
  if (cache !== undefined) {
    await loadInTurn(urls, (request) => servePhoto(request, cache, fetchFn), PHOTO_TYPE);
  }
}
