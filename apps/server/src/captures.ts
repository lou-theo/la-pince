import { type CaptureVersion, type GroupId, type OperationId, splitStoredCapture } from '@la-pince/core';

import { log } from './notifications.ts';
import type { PhotoStore } from './photos.ts';

// Captures of a receipt, in the KV of the photos: a value (`encodeStoredCapture`) under a key that never changes, which the revisions of the
// expense name by its version. Never deleted, the history of an operation being kept for ever: a restored expense brings its captures back. The
// group in the key lets a later move to another store copy a group by listing its prefix; the operation, a later purge expense by expense.
const keyOf = (groupId: GroupId, operationId: OperationId, version: CaptureVersion) => `capture/${groupId}/${operationId}/${version}`;

/**
 * Stores a capture the server has checked, whose version names its bytes. Bytes already stored under that version are a replay: nothing is
 * written, which saves the daily quota of writes and keeps clear of KV's limit of one write per second on a key. A write KV refuses on a key that
 * holds the value by then (the same capture sent twice at once) passes too; otherwise the quota is spent, or KV is down.
 */
export async function storeCapture(
  store: PhotoStore,
  groupId: GroupId,
  operationId: OperationId,
  version: CaptureVersion,
  value: Uint8Array,
): Promise<'stored' | 'replayed' | 'photos_unavailable'> {
  const key = keyOf(groupId, operationId, version);
  // A read KV refuses counts as bytes missing: the write that follows says whether KV works.
  const stored = async (): Promise<boolean> => (await store.get(key, 'arrayBuffer').catch(() => null)) !== null;
  if (await stored()) {
    return 'replayed';
  }
  try {
    await store.put(key, value);
    return 'stored';
  } catch (error) {
    if (await stored()) {
      return 'replayed';
    }
    log({ capture: 'not_stored', group: groupId, error: String(error) });
    return 'photos_unavailable';
  }
}

/** The JPEG and the reading's JSON of a stored capture, or `null` when none is stored under that version for that operation. */
export async function readCapture(
  store: PhotoStore,
  groupId: GroupId,
  operationId: OperationId,
  version: CaptureVersion,
): Promise<{ readonly reading: Uint8Array<ArrayBuffer>; readonly jpeg: Uint8Array<ArrayBuffer> } | null> {
  const value = await store.get(keyOf(groupId, operationId, version), 'arrayBuffer');
  // A value is only written once checked: one that does not split comes from outside the server, and is served as missing.
  return value === null ? null : (splitStoredCapture(new Uint8Array(value)) ?? null);
}
// essai
