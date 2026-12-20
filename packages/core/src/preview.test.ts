import { describe, expect, it } from 'vitest';

import { groupPreviewSchema, isAcceptedPreview, MAX_PREVIEW_BYTES, PREVIEW_HEIGHT, PREVIEW_WIDTH, previewSourceSchema } from './preview.ts';

const word = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];

/** A synthetic PNG of that size (CRC left at 0, not checked), of `length` bytes in all. */
const png = (width: number, height: number, length = 100) => {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...word(width), ...word(height), 8, 6, 0, 0, 0];
  const end = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
  return new Uint8Array([...head, ...Array.from({ length: length - head.length - end.length }, () => 0), ...end]);
};

describe('isAcceptedPreview', () => {
  it('accepts a PNG of the size of a preview, up to the largest weight', () => {
    expect(isAcceptedPreview(png(PREVIEW_WIDTH, PREVIEW_HEIGHT))).toBe(true);
    expect(isAcceptedPreview(png(PREVIEW_WIDTH, PREVIEW_HEIGHT, MAX_PREVIEW_BYTES))).toBe(true);
  });

  it.each([
    ['too heavy', png(PREVIEW_WIDTH, PREVIEW_HEIGHT, MAX_PREVIEW_BYTES + 1)],
    ['of another width', png(PREVIEW_WIDTH - 1, PREVIEW_HEIGHT)],
    ['of another height', png(PREVIEW_WIDTH, PREVIEW_HEIGHT + 1)],
    ['not a PNG', new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
  ])('refuses a picture %s', (_, bytes) => {
    expect(isAcceptedPreview(bytes)).toBe(false);
  });
});

describe('previewSourceSchema', () => {
  const source = 'a'.repeat(22);

  it('reads the drawing from the text of an address', () => {
    expect(previewSourceSchema.parse({ drawing: '2', source })).toStrictEqual({ drawing: 2, source });
  });

  it.each([
    ['a drawing of 0', { drawing: '0', source }],
    ['a drawing that is no whole number', { drawing: '1.5', source }],
    ['a source of another length', { drawing: '1', source: 'a'.repeat(21) }],
    ['a field more', { drawing: '1', source, other: 'x' }],
  ])('refuses %s', (_, value) => {
    expect(previewSourceSchema.safeParse(value).success).toBe(false);
  });
});

describe('groupPreviewSchema', () => {
  // A newer server may send a field this version of the app does not know yet.
  it('drops a field it does not know', () => {
    const preview = { drawing: 1, source: 's'.repeat(22), version: 'v'.repeat(22) };
    expect(groupPreviewSchema.parse({ ...preview, other: 'x' })).toStrictEqual(preview);
  });
});
