import {
  DEFAULT_TAG_TYPE,
  type GroupId,
  MAX_TAG_TYPES,
  MAX_TAGS,
  memberNameKey,
  type NewTag,
  type NewTagType,
  type Tag,
  type TagId,
  tagSchema,
  type TagType,
  type TagTypeId,
  tagTypeSchema,
  type TagTypeUpdate,
  type TagUpdate,
} from '@la-pince/core';

import { readJson } from './json.ts';
import { log } from './notifications.ts';

interface TypeRow {
  id: string;
  name: string;
  hue: number;
  deleted: number;
}

interface TagRow {
  id: string;
  type_id: string;
  name: string;
  keywords: string;
  archived: number;
}

const readTypeRows = async (db: D1Database, groupId: GroupId) =>
  (await db.prepare('SELECT id, name, hue, deleted FROM tag_types WHERE group_id = ? ORDER BY position, id').bind(groupId).all<TypeRow>()).results;

/**
 * Creates the type every group receives (`DEFAULT_TAG_TYPE`), at position 0, unless the group already has a line under its id, alive or deleted:
 * a group created before the tags gets it at its first read, and a deleted one is never created again. Run by the read of the group, which every
 * creation of a group (from the app, by the import) answers with, and before a type or a tag is created, which a phone may send before reading.
 * The fixed id makes two reads at the same time write one line.
 */
export async function ensureDefaultTagType(db: D1Database, groupId: GroupId): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO tag_types (group_id, id, name, name_key, hue, position)
       SELECT ?1, ?2, ?3, ?4, ?5, 0
       WHERE NOT EXISTS (SELECT 1 FROM tag_types WHERE group_id = ?1 AND id = ?2)`,
    )
    .bind(groupId, DEFAULT_TAG_TYPE.id, DEFAULT_TAG_TYPE.name, memberNameKey(DEFAULT_TAG_TYPE.name), DEFAULT_TAG_TYPE.hue)
    .run();
}

/**
 * The types of tag of the group alive, in the order they were created, and its tags alive, archived or not, in the order of their ids, read back
 * through the schemas of the contract; the type every group receives is created first when the group never had it. A line this version cannot
 * read through the schemas (written by a newer one, then reverted) is left out and logged rather than making the whole group unreadable.
 */
export async function readTags(db: D1Database, groupId: GroupId): Promise<{ tagTypes: TagType[]; tags: Tag[] }> {
  let typeRows = await readTypeRows(db, groupId);
  if (!typeRows.some(({ id }) => id === DEFAULT_TAG_TYPE.id)) {
    await ensureDefaultTagType(db, groupId);
    typeRows = await readTypeRows(db, groupId);
  }
  const { results: tagRows } = await db
    .prepare('SELECT id, type_id, name, keywords, archived FROM tags WHERE group_id = ? AND deleted = 0 ORDER BY id')
    .bind(groupId)
    .all<TagRow>();
  const tagTypes = typeRows.flatMap((row) => {
    if (row.deleted === 1) {
      return [];
    }
    const read = tagTypeSchema.safeParse({ id: row.id, name: row.name, hue: row.hue });
    if (!read.success) {
      log({ tagType: 'unreadable', group: groupId, id: row.id });
      return [];
    }
    return [read.data];
  });
  const tags = tagRows.flatMap((row) => {
    const read = tagSchema.safeParse({
      id: row.id,
      type: row.type_id,
      name: row.name,
      keywords: readJson(row.keywords),
      archived: row.archived === 1,
    });
    if (!read.success) {
      log({ tag: 'unreadable', group: groupId, id: row.id });
      return [];
    }
    return [read.data];
  });
  return { tagTypes, tags };
}

const deletedOf = async (db: D1Database, table: 'tag_types' | 'tags', groupId: GroupId, id: string): Promise<number | null> =>
  db.prepare(`SELECT deleted FROM ${table} WHERE group_id = ? AND id = ?`).bind(groupId, id).first<number>('deleted');

// Read in the batch of an insert, so that the reason of a refusal is told from the state the insert met, not from one another request changed since.
const lineOf = (db: D1Database, table: 'tag_types' | 'tags', groupId: GroupId, id: string) =>
  db.prepare(`SELECT deleted FROM ${table} WHERE group_id = ? AND id = ?`).bind(groupId, id);
const fullnessOf = (db: D1Database, table: 'tag_types' | 'tags', groupId: GroupId, most: number) =>
  db.prepare(`SELECT count(*) >= ?2 AS full FROM ${table} WHERE group_id = ?1 AND deleted = 0`).bind(groupId, most);
const deletedIn = (result: D1Result | undefined) => (result?.results[0] as { deleted: number } | undefined)?.deleted;
const isFullIn = (result: D1Result | undefined) => (result?.results[0] as { full: number } | undefined)?.full === 1;

/**
 * Creates a type of tag after the others. An id already in the group, alive or deleted, is a replay, answered without a change, whatever its
 * content: a phone sends the same creation again after a lost answer, and draws a new id for each creation. The name is unique among the types
 * alive and their number capped, both checked by the insert itself, so that two creations at the same time never both pass.
 */
export async function createTagType(
  db: D1Database,
  groupId: GroupId,
  type: NewTagType,
): Promise<'created' | 'replayed' | 'tag_type_name_taken' | 'too_many_tag_types'> {
  await ensureDefaultTagType(db, groupId);
  // `OR IGNORE`: a line under the same id, or a type alive under the same name (partial unique index), leaves the table as it is.
  const [inserted, line, fullness] = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO tag_types (group_id, id, name, name_key, hue, position)
         SELECT ?1, ?2, ?3, ?4, ?5, (SELECT coalesce(max(position), 0) + 1 FROM tag_types WHERE group_id = ?1)
         WHERE (SELECT count(*) FROM tag_types WHERE group_id = ?1 AND deleted = 0) < ?6`,
      )
      .bind(groupId, type.id, type.name, memberNameKey(type.name), type.hue, MAX_TAG_TYPES),
    lineOf(db, 'tag_types', groupId, type.id),
    fullnessOf(db, 'tag_types', groupId, MAX_TAG_TYPES),
  ]);
  if (inserted?.meta.changes === 1) {
    return 'created';
  }
  if (deletedIn(line) !== undefined) {
    return 'replayed';
  }
  return isFullIn(fullness) ? 'too_many_tag_types' : 'tag_type_name_taken';
}

/** Renames a type alive or changes its hue; a name taken by another type alive leaves it as it is. */
export async function updateTagType(
  db: D1Database,
  groupId: GroupId,
  typeId: TagTypeId,
  update: TagTypeUpdate,
): Promise<'updated' | 'tag_type_not_found' | 'tag_type_name_taken'> {
  const { name, hue } = update;
  // `OR IGNORE`: a name a type alive already has (partial unique index) leaves the line as it is.
  const written = await db
    .prepare(
      `UPDATE OR IGNORE tag_types SET name = coalesce(?3, name), name_key = coalesce(?4, name_key), hue = coalesce(?5, hue)
       WHERE group_id = ?1 AND id = ?2 AND deleted = 0`,
    )
    .bind(groupId, typeId, name ?? null, name === undefined ? null : memberNameKey(name), hue ?? null)
    .run();
  if (written.meta.changes === 1) {
    return 'updated';
  }
  return (await deletedOf(db, 'tag_types', groupId, typeId)) === 0 ? 'tag_type_name_taken' : 'tag_type_not_found';
}

/**
 * Deletes a type and every tag of it in one batch, which keep their lines marked deleted. A type already deleted is a replay. Revisions that name
 * them are not rewritten: the app leaves out what the group no longer has (`knownTags`).
 */
export async function deleteTagType(db: D1Database, groupId: GroupId, typeId: TagTypeId): Promise<'deleted' | 'replayed' | 'tag_type_not_found'> {
  const [deleted] = await db.batch([
    db.prepare('UPDATE tag_types SET deleted = 1 WHERE group_id = ?1 AND id = ?2 AND deleted = 0').bind(groupId, typeId),
    db.prepare('UPDATE tags SET deleted = 1 WHERE group_id = ?1 AND type_id = ?2 AND deleted = 0').bind(groupId, typeId),
  ]);
  if (deleted?.meta.changes === 1) {
    return 'deleted';
  }
  return (await deletedOf(db, 'tag_types', groupId, typeId)) === null ? 'tag_type_not_found' : 'replayed';
}

/**
 * Creates a tag in a type alive. An id already in the group, alive or deleted, is a replay, as for a type. The type alive, the name unique among the
 * tags alive of the type (an archived one keeping its name) and the number of tags alive capped are all checked by the insert itself, so that a
 * tag is never created in a type deleted at the same time, and two creations at the same time never both pass.
 */
export async function createTag(
  db: D1Database,
  groupId: GroupId,
  tag: NewTag,
): Promise<'created' | 'replayed' | 'tag_type_unavailable' | 'tag_name_taken' | 'too_many_tags'> {
  await ensureDefaultTagType(db, groupId);
  const [inserted, line, typeLine, fullness] = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO tags (group_id, id, type_id, name, name_key, keywords)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
         WHERE EXISTS (SELECT 1 FROM tag_types WHERE group_id = ?1 AND id = ?3 AND deleted = 0)
           AND (SELECT count(*) FROM tags WHERE group_id = ?1 AND deleted = 0) < ?7`,
      )
      .bind(groupId, tag.id, tag.type, tag.name, memberNameKey(tag.name), JSON.stringify(tag.keywords ?? []), MAX_TAGS),
    lineOf(db, 'tags', groupId, tag.id),
    lineOf(db, 'tag_types', groupId, tag.type),
    fullnessOf(db, 'tags', groupId, MAX_TAGS),
  ]);
  if (inserted?.meta.changes === 1) {
    return 'created';
  }
  if (deletedIn(line) !== undefined) {
    return 'replayed';
  }
  if (deletedIn(typeLine) !== 0) {
    return 'tag_type_unavailable';
  }
  return isFullIn(fullness) ? 'too_many_tags' : 'tag_name_taken';
}

/** Renames a tag alive, replaces its keywords, archives it or brings it back; a name taken by another tag alive of its type leaves it as it is. */
export async function updateTag(
  db: D1Database,
  groupId: GroupId,
  tagId: TagId,
  update: TagUpdate,
): Promise<'updated' | 'tag_not_found' | 'tag_name_taken'> {
  const { name, keywords, archived } = update;
  const written = await db
    .prepare(
      `UPDATE OR IGNORE tags SET name = coalesce(?3, name), name_key = coalesce(?4, name_key), keywords = coalesce(?5, keywords),
         archived = coalesce(?6, archived)
       WHERE group_id = ?1 AND id = ?2 AND deleted = 0`,
    )
    .bind(
      groupId,
      tagId,
      name ?? null,
      name === undefined ? null : memberNameKey(name),
      keywords === undefined ? null : JSON.stringify(keywords),
      archived === undefined ? null : Number(archived),
    )
    .run();
  if (written.meta.changes === 1) {
    return 'updated';
  }
  return (await deletedOf(db, 'tags', groupId, tagId)) === 0 ? 'tag_name_taken' : 'tag_not_found';
}

/** Deletes a tag, which keeps its line marked deleted; a tag already deleted is a replay. Revisions that name it are not rewritten. */
export async function deleteTag(db: D1Database, groupId: GroupId, tagId: TagId): Promise<'deleted' | 'replayed' | 'tag_not_found'> {
  const deleted = await db.prepare('UPDATE tags SET deleted = 1 WHERE group_id = ?1 AND id = ?2 AND deleted = 0').bind(groupId, tagId).run();
  if (deleted.meta.changes === 1) {
    return 'deleted';
  }
  return (await deletedOf(db, 'tags', groupId, tagId)) === null ? 'tag_not_found' : 'replayed';
}
