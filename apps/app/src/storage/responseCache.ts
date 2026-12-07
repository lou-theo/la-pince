/** The part of the Cache API used by the caches of the app, so that a test hands a cache of its own. */
export type ResponseCache = Pick<Cache, 'match' | 'put' | 'keys' | 'delete'>;

export type FetchFn = (request: Request) => Promise<Response>;

/**
 * Marks the requests the page sends to fill a cache itself (`loadInTurn`), which the service worker leaves to the network: on Chromium, a new
 * service worker found while the old one answers such requests stays installed, despite `skipWaiting`, which the page then asks again
 * (`src/update/appUpdate.ts`); left to the network, they presumably keep the old one busy for less time.
 */
export const PRELOAD_HEADER = 'X-La-Pince-Preload';

/** Whether a request is a GET on the app's origin whose path matches `path`, not one the page sends to fill a cache itself. */
export function isGetOf(request: Request, origin: string, path: RegExp): boolean {
  const url = new URL(request.url);
  return request.method === 'GET' && url.origin === origin && path.test(url.pathname) && !request.headers.has(PRELOAD_HEADER);
}

/** Whether an answer is a 200 of the given type, the only answers the caches of the app keep. */
export function isOkOfType(response: Response, type: string): boolean {
  return response.status === 200 && response.headers.get('Content-Type') === type;
}

/**
 * An answer from the cache, else from the network, handed to `keep` when `keeps` accepts it; a failure to keep it never fails the answer. Without
 * network and without a copy, a network error, which the screen shows by its fallback.
 */
export async function serveCached(
  request: Request,
  cache: ResponseCache,
  fetchFn: FetchFn,
  keeps: (response: Response) => boolean,
  keep: (copy: Response) => Promise<void>,
): Promise<Response> {
  const kept = await cache.match(request);
  if (kept !== undefined) {
    return kept;
  }
  let response: Response;
  try {
    response = await fetchFn(request);
  } catch {
    return Response.error();
  }
  if (keeps(response)) {
    await keep(response.clone()).catch(() => undefined);
  }
  return response;
}

/** Keeps an answer, then drops the oldest past `max` (the keys come in the order they were put). */
export async function keepNewest(cache: ResponseCache, request: Request | string, response: Response, max: number): Promise<void> {
  await cache.put(request, response);
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - max))) {
    await cache.delete(old);
  }
}

/** Opens a cache, or `undefined` where the browser has none (a page served without HTTPS, a test environment). */
export async function openCache(name: string): Promise<ResponseCache | undefined> {
  try {
    return await caches.open(name);
  } catch {
    return undefined;
  }
}

/** Asks for each address in turn, through `serve`, so that the cache gets those it lacks. */
export async function loadInTurn(urls: readonly string[], serve: (request: Request) => Promise<Response>): Promise<void> {
  for (const url of urls) {
    const response = await serve(new Request(new URL(url, location.href), { headers: { [PRELOAD_HEADER]: '1' } }));
    // Read to the end, so that the browser can reuse the connection.
    await response.arrayBuffer().catch(() => undefined);
  }
}

/** Drops from a cache every answer whose path does not start with `prefix`. */
export async function dropOutside(cache: ResponseCache, prefix: string): Promise<void> {
  for (const request of await cache.keys()) {
    if (!new URL(request.url).pathname.startsWith(prefix)) {
      await cache.delete(request);
    }
  }
}

/** Drops from a cache every answer whose path starts with `prefix`, the others staying. */
export async function dropUnder(cache: ResponseCache, prefix: string): Promise<void> {
  for (const request of await cache.keys()) {
    if (new URL(request.url).pathname.startsWith(prefix)) {
      await cache.delete(request);
    }
  }
}
