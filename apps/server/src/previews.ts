import { type GroupId, type GroupPreview, groupPreviewSchema, type PreviewSource, type PreviewVersion, previewVersionSchema } from '@la-pince/core';

import { log } from './notifications.ts';
import type { PhotoStore } from './photos.ts';
import { toBase64Url } from './vapid.ts';

// The picture of a group's link preview, drawn by a phone, a Worker spending more CPU drawing it than the free plan grants: bytes in the KV of the
// photos, the version and what it was drawn from in the group's line. The key names the version alone, as the picture's public address does: the group's
// id may be its Tricount identifier.

const keyOf = (version: PreviewVersion) => `preview/${version}`;

/**
 * The picture of the group as its line holds it, `undefined` for none. One this version cannot read (written by a newer one, then reverted) counts as
 * none: a phone draws it again.
 */
export function readPreview(column: string | null): GroupPreview | undefined {
  if (column === null) {
    return undefined;
  }
  try {
    return groupPreviewSchema.parse(JSON.parse(column));
  } catch {
    return undefined;
  }
}

/**
 * Makes `bytes` the group's picture, unless it is drawn from what the group's already is (members opening the group at once after a rename): each
 * write counts against KV's daily quota. A version drawn at random for each picture, as an emoji's image: a key is never pointed to again once replaced,
 * so that the deletion of the one replaced, after the answer, never deletes bytes a later picture points to. The bytes are stored before the line
 * points to them, and the line read and written in one batch, which D1 runs as a transaction: two pictures sent at once each delete the one they
 * replaced, never the one that stays. Gives the version replaced, whose bytes the caller deletes with `dropPreview`.
 */
export async function setPreview(
  db: D1Database,
  store: PhotoStore,
  groupId: GroupId,
  bytes: Uint8Array,
  source: PreviewSource,
): Promise<{ readonly outcome: 'set'; readonly replaced?: PreviewVersion } | { readonly outcome: 'unchanged' | 'photos_unavailable' }> {
  const line = await db.prepare('SELECT preview FROM groups WHERE id = ?').bind(groupId).first<{ preview: string | null }>();
  const current = readPreview(line?.preview ?? null);
  if (current?.drawing === source.drawing && current.source === source.source) {
    return { outcome: 'unchanged' };
  }
  const version = previewVersionSchema.parse(toBase64Url(crypto.getRandomValues(new Uint8Array(16))));
  try {
    await store.put(keyOf(version), bytes);
  } catch (error) {
    // The daily quota of writes of the free plan, or an outage.
    log({ preview: 'not_stored', group: groupId, error: String(error) });
    return { outcome: 'photos_unavailable' };
  }
  const preview: GroupPreview = { ...source, version };
  const [before] = await db.batch<{ preview: string | null }>([
    db.prepare('SELECT preview FROM groups WHERE id = ?').bind(groupId),
    db.prepare('UPDATE groups SET preview = ? WHERE id = ?').bind(JSON.stringify(preview), groupId),
  ]);
  const replaced = readPreview(before?.results[0]?.preview ?? null)?.version;
  return replaced === undefined ? { outcome: 'set' } : { outcome: 'set', replaced };
}

/** The bytes of a picture, or `null` when none is stored under that version. */
export async function readPreviewImage(store: PhotoStore, version: PreviewVersion): Promise<ArrayBuffer | null> {
  return store.get(keyOf(version), 'arrayBuffer');
}

/** Deletes the bytes of a picture replaced, after the answer. A failure only leaves bytes nobody reads, and is logged. */
export async function dropPreview(store: PhotoStore, groupId: GroupId, version: PreviewVersion): Promise<void> {
  await store.delete(keyOf(version)).catch((error: unknown) => {
    log({ preview: 'not_dropped', group: groupId, error: String(error) });
  });
}
