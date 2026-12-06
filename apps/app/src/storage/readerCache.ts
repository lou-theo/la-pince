import { readerUrls, type WasmSupport } from '../model/readerFiles.ts';
import { READER_DIGEST } from '../ocr/readerDigest.generated.ts';
import { type FetchFn, isGetOf, loadInTurn, openCache, type ResponseCache, serveCached } from './responseCache.ts';

/**
 * Cache of the reader of tickets, proper to the phone (no group in it): the service worker serves its files from it, the page fills it in the
 * background, so that a capture reads offline.
 */
export const READER_CACHE = 'la-pince-lecteur';

const READER_PATH = /^\/lecteur\/[^/]+\/[^/]+$/;

/** Whether a request asks for a file of the reader, asked by the page (library) or by its worker (worker, core, language). */
export function isReaderRequest(request: Request, origin: string): boolean {
  return isGetOf(request, origin, READER_PATH);
}

/**
 * A file of the reader from the cache, else from the network, kept when answered 200 in any type but HTML, in place of the files of an older
 * version, which nothing asks for any more. The host answers an unknown address by the app's page, with a 200 (a file missing while a version
 * deploys): kept, it would stand for the file until the next version. Without network and without a copy, a network error.
 */
export async function serveReaderFile(request: Request, cache: ResponseCache, fetchFn: FetchFn): Promise<Response> {
  const directory = new URL(request.url).pathname.replace(/[^/]+$/, '');
  return serveCached(
    request,
    cache,
    fetchFn,
    (response) => response.status === 200 && response.headers.get('Content-Type')?.startsWith('text/html') !== true,
    async (copy) => {
      for (const old of await cache.keys()) {
        if (!new URL(old.url).pathname.startsWith(directory)) {
          await cache.delete(old);
        }
      }
      await cache.put(request, copy);
    },
  );
}

/** Loads into the cache the reader's files this phone lacks, one after the other; one that fails is tried again at the next call. */
export async function preloadReader(support: WasmSupport, fetchFn: FetchFn): Promise<void> {
  const cache = await openCache(READER_CACHE);
  if (cache !== undefined) {
    await loadInTurn(readerUrls(READER_DIGEST, support), (request) => serveReaderFile(request, cache, fetchFn));
  }
}
