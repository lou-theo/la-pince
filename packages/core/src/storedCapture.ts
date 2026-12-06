import { z } from 'zod';

import { toBase64Url } from './base64url.ts';
import { canonicalJson } from './json.ts';
import { jpegSize } from './photo.ts';
import { type ReceiptCaptureRead, receiptCaptureReadSchema } from './receiptCapture.ts';

// A capture of a receipt kept with the revision of its expense: one value in the store of the photos, the reading of the capture then its JPEG,
// named by a version drawn from those bytes, so that the address of a capture never changes and the same capture sent again is recognized.

/** Most captures a revision keeps: a receipt fits on a few screens, ten leave room for a long order. */
export const MAX_RECEIPT_CAPTURES = 10;
/** Largest JPEG kept, in bytes: a capture reduced to 720 px at quality 60 weighed 125 KB at most on the captures measured. */
export const MAX_CAPTURE_BYTES = 400 * 1024;
/** Widest JPEG kept, in pixels: the phone reduces a capture to this width, its height left free, a receipt being a long screen. */
export const MAX_CAPTURE_WIDTH = 720;
/** Largest reading kept, in bytes of its JSON: far above the few KB of a screen of rows, low enough to keep a stored capture small. */
export const MAX_CAPTURE_READING_BYTES = 64 * 1024;
// Four bytes give the length of the reading.
const LENGTH_BYTES = 4;
/** Largest value of a stored capture: its reading and its JPEG at their largest, with the length of the reading. */
export const MAX_STORED_CAPTURE_BYTES = LENGTH_BYTES + MAX_CAPTURE_READING_BYTES + MAX_CAPTURE_BYTES;

/**
 * Version of a stored capture: the first 16 bytes of the SHA-256 of its whole value (reading and JPEG), in base64url, drawn by the phone, which
 * names the capture in a revision before sending it, and drawn again by the server, which refuses a value that does not give it.
 */
export const captureVersionSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{22}$/)
  .brand('CaptureVersion');
export type CaptureVersion = z.infer<typeof captureVersionSchema>;

/** A capture a revision keeps, by the version of its stored value. An object, so that a field can join the version without a new contract. */
export const captureReferenceSchema = z.strictObject({ version: captureVersionSchema });
export type CaptureReference = z.infer<typeof captureReferenceSchema>;

/** The captures of a revision, in the order of the receipt (the N of « Lu sur la capture N »), each once. */
export const capturesSchema = z
  .array(captureReferenceSchema)
  .min(1)
  .max(MAX_RECEIPT_CAPTURES)
  .refine((captures) => new Set(captures.map((capture) => capture.version)).size === captures.length, 'duplicate_capture');
export type Captures = z.infer<typeof capturesSchema>;

/** Whether the server keeps these bytes as the image of a capture: a JPEG of `MAX_CAPTURE_BYTES` at most and `MAX_CAPTURE_WIDTH` wide at most. */
export function isAcceptedCapture(bytes: Uint8Array): boolean {
  if (bytes.length > MAX_CAPTURE_BYTES) {
    return false;
  }
  const size = jpegSize(bytes);
  return size !== undefined && size.width <= MAX_CAPTURE_WIDTH;
}

// The core is typed without the DOM nor Node: Web Crypto and the text codecs, which browsers, workerd and Node all have, are named here alone.
interface WebApis {
  readonly crypto: { readonly subtle: { digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer> } };
  readonly TextEncoder: new () => { encode(text: string): Uint8Array };
  readonly TextDecoder: new (label: 'utf-8', options: { readonly fatal: true }) => { decode(bytes: Uint8Array): string };
}
const web = globalThis as unknown as WebApis;

/** A capture as it is kept: what the phone read on it, and its reduced JPEG, whose pixels the boxes of the reading are given in. */
export interface StoredCapture {
  readonly reading: ReceiptCaptureRead;
  readonly jpeg: Uint8Array;
}

/**
 * The value of a stored capture: the length of the reading's JSON in UTF-8 on four bytes (big-endian), that JSON, then the JPEG; one value, so
 * that a capture costs one write and its image never exists without its reading. Its bytes are what the phone sends and what the version is drawn
 * from: the reading's keys are sorted, so that the same capture gives the same bytes whatever the order its fields came in (the reader's own
 * output, or a copy read back through the schema).
 */
export function encodeStoredCapture({ reading, jpeg }: StoredCapture): Uint8Array<ArrayBuffer> {
  const json = new web.TextEncoder().encode(canonicalJson(reading));
  const value = new Uint8Array(LENGTH_BYTES + json.length + jpeg.length);
  new DataView(value.buffer).setUint32(0, json.length);
  value.set(json, LENGTH_BYTES);
  value.set(jpeg, LENGTH_BYTES + json.length);
  return value;
}

/**
 * The two parts of a stored value, the reading still as JSON bytes, without checking them: for the server to serve a part of a value it checked
 * when it was sent. `undefined` when the length given goes past the value or over `MAX_CAPTURE_READING_BYTES`.
 */
export function splitStoredCapture<Buffer extends ArrayBufferLike>(
  value: Uint8Array<Buffer>,
): { readonly reading: Uint8Array<Buffer>; readonly jpeg: Uint8Array<Buffer> } | undefined {
  if (value.length < LENGTH_BYTES) {
    return undefined;
  }
  const length = new DataView(value.buffer, value.byteOffset, value.byteLength).getUint32(0);
  if (length > MAX_CAPTURE_READING_BYTES || LENGTH_BYTES + length > value.length) {
    return undefined;
  }
  return { reading: value.subarray(LENGTH_BYTES, LENGTH_BYTES + length), jpeg: value.subarray(LENGTH_BYTES + length) };
}

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new web.TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

/**
 * A stored value read back and checked, or `undefined` when it is not one the server keeps: a reading that is not UTF-8 JSON, does not match
 * `receiptCaptureReadSchema`, or read nothing (a capture where nothing was recognized is never kept), or an image `isAcceptedCapture` refuses.
 */
export function decodeStoredCapture(value: Uint8Array): StoredCapture | undefined {
  const parts = splitStoredCapture(value);
  if (parts === undefined || !isAcceptedCapture(parts.jpeg)) {
    return undefined;
  }
  const reading = receiptCaptureReadSchema.safeParse(parseJson(parts.reading));
  return reading.success && reading.data.status === 'read' ? { reading: reading.data, jpeg: parts.jpeg } : undefined;
}

/** The version of a stored value: the first 16 bytes of its SHA-256, in base64url, the same on the phone and on the server. */
export async function captureVersion(value: Uint8Array): Promise<CaptureVersion> {
  const digest = await web.crypto.subtle.digest('SHA-256', value);
  return captureVersionSchema.parse(toBase64Url(new Uint8Array(digest, 0, 16)));
}
