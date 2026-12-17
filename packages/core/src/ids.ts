import { z } from 'zod';

// ASCII letters, digits, `-` and `_`, as in a UUID or a Tricount identifier, 64 at most: an identifier must come back from storage unchanged, since
// it seeds the leftover cent and orders members, which a lone surrogate replaced on the way to UTF-8 would not; the length bounds what the server stores.
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Identifier of a member, created on the phone that adds the member. */
export const memberIdSchema = idSchema.brand('MemberId');
export type MemberId = z.infer<typeof memberIdSchema>;

/** Identifier of an operation, created on the phone that enters it, so that a replayed send never creates a duplicate. */
export const operationIdSchema = idSchema.brand('OperationId');
export type OperationId = z.infer<typeof operationIdSchema>;

/**
 * Identifier of a separate amount of an entry, created on the phone that adds it and kept by every change of it, so that a changed price is told from
 * a dish taken out; unique within its entry only.
 */
export const itemIdSchema = idSchema.brand('ItemId');
export type ItemId = z.infer<typeof itemIdSchema>;

/** Identifier of a revision of an operation, created on the phone with each change, so that a replayed send never writes a revision twice. */
export const revisionIdSchema = idSchema.brand('RevisionId');
export type RevisionId = z.infer<typeof revisionIdSchema>;

/**
 * Orders identifiers by UTF-16 code units. Phone and server must order members the same way for the leftover cent to go to the same member,
 * which `localeCompare` does not guarantee across runtimes and locales.
 */
export function compareIds(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** Identifier of an emoji of the group, as an operation or the icon of the group names it. */
export const groupEmojiIdSchema = idSchema.brand('GroupEmojiId');
export type GroupEmojiId = z.infer<typeof groupEmojiIdSchema>;

/** Identifier of a group, chosen by whoever creates it (the Tricount identifier for an imported group); never secret, unlike its link's token. */
export const groupIdSchema = idSchema.brand('GroupId');
export type GroupId = z.infer<typeof groupIdSchema>;

// `__proto__` refused: a version files its tags under the type's id as a key, and counts by tag will key objects by the tag's id, which an object
// built from JSON or by assignment would turn into its prototype.
const tagKeySchema = idSchema.refine((id) => id !== '__proto__', 'reserved_id');

/** Identifier of a type of tag of the group, drawn by the phone that creates it (`category` for the type every group receives). */
export const tagTypeIdSchema = tagKeySchema.brand('TagTypeId');
export type TagTypeId = z.infer<typeof tagTypeIdSchema>;

/** Identifier of a tag of the group, drawn by the phone that creates it. */
export const tagIdSchema = tagKeySchema.brand('TagId');
export type TagId = z.infer<typeof tagIdSchema>;
