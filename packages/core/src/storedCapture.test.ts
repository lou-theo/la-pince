import { describe, expect, it } from 'vitest';

import { canonicalJson } from './json.ts';
import { receiptCaptureReadSchema } from './receiptCapture.ts';
import {
  captureVersion,
  decodeStoredCapture,
  encodeStoredCapture,
  isAcceptedCapture,
  MAX_CAPTURE_BYTES,
  MAX_CAPTURE_READING_BYTES,
  splitStoredCapture,
} from './storedCapture.ts';

// Comment segments of `length` bytes in all, headers included, each one holding 60 000 bytes at most.
const comments = (length: number): number[] => {
  const payload = Math.min(length - 4, 60000);
  return length <= 0
    ? []
    : [0xff, 0xfe, (payload + 2) >> 8, (payload + 2) & 0xff, ...Array.from({ length: payload }, () => 0x20), ...comments(length - payload - 4)];
};

/** A synthetic JPEG (start, comments of `padding` bytes, frame of the given size, scan, end); its image data is not decodable. */
const jpeg = (width = 720, height = 1600, padding = 0) =>
  new Uint8Array([
    ...[0xff, 0xd8],
    ...comments(padding),
    ...[0xff, 0xc0, 0, 11, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0],
    ...[0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 7, 0xff, 0xd9],
  ]);

// An invented order: no row comes from a real receipt.
const box = (row: number) => ({ x0: 20, y0: 40 * row, x1: 700, y1: 40 * row + 30 });
const reading = receiptCaptureReadSchema.parse({
  status: 'read',
  platform: 'deliveroo',
  rows: [
    { role: 'title', box: box(1), text: 'Trattoria des Essais' },
    { role: 'dish', box: box(2), text: 'Pâtes au pesto', amount: 1290, quantity: 1, options: ['Supplément parmesan'] },
    { role: 'fee', box: box(3), text: 'Frais de livraison', amount: 249 },
    { role: 'total', box: box(4), text: 'Total 15,39 €', amount: 1539 },
  ],
});

/** A stored value whose reading is the given bytes. */
const withReading = (bytes: readonly number[], image = jpeg()) => {
  const value = new Uint8Array(4 + bytes.length + image.length);
  new DataView(value.buffer).setUint32(0, bytes.length);
  value.set(bytes, 4);
  value.set(image, 4 + bytes.length);
  return value;
};
const utf8 = (text: string) => [...new TextEncoder().encode(text)];

describe('isAcceptedCapture', () => {
  it('accepts a JPEG 720 px wide, whatever its height', () => {
    expect(isAcceptedCapture(jpeg(720, 6000))).toBe(true);
    expect(isAcceptedCapture(jpeg(300, 200))).toBe(true);
  });

  it('accepts a JPEG of 400 KB and refuses one byte more', () => {
    const base = jpeg().length;
    expect(isAcceptedCapture(jpeg(720, 1600, MAX_CAPTURE_BYTES - base))).toBe(true);
    expect(isAcceptedCapture(jpeg(720, 1600, MAX_CAPTURE_BYTES - base + 4))).toBe(false);
  });

  it.each([
    ['a JPEG 721 px wide', jpeg(721, 1600)],
    ['bytes that are not a JPEG', new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
  ])('refuses %s', (_, bytes) => {
    expect(isAcceptedCapture(bytes)).toBe(false);
  });
});

describe('encodeStoredCapture and decodeStoredCapture', () => {
  it('gives back the reading and the JPEG', () => {
    const image = jpeg();
    expect(decodeStoredCapture(encodeStoredCapture({ reading, jpeg: image }))).toStrictEqual({ reading, jpeg: image });
  });

  it('writes the length of the reading in UTF-8 bytes on four bytes, the reading, then the JPEG', () => {
    const image = jpeg();
    const value = encodeStoredCapture({ reading, jpeg: image });
    const json = new TextEncoder().encode(canonicalJson(reading));
    // The accents take two bytes each in UTF-8: a length in characters would cut the reading.
    expect(json.length).toBeGreaterThan(JSON.stringify(reading).length);
    expect(new DataView(value.buffer).getUint32(0)).toBe(json.length);
    expect(value.subarray(4, 4 + json.length)).toStrictEqual(json);
    expect(value.subarray(4 + json.length)).toStrictEqual(image);
  });

  it('gives the same bytes for the same capture, whatever the order of its keys', () => {
    const reordered = { ...reading, rows: reading.rows.map(({ box: rowBox, ...rest }) => ({ ...rest, box: rowBox })) };
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(reading));
    expect(encodeStoredCapture({ reading: reordered, jpeg: jpeg() })).toStrictEqual(encodeStoredCapture({ reading, jpeg: jpeg() }));
  });

  it('reads a value that starts inside a larger buffer', () => {
    const value = encodeStoredCapture({ reading, jpeg: jpeg() });
    const larger = new Uint8Array(value.length + 3);
    larger.set(value, 3);
    expect(decodeStoredCapture(larger.subarray(3))).toStrictEqual({ reading, jpeg: jpeg() });
  });

  it.each([
    ['fewer than four bytes', new Uint8Array([0, 0, 1])],
    ['a length past the value', withReading(utf8('{}')).subarray(0, 5)],
    ['a reading that is not UTF-8', withReading([0x7b, 0xff, 0x7d])],
    ['a reading that is not JSON', withReading(utf8('{"status":'))],
    ['a reading out of its schema', withReading(utf8(JSON.stringify({ ...reading, rows: [{ role: 'dish', box: box(1), text: 'x', amount: -5 }] })))],
    ['a reading with an unknown field', withReading(utf8(JSON.stringify({ ...reading, width: 720 })))],
    ['a capture where nothing was recognized', withReading(utf8(JSON.stringify({ status: 'unrecognized', platform: 'unknown', rows: [] })))],
    ['an image too wide', withReading(utf8(JSON.stringify(reading)), jpeg(721))],
    ['an image that is not a JPEG', withReading(utf8(JSON.stringify(reading)), new Uint8Array([0x89, 0x50, 0x4e, 0x47]))],
  ])('refuses %s', (_, value) => {
    expect(decodeStoredCapture(value)).toBeUndefined();
  });

  it('refuses a reading over 64 KB, and keeps one of 64 KB', () => {
    const padded = (length: number) => {
      const json = JSON.stringify(reading);
      return utf8(json + ' '.repeat(length - new TextEncoder().encode(json).length));
    };
    expect(decodeStoredCapture(withReading(padded(MAX_CAPTURE_READING_BYTES)))?.reading).toStrictEqual(reading);
    expect(decodeStoredCapture(withReading(padded(MAX_CAPTURE_READING_BYTES + 1)))).toBeUndefined();
  });
});

describe('splitStoredCapture', () => {
  it('gives the two parts without checking them', () => {
    expect(splitStoredCapture(withReading(utf8('not json'), new Uint8Array([1, 2])))).toStrictEqual({
      reading: new Uint8Array(utf8('not json')),
      jpeg: new Uint8Array([1, 2]),
    });
  });
});

describe('captureVersion', () => {
  it('is the first 16 bytes of the SHA-256 of the value, in base64url', async () => {
    // SHA-256 of an empty input: e3b0c442 98fc1c14 9afbf4c8 996fb924 …
    expect(await captureVersion(new Uint8Array())).toBe('47DEQpj8HBSa-_TImW-5JA');
  });

  it('names the reading as well as the image', async () => {
    const image = jpeg();
    const other = { ...reading, platform: 'uberEats' as const };
    expect(await captureVersion(encodeStoredCapture({ reading, jpeg: image }))).not.toBe(
      await captureVersion(encodeStoredCapture({ reading: other, jpeg: image })),
    );
  });
});
