import { isReadingPath, readerDirectory, readerUrls, type WasmSupport } from '../model/readerFiles.ts';
import { READER_DIGEST, READER_READING } from '../ocr/readerDigest.generated.ts';
import { dropOutside, type FetchFn, isGetOf, loadInTurn, openCache, type ResponseCache, serveCached } from './responseCache.ts';

/**
 * Cache of the reader of tickets, proper to the phone (no group in it): the service worker serves its files from it, the page fills it in the
 * background, so that a capture reads offline.
 */
export const READER_CACHE = 'la-pince-lecteur';

// A file directly under its directory, named by the digest of the files (`/lecteur/<digest>/<file>`).
const READER_PATH = /^\/lecteur\/[^/]+\/[^/]+$/;

/** The directory of the files of this version of the app. */
export const CURRENT_READER_DIRECTORY = readerDirectory(READER_DIGEST);
/** The address of the reading of the captures of this version of the app, in that directory. */
export const CURRENT_READING = `${CURRENT_READER_DIRECTORY}${READER_READING}`;

/** The files of this version of the app: their directory, and the reading of the captures in it, whose name changes apart. */
export interface ReaderVersion {
  readonly directory: string;
  readonly reading: string;
}
export const CURRENT_READER_VERSION: ReaderVersion = { directory: CURRENT_READER_DIRECTORY, reading: CURRENT_READING };

/** Whether a request asks for a file of the reader, asked by the page (library) or by its worker (worker, core, language). */
export function isReaderRequest(request: Request, origin: string): boolean {
  return isGetOf(request, origin, READER_PATH);
}

/**
 * A file of the reader from the cache, else from the network, kept when answered 200 in any type but HTML. The host answers an unknown address by
 * the app's page, with a 200 (a file missing while a version deploys): kept, it would stand for the file until the next version. Without network
 * and without a copy, a network error.
 *
 * Once a file of `current` (the version that serves) is kept, the files of other directories go, and once its reading of the captures is kept, the
 * other readings: never before it is kept, which a cut answer or a full storage would fail, nor for a file of an older version that a page not
 * yet reloaded still asks for.
 */
export async function serveReaderFile(request: Request, cache: ResponseCache, fetchFn: FetchFn, current: ReaderVersion): Promise<Response> {
  return serveCached(
    request,
    cache,
    fetchFn,
    (response) => response.status === 200 && response.headers.get('Content-Type')?.startsWith('text/html') !== true,
    async (copy) => {
      await cache.put(request, copy);
      const path = new URL(request.url).pathname;
      if (path.startsWith(current.directory)) {
        await dropOutside(cache, current.directory);
      }
      if (path === current.reading) {
        for (const kept of await cache.keys()) {
          const keptPath = new URL(kept.url).pathname;
          if (isReadingPath(keptPath) && keptPath !== current.reading) {
            await cache.delete(kept);
          }
        }
      }
    },
  );
}

/** Loads into the cache the reader's files this phone lacks, one after the other; one that fails is tried again at the next call. */
export async function preloadReader(support: WasmSupport, fetchFn: FetchFn): Promise<void> {
  const cache = await openCache(READER_CACHE);
  if (cache !== undefined) {
    await loadInTurn(readerUrls(READER_DIGEST, READER_READING, support), (request) =>
      serveReaderFile(request, cache, fetchFn, CURRENT_READER_VERSION),
    );
  }
}

/** Whether the five files this phone needs to read a capture are kept, so that it reads offline. */
export async function readerReady(support: WasmSupport): Promise<boolean> {
  const cache = await openCache(READER_CACHE);
  if (cache === undefined) {
    return false;
  }
  for (const url of readerUrls(READER_DIGEST, READER_READING, support)) {
    if ((await cache.match(new Request(new URL(url, location.href)))) === undefined) {
      return false;
    }
  }
  return true;
}
