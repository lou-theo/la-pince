import { type Emoji, type EmojiImageVersion, type GroupEmoji, groupEmojiSchema, type GroupPreview, standardEmojiSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { fitTitle, PREVIEW_DRAWING, PREVIEW_LAYOUT, previewContent, previewIsStale, previewSource } from './preview.ts';

const house = standardEmojiSchema.parse('🏡');
const emoji = (fields: object): GroupEmoji => groupEmojiSchema.parse({ id: 'pizza', name: 'pizza', keywords: [], ...fields });
const imageOf = (id: string, version: string) => `/images/${id}/${version}`;
const image = 'i'.repeat(22);
const pizza: Emoji = { group: emoji({ image }).id };

describe('previewContent', () => {
  it('is the title alone without an icon, with the characters of an emoji of Unicode', () => {
    expect(previewContent('Trip', undefined, [], imageOf)).toStrictEqual({ title: 'Trip' });
    expect(previewContent('Trip', house, [], imageOf)).toStrictEqual({ title: 'Trip', emoji: { text: '🏡' } });
  });

  it('gives the image of an emoji of the group, or the replacement of a deleted one, as the app shows it', () => {
    expect(previewContent('Trip', pizza, [emoji({ image })], imageOf)).toStrictEqual({
      title: 'Trip',
      emoji: { image: `/images/pizza/${image}`, version: image },
    });
    expect(previewContent('Trip', pizza, [emoji({ deleted: true, replacement: house })], imageOf)).toStrictEqual({
      title: 'Trip',
      emoji: { text: '🏡' },
    });
  });

  it('is the title alone for an emoji unknown to the group, or one without an image', () => {
    expect(previewContent('Trip', pizza, [], imageOf)).toStrictEqual({ title: 'Trip' });
    expect(previewContent('Trip', pizza, [{ ...emoji({ image }), image: undefined }], imageOf)).toStrictEqual({ title: 'Trip' });
  });
});

describe('previewSource', () => {
  it('is the print of the content, the same for the same content, with the number of the drawing', async () => {
    const source = await previewSource({ title: 'Trip', emoji: { text: '🏡' } });
    expect(source).toStrictEqual({ drawing: PREVIEW_DRAWING, source: expect.stringMatching(/^[0-9a-f]{22}$/) as unknown });
    expect(await previewSource({ title: 'Trip', emoji: { text: '🏡' } })).toStrictEqual(source);
    expect((await previewSource({ title: 'Trip' })).source).not.toBe(source.source);
    expect((await previewSource({ title: 'Trip!', emoji: { text: '🏡' } })).source).not.toBe(source.source);
  });

  it('is the same for an image at another address, another for another version of it', async () => {
    const version = image as EmojiImageVersion;
    const source = await previewSource({ title: 'Trip', emoji: { image: '/a', version } });
    expect(await previewSource({ title: 'Trip', emoji: { image: '/b', version } })).toStrictEqual(source);
    expect((await previewSource({ title: 'Trip', emoji: { image: '/a', version: 'j'.repeat(22) as EmojiImageVersion } })).source).not.toBe(
      source.source,
    );
    expect((await previewSource({ title: 'Trip', emoji: { text: image } })).source).not.toBe(source.source);
  });
});

describe('previewIsStale', () => {
  const wanted = { drawing: 2, source: 's'.repeat(22) };
  const preview = (fields: Partial<GroupPreview>): GroupPreview => ({ ...wanted, version: 'v'.repeat(22), ...fields }) as GroupPreview;

  it.each([
    ['no picture yet', undefined, true],
    ['the same content and drawing', preview({}), false],
    ['another content', preview({ source: 't'.repeat(22) }), true],
    ['an older drawing', preview({ drawing: 1 }), true],
    ['a newer drawing of the same content', preview({ drawing: 3 }), false],
    ['a newer drawing of another content', preview({ drawing: 3, source: 't'.repeat(22) }), true],
  ])('is %s: %s', (_, current, stale) => {
    expect(previewIsStale(current, wanted)).toBe(stale);
  });
});

describe('fitTitle', () => {
  // Each character as wide as a tenth of the size: the largest size holds 163 characters in the width.
  const measure = (text: string, size: number) => text.length * size * 0.1;
  const { size, smallest } = PREVIEW_LAYOUT.title;

  it('keeps a title that holds at the largest size', () => {
    expect(fitTitle('Ski à Morzine', measure)).toStrictEqual({ text: 'Ski à Morzine', size });
  });

  it('makes a longer title smaller, down to the smallest size', () => {
    const fitted = fitTitle('a'.repeat(200), measure);
    expect(fitted.text).toBe('a'.repeat(200));
    expect(fitted.size).toBeLessThan(size);
    expect(fitted.size).toBeGreaterThanOrEqual(smallest);
  });

  it('keeps whole, at the smallest size, a title the size scaled down does not hold', () => {
    // Wider than proportional between the largest and the smallest size, as kerning may make it.
    const kerned = (text: string, at: number) => measure(text, at) * (at === size || at === smallest ? 1 : 1.2);
    expect(fitTitle('a'.repeat(200), kerned)).toStrictEqual({ text: 'a'.repeat(200), size: smallest });
  });

  it('cuts a title that holds at no size with an ellipsis, never inside an emoji nor before a space', () => {
    const fitted = fitTitle(`${'a'.repeat(254)} 🏳️‍🌈 end`, measure);
    expect(fitted.size).toBe(smallest);
    expect(fitted.text).toBe(`${'a'.repeat(254)}…`);
    expect(fitTitle('🏳️‍🌈'.repeat(300), measure).text).toMatch(/^(🏳️‍🌈)+…$/u);
  });

  it('gives the ellipsis alone when nothing else holds', () => {
    expect(fitTitle('abc', () => 2000)).toStrictEqual({ text: '…', size: smallest });
  });
});
