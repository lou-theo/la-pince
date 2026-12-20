import { apiErrorSchema, DEFAULT_TAG_TYPE, emojiImageVersionSchema, groupResponseSchema, MAX_EMOJI_IMAGE_BYTES } from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';

// The routes of the emoji of the group in workerd, with the local KV of `wrangler.jsonc` and a local D1. `emoji.test.ts` plays the races and a KV
// that fails.
const ADMIN_TOKEN = 'admin-token-of-the-tests-0123456789';
const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc', secrets: { ADMIN_TOKEN } }] });

beforeAll(async () => {
  await server.listen();
  await server.getWorker().applyD1Migrations('DB');
});

afterAll(async () => {
  await server.close();
});

type Fetched = Awaited<ReturnType<typeof server.fetch>>;

let groups = 0;
const newGroup = async () => {
  groups += 1;
  const id = `emoji${String(groups)}`;
  const token = `${id}-token-${'x'.repeat(32)}`;
  const body = { title: 'Trip', token, members: [{ id: 'alice', name: 'ALICE' }] };
  const response = await server.fetch(`/api/admin/groups/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  return { id, token };
};

const word = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
/** A synthetic PNG of that size, told apart from another by `seed`, with `filler` bytes more. */
const png = (seed: number, width = 256, height = 256, filler = 0) =>
  new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...[0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52],
    ...word(width),
    ...word(height),
    ...[8, 6, 0, 0, 0, 0, 0, 0, 0],
    seed,
    ...Array.from({ length: filler }, () => 0),
    ...[0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82],
  ]);

const form = (fields: Record<string, string>, image?: Blob) => {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    body.append(name, value);
  }
  if (image !== undefined) {
    body.append('image', image);
  }
  return body;
};
const pngBlob = (bytes: Uint8Array, type = 'image/png') => new Blob([bytes], { type });
// Encoded by a `Request` of Node, as a browser does, then sent as bytes: the harness does not carry a form's boundary in its type.
const post = async (token: string, fields: Record<string, string>, image?: Blob) => {
  const encoded = new Request('http://localhost', { method: 'POST', body: form(fields, image) });
  const headers = { 'Content-Type': encoded.headers.get('Content-Type') ?? '' };
  return server.fetch(`/api/groups/${token}/emoji`, { method: 'POST', headers, body: new Uint8Array(await encoded.arrayBuffer()) });
};
const create = (token: string, id: string, name: string, seed: number) =>
  post(token, { id, name, keywords: JSON.stringify(['k']) }, pngBlob(png(seed)));
const putImage = (token: string, id: string, bytes: Uint8Array, type = 'image/png') =>
  server.fetch(`/api/groups/${token}/emoji/${id}/image`, { method: 'PUT', headers: { 'Content-Type': type }, body: bytes });
const patch = (token: string, id: string, body: unknown) =>
  server.fetch(`/api/groups/${token}/emoji/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
const remove = (token: string, id: string, body: unknown) =>
  server.fetch(`/api/groups/${token}/emoji/${id}`, { method: 'DELETE', body: JSON.stringify(body) });
const getImage = (token: string, id: string, version: string) => server.fetch(`/api/groups/${token}/emoji/${id}/images/${version}`);

const errorOf = async (response: Fetched) => [response.status, apiErrorSchema.parse(await response.json()).error];
const emojiOf = async (response: Fetched) => groupResponseSchema.parse(await response.json()).emoji;
const photos = async () => {
  const { PHOTOS } = await server.getWorker<Env>().getEnv();
  if (PHOTOS === undefined) {
    throw new Error('the test config has no PHOTOS binding');
  }
  return PHOTOS;
};
const keys = async (groupId: string) => (await (await photos()).list({ prefix: `emoji/${groupId}/` })).keys.map((key) => key.name).toSorted();
const keyOf = (groupId: string, emojiId: string, version: string) => `emoji/${groupId}/${emojiId}/${version}`;
/** The version of the image of an emoji, as the group gives it. */
const imageOf = async (token: string, emojiId: string) =>
  emojiImageVersionSchema.parse((await emojiOf(await server.fetch(`/api/groups/${token}`)))?.find((emoji) => emoji.id === emojiId)?.image);
const version = expect.stringMatching(/^[\w-]{22}$/) as string;

describe('POST /api/groups/:token/emoji', () => {
  it('stores the image under its version and answers 201 with the group and its emoji, then 200 to the same import sent again', async () => {
    const { id, token } = await newGroup();
    const response = await post(token, { id: 'raclette', name: ' Raclette ', keywords: JSON.stringify([' fromage ']) }, pngBlob(png(1)));
    expect(response.status).toBe(201);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const written = response.headers.get('Emoji-Image-Version');
    expect(await response.json()).toStrictEqual({
      title: 'Trip',
      members: [{ id: 'alice', name: 'ALICE' }],
      photos: true,
      emoji: [{ id: 'raclette', name: 'Raclette', keywords: ['fromage'], image: version }],
      tagTypes: [DEFAULT_TAG_TYPE],
      tags: [],
      refundThreshold: 5000,
    });
    expect(await imageOf(token, 'raclette')).toBe(written);
    expect(await keys(id)).toStrictEqual([keyOf(id, 'raclette', await imageOf(token, 'raclette'))]);
    const again = await create(token, 'raclette', 'Raclette', 1);
    expect(again.status).toBe(200);
    // A replay wrote no image: nothing proves the bytes sent are those of the version the group shows.
    expect(again.headers.get('Emoji-Image-Version')).toBeNull();
    expect(await emojiOf(again)).toHaveLength(1);
  });

  it('answers emoji_name_taken to a name an emoji alive has, accents and case aside, and deletes the bytes it stored', async () => {
    const { id, token } = await newGroup();
    await create(token, 'a', 'Crêpe', 1);
    expect(await errorOf(await create(token, 'b', 'CREPE', 2))).toStrictEqual([409, 'emoji_name_taken']);
    await vi.waitFor(async () => {
      expect(await keys(id)).toStrictEqual([keyOf(id, 'a', await imageOf(token, 'a'))]);
    });
  });

  it.each([
    ['no image', (token: string) => post(token, { id: 'a', name: 'A', keywords: '[]' })],
    ['an image of another type', (token: string) => post(token, { id: 'a', name: 'A', keywords: '[]' }, pngBlob(png(1), 'image/jpeg'))],
    [
      'a JPEG sent as a PNG',
      (token: string) => post(token, { id: 'a', name: 'A', keywords: '[]' }, pngBlob(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))),
    ],
    ['an image 257 pixels wide', (token: string) => post(token, { id: 'a', name: 'A', keywords: '[]' }, pngBlob(png(1, 257, 10)))],
    ['an image over 300 KB', (token: string) => post(token, { id: 'a', name: 'A', keywords: '[]' }, pngBlob(png(1, 10, 10, MAX_EMOJI_IMAGE_BYTES)))],
    ['keywords that are not JSON', (token: string) => post(token, { id: 'a', name: 'A', keywords: '[' }, pngBlob(png(1)))],
    ['no keywords', (token: string) => post(token, { id: 'a', name: 'A' }, pngBlob(png(1)))],
    ['an empty name', (token: string) => post(token, { id: 'a', name: ' ', keywords: '[]' }, pngBlob(png(1)))],
    ['a body that is not a form', (token: string) => server.fetch(`/api/groups/${token}/emoji`, { method: 'POST', body: '{}' })],
  ])('refuses %s', async (_, send) => {
    const { id, token } = await newGroup();
    expect(await errorOf(await send(token))).toStrictEqual([400, 'invalid_request']);
    expect(await keys(id)).toStrictEqual([]);
  });

  it('answers group_not_found to an unknown link', async () => {
    expect(await errorOf(await create(`unknown-token-${'x'.repeat(32)}`, 'a', 'A', 1))).toStrictEqual([404, 'group_not_found']);
  });
});

describe('PUT /api/groups/:token/emoji/:id/image', () => {
  it('replaces the image, deletes the one before, and answers with the group', async () => {
    const { id, token } = await newGroup();
    await create(token, 'a', 'A', 1);
    const before = await imageOf(token, 'a');
    const response = await putImage(token, 'a', png(2));
    expect(response.status).toBe(200);
    expect(await emojiOf(response)).toStrictEqual([{ id: 'a', name: 'A', keywords: ['k'], image: version }]);
    const after = await imageOf(token, 'a');
    expect(after).not.toBe(before);
    expect(response.headers.get('Emoji-Image-Version')).toBe(after);
    expect(new Uint8Array(await (await getImage(token, 'a', after)).arrayBuffer())).toStrictEqual(png(2));
    await vi.waitFor(async () => {
      expect(await keys(id)).toStrictEqual([keyOf(id, 'a', after)]);
    });
  });

  it.each([
    ['another type', (token: string) => putImage(token, 'a', png(2), 'image/jpeg')],
    ['an image 257 pixels high', (token: string) => putImage(token, 'a', png(2, 10, 257))],
    ['an id out of the alphabet', (token: string) => putImage(token, 'a%20b', png(2))],
  ])('refuses %s', async (_, send) => {
    const { token } = await newGroup();
    await create(token, 'a', 'A', 1);
    expect(await errorOf(await send(token))).toStrictEqual([400, 'invalid_request']);
  });

  it('answers emoji_not_found to an unknown emoji, and group_not_found to an unknown link', async () => {
    const { token } = await newGroup();
    expect(await errorOf(await putImage(token, 'a', png(1)))).toStrictEqual([404, 'emoji_not_found']);
    expect(await errorOf(await putImage(`unknown-token-${'x'.repeat(32)}`, 'a', png(1)))).toStrictEqual([404, 'group_not_found']);
  });
});

describe('PATCH /api/groups/:token/emoji/:id', () => {
  it('renames an emoji or changes its keywords, and answers with the group', async () => {
    const { token } = await newGroup();
    await create(token, 'a', 'A', 1);
    expect(await emojiOf(await patch(token, 'a', { name: ' B ', keywords: [] }))).toStrictEqual([
      { id: 'a', name: 'B', keywords: [], image: await imageOf(token, 'a') },
    ]);
  });

  it('answers emoji_name_taken, emoji_not_found, invalid_request and group_not_found', async () => {
    const { token } = await newGroup();
    await create(token, 'a', 'A', 1);
    await create(token, 'b', 'B', 1);
    expect(await errorOf(await patch(token, 'b', { name: 'a' }))).toStrictEqual([409, 'emoji_name_taken']);
    expect(await errorOf(await patch(token, 'x', { name: 'X' }))).toStrictEqual([404, 'emoji_not_found']);
    expect(await errorOf(await patch(token, 'a', {}))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await patch(`unknown-token-${'x'.repeat(32)}`, 'a', { name: 'X' }))).toStrictEqual([404, 'group_not_found']);
  });
});

describe('DELETE /api/groups/:token/emoji/:id', () => {
  it('keeps the emoji deleted in the group with its replacement, deletes its image, and answers a replay the same', async () => {
    const { id, token } = await newGroup();
    await create(token, 'a', 'A', 1);
    await create(token, 'b', 'B', 2);
    const image = await imageOf(token, 'b');
    const response = await remove(token, 'a', { replacement: { group: 'b' } });
    expect(response.status).toBe(200);
    const expected = [
      { id: 'a', name: 'A', keywords: ['k'], deleted: true, replacement: { group: 'b' } },
      { id: 'b', name: 'B', keywords: ['k'], image },
    ];
    expect(await emojiOf(response)).toStrictEqual(expected);
    await vi.waitFor(async () => {
      expect(await keys(id)).toStrictEqual([keyOf(id, 'b', image)]);
    });
    expect(await emojiOf(await remove(token, 'a', { replacement: null }))).toStrictEqual(expected);
  });

  it('answers replacement_unavailable, emoji_not_found, invalid_request and group_not_found', async () => {
    const { token } = await newGroup();
    await create(token, 'a', 'A', 1);
    expect(await errorOf(await remove(token, 'a', { replacement: { group: 'a' } }))).toStrictEqual([409, 'replacement_unavailable']);
    expect(await errorOf(await remove(token, 'a', { replacement: { group: 'x' } }))).toStrictEqual([409, 'replacement_unavailable']);
    expect(await errorOf(await remove(token, 'x', { replacement: null }))).toStrictEqual([404, 'emoji_not_found']);
    expect(await errorOf(await remove(token, 'a', {}))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await remove(token, 'a', { replacement: 'not an emoji' }))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await remove(`unknown-token-${'x'.repeat(32)}`, 'a', { replacement: null }))).toStrictEqual([404, 'group_not_found']);
  });
});

describe('GET /api/groups/:token/emoji/:id/images/:version', () => {
  it('serves the image as a PNG kept a year by the browser alone', async () => {
    const { token } = await newGroup();
    await create(token, 'a', 'A', 1);
    const response = await getImage(token, 'a', await imageOf(token, 'a'));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/png');
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(new Uint8Array(await response.arrayBuffer())).toStrictEqual(png(1));
  });

  it('answers emoji_not_found to a version not stored or not a version, and group_not_found to an unknown link', async () => {
    const { token } = await newGroup();
    await create(token, 'a', 'A', 1);
    expect(await errorOf(await getImage(token, 'a', 'b'.repeat(22)))).toStrictEqual([404, 'emoji_not_found']);
    expect(await errorOf(await getImage(token, 'a', 'x'))).toStrictEqual([404, 'emoji_not_found']);
    expect(await errorOf(await getImage(`unknown-token-${'x'.repeat(32)}`, 'a', 'b'.repeat(22)))).toStrictEqual([404, 'group_not_found']);
  });
});
