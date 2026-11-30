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

/**
 * A version drawn at random for each image sent, the same image sent again included: a key is never pointed to again once its line moved on, so
 * that `dropImages`, which deletes after the answer, never deletes bytes a later change points to.
 */
const newVersion = (): EmojiImageVersion => emojiImageVersionSchema.parse(toBase64Url(crypto.getRandomValues(new Uint8Array(16))));

interface Row {
  id: string;
  name: string;
  keywords: string;
  image: string | null;
  deleted: number;
  replacement: string | null;
}

/**
 * The emoji of the group, alive and deleted, in the order of their ids, read back through the schema of the contract. A line this version cannot
 * read (written by a newer one, then reverted) is left out and logged rather than making the whole group unreadable: an operation that names it
 * shows the default emoji.
 */
export async function readGroupEmoji(db: D1Database, groupId: GroupId): Promise<GroupEmoji[]> {
  const { results } = await db
    .prepare('SELECT id, name, keywords, image, deleted, replacement FROM group_emoji WHERE group_id = ? ORDER BY id')
    .bind(groupId)
    .all<Row>();
  return results.flatMap((row) => {
    const read = groupEmojiSchema.safeParse({
      id: row.id,
      name: row.name,
      keywords: JSON.parse(row.keywords) as unknown,
      ...(row.deleted === 1 ? { deleted: true } : { image: row.image }),
      ...(row.replacement === null ? {} : { replacement: JSON.parse(row.replacement) as unknown }),
    });
    if (!read.success) {
      log({ emoji: 'unreadable', group: groupId, id: row.id });
      return [];
    }
    return [read.data];
  });
}

async function readOne(db: D1Database, groupId: GroupId, emojiId: GroupEmojiId): Promise<Row | null> {
  return db
    .prepare('SELECT id, name, keywords, image, deleted, replacement FROM group_emoji WHERE group_id = ? AND id = ?')
    .bind(groupId, emojiId)
    .first<Row>();
}

/**
 * Outcome of a change, with the image versions no longer pointed to, whose bytes `dropImages` deletes once the answer is sent, and the version
 * of the image this change wrote, absent when it wrote none.
 */
export interface EmojiChanged<Outcome> {
  readonly outcome: Outcome;
  readonly dropped: readonly EmojiImageVersion[];
  readonly written?: EmojiImageVersion;
}

/** Writes the bytes under a new version, or `undefined` when KV refuses to write (daily quota of the free plan, or an outage). */
async function store(kv: PhotoStore, groupId: GroupId, emojiId: GroupEmojiId, bytes: Uint8Array): Promise<EmojiImageVersion | undefined> {
  const version = newVersion();
  try {
    await kv.put(keyOf(groupId, emojiId, version), bytes);
    return version;
  } catch (error) {
    log({ emoji: 'not_stored', group: groupId, error: String(error) });
    return undefined;
  }
}

/**
 * Imports an emoji, its bytes stored before the line that points to them. An id already in the group, alive or deleted, is a replay, answered
 * without a change, whatever its content: a phone sends the same import again after a lost answer, and draws a new id for each import. The name is
 * unique among the emoji alive and their number capped, both checked by the insert itself, so that two imports at the same time never both pass.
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
  const version = await store(kv, groupId, emoji.id, bytes);
  if (version === undefined) {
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
    return { outcome: 'created', dropped: [], written: version };
  }
  // Refused, or the same import created this id meanwhile, with its own version: these bytes are pointed to by no line.
  if ((await readOne(db, groupId, emoji.id)) !== null) {
    return { outcome: 'replayed', dropped: [version] };
  }
  const full = await db
    .prepare('SELECT count(*) >= ?2 AS full FROM group_emoji WHERE group_id = ?1 AND deleted = 0')
    .bind(groupId, MAX_GROUP_EMOJI)
    .first<number>('full');
  return { outcome: full === 1 ? 'too_many_emoji' : 'emoji_name_taken', dropped: [version] };
}

// Each try lost means another change of the same emoji's image or deletion was written in between, so tries run out only under a flood of them.
const MAX_TRIES = 10;

/**
 * Replaces the image of an emoji alive, the bytes stored before the line points to them. Written only if the image has not changed since it was
 * read, read again otherwise. The same image sent again replaces it again, under a new version.
 */
export async function replaceImage(
  db: D1Database,
  kv: PhotoStore,
  groupId: GroupId,
  emojiId: GroupEmojiId,
  bytes: Uint8Array,
): Promise<EmojiChanged<'replaced' | 'emoji_not_found' | 'photos_unavailable'>> {
  let version: EmojiImageVersion | undefined;
  for (let tries = 0; ; tries += 1) {
    const current = await readOne(db, groupId, emojiId);
    if (current === null || current.deleted === 1) {
      return { outcome: 'emoji_not_found', dropped: version === undefined ? [] : [version] };
    }
    version ??= await store(kv, groupId, emojiId, bytes);
    if (version === undefined) {
      return { outcome: 'photos_unavailable', dropped: [] };
    }
    // Only under a flood of changes of the same emoji.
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
      return { outcome: 'replaced', dropped: [emojiImageVersionSchema.parse(current.image)], written: version };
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
 * replay, whatever replacement is asked: the group answered shows the one kept. Operations and the icon of the group are not rewritten: the app
 * follows the replacement.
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
    // Only under a flood of changes of the same emoji.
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

/** Deletes the bytes of versions no line points to any more, after the answer; a failure only leaves bytes nobody reads, and is logged. */
export async function dropImages(kv: PhotoStore, groupId: GroupId, emojiId: GroupEmojiId, versions: readonly EmojiImageVersion[]): Promise<void> {
  for (const version of versions) {
    await kv.delete(keyOf(groupId, emojiId, version)).catch((error: unknown) => {
      log({ emoji: 'not_dropped', group: groupId, error: String(error) });
    });
  }
}
