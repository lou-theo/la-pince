import {
  type Emoji,
  emojiImageVersionSchema,
  emojiSchema,
  type GroupEmojiId,
  groupEmojiIdSchema,
  type GroupId,
  groupIdSchema,
  MAX_GROUP_EMOJI,
} from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

import { createEmoji, deleteEmoji, dropImages, readGroupEmoji, readImage, replaceImage, updateEmoji } from './emoji.ts';
import type { Env } from './index.ts';
import type { PhotoStore } from './photos.ts';
import { toBase64Url } from './vapid.ts';

// The statements run against the local D1 of workerd, called from the tests with a store in memory, as in `photos.test.ts`: a concurrent request is
// played by a store that lets another change pass after the write of the bytes, or by a database that lets one pass before a batch.
const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc' }] });
let db: D1Database;

beforeAll(async () => {
  await server.listen();
  await server.getWorker().applyD1Migrations('DB');
  db = (await server.getWorker<Env>().getEnv()).DB;
});

afterAll(async () => {
  await server.close();
});

let groups = 0;
const newGroup = async (): Promise<GroupId> => {
  groups += 1;
  const id = groupIdSchema.parse(`emoji-store${String(groups)}`);
  await db.prepare('INSERT INTO groups (id, token_hash, title) VALUES (?, ?, ?)').bind(id, `hash-${id}`, 'Trip').run();
  return id;
};

class MemoryStore implements PhotoStore {
  readonly bytes = new Map<string, Uint8Array>();
  puts = 0;
  /** Runs after the next write of bytes, before the caller goes on. */
  afterPut: (() => Promise<void>) | undefined;
  putError: Error | undefined;
  getError: Error | undefined;
  deleteError: Error | undefined;

  async put(key: string, value: Uint8Array): Promise<void> {
    this.puts += 1;
    if (this.putError !== undefined) {
      throw this.putError;
    }
    this.bytes.set(key, value);
    const after = this.afterPut;
    this.afterPut = undefined;
    await after?.();
  }

  get(key: string): Promise<ArrayBuffer | null> {
    if (this.getError !== undefined) {
      return Promise.reject(this.getError);
    }
    const value = this.bytes.get(key);
    return Promise.resolve(value === undefined ? null : new Uint8Array(value).buffer);
  }

  delete(key: string): Promise<void> {
    if (this.deleteError !== undefined) {
      return Promise.reject(this.deleteError);
    }
    this.bytes.delete(key);
    return Promise.resolve();
  }
}

/** The database, with `before` run once before the next batch: another request that writes between the read and the batch. */
const racing = (before: () => Promise<unknown>): D1Database => {
  let pending: (() => Promise<unknown>) | undefined = before;
  return {
    prepare: (query: string) => db.prepare(query),
    batch: async (statements: D1PreparedStatement[]) => {
      const run = pending;
      pending = undefined;
      await run?.();
      return db.batch(statements);
    },
  } as Partial<D1Database> as D1Database;
};

const id = (value: string): GroupEmojiId => groupEmojiIdSchema.parse(value);
const image = (seed: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, seed]);
const versionOf = async (bytes: Uint8Array) =>
  emojiImageVersionSchema.parse(toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes), 0, 16)));
const keyOf = (groupId: GroupId, emojiId: string, version: string) => `emoji/${groupId}/${emojiId}/${version}`;
const create = (groupId: GroupId, store: MemoryStore, emojiId: string, name: string, seed: number) =>
  createEmoji(db, store, groupId, { id: id(emojiId), name, keywords: [] }, image(seed));
const lineOf = (groupId: GroupId, emojiId: string) =>
  db.prepare('SELECT name, keywords, image, deleted, replacement FROM group_emoji WHERE group_id = ? AND id = ?').bind(groupId, emojiId).first();

describe('createEmoji', () => {
  it('writes the bytes, then the line, and answers a replay of the same id without writing them again', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    const version = await versionOf(image(1));
    expect(await createEmoji(db, store, groupId, { id: id('raclette'), name: 'Raclette', keywords: ['fromage'] }, image(1))).toStrictEqual({
      outcome: 'created',
      dropped: [],
    });
    expect(store.bytes.get(keyOf(groupId, 'raclette', version))).toStrictEqual(image(1));
    expect(await lineOf(groupId, 'raclette')).toStrictEqual({
      name: 'Raclette',
      keywords: '["fromage"]',
      image: version,
      deleted: 0,
      replacement: null,
    });
    expect(await create(groupId, store, 'raclette', 'Other', 2)).toStrictEqual({ outcome: 'replayed', dropped: [] });
    expect(store.puts).toBe(1);
  });

  it('refuses a name an emoji alive has, accents and case aside, and gives it back once that one is deleted', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await create(groupId, store, 'a', 'Tête', 1);
    expect(await create(groupId, store, 'b', 'tete', 2)).toStrictEqual({ outcome: 'emoji_name_taken', dropped: [await versionOf(image(2))] });
    expect(await lineOf(groupId, 'b')).toBeNull();
    await deleteEmoji(db, groupId, id('a'), null);
    expect((await create(groupId, store, 'b', 'tete', 2)).outcome).toBe('created');
  });

  it(`refuses an emoji beyond ${String(MAX_GROUP_EMOJI)} alive, deleted ones aside`, async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    const line = db.prepare("INSERT INTO group_emoji (group_id, id, name, name_key, keywords, image) VALUES (?, ?, ?, ?, '[]', ?)");
    await db.batch(
      Array.from({ length: MAX_GROUP_EMOJI }, (_, index) =>
        line.bind(groupId, `e${String(index)}`, `E${String(index)}`, `e${String(index)}`, 'a'.repeat(22)),
      ),
    );
    expect((await create(groupId, store, 'last', 'Last', 1)).outcome).toBe('too_many_emoji');
    await deleteEmoji(db, groupId, id('e0'), null);
    expect((await create(groupId, store, 'last', 'Last', 1)).outcome).toBe('created');
  });

  it('answers a replay when the same id was created in between, dropping its bytes only when they are not the line’s', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    store.afterPut = async () => {
      await create(groupId, new MemoryStore(), 'same', 'Same', 1);
    };
    expect(await create(groupId, store, 'same', 'Same', 1)).toStrictEqual({ outcome: 'replayed', dropped: [] });
    store.afterPut = async () => {
      await create(groupId, new MemoryStore(), 'other', 'Other', 2);
    };
    expect(await create(groupId, store, 'other', 'Other', 3)).toStrictEqual({ outcome: 'replayed', dropped: [await versionOf(image(3))] });
  });

  it('goes on when KV refuses to write bytes already stored under the key', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    store.bytes.set(keyOf(groupId, 'a', await versionOf(image(1))), image(1));
    store.putError = new Error('KV PUT failed: 429 Too Many Requests');
    expect((await create(groupId, store, 'a', 'A', 1)).outcome).toBe('created');
  });

  it('answers photos_unavailable and writes no line when KV refuses the write, and the read after it', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    store.putError = new Error('KV PUT failed: 429 Too Many Requests');
    store.getError = new Error('KV GET failed');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await create(groupId, store, 'a', 'A', 1)).toStrictEqual({ outcome: 'photos_unavailable', dropped: [] });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"emoji":"not_stored"'));
    log.mockRestore();
    expect(await lineOf(groupId, 'a')).toBeNull();
  });
});

describe('replaceImage', () => {
  it('writes the bytes, then the line, drops the image before, and answers a replay of the same image', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await create(groupId, store, 'a', 'A', 1);
    expect(await replaceImage(db, store, groupId, id('a'), image(2))).toStrictEqual({ outcome: 'replaced', dropped: [await versionOf(image(1))] });
    expect((await lineOf(groupId, 'a'))?.image).toBe(await versionOf(image(2)));
    expect(await replaceImage(db, store, groupId, id('a'), image(2))).toStrictEqual({ outcome: 'replayed', dropped: [] });
    expect(store.puts).toBe(2);
  });

  it('writes back the bytes the line points to when they were lost, or could not be read', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await create(groupId, store, 'a', 'A', 1);
    store.bytes.clear();
    expect(await replaceImage(db, store, groupId, id('a'), image(1))).toStrictEqual({ outcome: 'replaced', dropped: [] });
    expect(store.bytes.size).toBe(1);
    store.getError = new Error('KV GET failed');
    expect(await replaceImage(db, store, groupId, id('a'), image(1))).toStrictEqual({ outcome: 'replaced', dropped: [] });
  });

  it('answers emoji_not_found for an emoji unknown or deleted, and photos_unavailable when KV refuses the write', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    expect(await replaceImage(db, store, groupId, id('a'), image(1))).toStrictEqual({ outcome: 'emoji_not_found', dropped: [] });
    await create(groupId, store, 'a', 'A', 1);
    await create(groupId, store, 'b', 'B', 1);
    await deleteEmoji(db, groupId, id('b'), null);
    expect(await replaceImage(db, store, groupId, id('b'), image(2))).toStrictEqual({ outcome: 'emoji_not_found', dropped: [] });
    store.putError = new Error('KV PUT failed');
    store.getError = new Error('KV GET failed');
    vi.spyOn(console, 'log').mockImplementationOnce(() => undefined);
    expect(await replaceImage(db, store, groupId, id('a'), image(2))).toStrictEqual({ outcome: 'photos_unavailable', dropped: [] });
  });

  it('reads again when the image changed in between, then writes over it or answers a replay of the same image', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await create(groupId, store, 'a', 'A', 1);
    store.afterPut = async () => {
      await replaceImage(db, new MemoryStore(), groupId, id('a'), image(2));
    };
    expect(await replaceImage(db, store, groupId, id('a'), image(3))).toStrictEqual({ outcome: 'replaced', dropped: [await versionOf(image(2))] });
    store.afterPut = async () => {
      await replaceImage(db, new MemoryStore(), groupId, id('a'), image(4));
    };
    expect(await replaceImage(db, store, groupId, id('a'), image(4))).toStrictEqual({ outcome: 'replayed', dropped: [] });
  });

  it('drops the bytes it wrote when the emoji was deleted in between', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await create(groupId, store, 'a', 'A', 1);
    store.afterPut = async () => {
      await deleteEmoji(db, groupId, id('a'), null);
    };
    expect(await replaceImage(db, store, groupId, id('a'), image(2))).toStrictEqual({
      outcome: 'emoji_not_found',
      dropped: [await versionOf(image(2))],
    });
  });
});

describe('updateEmoji', () => {
  it('changes the name, the keywords or both, leaving the rest as it is', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    expect(await updateEmoji(db, groupId, id('a'), { keywords: ['k'] })).toBe('updated');
    expect(await lineOf(groupId, 'a')).toMatchObject({ name: 'A', keywords: '["k"]' });
    expect(await updateEmoji(db, groupId, id('a'), { name: 'B' })).toBe('updated');
    expect(await lineOf(groupId, 'a')).toMatchObject({ name: 'B', keywords: '["k"]' });
    expect(await updateEmoji(db, groupId, id('a'), { name: 'C', keywords: [] })).toBe('updated');
    expect(await lineOf(groupId, 'a')).toMatchObject({ name: 'C', keywords: '[]' });
  });

  it('refuses a name another emoji alive has, accents and case aside, and accepts its own', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'Crêpe', 1);
    await create(groupId, new MemoryStore(), 'b', 'B', 1);
    expect(await updateEmoji(db, groupId, id('b'), { name: 'CREPE' })).toBe('emoji_name_taken');
    expect(await updateEmoji(db, groupId, id('a'), { name: 'crepe' })).toBe('updated');
  });

  it('answers emoji_not_found for an emoji unknown or deleted', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    await deleteEmoji(db, groupId, id('a'), null);
    expect(await updateEmoji(db, groupId, id('a'), { name: 'B' })).toBe('emoji_not_found');
    expect(await updateEmoji(db, groupId, id('x'), { name: 'B' })).toBe('emoji_not_found');
  });
});

describe('deleteEmoji', () => {
  it('keeps the line naming the replacement, drops the image, and answers a replay', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    expect(await deleteEmoji(db, groupId, id('a'), emojiSchema.parse('🧀'))).toStrictEqual({
      outcome: 'deleted',
      dropped: [await versionOf(image(1))],
    });
    expect(await lineOf(groupId, 'a')).toMatchObject({ image: null, deleted: 1, replacement: '"🧀"' });
    expect(await deleteEmoji(db, groupId, id('a'), null)).toStrictEqual({ outcome: 'replayed', dropped: [] });
  });

  it('moves to the new replacement the emoji deleted before that named the one deleted, and to none for none', async () => {
    const groupId = await newGroup();
    for (const name of ['a', 'b', 'c', 'd']) {
      await create(groupId, new MemoryStore(), name, name.toUpperCase(), 1);
    }
    await deleteEmoji(db, groupId, id('a'), { group: id('b') });
    await deleteEmoji(db, groupId, id('b'), { group: id('c') });
    expect((await lineOf(groupId, 'a'))?.replacement).toBe('{"group":"c"}');
    await deleteEmoji(db, groupId, id('d'), { group: id('c') });
    await deleteEmoji(db, groupId, id('c'), null);
    expect(await readGroupEmoji(db, groupId)).toStrictEqual(
      ['a', 'b', 'c', 'd'].map((name) => ({ id: name, name: name.toUpperCase(), keywords: [], deleted: true })),
    );
  });

  it.each<[string, Emoji]>([
    ['itself', { group: id('a') }],
    ['an emoji unknown', { group: id('x') }],
    ['an emoji deleted', { group: id('b') }],
  ])('refuses %s as a replacement, and leaves the emoji as it is', async (_, replacement) => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    await create(groupId, new MemoryStore(), 'b', 'B', 1);
    await deleteEmoji(db, groupId, id('b'), null);
    expect(await deleteEmoji(db, groupId, id('a'), replacement)).toStrictEqual({ outcome: 'replacement_unavailable', dropped: [] });
    expect((await lineOf(groupId, 'a'))?.deleted).toBe(0);
  });

  it('answers emoji_not_found for an emoji unknown', async () => {
    expect(await deleteEmoji(db, await newGroup(), id('a'), null)).toStrictEqual({ outcome: 'emoji_not_found', dropped: [] });
  });

  it('reads again when the image changed in between, and drops the one it took off the line', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    await create(groupId, new MemoryStore(), 'b', 'B', 1);
    const changed = racing(() => replaceImage(db, new MemoryStore(), groupId, id('a'), image(2)));
    expect(await deleteEmoji(changed, groupId, id('a'), { group: id('b') })).toStrictEqual({
      outcome: 'deleted',
      dropped: [await versionOf(image(2))],
    });
    const again = racing(() => replaceImage(db, new MemoryStore(), groupId, id('b'), image(3)));
    expect(await deleteEmoji(again, groupId, id('b'), null)).toStrictEqual({ outcome: 'deleted', dropped: [await versionOf(image(3))] });
  });

  it('refuses a replacement deleted in between, which the batch checks', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    await create(groupId, new MemoryStore(), 'b', 'B', 1);
    const deleted = racing(() => deleteEmoji(db, groupId, id('b'), null));
    expect(await deleteEmoji(deleted, groupId, id('a'), { group: id('b') })).toStrictEqual({ outcome: 'replacement_unavailable', dropped: [] });
    expect((await lineOf(groupId, 'a'))?.deleted).toBe(0);
  });
});

describe('readGroupEmoji', () => {
  it('reads the emoji alive with their image and the deleted ones with their replacement, in the order of their ids', async () => {
    const groupId = await newGroup();
    await createEmoji(db, new MemoryStore(), groupId, { id: id('b'), name: 'B', keywords: ['k'] }, image(1));
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    await deleteEmoji(db, groupId, id('a'), { group: id('b') });
    expect(await readGroupEmoji(db, groupId)).toStrictEqual([
      { id: 'a', name: 'A', keywords: [], deleted: true, replacement: { group: 'b' } },
      { id: 'b', name: 'B', keywords: ['k'], image: await versionOf(image(1)) },
    ]);
    expect(await readGroupEmoji(db, await newGroup())).toStrictEqual([]);
  });
});

describe('readImage and dropImages', () => {
  it('drops the bytes of a version no longer pointed to, keeps the one pointed to, and only logs a delete that fails', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await create(groupId, store, 'a', 'A', 1);
    await replaceImage(db, store, groupId, id('a'), image(2));
    const [first, second] = [await versionOf(image(1)), await versionOf(image(2))];
    await dropImages(db, store, groupId, id('a'), [first, second]);
    expect(await readImage(store, groupId, id('a'), first)).toBeNull();
    expect(await readImage(store, groupId, id('a'), second)).not.toBeNull();
    store.deleteError = new Error('KV DELETE failed');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await dropImages(db, store, groupId, id('a'), [first]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"emoji":"not_dropped"'));
    log.mockRestore();
  });
});
