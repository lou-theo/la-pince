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

/** The database, with each of `before` run before one batch, in order: another request that writes between the read and the batch. */
const racing = (...before: (() => Promise<unknown>)[]): D1Database => {
  const pending = [...before];
  return {
    prepare: (query: string) => db.prepare(query),
    batch: async (statements: D1PreparedStatement[]) => {
      await pending.shift()?.();
      return db.batch(statements);
    },
  } as Partial<D1Database> as D1Database;
};

const id = (value: string): GroupEmojiId => groupEmojiIdSchema.parse(value);
const image = (seed: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, seed]);
const keyOf = (groupId: GroupId, emojiId: string, version: string) => `emoji/${groupId}/${emojiId}/${version}`;
const create = (groupId: GroupId, store: MemoryStore, emojiId: string, name: string, seed: number) =>
  createEmoji(db, store, groupId, { id: id(emojiId), name, keywords: [] }, image(seed));
const lineOf = (groupId: GroupId, emojiId: string) =>
  db.prepare('SELECT name, keywords, image, deleted, replacement FROM group_emoji WHERE group_id = ? AND id = ?').bind(groupId, emojiId).first();
/** The version of the image the line of the emoji points to. */
const imageOf = async (groupId: GroupId, emojiId: string) => emojiImageVersionSchema.parse((await lineOf(groupId, emojiId))?.image);
/** The versions of the keys written under that emoji, read from the keys. */
const versionsIn = (store: MemoryStore, groupId: GroupId, emojiId: string) =>
  [...store.bytes.keys()].flatMap((key) =>
    key.startsWith(`emoji/${groupId}/${emojiId}/`) ? [emojiImageVersionSchema.parse(key.split('/')[3])] : [],
  );

describe('createEmoji', () => {
  it('writes the bytes, then the line, gives the version it wrote, and answers a replay of the same id without writing them again', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    const created = await createEmoji(db, store, groupId, { id: id('raclette'), name: 'Raclette', keywords: ['fromage'] }, image(1));
    const version = await imageOf(groupId, 'raclette');
    expect(created).toStrictEqual({ outcome: 'created', dropped: [], written: version });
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

  it('refuses a name an emoji alive has, accents and case aside, dropping its bytes, and gives it back once that one is deleted', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await create(groupId, store, 'a', 'Tête', 1);
    expect(await create(groupId, store, 'b', 'tete', 2)).toStrictEqual({ outcome: 'emoji_name_taken', dropped: versionsIn(store, groupId, 'b') });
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
    expect(await create(groupId, store, 'last', 'Last', 1)).toStrictEqual({ outcome: 'too_many_emoji', dropped: versionsIn(store, groupId, 'last') });
    await deleteEmoji(db, groupId, id('e0'), null);
    expect((await create(groupId, store, 'last', 'Last', 1)).outcome).toBe('created');
  });

  it('answers a replay when the same id was created in between, dropping its own bytes, which no line points to', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    store.afterPut = async () => {
      await create(groupId, new MemoryStore(), 'same', 'Same', 1);
    };
    const changed = await create(groupId, store, 'same', 'Same', 1);
    expect(changed).toStrictEqual({ outcome: 'replayed', dropped: versionsIn(store, groupId, 'same') });
    expect(changed.dropped).not.toContain(await imageOf(groupId, 'same'));
  });

  it('answers photos_unavailable and writes no line when KV refuses the write', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    store.putError = new Error('KV PUT failed: 429 Too Many Requests');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await create(groupId, store, 'a', 'A', 1)).toStrictEqual({ outcome: 'photos_unavailable', dropped: [] });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"emoji":"not_stored"'));
    log.mockRestore();
    expect(await lineOf(groupId, 'a')).toBeNull();
  });
});

describe('replaceImage', () => {
  it('writes the bytes under a new version, then the line, and drops the image before, even when the same image is sent again', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await create(groupId, store, 'a', 'A', 1);
    const first = await imageOf(groupId, 'a');
    const replaced = await replaceImage(db, store, groupId, id('a'), image(2));
    const second = await imageOf(groupId, 'a');
    expect(replaced).toStrictEqual({ outcome: 'replaced', dropped: [first], written: second });
    expect(store.bytes.get(keyOf(groupId, 'a', second))).toStrictEqual(image(2));
    const again = await replaceImage(db, store, groupId, id('a'), image(2));
    expect(again).toStrictEqual({ outcome: 'replaced', dropped: [second], written: await imageOf(groupId, 'a') });
    expect(again.written).not.toBe(second);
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
    vi.spyOn(console, 'log').mockImplementationOnce(() => undefined);
    expect(await replaceImage(db, store, groupId, id('a'), image(2))).toStrictEqual({ outcome: 'photos_unavailable', dropped: [] });
  });

  it('reads again when the image changed in between, then writes over it', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    const store = new MemoryStore();
    let between: string | undefined;
    store.afterPut = async () => {
      await replaceImage(db, new MemoryStore(), groupId, id('a'), image(2));
      between = await imageOf(groupId, 'a');
    };
    const replaced = await replaceImage(db, store, groupId, id('a'), image(3));
    expect(replaced).toStrictEqual({ outcome: 'replaced', dropped: [between], written: versionsIn(store, groupId, 'a')[0] });
    expect(await imageOf(groupId, 'a')).toBe(replaced.written);
    expect(store.bytes.get(keyOf(groupId, 'a', await imageOf(groupId, 'a')))).toStrictEqual(image(3));
  });

  it('drops the bytes it wrote when the emoji was deleted in between', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    const store = new MemoryStore();
    store.afterPut = async () => {
      await deleteEmoji(db, groupId, id('a'), null);
    };
    expect(await replaceImage(db, store, groupId, id('a'), image(2))).toStrictEqual({
      outcome: 'emoji_not_found',
      dropped: versionsIn(store, groupId, 'a'),
    });
    expect(store.bytes.size).toBe(1);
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
  it('keeps the line naming the replacement, drops the image, and answers a replay whatever replacement it asks', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    const version = await imageOf(groupId, 'a');
    expect(await deleteEmoji(db, groupId, id('a'), emojiSchema.parse('🧀'))).toStrictEqual({ outcome: 'deleted', dropped: [version] });
    expect(await lineOf(groupId, 'a')).toMatchObject({ image: null, deleted: 1, replacement: '"🧀"' });
    expect(await deleteEmoji(db, groupId, id('a'), null)).toStrictEqual({ outcome: 'replayed', dropped: [] });
    expect((await lineOf(groupId, 'a'))?.replacement).toBe('"🧀"');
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

  it('reads again when the image changed in between, drops the image it took off, and moves what named it only once deleted', async () => {
    const groupId = await newGroup();
    for (const name of ['a', 'b', 'z']) {
      await create(groupId, new MemoryStore(), name, name.toUpperCase(), 1);
    }
    await deleteEmoji(db, groupId, id('z'), { group: id('a') });
    let between: string | undefined;
    let namedAfterRefusal: unknown;
    const changed = racing(
      async () => {
        await replaceImage(db, new MemoryStore(), groupId, id('a'), image(2));
        between = await imageOf(groupId, 'a');
      },
      async () => {
        namedAfterRefusal = (await lineOf(groupId, 'z'))?.replacement;
      },
    );
    expect(await deleteEmoji(changed, groupId, id('a'), { group: id('b') })).toStrictEqual({ outcome: 'deleted', dropped: [between] });
    expect(namedAfterRefusal).toBe('{"group":"a"}');
    expect((await lineOf(groupId, 'z'))?.replacement).toBe('{"group":"b"}');
    let replaced: string | undefined;
    const again = racing(async () => {
      await replaceImage(db, new MemoryStore(), groupId, id('b'), image(3));
      replaced = await imageOf(groupId, 'b');
    });
    expect(await deleteEmoji(again, groupId, id('b'), null)).toStrictEqual({ outcome: 'deleted', dropped: [replaced] });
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
      { id: 'b', name: 'B', keywords: ['k'], image: await imageOf(groupId, 'b') },
    ]);
    expect(await readGroupEmoji(db, await newGroup())).toStrictEqual([]);
  });

  it('leaves out and logs a line it cannot read, written by a newer version', async () => {
    const groupId = await newGroup();
    await create(groupId, new MemoryStore(), 'a', 'A', 1);
    await db
      .prepare("INSERT INTO group_emoji (group_id, id, name, name_key, keywords) VALUES (?, 'pending', 'Pending', 'pending', '[]')")
      .bind(groupId)
      .run();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect((await readGroupEmoji(db, groupId)).map((emoji) => emoji.id)).toStrictEqual(['a']);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"emoji":"unreadable"'));
    log.mockRestore();
  });
});

describe('readImage and dropImages', () => {
  it('reads the bytes of a version, drops them, and only logs a delete that fails', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await create(groupId, store, 'a', 'A', 1);
    const version = await imageOf(groupId, 'a');
    expect(await readImage(store, groupId, id('a'), version)).toStrictEqual(image(1).buffer);
    await dropImages(store, groupId, id('a'), [version]);
    expect(await readImage(store, groupId, id('a'), version)).toBeNull();
    store.deleteError = new Error('KV DELETE failed');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await dropImages(store, groupId, id('a'), [version]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"emoji":"not_dropped"'));
    log.mockRestore();
  });
});
