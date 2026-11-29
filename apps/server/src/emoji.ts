import {
  type Emoji,
  type EmojiImageVersion,
  emojiImageVersionSchema,
  type GroupEmoji,
  type GroupEmojiId,
  groupEmojiSchema,
  type GroupEmojiUpdate,
  type GroupId,
  MAX_GROUP_EMOJI,
  memberNameKey,
  type NewGroupEmoji,
} from '@la-pince/core';

import { log } from './notifications.ts';
import type { PhotoStore } from './photos.ts';
import { toBase64Url } from './vapid.ts';

// The group in the key lets a later move to another store copy a group by listing its prefix, as for the photos.
const keyOf = (groupId: GroupId, emojiId: GroupEmojiId, version: EmojiImageVersion) => `emoji/${groupId}/${emojiId}/${version}`;

/** The version of an image: the first 16 bytes of the SHA-256 of its bytes, in base64url. */
async function imageVersion(bytes: Uint8Array): Promise<EmojiImageVersion> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return emojiImageVersionSchema.parse(toBase64Url(new Uint8Array(digest, 0, 16)));
}

interface Row {
  id: string;
  name: string;
  keywords: string;
  image: string | null;
  deleted: number;
  replacement: string | null;
}

/** The emoji of the group, alive and deleted, in the order of their ids, read back through the schema of the contract. */
export async function readGroupEmoji(db: D1Database, groupId: GroupId): Promise<GroupEmoji[]> {
  const { results } = await db
    .prepare('SELECT id, name, keywords, image, deleted, replacement FROM group_emoji WHERE group_id = ? ORDER BY id')
    .bind(groupId)
    .all<Row>();
  return results.map((row) =>
    groupEmojiSchema.parse({
      id: row.id,
      name: row.name,
      keywords: JSON.parse(row.keywords) as unknown,
      ...(row.deleted === 1 ? { deleted: true } : { image: row.image }),
      ...(row.replacement === null ? {} : { replacement: JSON.parse(row.replacement) as unknown }),
    }),
  );
}

async function readOne(db: D1Database, groupId: GroupId, emojiId: GroupEmojiId): Promise<Row | null> {
  return db
    .prepare('SELECT id, name, keywords, image, deleted, replacement FROM group_emoji WHERE group_id = ? AND id = ?')
    .bind(groupId, emojiId)
    .first<Row>();
}

/** Outcome of a change, with the image versions no longer pointed to, whose bytes `dropImages` deletes once the answer is sent. */
export interface EmojiChanged<Outcome> {
  readonly outcome: Outcome;
  readonly dropped: readonly EmojiImageVersion[];
}

/**
 * Writes the bytes, unless they are already there: a key names its content, so bytes already stored are these bytes (the same image sent twice at
 * once, whose second write KV refuses within the second). False when KV refuses to write (daily quota of the free plan, or an outage).
 */
async function store(kv: PhotoStore, groupId: GroupId, key: string, bytes: Uint8Array): Promise<boolean> {
  const stored = async () => (await kv.get(key, 'arrayBuffer').catch(() => null)) !== null;
  try {
    await kv.put(key, bytes);
    return true;
  } catch (error) {
    if (await stored()) {
      return true;
    }
    log({ emoji: 'not_stored', group: groupId, error: String(error) });
    return false;
  }
}

/**
 * Imports an emoji, its bytes stored before the line that points to them. An id already in the group is a replay, answered without a change,
 * whatever its content: a phone sends the same import again after a lost answer. The name is unique among the emoji alive and their number capped,
 * both checked by the insert itself, so that two imports at the same time never both pass.
 */
export async function createEmoji(
  db: D1Database,
  kv: PhotoStore,
  groupId: GroupId,
  emoji: NewGroupEmoji,
  bytes: Uint8Array,
): Promise<EmojiChanged<'created' | 'replayed' | 'emoji_name_taken' | 'too_many_emoji' | 'photos_unavailable'>> {
  if ((await readOne(db, groupId, emoji.id)) !== null) {
    return { outcome: 'replayed', dropped: [] };
  }
  const version = await imageVersion(bytes);
  if (!(await store(kv, groupId, keyOf(groupId, emoji.id, version), bytes))) {
    return { outcome: 'photos_unavailable', dropped: [] };
  }
  // `OR IGNORE`: a line under the same id, or an emoji alive under the same name (partial unique index), leaves the table as it is.
  const inserted = await db
    .prepare(
      `INSERT OR IGNORE INTO group_emoji (group_id, id, name, name_key, keywords, image)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6
       WHERE (SELECT count(*) FROM group_emoji WHERE group_id = ?1 AND deleted = 0) < ?7`,
    )
    .bind(groupId, emoji.id, emoji.name, memberNameKey(emoji.name), JSON.stringify(emoji.keywords), version, MAX_GROUP_EMOJI)
    .run();
  if (inserted.meta.changes === 1) {
    return { outcome: 'created', dropped: [] };
  }
  // Another request created this id meanwhile: its line points to these bytes if they are the same, kept; otherwise to others, these ones dropped.
  const existing = await readOne(db, groupId, emoji.id);
  const unused = existing?.image === version ? [] : [version];
  if (existing !== null) {
    return { outcome: 'replayed', dropped: unused };
  }
  const full = await db
    .prepare('SELECT count(*) >= ?2 AS full FROM group_emoji WHERE group_id = ?1 AND deleted = 0')
    .bind(groupId, MAX_GROUP_EMOJI)
    .first<number>('full');
  return { outcome: full === 1 ? 'too_many_emoji' : 'emoji_name_taken', dropped: unused };
}

// Each try lost means another change of the same emoji's image was written in between, so tries run out only under a flood of changes.
const MAX_TRIES = 10;

/**
 * Replaces the image of an emoji alive, the bytes stored before the line points to them; the same image sent again is a replay. Written only if the
 * image has not changed since it was read, read again otherwise.
 */
export async function replaceImage(
  db: D1Database,
  kv: PhotoStore,
  groupId: GroupId,
  emojiId: GroupEmojiId,
  bytes: Uint8Array,
): Promise<EmojiChanged<'replaced' | 'replayed' | 'emoji_not_found' | 'photos_unavailable'>> {
  const version = await imageVersion(bytes);
  let stored = false;
  for (let tries = 0; ; tries += 1) {
    const current = await readOne(db, groupId, emojiId);
    if (current === null || current.deleted === 1) {
      return { outcome: 'emoji_not_found', dropped: stored ? [version] : [] };
    }
    if (current.image === version && (stored || (await kv.get(keyOf(groupId, emojiId, version), 'arrayBuffer').catch(() => null)) !== null)) {
      return { outcome: 'replayed', dropped: [] };
    }
    if (!stored) {
      if (!(await store(kv, groupId, keyOf(groupId, emojiId, version), bytes))) {
        return { outcome: 'photos_unavailable', dropped: [] };
      }
      stored = true;
    }
    // Only under a flood of changes of the same image.
    /* v8 ignore next 3 */
    if (tries === MAX_TRIES) {
      throw new Error('emoji image not replaced: it changed at each try');
    }
    const written = await db
      .prepare('UPDATE group_emoji SET image = ?3 WHERE group_id = ?1 AND id = ?2 AND deleted = 0 AND image IS ?4 RETURNING id')
      .bind(groupId, emojiId, version, current.image)
      .first();
    if (written !== null) {
      // An emoji alive always has an image.
      const previous = emojiImageVersionSchema.parse(current.image);
      return { outcome: 'replaced', dropped: previous === version ? [] : [previous] };
    }
  }
}

/** Renames an emoji alive or changes its keywords; a name taken by another emoji alive leaves it as it is. */
export async function updateEmoji(
  db: D1Database,
  groupId: GroupId,
  emojiId: GroupEmojiId,
  update: GroupEmojiUpdate,
): Promise<'updated' | 'emoji_not_found' | 'emoji_name_taken'> {
  const { name, keywords } = update;
  // `OR IGNORE`: a name an emoji alive already has (partial unique index) leaves the line as it is.
  const written = await db
    .prepare(
      `UPDATE OR IGNORE group_emoji SET name = coalesce(?3, name), name_key = coalesce(?4, name_key), keywords = coalesce(?5, keywords)
       WHERE group_id = ?1 AND id = ?2 AND deleted = 0`,
    )
    .bind(groupId, emojiId, name ?? null, name === undefined ? null : memberNameKey(name), keywords === undefined ? null : JSON.stringify(keywords))
    .run();
  if (written.meta.changes === 1) {
    return 'updated';
  }
  const current = await readOne(db, groupId, emojiId);
  return current === null || current.deleted === 1 ? 'emoji_not_found' : 'emoji_name_taken';
}

/**
 * Deletes an emoji, which keeps its line naming its replacement (`null` for none), and moves to that replacement the lines of the emoji deleted
 * before that named it, in one batch: a replacement always names an emoji alive, one step to follow. A replacement of the group must be another emoji
 * alive, checked by the same batch, so that two deletions at the same time never leave a line naming a deleted emoji. An emoji already deleted is a
 * replay. Operations and the icon of the group are not rewritten: the app follows the replacement.
 */
export async function deleteEmoji(
  db: D1Database,
  groupId: GroupId,
  emojiId: GroupEmojiId,
  replacement: Emoji | null,
): Promise<EmojiChanged<'deleted' | 'replayed' | 'emoji_not_found' | 'replacement_unavailable'>> {
  const target = replacement !== null && typeof replacement === 'object' ? replacement.group : null;
  const stored = replacement === null ? null : JSON.stringify(replacement);
  for (let tries = 0; ; tries += 1) {
    const current = await readOne(db, groupId, emojiId);
    if (current === null) {
      return { outcome: 'emoji_not_found', dropped: [] };
    }
    if (current.deleted === 1) {
      return { outcome: 'replayed', dropped: [] };
    }
    if (target === emojiId) {
      return { outcome: 'replacement_unavailable', dropped: [] };
    }
    // Only under a flood of changes of the same image.
    /* v8 ignore next 3 */
    if (tries === MAX_TRIES) {
      throw new Error('emoji not deleted: its image changed at each try');
    }
    // Written only if the image is still the one read above, so that the version answered as dropped is the one this batch took off the line.
    const [deleted] = await db.batch([
      db
        .prepare(
          `UPDATE group_emoji SET deleted = 1, image = NULL, replacement = ?3
           WHERE group_id = ?1 AND id = ?2 AND deleted = 0 AND image IS ?5
             AND (?4 IS NULL OR EXISTS (SELECT 1 FROM group_emoji WHERE group_id = ?1 AND id = ?4 AND deleted = 0))
           RETURNING id`,
        )
        .bind(groupId, emojiId, stored, target, current.image),
      // Only once the line above is deleted naming this very replacement, which it is when this batch wrote it.
      db
        .prepare(
          `UPDATE group_emoji SET replacement = ?3
           WHERE group_id = ?1 AND deleted = 1 AND replacement = ?4
             AND EXISTS (SELECT 1 FROM group_emoji WHERE group_id = ?1 AND id = ?2 AND deleted = 1 AND replacement IS ?3)`,
        )
        .bind(groupId, emojiId, stored, JSON.stringify({ group: emojiId })),
    ]);
    if (deleted?.results.length === 1) {
      return { outcome: 'deleted', dropped: [emojiImageVersionSchema.parse(current.image)] };
    }
    if (target !== null) {
      const next = await readOne(db, groupId, target);
      if (next === null || next.deleted === 1) {
        return { outcome: 'replacement_unavailable', dropped: [] };
      }
    }
  }
}

/** The bytes of an image, or `null` when none is stored under that version. */
export async function readImage(kv: PhotoStore, groupId: GroupId, emojiId: GroupEmojiId, version: EmojiImageVersion): Promise<ArrayBuffer | null> {
  return kv.get(keyOf(groupId, emojiId, version), 'arrayBuffer');
}

/**
 * Deletes the bytes of versions no longer pointed to, after the answer. A version pointed to again in between (the same image sent again) is kept.
 * A failure only leaves bytes nobody reads, and is logged.
 */
export async function dropImages(
  db: D1Database,
  kv: PhotoStore,
  groupId: GroupId,
  emojiId: GroupEmojiId,
  versions: readonly EmojiImageVersion[],
): Promise<void> {
  const current = await readOne(db, groupId, emojiId);
  for (const version of versions) {
    if (current?.image !== version) {
      await kv.delete(keyOf(groupId, emojiId, version)).catch((error: unknown) => {
        log({ emoji: 'not_dropped', group: groupId, error: String(error) });
      });
    }
  }
}
