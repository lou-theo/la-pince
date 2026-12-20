import { type GroupId, groupIdSchema, type PreviewVersion } from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';
import type { PhotoStore } from './photos.ts';
import { dropPreview, readPreview, readPreviewImage, setPreview } from './previews.ts';

// The statements run against the local D1 of workerd, called from the tests with a store in memory; `api-preview.test.ts` plays the routes.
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
  const id = groupIdSchema.parse(`preview-store${String(groups)}`);
  await db.prepare('INSERT INTO groups (id, token_hash, title) VALUES (?, ?, ?)').bind(id, `hash-${id}`, 'Trip').run();
  return id;
};

class MemoryStore implements PhotoStore {
  readonly bytes = new Map<string, Uint8Array>();
  putError: Error | undefined;
  deleteError: Error | undefined;

  put(key: string, value: Uint8Array): Promise<void> {
    if (this.putError !== undefined) {
      return Promise.reject(this.putError);
    }
    this.bytes.set(key, value);
    return Promise.resolve();
  }

  get(key: string): Promise<ArrayBuffer | null> {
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

const source = { drawing: 1, source: 's'.repeat(22) };
const stored = async (groupId: GroupId) =>
  readPreview((await db.prepare('SELECT preview FROM groups WHERE id = ?').bind(groupId).first<{ preview: string | null }>())?.preview ?? null);
const versionOf = async (groupId: GroupId): Promise<PreviewVersion> => {
  const preview = await stored(groupId);
  if (preview === undefined) {
    throw new Error('no picture');
  }
  return preview.version;
};

describe('readPreview', () => {
  it('reads none from an empty column, or from one this version cannot read', () => {
    expect(readPreview(null)).toBeUndefined();
    expect(readPreview('not json')).toBeUndefined();
    expect(readPreview(JSON.stringify({ ...source, version: 'short' }))).toBeUndefined();
  });
});

describe('setPreview', () => {
  it('stores the bytes under a new version, points the group to them, and gives the version replaced', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    const first = await setPreview(db, store, groupId, new Uint8Array([1]), source);
    expect(first).toStrictEqual({ outcome: 'set' });
    const version = await versionOf(groupId);
    expect(await stored(groupId)).toStrictEqual({ ...source, version });
    expect(await readPreviewImage(store, version)).toStrictEqual(new Uint8Array([1]).buffer);

    // The same picture sent again is another version: a key is never pointed to again.
    const second = await setPreview(db, store, groupId, new Uint8Array([1]), { ...source, drawing: 2 });
    expect(second).toStrictEqual({ outcome: 'set', replaced: version });
    expect(await versionOf(groupId)).not.toBe(version);
    expect((await stored(groupId))?.drawing).toBe(2);
  });

  it('writes nothing for a picture drawn from what the group already shows', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await setPreview(db, store, groupId, new Uint8Array([1]), source);
    const version = await versionOf(groupId);
    expect(await setPreview(db, store, groupId, new Uint8Array([2]), source)).toStrictEqual({ outcome: 'unchanged' });
    expect(await versionOf(groupId)).toBe(version);
    expect(store.bytes.size).toBe(1);
  });

  it('leaves the group as it was when KV refuses the bytes', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    store.putError = new Error('quota');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await setPreview(db, store, groupId, new Uint8Array([1]), source)).toStrictEqual({ outcome: 'photos_unavailable' });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(await stored(groupId)).toBeUndefined();
  });
});

describe('dropPreview', () => {
  it('deletes the bytes, and only logs a deletion KV refuses', async () => {
    const groupId = await newGroup();
    const store = new MemoryStore();
    await setPreview(db, store, groupId, new Uint8Array([1]), source);
    const version = await versionOf(groupId);
    store.deleteError = new Error('outage');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await dropPreview(store, groupId, version);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(store.bytes.size).toBe(1);
    store.deleteError = undefined;
    await dropPreview(store, groupId, version);
    expect(store.bytes.size).toBe(0);
  });
});
