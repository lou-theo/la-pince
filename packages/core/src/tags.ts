import { z } from 'zod';

import { MAX_EMOJI_KEYWORD_LENGTH, MAX_EMOJI_KEYWORDS, MAX_EMOJI_NAME_LENGTH } from './groupEmoji.ts';
import { type TagId, tagIdSchema, type TagTypeId, tagTypeIdSchema } from './ids.ts';
import { enteredTextSchema, textSchema } from './text.ts';

// Names and keywords bounded as those of an emoji of the group, so that the app edits both with the same fields.
export const MAX_TAG_NAME_LENGTH = MAX_EMOJI_NAME_LENGTH;
export const MAX_TAG_KEYWORDS = MAX_EMOJI_KEYWORDS;
export const MAX_TAG_KEYWORD_LENGTH = MAX_EMOJI_KEYWORD_LENGTH;
/** Most types of tag alive in a group, deleted ones not counted. */
export const MAX_TAG_TYPES = 10;
/** Most tags alive in a group, archived ones counted, deleted ones not. */
export const MAX_TAGS = 500;
/** Most tags on one revision: far above the types alive, since a revision may still name types deleted since. */
export const MAX_REVISION_TAGS = 50;

/** Hue of a type of tag, in degrees on the colour wheel, from which the app draws the colours of its tags in both themes. */
export const hueSchema = z.int().min(0).max(359);

/**
 * A type of tag as the server sends it, in the group's answer: alive only, a deleted one being left out. Tolerant of unknown fields, like the
 * group.
 */
export const tagTypeSchema = z.object({ id: tagTypeIdSchema, name: textSchema(MAX_TAG_NAME_LENGTH), hue: hueSchema });
export type TagType = z.infer<typeof tagTypeSchema>;

/**
 * The type every group receives, created by the server on the first read of a group that never had it, and never again once deleted. Its hue is
 * the blue of the screens' designs (`#2960ae`).
 */
export const DEFAULT_TAG_TYPE: TagType = { id: tagTypeIdSchema.parse('category'), name: 'Catégorie', hue: 215 };

const keywordsOf = <T extends z.ZodType<string>>(keyword: T) => z.array(keyword).max(MAX_TAG_KEYWORDS);

/**
 * A tag as the server sends it, in the group's answer: alive only, archived or not, a deleted one being left out. Its type never changes. Tolerant
 * of unknown fields, like the group.
 */
export const tagSchema = z.object({
  id: tagIdSchema,
  type: tagTypeIdSchema,
  name: textSchema(MAX_TAG_NAME_LENGTH),
  keywords: keywordsOf(textSchema(MAX_TAG_KEYWORD_LENGTH)),
  archived: z.boolean(),
});
export type Tag = z.infer<typeof tagSchema>;

// Each element read on its own: one this version cannot read (written by a newer one) is left out, a revision that names it showing no tag of it,
// rather than making the whole group, and the changes read after it, unreadable.
const readEach = <T extends { id: string }>(element: z.ZodType<T>, duplicate: string) =>
  z
    .array(z.unknown())
    .transform((elements) => elements.flatMap((entry) => element.safeParse(entry).data ?? []))
    .refine((elements) => new Set(elements.map(({ id }) => id)).size === elements.length, duplicate);

/** Types of tag of the group's answer, in the order they were created. */
export const readTagTypesSchema = readEach(tagTypeSchema, 'duplicate_tag_type');
/** Tags of the group's answer, in the order of their ids: the app orders them itself. */
export const readTagsSchema = readEach(tagSchema, 'duplicate_tag');

// Name and keywords as typed in the app: trimmed, refused with a control character.
const enteredNameSchema = enteredTextSchema(MAX_TAG_NAME_LENGTH);
const enteredKeywordsSchema = keywordsOf(enteredTextSchema(MAX_TAG_KEYWORD_LENGTH));

/**
 * Type of tag created from the app (`POST /api/groups/:token/tag-types`). Its id is drawn by the phone, so that a request sent again after a lost
 * answer finds the type it created instead of adding a second one.
 */
export const newTagTypeSchema = z.strictObject({ id: tagTypeIdSchema, name: enteredNameSchema, hue: hueSchema });
export type NewTagType = z.infer<typeof newTagTypeSchema>;

/** Fields of a type of tag changed from the app (`PATCH /api/groups/:token/tag-types/:id`), at least one; those left out stay as they are. */
export const tagTypeUpdateSchema = z
  .strictObject({ name: enteredNameSchema.optional(), hue: hueSchema.optional() })
  .refine((update) => Object.values(update).some((value) => value !== undefined), 'nothing_to_update');
export type TagTypeUpdate = z.infer<typeof tagTypeUpdateSchema>;

/** Tag created from the app (`POST /api/groups/:token/tags`) in a type alive, its id drawn by the phone as for a type; no keyword when left out. */
export const newTagSchema = z.strictObject({
  id: tagIdSchema,
  type: tagTypeIdSchema,
  name: enteredNameSchema,
  keywords: enteredKeywordsSchema.optional(),
});
export type NewTag = z.infer<typeof newTagSchema>;

/**
 * Fields of a tag changed from the app (`PATCH /api/groups/:token/tags/:id`), at least one; those left out stay as they are. `keywords` replaces the
 * whole list. Its type is not among them: a tag never moves to another type.
 */
export const tagUpdateSchema = z
  .strictObject({ name: enteredNameSchema.optional(), keywords: enteredKeywordsSchema.optional(), archived: z.boolean().optional() })
  .refine((update) => Object.values(update).some((value) => value !== undefined), 'nothing_to_update');
export type TagUpdate = z.infer<typeof tagUpdateSchema>;

/**
 * Tags of a revision of an expense, filed by type: the id of the type, then the id of its tag, so that a revision never holds two tags of one type.
 * At least one, the field being left out for none. Neither the tags nor their types are checked against the group: a revision entered offline before
 * a deletion must not be lost, and `knownTags` leaves out what the group no longer has.
 */
export const revisionTagsSchema = z
  .record(tagTypeIdSchema, tagIdSchema)
  .refine((tags) => Object.keys(tags).length > 0, 'no_tag')
  .refine((tags) => Object.keys(tags).length <= MAX_REVISION_TAGS, 'too_many_tags');
export type RevisionTags = z.infer<typeof revisionTagsSchema>;

/**
 * The tags of a revision the group still has: each tag alive, archived or not, filed under the type it belongs to, that type being alive too.
 * Whatever else (a tag or a type unknown or deleted, a tag filed under another type) is left out, as the app shows it nowhere. An empty object for
 * none.
 */
export function knownTags(
  tags: RevisionTags | undefined,
  group: { readonly tagTypes?: readonly TagType[] | undefined; readonly tags?: readonly Tag[] | undefined },
): RevisionTags {
  const types = new Set<TagTypeId>(group.tagTypes?.map(({ id }) => id));
  const typeOfTag = new Map<TagId, TagTypeId>(group.tags?.map(({ id, type }) => [id, type]));
  // `Object.entries` reads own fields only, and `Object.fromEntries` writes each as one, whatever its name.
  return Object.fromEntries(Object.entries(tags ?? {}).filter(([type, tag]) => types.has(type as TagTypeId) && typeOfTag.get(tag) === type));
}
