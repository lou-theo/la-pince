import {
  apiErrorSchema,
  captureVersion,
  changesResponseSchema,
  encodeStoredCapture,
  MAX_CAPTURE_BYTES,
  operationBatchResponseSchema,
  receiptCaptureReadSchema,
} from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';

// The capture routes in workerd, with the local KV of `wrangler.jsonc` and a local D1. `captures.test.ts` plays a KV that fails.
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
  const id = `captures${String(groups)}`;
  const token = `${id}-token-${'x'.repeat(32)}`;
  const body = {
    title: 'Trip',
    token,
    members: [
      { id: 'alice', name: 'ALICE' },
      { id: 'bob', name: 'BOB' },
    ],
  };
  const response = await server.fetch(`/api/admin/groups/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  return { id, token };
};

// Comment segments of `length` bytes in all, headers included, each one holding 60 000 bytes at most.
const comments = (length: number): number[] => {
  const payload = Math.min(length - 4, 60000);
  return length <= 0
    ? []
    : [0xff, 0xfe, (payload + 2) >> 8, (payload + 2) & 0xff, ...Array.from({ length: payload }, () => 0x20), ...comments(length - payload - 4)];
};

/** A synthetic JPEG (start, comments of `padding` bytes, frame of the given size, scan, end), told apart from another by `seed`. */
const jpeg = (seed: number, width = 720, height = 1600, padding = 0) =>
  new Uint8Array([
    ...[0xff, 0xd8],
    ...comments(padding),
    ...[0xff, 0xc0, 0, 11, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0],
    ...[0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, seed, 0xff, 0xd9],
  ]);

// An invented order: no row comes from a real receipt.
const reading = receiptCaptureReadSchema.parse({
  status: 'read',
  platform: 'uberEats',
  rows: [
    { role: 'dish', box: { x0: 20, y0: 200, x1: 700, y1: 240 }, text: 'Bol de riz au tofu', amount: 1150, quantity: 1 },
    { role: 'total', box: { x0: 20, y0: 600, x1: 700, y1: 640 }, text: 'Total 11,50 €', amount: 1150 },
  ],
});
const captureOf = (seed: number, image = jpeg(seed)) => encodeStoredCapture({ reading, jpeg: image });

const capturePath = (token: string, operation: string, version: string) => `/api/groups/${token}/operations/${operation}/captures/${version}`;
const put = (token: string, operation: string, version: string, body: Uint8Array | string, type = 'application/octet-stream') =>
  server.fetch(capturePath(token, operation, version), { method: 'PUT', headers: { 'Content-Type': type }, body });
const send = async (token: string, operation: string, value: Uint8Array) => {
  const version = await captureVersion(value);
  expect((await put(token, operation, version, value)).status).toBe(204);
  return version;
};
const errorOf = async (response: Fetched) => [response.status, apiErrorSchema.parse(await response.json()).error];
const photos = async () => {
  const { PHOTOS } = await server.getWorker<Env>().getEnv();
  if (PHOTOS === undefined) {
    throw new Error('the test config has no PHOTOS binding');
  }
  return PHOTOS;
};
const keys = async (groupId: string) => (await (await photos()).list({ prefix: `capture/${groupId}/` })).keys.map((key) => key.name);

// Operation and revision ids are unique across groups: each written revision has its own.
const expense = (captures?: unknown, revisionId = 'rev1') => ({
  id: `op-${revisionId}`,
  revisionId,
  title: 'Dîner livré',
  date: '2026-12-06',
  entry: { version: 1, kind: 'expense', payer: 'alice', lines: [{ member: 'alice', amount: 1150 }] },
  ...(captures === undefined ? {} : { captures }),
});
const sendOperations = async (token: string, operations: unknown[]) => {
  const response = await server.fetch(`/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations }) });
  expect(response.status).toBe(200);
  return operationBatchResponseSchema.parse(await response.json()).results;
};

describe('PUT /api/groups/:token/operations/:id/captures/:version', () => {
  it('keeps the capture under its group, operation and version, before any revision of the operation', async () => {
    const { id, token } = await newGroup();
    const value = captureOf(1);
    const version = await send(token, 'op1', value);
    expect(await keys(id)).toStrictEqual([`capture/${id}/op1/${version}`]);
    expect(new Uint8Array((await (await photos()).get(`capture/${id}/op1/${version}`, 'arrayBuffer')) ?? new ArrayBuffer())).toStrictEqual(value);
  });

  it('answers the same capture sent again as the first time', async () => {
    const { id, token } = await newGroup();
    const value = captureOf(1);
    const version = await send(token, 'op1', value);
    expect(await send(token, 'op1', value)).toBe(version);
    expect(await keys(id)).toStrictEqual([`capture/${id}/op1/${version}`]);
  });

  it('keeps a capture 720 px wide and as heavy as allowed, whatever its height', async () => {
    const { id, token } = await newGroup();
    await send(token, 'op1', captureOf(1, jpeg(1, 720, 9000, MAX_CAPTURE_BYTES - jpeg(1).length)));
    expect(await keys(id)).toHaveLength(1);
  });

  it('answers group_not_found for a link that names no group', async () => {
    const value = captureOf(1);
    expect(await errorOf(await put(`unknown-token-${'x'.repeat(32)}`, 'op1', await captureVersion(value), value))).toStrictEqual([
      404,
      'group_not_found',
    ]);
  });

  it.each([
    ['a version drawn from other bytes', async () => ({ version: await captureVersion(captureOf(2)), body: captureOf(1) })],
    ['a version that is not one', () => Promise.resolve({ version: 'c'.repeat(21), body: captureOf(1) })],
    ['an operation id that is not one', async () => ({ version: await captureVersion(captureOf(1)), body: captureOf(1), operation: 'op%201' })],
    ['another type of body', async () => ({ version: await captureVersion(captureOf(1)), body: captureOf(1), type: 'image/jpeg' })],
    [
      'an image 721 px wide',
      async () => {
        const body = captureOf(1, jpeg(1, 721));
        return { version: await captureVersion(body), body };
      },
    ],
    [
      'an image over 400 KB',
      async () => {
        const body = captureOf(1, jpeg(1, 720, 1600, MAX_CAPTURE_BYTES));
        return { version: await captureVersion(body), body };
      },
    ],
    [
      'a reading out of its schema',
      async () => {
        const body = encodeStoredCapture({ reading: { ...reading, platform: 'other' } as unknown as typeof reading, jpeg: jpeg(1) });
        return { version: await captureVersion(body), body };
      },
    ],
    [
      'a capture where nothing was recognized',
      async () => {
        const body = encodeStoredCapture({ reading: { status: 'unrecognized', platform: 'unknown', rows: [] }, jpeg: jpeg(1) });
        return { version: await captureVersion(body), body };
      },
    ],
    [
      'a body over the largest stored capture, refused unread by the body limit or by the decoding',
      async () => {
        const body = new Uint8Array(4 + 64 * 1024 + MAX_CAPTURE_BYTES + 1);
        return { version: await captureVersion(body), body };
      },
    ],
  ])('refuses %s with invalid_request, storing nothing', async (_, make) => {
    const { id, token } = await newGroup();
    const made: { version: string; body: Uint8Array; operation?: string; type?: string } = await make();
    const { version, body, operation = 'op1', type } = made;
    expect(await errorOf(await put(token, operation, version, body, type))).toStrictEqual([400, 'invalid_request']);
    expect(await keys(id)).toStrictEqual([]);
  });
});

describe('GET /api/groups/:token/operations/:id/captures/:version', () => {
  it('serves the image and the reading, each kept a year by the browser', async () => {
    const { token } = await newGroup();
    const image = jpeg(3);
    const version = await send(token, 'op1', captureOf(3, image));
    const served = await server.fetch(capturePath(token, 'op1', version));
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/jpeg');
    expect(served.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(served.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(new Uint8Array(await served.arrayBuffer())).toStrictEqual(image);
    const read = await server.fetch(`${capturePath(token, 'op1', version)}/reading`);
    expect(read.status).toBe(200);
    expect(read.headers.get('Content-Type')).toBe('application/json');
    expect(read.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(receiptCaptureReadSchema.parse(await read.json())).toStrictEqual(reading);
  });

  it('answers capture_not_found, never kept by a cache, for a version not stored, stored under another operation, or that is not one', async () => {
    const { token } = await newGroup();
    const version = await send(token, 'op1', captureOf(4));
    for (const path of [
      capturePath(token, 'op2', version),
      `${capturePath(token, 'op2', version)}/reading`,
      capturePath(token, 'op1', await captureVersion(captureOf(5))),
      capturePath(token, 'op1', 'not-a-version'),
      capturePath(token, 'op%201', version),
    ]) {
      const response = await server.fetch(path);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await errorOf(response)).toStrictEqual([404, 'capture_not_found']);
    }
  });

  it('answers group_not_found for a link that names no group', async () => {
    const { token } = await newGroup();
    const version = await send(token, 'op1', captureOf(6));
    expect(await errorOf(await server.fetch(capturePath(`unknown-token-${'x'.repeat(32)}`, 'op1', version)))).toStrictEqual([404, 'group_not_found']);
  });
});

describe('captures of a revision', () => {
  it('are written with the revision and read back in the changes, in their order', async () => {
    const { token } = await newGroup();
    const first = await send(token, 'op1', captureOf(7));
    const second = await send(token, 'op1', captureOf(8));
    const captures = [{ version: second }, { version: first }];
    expect((await sendOperations(token, [expense(captures)])).map((result) => result.status)).toStrictEqual(['written']);
    const changes = changesResponseSchema.parse(await (await server.fetch(`/api/groups/${token}/changes`)).json()).changes;
    expect(changes.map((change) => ('captures' in change ? change.captures : undefined))).toStrictEqual([captures]);
  });

  it('are accepted without their bytes stored: a missing capture changes no amount', async () => {
    const { token } = await newGroup();
    const results = await sendOperations(token, [expense([{ version: await captureVersion(captureOf(9)) }], 'rev2')]);
    expect(results.map((result) => result.status)).toStrictEqual(['written']);
  });

  it.each([
    ['11 captures', Array.from({ length: 11 }, (_, index) => ({ version: String(index).padStart(22, 'c') }))],
    ['the same capture twice', [{ version: 'c'.repeat(22) }, { version: 'c'.repeat(22) }]],
  ])('are refused as an invalid operation with %s', async (_, captures) => {
    const { token } = await newGroup();
    expect(await sendOperations(token, [expense(captures)])).toStrictEqual([{ revisionId: 'rev1', status: 'rejected', reason: 'invalid_operation' }]);
  });

  it('are refused on a reimbursement', async () => {
    const { token } = await newGroup();
    const reimbursement = {
      ...expense([{ version: 'c'.repeat(22) }]),
      entry: { version: 1, kind: 'reimbursement', payer: 'alice', lines: [{ member: 'bob', amount: 1500 }] },
    };
    expect(await sendOperations(token, [reimbursement])).toStrictEqual([{ revisionId: 'rev1', status: 'rejected', reason: 'invalid_operation' }]);
  });
});
