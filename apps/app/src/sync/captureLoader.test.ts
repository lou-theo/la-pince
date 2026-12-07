import { type ApiError, captureVersionSchema, groupResponseSchema, operationIdSchema } from '@la-pince/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readingInKeptPixels } from '../model/keptCaptures.ts';
import { captureToKeep, readingOf } from '../testing/capture.ts';
import { fakeServer, json } from '../testing/fake-server.ts';
import { syntheticJpeg } from '../testing/photo.ts';
import { loadCapture } from './captureLoader.ts';
import { encodeCaptures } from './captures.ts';

const token = 'demo-token-of-the-loader-tests-01234567';
const group = groupResponseSchema.parse({ title: 'Week-end', members: [{ id: 'm1', name: 'Alice' }], photos: true });
const operation = operationIdSchema.parse('delivery');
const failed = () => Promise.reject(new TypeError('Failed to fetch'));

/** A fake server keeping one capture under `delivery`, and the address of the capture. */
async function served() {
  const server = fakeServer({ token, group, changes: [] });
  const [capture] = await encodeCaptures([captureToKeep(1)]);
  if (capture === undefined) {
    throw new Error('no capture');
  }
  await server.fetch(`/api/groups/${token}/operations/delivery/captures/${capture.version}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: capture.value,
  });
  const fetchFn = (request: Request) => server.fetch(new URL(request.url).pathname);
  return { fetchFn, address: { token, photos: true, operation, version: capture.version } };
}

/** Answers the image and the reading apart. */
const answering =
  (reading: () => Promise<Response>, image: () => Promise<Response>) =>
  (request: Request): Promise<Response> =>
    request.url.endsWith('/reading') ? reading() : image();
const error =
  (code: ApiError['error'], status = 404) =>
  () =>
    Promise.resolve(json({ error: code } satisfies ApiError, status));
const readingAnswer = () => Promise.resolve(json(readingOf(1)));
const imageAnswer = () => Promise.resolve(new Response(syntheticJpeg(1, 720), { headers: { 'Content-Type': 'image/jpeg' } }));
const address = { token, photos: true, operation, version: captureVersionSchema.parse('AAAAAAAAAAAAAAAAAAAAAA') };

describe('loadCapture', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the page’s fetch by default, which the service worker answers from its cache', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (request: Request) => {
      asked.push(new URL(request.url).pathname);
      return request.url.endsWith('/reading') ? readingAnswer() : imageAnswer();
    });
    expect(await loadCapture(address)).toMatchObject({ status: 'ready' });
    const base = `/api/groups/${token}/operations/delivery/captures/${address.version}`;
    expect(asked.sort()).toStrictEqual([base, `${base}/reading`]);
  });

  it('gives the image and the reading checked of a capture the server keeps', async () => {
    const { fetchFn, address: kept } = await served();
    const state = await loadCapture(kept, fetchFn);
    // The reading as the queue encoded it, its boxes in pixels of the kept JPEG.
    expect(state).toMatchObject({ status: 'ready', reading: readingInKeptPixels(readingOf(1), 1440, 720) });
    const image = state.status === 'ready' ? state.image : undefined;
    expect(image?.type).toBe('image/jpeg');
    expect(new Uint8Array((await image?.arrayBuffer()) ?? new ArrayBuffer(0))).toStrictEqual(syntheticJpeg(1, 720));
  });

  it('tells a capture the server does not keep', async () => {
    const { fetchFn, address: kept } = await served();
    expect(await loadCapture({ ...kept, version: address.version }, fetchFn)).toStrictEqual({ status: 'not_found' });
  });

  it('tells an instance that keeps no captures, without asking when the group says so', async () => {
    let asked = 0;
    const fetchFn = () => {
      asked += 1;
      return error('photos_disabled')();
    };
    expect(await loadCapture({ ...address, photos: undefined }, fetchFn)).toStrictEqual({ status: 'disabled' });
    expect(asked).toBe(0);
    expect(await loadCapture(address, fetchFn)).toStrictEqual({ status: 'disabled' });
    expect(asked).toBe(2);
  });

  it('tells a capture neither on this phone nor given by the server, with the part it has', async () => {
    expect(await loadCapture(address, failed)).toStrictEqual({ status: 'offline' });
    expect(await loadCapture(address, answering(readingAnswer, failed))).toStrictEqual({ status: 'offline', reading: readingOf(1) });
    const imageOnly = await loadCapture(address, answering(failed, imageAnswer));
    expect(imageOnly).toMatchObject({ status: 'offline', image: expect.any(Blob) as unknown });
    expect(imageOnly).not.toHaveProperty('reading');
    // Answered outside the contract: an outage, a link that no longer works, a body that is not JSON.
    expect(await loadCapture(address, error('photos_unavailable', 503))).toStrictEqual({ status: 'offline' });
    expect(await loadCapture(address, error('group_not_found'))).toStrictEqual({ status: 'offline' });
    expect(await loadCapture(address, () => Promise.resolve(new Response('<html>', { status: 502 })))).toStrictEqual({ status: 'offline' });
  });

  it('keeps the reading of a capture whose image the server no longer has, and tells it missing', async () => {
    expect(await loadCapture(address, answering(readingAnswer, error('capture_not_found')))).toStrictEqual({
      status: 'not_found',
      reading: readingOf(1),
    });
    expect(await loadCapture(address, answering(failed, error('capture_not_found')))).toStrictEqual({ status: 'not_found' });
  });

  it('tells a reading the schema refuses, or an image that is not a JPEG, unreadable', async () => {
    const wrong = { ...readingOf(1), status: 'lost' };
    expect(
      await loadCapture(
        address,
        answering(() => Promise.resolve(json(wrong)), imageAnswer),
      ),
    ).toStrictEqual({ status: 'unreadable' });
    const notUtf8 = () => Promise.resolve(new Response(new Uint8Array([0xff, 0xfe]), { headers: { 'Content-Type': 'application/json' } }));
    expect(await loadCapture(address, answering(notUtf8, imageAnswer))).toStrictEqual({ status: 'unreadable' });
    const png = () => Promise.resolve(new Response('png', { headers: { 'Content-Type': 'image/png' } }));
    expect(await loadCapture(address, answering(readingAnswer, png))).toStrictEqual({ status: 'unreadable' });
  });
});
