import {
  type ApiError,
  captureVersionSchema,
  type Change,
  cursorSchema,
  DEFAULT_TAG_TYPE,
  emojiSchema,
  groupEmojiIdSchema,
  groupResponseSchema,
  MAX_GROUP_EMOJI,
  MAX_TAG_TYPES,
  MAX_TAGS,
  memberIdSchema,
  newGroupEmojiSchema,
  newGroupSchema,
  newMemberSchema,
  newTagSchema,
  newTagTypeSchema,
  operationIdSchema,
  operationSchema,
  photoVersionSchema,
  PREVIEW_HEIGHT,
  PREVIEW_WIDTH,
  revisionIdSchema,
  subscribeRequestSchema,
  tagIdSchema,
  tagTypeIdSchema,
} from '@la-pince/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureToKeep } from '../testing/capture.ts';
import { change, fakeInstance, fakeServer, json, photoVersionOf } from '../testing/fake-server.ts';
import { tag, tagType } from '../testing/group.ts';
import { syntheticJpeg, syntheticPng } from '../testing/photo.ts';
import { encodeCaptures } from './captures.ts';
import { captureReadingUrl, captureUrl, createApiClient, photoUrl } from './client.ts';

const token = 'demo-token-of-the-client-tests-0123456789';
const group = groupResponseSchema.parse({
  title: 'Week-end',
  members: [
    { id: 'm1', name: 'Alice' },
    { id: 'm2', name: 'Bruno' },
  ],
});
const answering = (response: Response | Error) =>
  createApiClient(() => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response)));
const cursor = (value: number) => cursorSchema.parse(value);
const revision = (value: string) => revisionIdSchema.parse(value);

describe('fetchGroup', () => {
  it('reads the group of a token from the API, title and members in their order', async () => {
    const server = fakeServer({ token, group });
    expect(await createApiClient(server.fetch).fetchGroup(token)).toStrictEqual({ ok: true, value: group });
    expect(server.calls).toStrictEqual([`/api/groups/${token}`]);
  });

  it('reads the answer of a newer server that adds a field to a member, leaving that field out', async () => {
    const newer = { ...group, members: group.members.map((member) => ({ ...member, picture: 'x' })) };
    expect(await answering(json(newer)).fetchGroup(token)).toStrictEqual({ ok: true, value: group });
  });

  it('tells an unknown link from a server out of reach and from an answer outside the contract', async () => {
    expect(await answering(json({ error: 'group_not_found' } satisfies ApiError, 404)).fetchGroup(token)).toStrictEqual({
      ok: false,
      error: 'group_not_found',
    });
    expect(await answering(new TypeError('Failed to fetch')).fetchGroup(token)).toStrictEqual({ ok: false, error: 'network' });
    expect(await answering(json({ title: 'Week-end', members: [] })).fetchGroup(token)).toStrictEqual({ ok: false, error: 'unexpected' });
    expect(await answering(new Response('<html>', { status: 200 })).fetchGroup(token)).toStrictEqual({ ok: false, error: 'unexpected' });
    expect(await answering(new Response('', { status: 502 })).fetchGroup(token)).toStrictEqual({ ok: false, error: 'unexpected' });
    expect(await answering(json({ error: 'invalid_request' } satisfies ApiError, 400)).fetchGroup(token)).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
    expect(await answering(json({ error: 'unknown_cursor' } satisfies ApiError, 409)).fetchGroup(token)).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
  });
});

describe('a request that never ends', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Like a browser's `fetch`, the fake fails the request or its body once the signal aborts it.
  const hanging = (stage: 'answer' | 'body') =>
    createApiClient(
      (_url, init) =>
        new Promise<Response>((resolve, reject) => {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              init?.signal?.addEventListener('abort', () => {
                controller.error(new DOMException('Aborted', 'AbortError'));
              });
            },
          });
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
          if (stage === 'body') {
            resolve(new Response(stream, { status: 200 }));
          }
        }),
    );

  it('is given up after 30 s as a network failure, whether the answer or its body never comes', async () => {
    vi.useFakeTimers();
    for (const stage of ['answer', 'body'] as const) {
      const result = hanging(stage).fetchGroup(token);
      await vi.advanceTimersByTimeAsync(29_999);
      let settled = false;
      void result.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toStrictEqual({ ok: false, error: 'network' });
    }
  });
});

describe('fetchChanges', () => {
  const changes = [change({ id: 'a', date: '2026-11-01' }), change({ id: 'b', date: '2026-11-02' })];

  it('reads a page of the changes since the cursor, named with the revision received at it', async () => {
    const server = fakeServer({ token, group, changes, pageSize: 1 });
    const [first, second] = changes;
    expect(await createApiClient(server.fetch).fetchChanges(token, cursor(0), undefined)).toStrictEqual({
      ok: true,
      value: { changes: [first], cursor: first?.seq, hasMore: true },
    });
    const next = createApiClient(server.fetch).fetchChanges(token, cursor(first?.seq ?? 0), first?.revisionId);
    expect(await next).toStrictEqual({ ok: true, value: { changes: [second], cursor: second?.seq, hasMore: false } });
    expect(server.calls).toStrictEqual([
      `/api/groups/${token}/changes?since=0`,
      `/api/groups/${token}/changes?since=${String(first?.seq)}&revision=${String(first?.revisionId)}`,
    ]);
  });

  it('passes on a cursor the server no longer knows, and refuses a page that does not answer its query', async () => {
    const unknown = answering(json({ error: 'unknown_cursor' } satisfies ApiError, 409)).fetchChanges(token, cursor(9), revision('rev-9'));
    expect(await unknown).toStrictEqual({
      ok: false,
      error: 'unknown_cursor',
    });
    // A change at or before the cursor asked: reading on from this page would skip or repeat changes.
    const stale = json({ changes, cursor: changes.at(-1)?.seq, hasMore: false });
    const last = changes.at(-1);
    expect(await answering(stale).fetchChanges(token, cursor(last?.seq ?? 0), last?.revisionId)).toStrictEqual({ ok: false, error: 'unexpected' });
    expect(await answering(json({ changes: [], cursor: 3, hasMore: false })).fetchChanges(token, cursor(2), revision('rev-2'))).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
  });
});

describe('sendOperations', () => {
  const operation = (id: string, revisionId: string, payer = 'm1') =>
    operationSchema.parse({
      id,
      revisionId,
      title: 'Courses',
      date: '2026-11-05',
      entry: { version: 1, kind: 'expense', payer, lines: [{ member: 'm2', amount: 500 }] },
    });

  it('posts the revisions in one batch and gives the result of each', async () => {
    const changes: Change[] = [];
    const server = fakeServer({ token, group, changes });
    const client = createApiClient(server.fetch);
    const first = await client.sendOperations(token, [operation('a', 'a-1'), operation('b', 'b-1', 'stranger')]);
    expect(first).toMatchObject({
      ok: true,
      value: [
        { revisionId: 'a-1', status: 'written' },
        { revisionId: 'b-1', status: 'rejected', reason: 'unknown_member' },
      ],
    });
    expect(await client.sendOperations(token, [operation('a', 'a-1')])).toStrictEqual({
      ok: true,
      value: [{ revisionId: 'a-1', status: 'duplicate' }],
    });
    expect(server.calls).toStrictEqual([`/api/groups/${token}/operations`, `/api/groups/${token}/operations`]);
    expect(changes.map((written) => written.id)).toStrictEqual(['a']);
  });

  it('refuses an answer that does not give one result per revision sent, in order', async () => {
    const results = (...revisionIds: string[]) => json({ results: revisionIds.map((revisionId) => ({ revisionId, status: 'duplicate' })) });
    const sent = [operation('a', 'a-1'), operation('b', 'b-1')];
    expect(await answering(results('a-1', 'b-1')).sendOperations(token, sent)).toMatchObject({ ok: true });
    expect(await answering(results('b-1', 'a-1')).sendOperations(token, sent)).toStrictEqual({ ok: false, error: 'unexpected' });
    expect(await answering(results('a-1')).sendOperations(token, sent)).toStrictEqual({ ok: false, error: 'unexpected' });
    expect(await answering(new TypeError('Failed to fetch')).sendOperations(token, sent)).toStrictEqual({ ok: false, error: 'network' });
    expect(await answering(json({ error: 'group_not_found' } satisfies ApiError, 404)).sendOperations(token, sent)).toStrictEqual({
      ok: false,
      error: 'group_not_found',
    });
    expect(await answering(json({ error: 'unknown_cursor' } satisfies ApiError, 409)).sendOperations(token, sent)).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
  });
});

describe('notifications', () => {
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/phone1', keys: { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) } };
  const request = subscribeRequestSchema.parse({ member: 'm1', subscription });
  const recording = (response: Response) => {
    const sent: { url: string; method: string | undefined; body: unknown }[] = [];
    const client = createApiClient((url, init) => {
      sent.push({ url, method: init?.method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
      return Promise.resolve(response);
    });
    return { client, sent };
  };

  it('reads the public key, subscribes as a member and gives the group id, stops and asks for a test', async () => {
    const publicKey = `B${'k'.repeat(86)}`;
    expect(await answering(json({ publicKey })).fetchPushKey()).toStrictEqual({ ok: true, value: publicKey });

    const subscribing = recording(json({ groupId: 'week-end' }));
    expect(await subscribing.client.subscribe(token, request)).toStrictEqual({ ok: true, value: 'week-end' });
    expect(subscribing.sent).toStrictEqual([{ url: `/api/groups/${token}/subscription`, method: 'PUT', body: { member: 'm1', subscription } }]);

    const stopping = recording(new Response(null, { status: 204 }));
    expect(await stopping.client.unsubscribe(token, subscription.endpoint)).toStrictEqual({ ok: true, value: undefined });
    expect(stopping.sent).toStrictEqual([{ url: `/api/groups/${token}/subscription`, method: 'DELETE', body: { endpoint: subscription.endpoint } }]);
  });

  it('passes on the errors of the notification routes, and refuses an answer outside the contract', async () => {
    for (const [error, status] of [
      ['notifications_disabled', 404],
      ['too_many_subscriptions', 409],
      ['invalid_request', 400],
      ['group_not_found', 404],
    ] as const) {
      expect(await answering(json({ error } satisfies ApiError, status)).subscribe(token, request)).toStrictEqual({
        ok: false,
        error,
      });
    }
    expect(await answering(json({ error: 'unknown_cursor' } satisfies ApiError, 409)).unsubscribe(token, 'x')).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
    expect(await answering(json({ publicKey: 'short' })).fetchPushKey()).toStrictEqual({ ok: false, error: 'unexpected' });
    expect(await answering(json({ groupId: '' })).subscribe(token, request)).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
  });
});

describe('creating a group', () => {
  const created = newGroupSchema.parse({
    title: ' Ski ',
    icon: '🎿',
    members: [
      { id: 'c1', name: 'Agathe' },
      { id: 'c2', name: 'Basile' },
    ],
  });
  // With « Catégorie », which the server creates at the read of the group its creation answers.
  const shown = { title: 'Ski', icon: '🎿', members: created.members, tagTypes: [DEFAULT_TAG_TYPE], tags: [] };

  it('puts the group under the token drawn by the phone, and finds it again by a new try after a lost answer', async () => {
    const instance = fakeInstance();
    const sent: unknown[] = [];
    const client = createApiClient((url, init) => {
      sent.push([init?.method, JSON.parse(typeof init?.body === 'string' ? init.body : 'null')]);
      return instance.fetch(url, init);
    });
    expect(await client.createGroup(token, created)).toStrictEqual({ ok: true, value: shown });
    expect(await client.createGroup(token, created)).toStrictEqual({ ok: true, value: shown });
    expect(await client.fetchGroup(token)).toStrictEqual({ ok: true, value: shown });
    expect(instance.calls).toStrictEqual([`/api/groups/${token}`, `/api/groups/${token}`, `/api/groups/${token}`]);
    expect(sent[0]).toStrictEqual(['PUT', created]);
    expect([...instance.groups().keys()]).toStrictEqual([token]);
  });

  it('passes on a token in use, a refused body and a server out of reach, and refuses a group without its creator', async () => {
    const client = createApiClient(fakeInstance({ groups: { [token]: group } }).fetch);
    expect(await client.createGroup(token, created)).toStrictEqual({ ok: false, error: 'token_in_use' });
    expect(await answering(json({ error: 'invalid_request' } satisfies ApiError, 400)).createGroup(token, created)).toStrictEqual({
      ok: false,
      error: 'invalid_request',
    });
    expect(await answering(new TypeError('offline')).createGroup(token, created)).toStrictEqual({ ok: false, error: 'network' });
    expect(await answering(json(group, 201)).createGroup(token, created)).toStrictEqual({ ok: false, error: 'unexpected' });
  });
});

describe('editing the group', () => {
  it('renames the group, adds a member at the end and renames a member, each giving the whole group back', async () => {
    const server = fakeServer({ token, group });
    const client = createApiClient(server.fetch);
    expect(await client.renameGroup(token, ' Mer ')).toStrictEqual({ ok: true, value: { ...group, title: 'Mer' } });
    const chloe = newMemberSchema.parse({ id: 'm3', name: 'Chloé' });
    const withChloe = { title: 'Mer', members: [...group.members, chloe] };
    expect(await client.addMember(token, chloe)).toStrictEqual({ ok: true, value: withChloe });
    // A new try after a lost answer, under the same id: the same group, no second member.
    expect(await client.addMember(token, chloe)).toStrictEqual({ ok: true, value: withChloe });
    expect(await client.updateMember(token, memberIdSchema.parse('m3'), { name: 'Chloe' })).toStrictEqual({
      ok: true,
      value: { title: 'Mer', members: [...group.members, { id: 'm3', name: 'Chloe' }] },
    });
    expect(server.calls).toStrictEqual([
      `/api/groups/${token}`,
      `/api/groups/${token}/members`,
      `/api/groups/${token}/members`,
      `/api/groups/${token}/members/m3`,
    ]);
  });

  it('sets the icon of the group, a standard emoji or one of the group, and removes it by null, each giving the whole group back', async () => {
    const server = fakeServer({ token, group });
    const client = createApiClient(server.fetch);
    const sent: unknown[] = [];
    const recording = createApiClient((url, init) => {
      sent.push(JSON.parse(typeof init?.body === 'string' ? init.body : 'null'));
      return server.fetch(url, init);
    });
    expect(await recording.setIcon(token, emojiSchema.parse('🏡'))).toStrictEqual({ ok: true, value: { ...group, icon: '🏡' } });
    expect(await recording.setIcon(token, emojiSchema.parse({ group: 'e1' }))).toStrictEqual({
      ok: true,
      value: { ...group, icon: { group: 'e1' } },
    });
    expect(await recording.setIcon(token, null)).toStrictEqual({ ok: true, value: group });
    expect(sent).toStrictEqual([{ icon: '🏡' }, { icon: { group: 'e1' } }, { icon: null }]);
    expect(await client.setIcon('another-token-of-the-client-tests-0123', null)).toStrictEqual({ ok: false, error: 'group_not_found' });
  });

  it('sets the threshold of the relaunch of the refunds in cents, giving the whole group back', async () => {
    const client = createApiClient(fakeServer({ token, group }).fetch);
    expect(await client.setRefundThreshold(token, 2_550)).toStrictEqual({ ok: true, value: { ...group, refundThreshold: 2_550 } });
    expect(await client.setRefundThreshold(token, 0)).toStrictEqual({ ok: false, error: 'invalid_request' });
  });

  it('passes on the errors of the edit routes, and refuses an answer outside the contract', async () => {
    const client = createApiClient(fakeServer({ token, group }).fetch);
    expect(await client.addMember(token, newMemberSchema.parse({ id: 'm9', name: 'alice' }))).toStrictEqual({
      ok: false,
      error: 'member_name_taken',
    });
    expect(await client.updateMember(token, memberIdSchema.parse('m2'), { name: 'ALICE' })).toStrictEqual({ ok: false, error: 'member_name_taken' });
    expect(await client.updateMember(token, memberIdSchema.parse('nobody'), { name: 'Zoé' })).toStrictEqual({ ok: false, error: 'member_not_found' });
    const settlesWith = { settlesWith: memberIdSchema.parse('m1') };
    expect(
      await answering(json({ error: 'settles_with_refused' } satisfies ApiError, 409)).updateMember(token, memberIdSchema.parse('m2'), settlesWith),
    ).toStrictEqual({
      ok: false,
      error: 'settles_with_refused',
    });
    expect(await client.renameGroup(token, ' ')).toStrictEqual({ ok: false, error: 'invalid_request' });
    expect(await client.renameGroup('another-token-of-the-client-tests-0123', 'Mer')).toStrictEqual({ ok: false, error: 'group_not_found' });
    const member = newMemberSchema.parse({ id: 'm9', name: 'Zoé' });
    expect(await answering(json({ error: 'too_many_members' } satisfies ApiError, 409)).addMember(token, member)).toStrictEqual({
      ok: false,
      error: 'too_many_members',
    });
    expect(await answering(json({ error: 'unknown_cursor' } satisfies ApiError, 409)).addMember(token, member)).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
    expect(await answering(json({ title: 'Mer', members: [] }, 201)).addMember(token, member)).toStrictEqual({ ok: false, error: 'unexpected' });
  });
});

describe('photos', () => {
  const m1 = memberIdSchema.parse('m1');
  const withPhotos = { ...group, photos: true as const };
  const jpegOf = (seed: number) => new Blob([syntheticJpeg(seed)], { type: 'image/jpeg' });

  it('sends a JPEG as is, and gives the group and the undo the server answered, then the undo of the undo', async () => {
    const server = fakeServer({ token, group: withPhotos });
    const client = createApiClient(server.fetch);
    const version = await photoVersionOf(syntheticJpeg(1));
    const set = await client.setPhoto(token, m1, jpegOf(1));
    expect(set).toStrictEqual({
      ok: true,
      value: { ...withPhotos, members: [{ id: 'm1', name: 'Alice', photo: version }, group.members[1]], undo: { version, previous: null } },
    });
    expect(server.calls).toStrictEqual([`/api/groups/${token}/members/m1/photo`]);
    const undone = await client.undoPhoto(token, m1, { version, previous: null });
    expect(undone.ok && undone.value.members[0]).toStrictEqual({ id: 'm1', name: 'Alice' });
    expect(undone.ok && undone.value.undo).toStrictEqual({ version: null, previous: version });
  });

  it('takes a photo away, the undo naming the photo removed', async () => {
    const client = createApiClient(fakeServer({ token, group: withPhotos }).fetch);
    await client.setPhoto(token, m1, jpegOf(1));
    const removed = await client.removePhoto(token, m1);
    expect(removed.ok && removed.value.undo).toStrictEqual({ version: null, previous: await photoVersionOf(syntheticJpeg(1)) });
  });

  it('passes on the errors of the photo routes', async () => {
    const client = createApiClient(fakeServer({ token, group: withPhotos }).fetch);
    const first = await photoVersionOf(syntheticJpeg(1));
    await client.setPhoto(token, m1, jpegOf(1));
    await client.setPhoto(token, m1, jpegOf(2));
    expect(await client.undoPhoto(token, m1, { version: first, previous: null })).toStrictEqual({ ok: false, error: 'photo_changed' });
    expect(await client.setPhoto(token, m1, new Blob(['not a picture']))).toStrictEqual({ ok: false, error: 'invalid_request' });
    expect(await client.setPhoto(token, memberIdSchema.parse('nobody'), jpegOf(1))).toStrictEqual({ ok: false, error: 'member_not_found' });
    expect(await createApiClient(fakeServer({ token, group }).fetch).removePhoto(token, m1)).toStrictEqual({ ok: false, error: 'photos_disabled' });
    expect(await answering(json({ error: 'photos_unavailable' } satisfies ApiError, 503)).setPhoto(token, m1, jpegOf(1))).toStrictEqual({
      ok: false,
      error: 'photos_unavailable',
    });
  });

  it('names a version of a photo under the link', () => {
    expect(photoUrl(token, m1, photoVersionSchema.parse('AAAAAAAAAAAAAAAAAAAAAA'))).toBe(
      `/api/groups/${token}/members/m1/photos/AAAAAAAAAAAAAAAAAAAAAA`,
    );
  });
});

describe('captures of a receipt', () => {
  const operation = operationIdSchema.parse('op-1');

  it('names the image and the reading of a capture under the link and its operation', () => {
    const version = captureVersionSchema.parse('AAAAAAAAAAAAAAAAAAAAAA');
    expect(captureUrl(token, operation, version)).toBe(`/api/groups/${token}/operations/op-1/captures/AAAAAAAAAAAAAAAAAAAAAA`);
    expect(captureReadingUrl(token, operation, version)).toBe(`/api/groups/${token}/operations/op-1/captures/AAAAAAAAAAAAAAAAAAAAAA/reading`);
  });

  it('sends the stored value as is, under its version and the operation that will cite it', async () => {
    const server = fakeServer({ token, group: { ...group, photos: true } });
    const [capture] = await encodeCaptures([captureToKeep(1)]);
    if (capture === undefined) {
      throw new Error('no capture');
    }
    expect(await createApiClient(server.fetch).sendCapture(token, operation, capture.version, capture.value)).toStrictEqual({
      ok: true,
      value: undefined,
    });
    expect(server.calls).toStrictEqual([`/api/groups/${token}/operations/op-1/captures/${capture.version}`]);
    expect([...server.captures()]).toStrictEqual([[`op-1/${capture.version}`, capture.value]]);
  });

  it('passes on the errors of the route', async () => {
    const [capture, other] = await encodeCaptures([captureToKeep(1), captureToKeep(2)]);
    if (capture === undefined || other === undefined) {
      throw new Error('no capture');
    }
    const send = (client: ReturnType<typeof createApiClient>, version = capture.version) =>
      client.sendCapture(token, operation, version, capture.value);
    expect(await send(createApiClient(fakeServer({ token, group }).fetch))).toStrictEqual({ ok: false, error: 'photos_disabled' });
    expect(await send(createApiClient(fakeServer({ token, group: { ...group, photos: true } }).fetch), other.version)).toStrictEqual({
      ok: false,
      error: 'invalid_request',
    });
    expect(await send(answering(json({ error: 'photos_unavailable' } satisfies ApiError, 503)))).toStrictEqual({
      ok: false,
      error: 'photos_unavailable',
    });
    expect(await send(answering(json({ error: 'group_not_found' } satisfies ApiError, 404)))).toStrictEqual({ ok: false, error: 'group_not_found' });
    expect(await send(answering(new TypeError('Failed to fetch')))).toStrictEqual({ ok: false, error: 'network' });
  });
});

describe('picture of the preview', () => {
  const source = { drawing: 1, source: 's'.repeat(22) };
  const picture = new Blob([syntheticPng(PREVIEW_WIDTH, PREVIEW_HEIGHT)], { type: 'image/png' });

  it('sends the PNG with what it was drawn from, and gives the group naming it', async () => {
    const server = fakeServer({ token, group: { ...group, photos: true } });
    const result = await createApiClient(server.fetch).sendPreview(token, picture, source);
    expect(result.ok && result.value.preview).toMatchObject(source);
    expect(server.calls).toStrictEqual([`/api/groups/${token}/preview?drawing=1&source=${source.source}`]);
  });

  it('passes on the errors of the route', async () => {
    const send = (client: ReturnType<typeof createApiClient>, image = picture) => client.sendPreview(token, image, source);
    expect(await send(createApiClient(fakeServer({ token, group }).fetch))).toStrictEqual({ ok: false, error: 'photos_disabled' });
    expect(await send(createApiClient(fakeServer({ token, group: { ...group, photos: true } }).fetch), new Blob([syntheticPng()]))).toStrictEqual({
      ok: false,
      error: 'invalid_request',
    });
    expect(await send(answering(json({ error: 'photos_unavailable' } satisfies ApiError, 503)))).toStrictEqual({
      ok: false,
      error: 'photos_unavailable',
    });
  });
});

describe('emoji of the group', () => {
  const withPhotos = { ...group, photos: true as const };
  const pngOf = (seed: number, side = 256) => new Blob([syntheticPng(side, side, seed)], { type: 'image/png' });
  const e1 = groupEmojiIdSchema.parse('e1');
  const chef = newGroupEmojiSchema.parse({ id: 'e1', name: 'Tête de chef', keywords: ['cuisine'] });

  it('imports an emoji in one multipart form, its fields beside its PNG, and gives the group with it and the version written; a replay, no version', async () => {
    const server = fakeServer({ token, group: withPhotos });
    const sent: RequestInit[] = [];
    const client = createApiClient((url, init) => {
      sent.push(init ?? {});
      return server.fetch(url, init);
    });
    const image = pngOf(1);
    const created = await client.createEmoji(token, chef, image);
    const version = created.ok ? created.value.group.emoji?.[0]?.image : undefined;
    expect(created).toStrictEqual({ ok: true, value: { group: { ...withPhotos, emoji: [{ ...chef, image: version }] }, written: version } });
    const [first] = sent;
    expect(first?.method).toBe('POST');
    expect(first?.headers).toBeUndefined();
    const form = first?.body instanceof FormData ? first.body : undefined;
    expect([form?.get('id'), form?.get('name'), form?.get('keywords')]).toStrictEqual(['e1', 'Tête de chef', '["cuisine"]']);
    expect(form?.get('image')).toBeInstanceOf(Blob);
    // A replay wrote no image: nothing proves which version the bytes sent became.
    expect(await client.createEmoji(token, chef, pngOf(2))).toStrictEqual({
      ok: true,
      value: { group: created.ok ? created.value.group : undefined },
    });
    expect(server.calls).toStrictEqual([`/api/groups/${token}/emoji`, `/api/groups/${token}/emoji`]);
  });

  it('replaces the image, renames and deletes an emoji, each giving the whole group back', async () => {
    const server = fakeServer({ token, group: withPhotos });
    const client = createApiClient(server.fetch);
    const created = await client.createEmoji(token, chef, pngOf(1));
    const replaced = await client.replaceEmojiImage(token, e1, pngOf(2));
    const before = created.ok ? created.value.group.emoji?.[0]?.image : undefined;
    const after = replaced.ok ? replaced.value.group.emoji?.[0]?.image : undefined;
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
    expect(replaced.ok ? replaced.value.written : undefined).toBe(after);
    expect(await client.updateEmoji(token, e1, { name: 'Chef', keywords: [] })).toStrictEqual({
      ok: true,
      value: { ...withPhotos, emoji: [{ id: 'e1', name: 'Chef', keywords: [], image: after }] },
    });
    expect(await client.deleteEmoji(token, e1, emojiSchema.parse('🍳'))).toStrictEqual({
      ok: true,
      value: { ...withPhotos, emoji: [{ id: 'e1', name: 'Chef', keywords: [], deleted: true, replacement: '🍳' }] },
    });
    // Sent again, whatever its replacement: a replay, the replacement kept.
    expect(await client.deleteEmoji(token, e1, emojiSchema.parse({ group: 'e1' }))).toStrictEqual({
      ok: true,
      value: { ...withPhotos, emoji: [{ id: 'e1', name: 'Chef', keywords: [], deleted: true, replacement: '🍳' }] },
    });
    expect(server.calls.slice(1)).toStrictEqual([
      `/api/groups/${token}/emoji/e1/image`,
      `/api/groups/${token}/emoji/e1`,
      `/api/groups/${token}/emoji/e1`,
      `/api/groups/${token}/emoji/e1`,
    ]);
  });

  it('sends the image as a PNG of its own, the update and the replacement as JSON', async () => {
    const sent: RequestInit[] = [];
    const client = createApiClient((_url, init) => {
      sent.push(init ?? {});
      return Promise.resolve(json(withPhotos));
    });
    const image = pngOf(3);
    await client.replaceEmojiImage(token, e1, image);
    await client.updateEmoji(token, e1, { keywords: ['four'] });
    await client.deleteEmoji(token, e1, null);
    expect(sent.map(({ method, headers, body }) => ({ method, headers, body }))).toStrictEqual([
      { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: image },
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"keywords":["four"]}' },
      { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{"replacement":null}' },
    ]);
  });

  it('passes on the errors of the emoji routes, and refuses an answer outside the contract', async () => {
    const server = fakeServer({ token, group: withPhotos });
    const client = createApiClient(server.fetch);
    await client.createEmoji(token, chef, pngOf(1));
    const other = newGroupEmojiSchema.parse({ id: 'e2', name: 'TETE DE CHEF', keywords: [] });
    expect(await client.createEmoji(token, other, pngOf(2))).toStrictEqual({ ok: false, error: 'emoji_name_taken' });
    expect(await client.createEmoji(token, { ...other, name: 'Autre' }, new Blob(['not a png'], { type: 'image/png' }))).toStrictEqual({
      ok: false,
      error: 'invalid_request',
    });
    expect(await client.createEmoji(token, { ...other, name: 'Autre' }, pngOf(2, 300))).toStrictEqual({ ok: false, error: 'invalid_request' });
    expect(await client.updateEmoji(token, groupEmojiIdSchema.parse('nobody'), { name: 'Zoé' })).toStrictEqual({
      ok: false,
      error: 'emoji_not_found',
    });
    expect(await client.deleteEmoji(token, e1, emojiSchema.parse({ group: 'e1' }))).toStrictEqual({ ok: false, error: 'replacement_unavailable' });
    expect(await createApiClient(fakeServer({ token, group }).fetch).createEmoji(token, chef, pngOf(1))).toStrictEqual({
      ok: false,
      error: 'photos_disabled',
    });
    for (const code of ['too_many_emoji', 'photos_unavailable'] as const) {
      expect(
        await answering(json({ error: code } satisfies ApiError, code === 'too_many_emoji' ? 409 : 503)).createEmoji(token, chef, pngOf(1)),
      ).toStrictEqual({
        ok: false,
        error: code,
      });
    }
    expect(await answering(json({ error: 'member_name_taken' } satisfies ApiError, 409)).updateEmoji(token, e1, { name: 'Zoé' })).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
    expect(await answering(new TypeError('Failed to fetch')).deleteEmoji(token, e1, null)).toStrictEqual({ ok: false, error: 'network' });
  });

  it('takes no written version from an answer without its header or with one that is not a version', async () => {
    const odd = json(withPhotos);
    odd.headers.set('Emoji-Image-Version', 'not a version');
    expect(await createApiClient(() => Promise.resolve(odd)).replaceEmojiImage(token, e1, pngOf(1))).toStrictEqual({
      ok: true,
      value: { group: withPhotos },
    });
    expect(await createApiClient(() => Promise.resolve(json(withPhotos))).createEmoji(token, chef, pngOf(1))).toStrictEqual({
      ok: true,
      value: { group: withPhotos },
    });
  });

  it('refuses an import beyond the most emoji a group holds, as the server does', async () => {
    const full = {
      ...withPhotos,
      emoji: Array.from({ length: MAX_GROUP_EMOJI }, (_, index) => ({
        id: `f${String(index)}`,
        name: `Emoji ${String(index)}`,
        keywords: [],
        image: 'AAAAAAAAAAAAAAAAAAAAAA',
      })),
    };
    const client = createApiClient(fakeServer({ token, group: groupResponseSchema.parse(full) }).fetch);
    expect(await client.createEmoji(token, chef, pngOf(1))).toStrictEqual({ ok: false, error: 'too_many_emoji' });
  });
});

describe('tags of the group', () => {
  const category = DEFAULT_TAG_TYPE;
  const place = newTagTypeSchema.parse({ id: 'place', name: 'Lieu', hue: 120 });
  const mountain = newTagSchema.parse({ id: 't-mountain', type: 'place', name: 'Montagne', keywords: ['ski'] });
  const groceries = newTagSchema.parse({ id: 't-groceries', type: 'category', name: 'Courses' });
  const placeId = tagTypeIdSchema.parse('place');
  const mountainId = tagIdSchema.parse('t-mountain');

  it('creates, changes and deletes types and tags, each giving the whole group back, « Catégorie » first on a group served without them', async () => {
    const server = fakeServer({ token, group });
    const client = createApiClient(server.fetch);
    expect(await client.createTagType(token, place)).toStrictEqual({ ok: true, value: { ...group, tagTypes: [category, place], tags: [] } });
    // A new try after a lost answer, under the same id: the same group, no second type.
    expect(await client.createTagType(token, { ...place, name: 'Autre' })).toStrictEqual({
      ok: true,
      value: { ...group, tagTypes: [category, place], tags: [] },
    });
    await client.createTag(token, mountain);
    // In the order of their ids, whatever the order of their creation; no keyword when left out.
    expect(await client.createTag(token, groceries)).toStrictEqual({
      ok: true,
      value: {
        ...group,
        tagTypes: [category, place],
        tags: [tag('t-groceries', 'category', 'Courses'), tag('t-mountain', 'place', 'Montagne', { keywords: ['ski'] })],
      },
    });
    expect(await client.updateTagType(token, placeId, { name: 'Endroit', hue: 30 })).toMatchObject({
      ok: true,
      value: { tagTypes: [category, tagType('place', 'Endroit', 30)] },
    });
    expect(await client.updateTag(token, mountainId, { name: 'Alpes', keywords: [], archived: true })).toMatchObject({
      ok: true,
      value: { tags: [tag('t-groceries', 'category', 'Courses'), tag('t-mountain', 'place', 'Alpes', { archived: true })] },
    });
    expect(await client.deleteTag(token, tagIdSchema.parse('t-groceries'))).toMatchObject({
      ok: true,
      value: { tags: [tag('t-mountain', 'place', 'Alpes', { archived: true })] },
    });
    // A type takes its tags along, archived ones included; a deletion sent again is a replay.
    expect(await client.deleteTagType(token, placeId)).toStrictEqual({ ok: true, value: { ...group, tagTypes: [category], tags: [] } });
    expect(await client.deleteTagType(token, placeId)).toStrictEqual({ ok: true, value: { ...group, tagTypes: [category], tags: [] } });
    expect(await client.deleteTag(token, mountainId)).toStrictEqual({ ok: true, value: { ...group, tagTypes: [category], tags: [] } });
    // Created again under an id deleted: a replay, nothing created.
    expect(await client.createTag(token, groceries)).toStrictEqual({ ok: true, value: { ...group, tagTypes: [category], tags: [] } });
    expect(server.calls).toStrictEqual([
      `/api/groups/${token}/tag-types`,
      `/api/groups/${token}/tag-types`,
      `/api/groups/${token}/tags`,
      `/api/groups/${token}/tags`,
      `/api/groups/${token}/tag-types/place`,
      `/api/groups/${token}/tags/t-mountain`,
      `/api/groups/${token}/tags/t-groceries`,
      `/api/groups/${token}/tag-types/place`,
      `/api/groups/${token}/tag-types/place`,
      `/api/groups/${token}/tags/t-mountain`,
      `/api/groups/${token}/tags`,
    ]);
  });

  it('sends the creations and the updates as JSON, the deletions without a body', async () => {
    const sent: [string, RequestInit][] = [];
    const client = createApiClient((url, init) => {
      sent.push([url, init ?? {}]);
      return Promise.resolve(json(group));
    });
    await client.createTagType(token, place);
    await client.updateTagType(token, placeId, { hue: 30 });
    await client.deleteTagType(token, placeId);
    await client.createTag(token, mountain);
    await client.updateTag(token, mountainId, { archived: true });
    await client.deleteTag(token, mountainId);
    const jsonHeaders = { 'Content-Type': 'application/json' };
    expect(sent.map(([url, { method, headers, body }]) => ({ url: url.slice(`/api/groups/${token}`.length), method, headers, body }))).toStrictEqual([
      { url: '/tag-types', method: 'POST', headers: jsonHeaders, body: '{"id":"place","name":"Lieu","hue":120}' },
      { url: '/tag-types/place', method: 'PATCH', headers: jsonHeaders, body: '{"hue":30}' },
      { url: '/tag-types/place', method: 'DELETE', headers: undefined, body: undefined },
      { url: '/tags', method: 'POST', headers: jsonHeaders, body: '{"id":"t-mountain","type":"place","name":"Montagne","keywords":["ski"]}' },
      { url: '/tags/t-mountain', method: 'PATCH', headers: jsonHeaders, body: '{"archived":true}' },
      { url: '/tags/t-mountain', method: 'DELETE', headers: undefined, body: undefined },
    ]);
  });

  it('passes on the errors of the tag routes, as the server answers them, and refuses an answer outside the contract', async () => {
    const server = fakeServer({ token, group });
    const client = createApiClient(server.fetch);
    await client.createTagType(token, place);
    await client.createTag(token, mountain);
    await client.updateTag(token, mountainId, { archived: true });
    expect(await client.createTagType(token, { ...place, id: tagTypeIdSchema.parse('other'), name: 'LIEU' })).toStrictEqual({
      ok: false,
      error: 'tag_type_name_taken',
    });
    expect(await client.updateTagType(token, placeId, { name: 'categorie' })).toStrictEqual({ ok: false, error: 'tag_type_name_taken' });
    // An archived tag keeps its name taken in its type, and the same name stays open in another type.
    expect(await client.createTag(token, { ...mountain, id: tagIdSchema.parse('t-other'), name: 'montagne' })).toStrictEqual({
      ok: false,
      error: 'tag_name_taken',
    });
    expect(await client.createTag(token, { ...groceries, name: 'Montagne' })).toMatchObject({ ok: true });
    expect(await client.updateTag(token, tagIdSchema.parse('t-groceries'), { name: 'Montagne', archived: false })).toMatchObject({ ok: true });
    expect(await client.createTag(token, { ...mountain, id: tagIdSchema.parse('t-new'), type: tagTypeIdSchema.parse('gone') })).toStrictEqual({
      ok: false,
      error: 'tag_type_unavailable',
    });
    expect(await client.updateTagType(token, tagTypeIdSchema.parse('gone'), { hue: 0 })).toStrictEqual({ ok: false, error: 'tag_type_not_found' });
    expect(await client.deleteTagType(token, tagTypeIdSchema.parse('gone'))).toStrictEqual({ ok: false, error: 'tag_type_not_found' });
    expect(await client.updateTag(token, tagIdSchema.parse('gone'), { archived: true })).toStrictEqual({ ok: false, error: 'tag_not_found' });
    expect(await client.deleteTag(token, tagIdSchema.parse('gone'))).toStrictEqual({ ok: false, error: 'tag_not_found' });
    // A change of an element deleted is not found, unlike its deletion sent again.
    await client.deleteTagType(token, placeId);
    expect(await client.updateTag(token, mountainId, { archived: false })).toStrictEqual({ ok: false, error: 'tag_not_found' });
    expect(await client.createTagType(token, { ...place, id: tagTypeIdSchema.parse('blank'), name: ' ' })).toStrictEqual({
      ok: false,
      error: 'invalid_request',
    });
    expect(await client.createTag('another-token-of-the-client-tests-0123', groceries)).toStrictEqual({ ok: false, error: 'group_not_found' });
    expect(await answering(json({ error: 'emoji_name_taken' } satisfies ApiError, 409)).updateTag(token, mountainId, { name: 'Zoé' })).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
    expect(await answering(json({ title: 'Mer', members: [], tags: 'none' })).createTag(token, groceries)).toStrictEqual({
      ok: false,
      error: 'unexpected',
    });
    expect(await answering(new TypeError('Failed to fetch')).deleteTag(token, mountainId)).toStrictEqual({ ok: false, error: 'network' });
  });

  it('refuses a type or a tag beyond the most a group holds, as the server does', async () => {
    const full = groupResponseSchema.parse({
      ...group,
      tagTypes: Array.from({ length: MAX_TAG_TYPES }, (_, index) => tagType(`k${String(index)}`, `Type ${String(index)}`)),
      tags: Array.from({ length: MAX_TAGS }, (_, index) =>
        tag(`f${String(index)}`, 'k0', `Étiquette ${String(index)}`, { archived: index % 2 === 0 }),
      ),
    });
    const client = createApiClient(fakeServer({ token, group: full }).fetch);
    expect(await client.createTagType(token, place)).toStrictEqual({ ok: false, error: 'too_many_tag_types' });
    expect(await client.createTag(token, { ...mountain, type: tagTypeIdSchema.parse('k1') })).toStrictEqual({ ok: false, error: 'too_many_tags' });
  });
});
