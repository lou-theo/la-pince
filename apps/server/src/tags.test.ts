import {
  DEFAULT_TAG_TYPE,
  type GroupId,
  groupIdSchema,
  MAX_TAG_TYPES,
  MAX_TAGS,
  type TagId,
  tagIdSchema,
  type TagTypeId,
  tagTypeIdSchema,
} from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';
import { createTag, createTagType, deleteTag, deleteTagType, ensureDefaultTagType, readTags, updateTag, updateTagType } from './tags.ts';

// The statements run against the local D1 of workerd, called from the tests, as in `emoji.test.ts`: two requests at the same time are played by
// calls sent together, each statement guarding itself.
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
  const id = groupIdSchema.parse(`tags-store${String(groups)}`);
  await db.prepare('INSERT INTO groups (id, token_hash, title) VALUES (?, ?, ?)').bind(id, `hash-${id}`, 'Trip').run();
  return id;
};

const typeId = (value: string): TagTypeId => tagTypeIdSchema.parse(value);
const tagId = (value: string): TagId => tagIdSchema.parse(value);
const category = DEFAULT_TAG_TYPE.id;
const tag = (id: string, type: string, name: string, extra: { keywords?: string[]; archived?: boolean } = {}) => ({
  id,
  type,
  name,
  keywords: extra.keywords ?? [],
  archived: extra.archived ?? false,
});
const typeLines = (groupId: GroupId) =>
  db
    .prepare('SELECT id, position, deleted FROM tag_types WHERE group_id = ? ORDER BY position, id')
    .bind(groupId)
    .all()
    .then(({ results }) => results);

describe('readTags and ensureDefaultTagType', () => {
  it('gives a group that never had it the type “Catégorie”, at position 0, once, even read twice at the same time', async () => {
    const groupId = await newGroup();
    const [first, second] = await Promise.all([readTags(db, groupId), readTags(db, groupId)]);
    expect(first).toStrictEqual({ tagTypes: [DEFAULT_TAG_TYPE], tags: [] });
    expect(second).toStrictEqual(first);
    expect(await typeLines(groupId)).toStrictEqual([{ id: 'category', position: 0, deleted: 0 }]);
  });

  it('never creates “Catégorie” again once deleted, nor once renamed', async () => {
    const groupId = await newGroup();
    await ensureDefaultTagType(db, groupId);
    expect(await updateTagType(db, groupId, category, { name: 'Food' })).toBe('updated');
    await ensureDefaultTagType(db, groupId);
    expect((await readTags(db, groupId)).tagTypes).toStrictEqual([{ ...DEFAULT_TAG_TYPE, name: 'Food' }]);
    expect(await deleteTagType(db, groupId, category)).toBe('deleted');
    expect(await readTags(db, groupId)).toStrictEqual({ tagTypes: [], tags: [] });
    await ensureDefaultTagType(db, groupId);
    expect(await typeLines(groupId)).toStrictEqual([{ id: 'category', position: 0, deleted: 1 }]);
  });

  it('lists the types in the order they were created and the tags alive by id, archived ones included', async () => {
    const groupId = await newGroup();
    expect(await createTagType(db, groupId, { id: typeId('zone'), name: 'Zone', hue: 10 })).toBe('created');
    expect(await createTagType(db, groupId, { id: typeId('event'), name: 'Event', hue: 300 })).toBe('created');
    expect(await createTag(db, groupId, { id: tagId('b'), type: category, name: 'Bakery', keywords: ['bread'] })).toBe('created');
    expect(await createTag(db, groupId, { id: tagId('a'), type: typeId('event'), name: 'Brittany' })).toBe('created');
    expect(await updateTag(db, groupId, tagId('a'), { archived: true })).toBe('updated');
    expect(await readTags(db, groupId)).toStrictEqual({
      tagTypes: [DEFAULT_TAG_TYPE, { id: 'zone', name: 'Zone', hue: 10 }, { id: 'event', name: 'Event', hue: 300 }],
      tags: [tag('a', 'event', 'Brittany', { archived: true }), tag('b', 'category', 'Bakery', { keywords: ['bread'] })],
    });
    expect((await typeLines(groupId)).map(({ position }) => position)).toStrictEqual([0, 1, 2]);
  });

  it('leaves out and logs a line it cannot read, keeping the others', async () => {
    const groupId = await newGroup();
    await ensureDefaultTagType(db, groupId);
    await db.batch([
      db.prepare("INSERT INTO tag_types (group_id, id, name, name_key, hue, position) VALUES (?, 'wide', 'Wide', 'wide', 400, 1)").bind(groupId),
      db
        .prepare("INSERT INTO tags (group_id, id, type_id, name, name_key, keywords) VALUES (?, 'long', 'category', ?, 'long', '[]')")
        .bind(groupId, 'a'.repeat(51)),
      db
        .prepare(
          "INSERT INTO tags (group_id, id, type_id, name, name_key, keywords) VALUES (?, 'garbled', 'category', 'Garbled', 'garbled', 'not json')",
        )
        .bind(groupId),
      db.prepare("INSERT INTO tags (group_id, id, type_id, name, name_key, keywords) VALUES (?, 'ok', 'category', 'Ok', 'ok', '[]')").bind(groupId),
    ]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await readTags(db, groupId)).toStrictEqual({ tagTypes: [DEFAULT_TAG_TYPE], tags: [tag('ok', 'category', 'Ok')] });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"tagType":"unreadable"'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"tag":"unreadable"'));
    log.mockRestore();
  });
});

describe('createTagType', () => {
  it('answers a replay of an id, alive or deleted, without a change, whatever its content', async () => {
    const groupId = await newGroup();
    await createTagType(db, groupId, { id: typeId('event'), name: 'Event', hue: 300 });
    expect(await createTagType(db, groupId, { id: typeId('event'), name: 'Other', hue: 1 })).toBe('replayed');
    await deleteTagType(db, groupId, typeId('event'));
    expect(await createTagType(db, groupId, { id: typeId('event'), name: 'Event', hue: 300 })).toBe('replayed');
    expect((await readTags(db, groupId)).tagTypes).toStrictEqual([DEFAULT_TAG_TYPE]);
  });

  it('refuses a name a type alive has, without case nor accents, and lets one of a deleted type be taken again', async () => {
    const groupId = await newGroup();
    expect(await createTagType(db, groupId, { id: typeId('other'), name: 'CATEGORIE', hue: 1 })).toBe('tag_type_name_taken');
    await createTagType(db, groupId, { id: typeId('event'), name: 'Événement', hue: 300 });
    await deleteTagType(db, groupId, typeId('event'));
    expect(await createTagType(db, groupId, { id: typeId('event2'), name: 'evenement', hue: 300 })).toBe('created');
  });

  it('lets one of two creations of the same name at the same time pass', async () => {
    const groupId = await newGroup();
    await ensureDefaultTagType(db, groupId);
    const outcomes = await Promise.all(['a', 'b'].map((id) => createTagType(db, groupId, { id: typeId(id), name: 'Trip', hue: 1 })));
    expect(outcomes.toSorted()).toStrictEqual(['created', 'tag_type_name_taken']);
  });

  it('caps the types alive, “Catégorie” counted and deleted ones not', async () => {
    const groupId = await newGroup();
    for (let index = 1; index < MAX_TAG_TYPES; index += 1) {
      expect(await createTagType(db, groupId, { id: typeId(`t${String(index)}`), name: `T${String(index)}`, hue: index })).toBe('created');
    }
    expect(await createTagType(db, groupId, { id: typeId('over'), name: 'Over', hue: 1 })).toBe('too_many_tag_types');
    await deleteTagType(db, groupId, typeId('t1'));
    expect(await createTagType(db, groupId, { id: typeId('over'), name: 'Over', hue: 1 })).toBe('created');
  });
});

describe('updateTagType', () => {
  it('changes the name or the hue alone, the other staying as it is', async () => {
    const groupId = await newGroup();
    await ensureDefaultTagType(db, groupId);
    expect(await updateTagType(db, groupId, category, { hue: 0 })).toBe('updated');
    expect(await updateTagType(db, groupId, category, { name: 'Catégorie' })).toBe('updated');
    expect((await readTags(db, groupId)).tagTypes).toStrictEqual([{ ...DEFAULT_TAG_TYPE, hue: 0 }]);
  });

  it('refuses a name another type alive has, and answers tag_type_not_found for a type unknown or deleted', async () => {
    const groupId = await newGroup();
    await createTagType(db, groupId, { id: typeId('event'), name: 'Event', hue: 300 });
    expect(await updateTagType(db, groupId, typeId('event'), { name: 'catégorie' })).toBe('tag_type_name_taken');
    expect(await updateTagType(db, groupId, typeId('gone'), { hue: 1 })).toBe('tag_type_not_found');
    await deleteTagType(db, groupId, typeId('event'));
    expect(await updateTagType(db, groupId, typeId('event'), { hue: 1 })).toBe('tag_type_not_found');
  });
});

describe('deleteTagType', () => {
  it('deletes the type with all its tags, archived ones included, and answers a replay', async () => {
    const groupId = await newGroup();
    await createTagType(db, groupId, { id: typeId('event'), name: 'Event', hue: 300 });
    await createTag(db, groupId, { id: tagId('a'), type: typeId('event'), name: 'A' });
    await createTag(db, groupId, { id: tagId('b'), type: typeId('event'), name: 'B' });
    await updateTag(db, groupId, tagId('b'), { archived: true });
    await createTag(db, groupId, { id: tagId('c'), type: category, name: 'C' });
    expect(await deleteTagType(db, groupId, typeId('event'))).toBe('deleted');
    expect(await readTags(db, groupId)).toStrictEqual({ tagTypes: [DEFAULT_TAG_TYPE], tags: [tag('c', 'category', 'C')] });
    expect(await deleteTagType(db, groupId, typeId('event'))).toBe('replayed');
    expect(await deleteTagType(db, groupId, typeId('gone'))).toBe('tag_type_not_found');
  });
});

describe('createTag', () => {
  it('answers a replay of an id, alive or deleted, without a change', async () => {
    const groupId = await newGroup();
    expect(await createTag(db, groupId, { id: tagId('a'), type: category, name: 'A' })).toBe('created');
    expect(await createTag(db, groupId, { id: tagId('a'), type: category, name: 'Other' })).toBe('replayed');
    await deleteTag(db, groupId, tagId('a'));
    expect(await createTag(db, groupId, { id: tagId('a'), type: category, name: 'A' })).toBe('replayed');
    expect((await readTags(db, groupId)).tags).toStrictEqual([]);
  });

  it('refuses a type unknown or deleted', async () => {
    const groupId = await newGroup();
    expect(await createTag(db, groupId, { id: tagId('a'), type: typeId('gone'), name: 'A' })).toBe('tag_type_unavailable');
    await createTagType(db, groupId, { id: typeId('event'), name: 'Event', hue: 300 });
    await deleteTagType(db, groupId, typeId('event'));
    expect(await createTag(db, groupId, { id: tagId('a'), type: typeId('event'), name: 'A' })).toBe('tag_type_unavailable');
  });

  it('refuses a name a tag alive of the type has, an archived one included, and allows it in another type or once deleted', async () => {
    const groupId = await newGroup();
    await createTagType(db, groupId, { id: typeId('event'), name: 'Event', hue: 300 });
    await createTag(db, groupId, { id: tagId('a'), type: category, name: 'Crêpes' });
    await updateTag(db, groupId, tagId('a'), { archived: true });
    expect(await createTag(db, groupId, { id: tagId('b'), type: category, name: 'CREPES' })).toBe('tag_name_taken');
    expect(await createTag(db, groupId, { id: tagId('c'), type: typeId('event'), name: 'crepes' })).toBe('created');
    await deleteTag(db, groupId, tagId('a'));
    expect(await createTag(db, groupId, { id: tagId('b'), type: category, name: 'Crêpes' })).toBe('created');
  });

  it('lets one of two creations of the same name at the same time pass', async () => {
    const groupId = await newGroup();
    await ensureDefaultTagType(db, groupId);
    const outcomes = await Promise.all(['a', 'b'].map((id) => createTag(db, groupId, { id: tagId(id), type: category, name: 'Same' })));
    expect(outcomes.toSorted()).toStrictEqual(['created', 'tag_name_taken']);
  });

  it('caps the tags alive of the group, archived ones counted and deleted ones not', async () => {
    const groupId = await newGroup();
    await ensureDefaultTagType(db, groupId);
    // One statement for the whole group: 500 statements, even in one batch, take seconds in the CI.
    await db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?2)
         INSERT INTO tags (group_id, id, type_id, name, name_key, keywords, archived)
         SELECT ?1, 't' || i, 'category', 'T' || i, 't' || i, '[]', 1 FROM n`,
      )
      .bind(groupId, MAX_TAGS)
      .run();
    expect(await db.prepare('SELECT count(*) AS count FROM tags WHERE group_id = ?').bind(groupId).first('count')).toBe(MAX_TAGS);
    expect(await createTag(db, groupId, { id: tagId('over'), type: category, name: 'Over' })).toBe('too_many_tags');
    await deleteTag(db, groupId, tagId('t0'));
    expect(await createTag(db, groupId, { id: tagId('over'), type: category, name: 'Over' })).toBe('created');
  });
});

describe('updateTag and deleteTag', () => {
  it('renames, replaces the keywords, archives and brings back a tag, each field alone', async () => {
    const groupId = await newGroup();
    await createTag(db, groupId, { id: tagId('a'), type: category, name: 'A', keywords: ['one', 'two'] });
    expect(await updateTag(db, groupId, tagId('a'), { name: 'Market' })).toBe('updated');
    expect(await updateTag(db, groupId, tagId('a'), { keywords: ['three'] })).toBe('updated');
    expect(await updateTag(db, groupId, tagId('a'), { archived: true })).toBe('updated');
    expect((await readTags(db, groupId)).tags).toStrictEqual([tag('a', 'category', 'Market', { keywords: ['three'], archived: true })]);
    expect(await updateTag(db, groupId, tagId('a'), { archived: false, keywords: [] })).toBe('updated');
    expect((await readTags(db, groupId)).tags).toStrictEqual([tag('a', 'category', 'Market')]);
  });

  it('refuses a name another tag alive of the type has, and answers tag_not_found for a tag unknown or deleted', async () => {
    const groupId = await newGroup();
    await createTag(db, groupId, { id: tagId('a'), type: category, name: 'A' });
    await createTag(db, groupId, { id: tagId('b'), type: category, name: 'B' });
    expect(await updateTag(db, groupId, tagId('b'), { name: 'a' })).toBe('tag_name_taken');
    expect(await updateTag(db, groupId, tagId('gone'), { archived: true })).toBe('tag_not_found');
    expect(await deleteTag(db, groupId, tagId('a'))).toBe('deleted');
    expect(await updateTag(db, groupId, tagId('a'), { archived: true })).toBe('tag_not_found');
    expect(await deleteTag(db, groupId, tagId('a'))).toBe('replayed');
    expect(await deleteTag(db, groupId, tagId('gone'))).toBe('tag_not_found');
    expect(await updateTag(db, groupId, tagId('b'), { name: 'a' })).toBe('updated');
  });
});
