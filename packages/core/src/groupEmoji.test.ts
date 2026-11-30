import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { emojiSchema } from './emoji.ts';
import {
  groupEmojiDeletionSchema,
  groupEmojiSchema,
  groupEmojiUpdateSchema,
  isAcceptedEmojiImage,
  MAX_EMOJI_IMAGE_BYTES,
  newGroupEmojiSchema,
  pngSize,
  resolveEmoji,
} from './groupEmoji.ts';

const word = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const END = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

/** A synthetic PNG: signature, header of that size (CRC left at 0, not checked), `filler` bytes of chunks, then the end chunk. */
const png = (width: number, height: number, filler = 10) =>
  new Uint8Array([
    ...SIGNATURE,
    ...[0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52],
    ...word(width),
    ...word(height),
    8,
    6,
    0,
    0,
    0,
    ...[0, 0, 0, 0],
    ...Array.from({ length: filler }, () => 0),
    ...END,
  ]);

const changed = (bytes: Uint8Array, index: number, value: number) => {
  bytes[index] = value;
  return bytes;
};

describe('pngSize', () => {
  it('reads width and height from the header', () => {
    expect(pngSize(png(256, 128))).toStrictEqual({ width: 256, height: 128 });
    expect(pngSize(png(0xffff_ffff, 1))).toStrictEqual({ width: 0xffff_ffff, height: 1 });
  });

  it.each([
    ['a JPEG', new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
    ['a wrong signature', changed(png(10, 10), 0, 0x88)],
    ['a first chunk that is not the header', changed(png(10, 10), 12, 0x41)],
    ['no end chunk', png(10, 10).slice(0, -1)],
    ['a width of 0', png(0, 10)],
    ['a height of 0', png(10, 0)],
    ['a header cut short before the end chunk', new Uint8Array([...SIGNATURE, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...END])],
    ['nothing', new Uint8Array()],
  ])('gives nothing for %s', (_, bytes) => {
    expect(pngSize(bytes)).toBeUndefined();
  });

  it('never throws, whatever the bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
        expect(() => pngSize(bytes)).not.toThrow();
      }),
    );
  });
});

describe('isAcceptedEmojiImage', () => {
  it('accepts a PNG of 256 px at most on each side, up to 300 KB', () => {
    expect(isAcceptedEmojiImage(png(256, 256))).toBe(true);
    expect(isAcceptedEmojiImage(png(40, 256, MAX_EMOJI_IMAGE_BYTES - png(40, 256, 0).length))).toBe(true);
  });

  it.each([
    ['too wide', png(257, 10)],
    ['too high', png(10, 257)],
    ['too heavy', png(10, 10, MAX_EMOJI_IMAGE_BYTES)],
    ['not a PNG', new Uint8Array([1, 2, 3])],
  ])('refuses an image %s', (_, bytes) => {
    expect(isAcceptedEmojiImage(bytes)).toBe(false);
  });
});

const image = 'a'.repeat(22);

describe('groupEmojiSchema', () => {
  it('reads an emoji alive with its image, and a deleted one with its replacement or none', () => {
    const alive = { id: 'raclette', name: 'Raclette', keywords: ['fromage'], image };
    expect(groupEmojiSchema.parse(alive)).toStrictEqual(alive);
    const replaced = { id: 'old', name: 'Old', keywords: [], deleted: true, replacement: { group: 'raclette' } };
    expect(groupEmojiSchema.parse(replaced)).toStrictEqual(replaced);
    expect(groupEmojiSchema.parse({ id: 'gone', name: 'Gone', keywords: [], deleted: true })).toStrictEqual({
      id: 'gone',
      name: 'Gone',
      keywords: [],
      deleted: true,
    });
  });

  it('drops a field it does not know, and a replacement of a kind it does not know', () => {
    expect(groupEmojiSchema.parse({ id: 'a', name: 'A', keywords: [], image, colour: 'x' })).toStrictEqual({
      id: 'a',
      name: 'A',
      keywords: [],
      image,
    });
    expect(groupEmojiSchema.parse({ id: 'a', name: 'A', keywords: [], deleted: true, replacement: { image: 'x' } })).toMatchObject({
      replacement: undefined,
    });
  });

  it.each([
    ['an emoji alive without an image', { id: 'a', name: 'A', keywords: [] }],
    ['a deleted emoji with an image', { id: 'a', name: 'A', keywords: [], image, deleted: true }],
    ['a replacement on an emoji alive', { id: 'a', name: 'A', keywords: [], image, replacement: '🍕' }],
    ['an image that is not a version', { id: 'a', name: 'A', keywords: [], image: 'x' }],
    ['more than 20 keywords', { id: 'a', name: 'A', keywords: Array.from({ length: 21 }, () => 'k'), image }],
  ])('rejects %s', (_, emoji) => {
    expect(groupEmojiSchema.safeParse(emoji).success).toBe(false);
  });
});

describe('newGroupEmojiSchema', () => {
  it('takes the id drawn by the phone, the trimmed name and keywords', () => {
    expect(newGroupEmojiSchema.parse({ id: 'e1', name: ' Tête de Paul ', keywords: [' paul '] })).toStrictEqual({
      id: 'e1',
      name: 'Tête de Paul',
      keywords: ['paul'],
    });
  });

  it.each([
    ['an empty name', { id: 'e1', name: ' ', keywords: [] }],
    ['a name over 50 characters', { id: 'e1', name: 'a'.repeat(51), keywords: [] }],
    ['an empty keyword', { id: 'e1', name: 'A', keywords: [' '] }],
    ['a keyword over 30 characters', { id: 'e1', name: 'A', keywords: ['a'.repeat(31)] }],
    ['an unknown field', { id: 'e1', name: 'A', keywords: [], image: 'x' }],
  ])('rejects %s', (_, emoji) => {
    expect(newGroupEmojiSchema.safeParse(emoji).success).toBe(false);
  });
});

describe('groupEmojiUpdateSchema', () => {
  it('takes a name, keywords or both, and refuses nothing to change', () => {
    expect(groupEmojiUpdateSchema.parse({ keywords: [] })).toStrictEqual({ keywords: [] });
    expect(groupEmojiUpdateSchema.parse({ name: ' B ' })).toStrictEqual({ name: 'B' });
    expect(groupEmojiUpdateSchema.safeParse({}).success).toBe(false);
  });
});

describe('groupEmojiDeletionSchema', () => {
  it('takes a replacement of Unicode or of the group, or null for none', () => {
    expect(groupEmojiDeletionSchema.parse({ replacement: null })).toStrictEqual({ replacement: null });
    expect(groupEmojiDeletionSchema.parse({ replacement: { group: 'b' } })).toStrictEqual({ replacement: { group: 'b' } });
    expect(groupEmojiDeletionSchema.safeParse({}).success).toBe(false);
  });
});

describe('resolveEmoji', () => {
  const list = [
    groupEmojiSchema.parse({ id: 'truck', name: 'Truck', keywords: [], image }),
    groupEmojiSchema.parse({ id: 'old', name: 'Old', keywords: [], deleted: true, replacement: { group: 'truck' } }),
    groupEmojiSchema.parse({ id: 'gone', name: 'Gone', keywords: [], deleted: true }),
  ];

  it('keeps a standard emoji and an emoji of the group still alive', () => {
    expect(resolveEmoji(emojiSchema.parse('🧀'), list)).toBe('🧀');
    expect(resolveEmoji(emojiSchema.parse({ group: 'truck' }), list)).toStrictEqual({ group: 'truck' });
  });

  it('gives the replacement of a deleted emoji, and nothing for one deleted for none or unknown', () => {
    expect(resolveEmoji(emojiSchema.parse({ group: 'old' }), list)).toStrictEqual({ group: 'truck' });
    expect(resolveEmoji(emojiSchema.parse({ group: 'gone' }), list)).toBeUndefined();
    expect(resolveEmoji(emojiSchema.parse({ group: 'unknown' }), list)).toBeUndefined();
  });
});
