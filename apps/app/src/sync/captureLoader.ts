import { apiErrorSchema, type ReceiptCaptureRead, receiptCaptureReadSchema } from '@la-pince/core';

import type { CaptureAddress } from '../model/capturesOnPhone.ts';
import type { FetchFn } from '../storage/responseCache.ts';
import { captureReadingUrl, captureUrl } from './client.ts';

/**
 * A capture kept with an expense, as this phone can show it; the parts it has (`reading`, `image`) come with a capture it cannot show whole, the
 * screen keeping the list of a capture whose reading is there (decision 51 of the import of a receipt).
 */
export type CaptureState =
  /** Its image and its reading, checked by `receiptCaptureReadSchema`. */
  | { readonly status: 'ready'; readonly reading: ReceiptCaptureRead; readonly image: Blob }
  /** Not on this phone, and the server not reached, or answering outside the contract (an outage, a link that no longer works): passing. */
  | { readonly status: 'offline'; readonly reading?: ReceiptCaptureRead; readonly image?: Blob }
  /**
   * The server keeps nothing under this version (`404 capture_not_found`): passing for a minute or so after it was sent, the server's store showing
   * a write elsewhere that late, lost for good afterwards; the caller tells which from when the revision that cites it was recorded.
   */
  | { readonly status: 'not_found'; readonly reading?: ReceiptCaptureRead; readonly image?: Blob }
  /** A reading the schema refuses, or an image that is not a JPEG: a bug, never passing. */
  | { readonly status: 'unreadable' }
  /** The instance keeps no captures: no store of photos (`404 photos_disabled`), or a group that does not say `photos`. */
  | { readonly status: 'disabled' };

type Part<T> =
  | { readonly status: 'ready'; readonly value: T }
  | { readonly status: 'offline' }
  | { readonly status: 'not_found' }
  | { readonly status: 'unreadable' }
  | { readonly status: 'disabled' };

async function loadPart<T>(url: string, fetchFn: FetchFn, parse: (bytes: ArrayBuffer, type: string | null) => T | undefined): Promise<Part<T>> {
  let response: Response;
  let bytes: ArrayBuffer;
  try {
    response = await fetchFn(new Request(new URL(url, location.href)));
    bytes = await response.arrayBuffer();
  } catch {
    return { status: 'offline' };
  }
  if (response.status === 200) {
    const value = parse(bytes, response.headers.get('Content-Type'));
    return value === undefined ? { status: 'unreadable' } : { status: 'ready', value };
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    body = undefined;
  }
  const error = apiErrorSchema.safeParse(body);
  const code = error.success && response.status === 404 ? error.data.error : undefined;
  return code === 'capture_not_found' ? { status: 'not_found' } : code === 'photos_disabled' ? { status: 'disabled' } : { status: 'offline' };
}

function parseReading(bytes: ArrayBuffer): ReceiptCaptureRead | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  const reading = receiptCaptureReadSchema.safeParse(raw);
  return reading.success ? reading.data : undefined;
}

const JPEG = 'image/jpeg';

/**
 * Loads the image and the reading of a capture, through the service worker, which serves them from the cache of the captures when it has them
 * (`serveCapture`), else from the server; gives its state, the judgment of a passing absence left to the caller. A group whose instance keeps no
 * captures (`photos` not `true`) asks for nothing.
 */
export async function loadCapture(
  { token, photos, operation, version }: CaptureAddress & { readonly token: string; readonly photos: boolean | undefined },
  fetchFn: FetchFn = (request) => fetch(request),
): Promise<CaptureState> {
  if (photos !== true) {
    return { status: 'disabled' };
  }
  const [reading, image] = await Promise.all([
    loadPart(captureReadingUrl(token, operation, version), fetchFn, parseReading),
    loadPart(captureUrl(token, operation, version), fetchFn, (bytes, type) => (type === JPEG ? new Blob([bytes], { type: JPEG }) : undefined)),
  ]);
  const statuses = [reading.status, image.status];
  if (statuses.includes('disabled')) {
    return { status: 'disabled' };
  }
  if (statuses.includes('unreadable')) {
    return { status: 'unreadable' };
  }
  if (reading.status === 'ready' && image.status === 'ready') {
    return { status: 'ready', reading: reading.value, image: image.value };
  }
  return {
    status: statuses.includes('not_found') ? 'not_found' : 'offline',
    ...(reading.status === 'ready' ? { reading: reading.value } : {}),
    ...(image.status === 'ready' ? { image: image.value } : {}),
  };
}
