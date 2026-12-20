import { toBase64Url } from './base64url.ts';

/**
 * Header of every answer of the API that names the version of the app the instance serves, absent when the Worker was published without it: a page
 * left open compares it with the first one it read, and looks for a new version when it changes.
 */
export const APP_VERSION_HEADER = 'App-Version';

// The core is typed without the DOM nor Node: Web Crypto, which browsers, workerd and Node all have, is named here alone.
const web = globalThis as unknown as {
  readonly crypto: { readonly subtle: { digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer> } };
};

/**
 * The version of a build of the app: the first 16 bytes of the SHA-256 of its service worker, in base64url. The service worker lists every file of
 * the shell with its revision, so that it changes with the app, and only then.
 */
export async function appVersionOf(serviceWorker: Uint8Array): Promise<string> {
  const digest = await web.crypto.subtle.digest('SHA-256', serviceWorker);
  return toBase64Url(new Uint8Array(digest, 0, 16));
}
