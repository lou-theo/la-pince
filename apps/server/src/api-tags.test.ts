import { apiErrorSchema, DEFAULT_TAG_TYPE, MAX_TAG_TYPES } from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';

// The routes of the types of tag and the tags of the group in workerd, with a local D1; `tags.test.ts` plays the statements and their guards.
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

const admin = (id: string, token: string) =>
  server.fetch(`/api/admin/groups/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    body: JSON.stringify({ title: 'Trip', token, members: [{ id: 'alice', name: 'ALICE' }] }),
  });

let groups = 0;
const newGroup = async () => {
  groups += 1;
  const id = `tags${String(groups)}`;
  const token = `${id}-token-${'x'.repeat(32)}`;
  expect((await admin(id, token)).status).toBe(200);
  return { id, token };
};

const call = (method: string, token: string, path: string, body?: unknown) =>
  server.fetch(`/api/groups/${token}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const errorOf = async (response: Fetched) => [response.status, apiErrorSchema.parse(await response.json()).error];
// The raw JSON, as the app's schema would drop a field the server should not send.
const tagsOf = async (response: Fetched) => {
  const { tagTypes, tags } = (await response.json()) as { tagTypes: unknown; tags: unknown };
  return [response.status, { tagTypes, tags }];
};
const event = { id: 'event', name: 'Event', hue: 300 };
const tag = (id: string, type: string, name: string, extra: { keywords?: string[]; archived?: boolean } = {}) => ({
  id,
  type,
  name,
  keywords: extra.keywords ?? [],
  archived: extra.archived ?? false,
});

describe('the type “Catégorie”', () => {
  it('comes with a group created from the app, 201 then 200 to the same creation sent again', async () => {
    const token = `created-${'y'.repeat(32)}`;
    const body = { title: 'Trip', members: [{ id: 'alice', name: 'Alice' }] };
    for (const status of [201, 200]) {
      expect(await tagsOf(await call('PUT', token, '', body))).toStrictEqual([status, { tagTypes: [DEFAULT_TAG_TYPE], tags: [] }]);
    }
  });

  it('comes with a group of the admin route, and with a group created before the tags at its first read', async () => {
    const { token } = await newGroup();
    expect(await tagsOf(await call('GET', token, ''))).toStrictEqual([200, { tagTypes: [DEFAULT_TAG_TYPE], tags: [] }]);
    const { DB } = await server.getWorker<Env>().getEnv();
    const old = `old-${'z'.repeat(32)}`;
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(old)))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    await DB.prepare("INSERT INTO groups (id, token_hash, title) VALUES ('old', ?, 'Old')").bind(hash).run();
    const reads = await Promise.all([call('GET', old, ''), call('GET', old, '')]);
    for (const read of reads) {
      expect(await tagsOf(read)).toStrictEqual([200, { tagTypes: [DEFAULT_TAG_TYPE], tags: [] }]);
    }
    expect(await DB.prepare("SELECT count(*) AS lines FROM tag_types WHERE group_id = 'old'").first('lines')).toBe(1);
  });

  it('is never created again once deleted, neither by a read nor by the admin route', async () => {
    const { id, token } = await newGroup();
    expect(await tagsOf(await call('DELETE', token, '/tag-types/category'))).toStrictEqual([200, { tagTypes: [], tags: [] }]);
    expect(await tagsOf(await call('GET', token, ''))).toStrictEqual([200, { tagTypes: [], tags: [] }]);
    expect(await tagsOf(await admin(id, token))).toStrictEqual([200, { tagTypes: [], tags: [] }]);
  });
});

describe('POST /api/groups/:token/tag-types', () => {
  it('creates a type after the others, 201, and answers 200 to the same creation sent again', async () => {
    const { token } = await newGroup();
    const created = [201, { tagTypes: [DEFAULT_TAG_TYPE, event], tags: [] }];
    expect(await tagsOf(await call('POST', token, '/tag-types', { ...event, name: ' Event ' }))).toStrictEqual(created);
    expect(await tagsOf(await call('POST', token, '/tag-types', event))).toStrictEqual([200, created[1]]);
  });

  it('refuses a name taken without case nor accents, and more types alive than the cap', async () => {
    const { token } = await newGroup();
    expect(await errorOf(await call('POST', token, '/tag-types', { id: 'other', name: 'categorie', hue: 1 }))).toStrictEqual([
      409,
      'tag_type_name_taken',
    ]);
    for (let index = 1; index < MAX_TAG_TYPES; index += 1) {
      expect((await call('POST', token, '/tag-types', { id: `t${String(index)}`, name: `T${String(index)}`, hue: index })).status).toBe(201);
    }
    expect(await errorOf(await call('POST', token, '/tag-types', { id: 'over', name: 'Over', hue: 1 }))).toStrictEqual([409, 'too_many_tag_types']);
  });

  it('lets one of two creations of the same name sent together pass', async () => {
    const { token } = await newGroup();
    const responses = await Promise.all(['a', 'b'].map((id) => call('POST', token, '/tag-types', { id, name: 'Trip', hue: 1 })));
    expect(responses.map((response) => response.status).toSorted()).toStrictEqual([201, 409]);
  });

  it.each([
    ['a hue of 360', { ...event, hue: 360 }],
    ['no name', { id: 'event', hue: 1 }],
    ['an unknown field', { ...event, tags: [] }],
    ['an id that is not one', { ...event, id: 'an event' }],
  ])('refuses %s as invalid_request', async (_, body) => {
    const { token } = await newGroup();
    expect(await errorOf(await call('POST', token, '/tag-types', body))).toStrictEqual([400, 'invalid_request']);
  });
});

describe('PATCH and DELETE /api/groups/:token/tag-types/:id', () => {
  it('renames a type or changes its hue alone, and answers with the whole group', async () => {
    const { token } = await newGroup();
    await call('POST', token, '/tag-types', event);
    expect(await tagsOf(await call('PATCH', token, '/tag-types/event', { hue: 12 }))).toStrictEqual([
      200,
      { tagTypes: [DEFAULT_TAG_TYPE, { ...event, hue: 12 }], tags: [] },
    ]);
    expect(await tagsOf(await call('PATCH', token, '/tag-types/category', { name: 'Food' }))).toStrictEqual([
      200,
      {
        tagTypes: [
          { ...DEFAULT_TAG_TYPE, name: 'Food' },
          { ...event, hue: 12 },
        ],
        tags: [],
      },
    ]);
  });

  it('answers tag_type_name_taken, tag_type_not_found for a type unknown or deleted, and invalid_request', async () => {
    const { token } = await newGroup();
    await call('POST', token, '/tag-types', event);
    expect(await errorOf(await call('PATCH', token, '/tag-types/event', { name: 'Catégorie' }))).toStrictEqual([409, 'tag_type_name_taken']);
    expect(await errorOf(await call('PATCH', token, '/tag-types/gone', { hue: 1 }))).toStrictEqual([404, 'tag_type_not_found']);
    expect(await errorOf(await call('PATCH', token, '/tag-types/event', {}))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await call('PATCH', token, '/tag-types/event', { position: 2 }))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await call('PATCH', token, '/tag-types/an%20event', { hue: 1 }))).toStrictEqual([400, 'invalid_request']);
    expect((await call('DELETE', token, '/tag-types/event')).status).toBe(200);
    expect(await errorOf(await call('PATCH', token, '/tag-types/event', { hue: 1 }))).toStrictEqual([404, 'tag_type_not_found']);
    expect(await errorOf(await call('DELETE', token, '/tag-types/gone'))).toStrictEqual([404, 'tag_type_not_found']);
    expect(await errorOf(await call('DELETE', token, '/tag-types/an%20event'))).toStrictEqual([400, 'invalid_request']);
  });

  it('deletes a type with its tags, writes no revision, and answers a deletion sent again 200', async () => {
    const { token } = await newGroup();
    await call('POST', token, '/tag-types', event);
    await call('POST', token, '/tags', { id: 'brittany', type: 'event', name: 'Brittany' });
    await call('POST', token, '/tags', { id: 'groceries', type: 'category', name: 'Groceries' });
    const after = [200, { tagTypes: [DEFAULT_TAG_TYPE], tags: [tag('groceries', 'category', 'Groceries')] }];
    expect(await tagsOf(await call('DELETE', token, '/tag-types/event'))).toStrictEqual(after);
    expect(await tagsOf(await call('DELETE', token, '/tag-types/event'))).toStrictEqual(after);
    expect(await (await call('GET', token, '/changes')).json()).toStrictEqual({ changes: [], cursor: 0, hasMore: false });
    expect(await errorOf(await call('POST', token, '/tags', { id: 'normandy', type: 'event', name: 'Normandy' }))).toStrictEqual([
      409,
      'tag_type_unavailable',
    ]);
  });
});

describe('POST /api/groups/:token/tags', () => {
  it('creates a tag with or without keywords, 201, and answers 200 to the same creation sent again', async () => {
    const { token } = await newGroup();
    expect(await tagsOf(await call('POST', token, '/tags', { id: 'b', type: 'category', name: ' Bakery ', keywords: [' bread '] }))).toStrictEqual([
      201,
      { tagTypes: [DEFAULT_TAG_TYPE], tags: [tag('b', 'category', 'Bakery', { keywords: ['bread'] })] },
    ]);
    const answer = await tagsOf(await call('POST', token, '/tags', { id: 'a', type: 'category', name: 'Market' }));
    expect(answer).toStrictEqual([
      201,
      { tagTypes: [DEFAULT_TAG_TYPE], tags: [tag('a', 'category', 'Market'), tag('b', 'category', 'Bakery', { keywords: ['bread'] })] },
    ]);
    expect(await tagsOf(await call('POST', token, '/tags', { id: 'a', type: 'category', name: 'Market' }))).toStrictEqual([200, answer[1]]);
  });

  it('refuses a name taken in the type without case nor accents, allows it in another type, and refuses an unknown type', async () => {
    const { token } = await newGroup();
    await call('POST', token, '/tag-types', event);
    await call('POST', token, '/tags', { id: 'a', type: 'category', name: 'Crêpes' });
    expect(await errorOf(await call('POST', token, '/tags', { id: 'b', type: 'category', name: 'CREPES' }))).toStrictEqual([409, 'tag_name_taken']);
    expect((await call('POST', token, '/tags', { id: 'c', type: 'event', name: 'crepes' })).status).toBe(201);
    expect(await errorOf(await call('POST', token, '/tags', { id: 'd', type: 'gone', name: 'D' }))).toStrictEqual([409, 'tag_type_unavailable']);
  });

  it('lets one of two creations of the same name sent together pass', async () => {
    const { token } = await newGroup();
    await call('GET', token, '');
    const responses = await Promise.all(['a', 'b'].map((id) => call('POST', token, '/tags', { id, type: 'category', name: 'Same' })));
    expect(responses.map((response) => response.status).toSorted()).toStrictEqual([201, 409]);
  });

  it.each([
    ['no type', { id: 'a', name: 'A' }],
    ['21 keywords', { id: 'a', type: 'category', name: 'A', keywords: Array.from({ length: 21 }, () => 'k') }],
    ['an archive at creation', { id: 'a', type: 'category', name: 'A', archived: true }],
    ['a name of 51 characters', { id: 'a', type: 'category', name: 'a'.repeat(51) }],
  ])('refuses %s as invalid_request', async (_, body) => {
    const { token } = await newGroup();
    expect(await errorOf(await call('POST', token, '/tags', body))).toStrictEqual([400, 'invalid_request']);
  });
});

describe('PATCH and DELETE /api/groups/:token/tags/:id', () => {
  it('renames, replaces the keywords, archives a tag, which keeps its name taken, and refuses a change of type', async () => {
    const { token } = await newGroup();
    await call('POST', token, '/tags', { id: 'a', type: 'category', name: 'A', keywords: ['one'] });
    expect(await tagsOf(await call('PATCH', token, '/tags/a', { name: 'Market', keywords: ['two', 'three'], archived: true }))).toStrictEqual([
      200,
      { tagTypes: [DEFAULT_TAG_TYPE], tags: [tag('a', 'category', 'Market', { keywords: ['two', 'three'], archived: true })] },
    ]);
    expect(await errorOf(await call('POST', token, '/tags', { id: 'b', type: 'category', name: 'market' }))).toStrictEqual([409, 'tag_name_taken']);
    expect(await errorOf(await call('PATCH', token, '/tags/a', { type: 'event' }))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await call('PATCH', token, '/tags/a', {}))).toStrictEqual([400, 'invalid_request']);
  });

  it('answers tag_name_taken, and tag_not_found for a tag unknown or deleted, a deletion sent again answering 200', async () => {
    const { token } = await newGroup();
    await call('POST', token, '/tags', { id: 'a', type: 'category', name: 'A' });
    await call('POST', token, '/tags', { id: 'b', type: 'category', name: 'B' });
    expect(await errorOf(await call('PATCH', token, '/tags/b', { name: 'a' }))).toStrictEqual([409, 'tag_name_taken']);
    expect(await errorOf(await call('PATCH', token, '/tags/gone', { archived: true }))).toStrictEqual([404, 'tag_not_found']);
    const after = [200, { tagTypes: [DEFAULT_TAG_TYPE], tags: [tag('b', 'category', 'B')] }];
    expect(await tagsOf(await call('DELETE', token, '/tags/a'))).toStrictEqual(after);
    expect(await tagsOf(await call('DELETE', token, '/tags/a'))).toStrictEqual(after);
    expect(await errorOf(await call('PATCH', token, '/tags/a', { archived: false }))).toStrictEqual([404, 'tag_not_found']);
    expect(await errorOf(await call('DELETE', token, '/tags/gone'))).toStrictEqual([404, 'tag_not_found']);
    expect(await errorOf(await call('DELETE', token, '/tags/a%20b'))).toStrictEqual([400, 'invalid_request']);
    expect(await errorOf(await call('PATCH', token, '/tags/a%20b', { archived: true }))).toStrictEqual([400, 'invalid_request']);
  });
});

describe('an unknown link', () => {
  it.each([
    ['POST', '/tag-types', event],
    ['PATCH', '/tag-types/event', { hue: 1 }],
    ['DELETE', '/tag-types/event', undefined],
    ['POST', '/tags', { id: 'a', type: 'category', name: 'A' }],
    ['PATCH', '/tags/a', { archived: true }],
    ['DELETE', '/tags/a', undefined],
  ])('answers group_not_found to %s %s', async (method, path, body) => {
    expect(await errorOf(await call(method, 'z'.repeat(32), path, body))).toStrictEqual([404, 'group_not_found']);
  });
});
