import { captureVersionSchema, groupIdSchema, operationIdSchema } from '@la-pince/core';
import { describe, expect, it, vi } from 'vitest';

import { readCapture, storeCapture } from './captures.ts';
import type { PhotoStore } from './photos.ts';

// A KV that fails on demand, which the local KV of workerd never does: `api-captures.test.ts` plays the routes on the local KV.
class MemoryStore implements PhotoStore {
  readonly values = new Map<string, Uint8Array>();
  puts = 0;
  /** Stored by another request just before this one's write is refused, as the same capture sent twice at once. */
  storedByOther = false;
  putError: Error | undefined;
  getError: Error | undefined;

  put(key: string, value: Uint8Array): Promise<void> {
    this.puts += 1;
    if (this.putError !== undefined) {
      if (this.storedByOther) {
        this.values.set(key, value);
      }
      return Promise.reject(this.putError);
    }
    this.values.set(key, value);
    return Promise.resolve();
  }

  get(key: string): Promise<ArrayBuffer | null> {
    if (this.getError !== undefined) {
      return Promise.reject(this.getError);
    }
    const value = this.values.get(key);
    return Promise.resolve(value === undefined ? null : new Uint8Array(value).buffer);
  }

  delete(): Promise<void> {
    return Promise.reject(new Error('a capture is never deleted'));
  }
}

const group = groupIdSchema.parse('group1');
const operation = operationIdSchema.parse('op1');
const version = captureVersionSchema.parse('c'.repeat(22));
const key = `capture/group1/op1/${'c'.repeat(22)}`;
// A value split as the server stores it: a reading of 2 bytes, then 3 bytes of image; `storeCapture` stores what the route checked, as is.
const value = new Uint8Array([0, 0, 0, 2, 0x7b, 0x7d, 0xff, 0xd8, 0xd9]);

describe('storeCapture', () => {
  it('writes the value under the group, the operation and the version', async () => {
    const store = new MemoryStore();
    expect(await storeCapture(store, group, operation, version, value)).toBe('stored');
    expect([...store.values.keys()]).toStrictEqual([key]);
    expect(store.values.get(key)).toStrictEqual(value);
  });

  it('writes nothing when the value is already stored', async () => {
    const store = new MemoryStore();
    await storeCapture(store, group, operation, version, value);
    expect(await storeCapture(store, group, operation, version, value)).toBe('replayed');
    expect(store.puts).toBe(1);
  });

  it('passes a refused write when the same value is stored meanwhile', async () => {
    const store = new MemoryStore();
    store.putError = new Error('KV PUT failed: 429 Too Many Requests');
    store.storedByOther = true;
    expect(await storeCapture(store, group, operation, version, value)).toBe('replayed');
  });

  it('answers photos_unavailable and logs when KV refuses to write, the daily quota spent', async () => {
    const store = new MemoryStore();
    store.putError = new Error('KV PUT failed: 429 Too Many Requests');
    const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await storeCapture(store, group, operation, version, value)).toBe('photos_unavailable');
    expect(store.values.size).toBe(0);
    expect(logs).toHaveBeenCalledWith(expect.stringContaining('not_stored'));
    logs.mockRestore();
  });

  it('writes when KV refuses to read, the write telling whether KV works', async () => {
    const store = new MemoryStore();
    store.getError = new Error('KV GET failed');
    expect(await storeCapture(store, group, operation, version, value)).toBe('stored');
    expect(store.puts).toBe(1);
  });
});

describe('readCapture', () => {
  it('gives the reading and the image of a stored capture', async () => {
    const store = new MemoryStore();
    await storeCapture(store, group, operation, version, value);
    expect(await readCapture(store, group, operation, version)).toStrictEqual({
      reading: new Uint8Array([0x7b, 0x7d]),
      jpeg: new Uint8Array([0xff, 0xd8, 0xd9]),
    });
  });

  it('gives nothing for a version stored under another operation, or not stored', async () => {
    const store = new MemoryStore();
    await storeCapture(store, group, operation, version, value);
    expect(await readCapture(store, group, operationIdSchema.parse('op2'), version)).toBeNull();
    expect(await readCapture(store, groupIdSchema.parse('group2'), operation, version)).toBeNull();
  });

  it('gives nothing for a value that does not split, never written by the server', async () => {
    const store = new MemoryStore();
    store.values.set(key, new Uint8Array([0, 0, 1, 0, 0x7b]));
    expect(await readCapture(store, group, operation, version)).toBeNull();
  });
});
