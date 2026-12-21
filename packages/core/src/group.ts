import { z } from 'zod';

import { toBase64Url } from './base64url.ts';
import { emojiSchema, readEmojiSchema, standardEmojiSchema } from './emoji.ts';
import { groupEmojiSchema } from './groupEmoji.ts';
import { memberIdSchema } from './ids.ts';
import { paymentMethodsSchema, readPaymentMethodsSchema } from './paymentMethod.ts';
import { photoUndoSchema, photoVersionSchema } from './photo.ts';
import { groupPreviewSchema } from './preview.ts';
import { refundThresholdSchema } from './refundReminder.ts';
import { readTagsSchema, readTagTypesSchema } from './tags.ts';
import { enteredTextSchema, textSchema, withoutAccents, withoutInvisible } from './text.ts';

// Far above the names (8 characters) and the title (12) of the group's history; exported for the app's fields.
export const MAX_MEMBER_NAME_LENGTH = 50;
export const MAX_GROUP_TITLE_LENGTH = 100;

/** Most members the app may add to a group: as many as the lines of an entry (`entry.ts`), so that one expense can still be shared among all. */
export const MAX_GROUP_MEMBERS = 100;

/** Name of a member and title of a group, shared with the Tricount conversion so that an import never sends one the server rejects. */
export const memberNameSchema = textSchema(MAX_MEMBER_NAME_LENGTH);
export const groupTitleSchema = textSchema(MAX_GROUP_TITLE_LENGTH);

// Name and title as typed in the app: trimmed, then refused with a control character; the import and what is stored keep the looser schemas above.
const enteredMemberNameSchema = enteredTextSchema(MAX_MEMBER_NAME_LENGTH);
const enteredGroupTitleSchema = enteredTextSchema(MAX_GROUP_TITLE_LENGTH);

// Read and written members share their fields: the read drops a field it does not know, sent by a newer server, where the server refuses one. The
// photo is read only: the admin route refuses it, a photo changing by its own routes.
const memberShape = { id: memberIdSchema, name: memberNameSchema };

/**
 * A member as the app reads it. A field it does not know is dropped rather than refused: a server deployed with a new field still serves a phone
 * running the previous version of the app, and a copy saved on the phone before a field existed must still load, so a field added to a member later
 * is optional.
 */
export const memberSchema = z.object({
  ...memberShape,
  photo: photoVersionSchema.optional(),
  // Read one by one, a method this version cannot read left out alone; see `readPaymentMethodsSchema`.
  paymentMethods: readPaymentMethodsSchema,
  // Kept even when it names a member unknown or a guest: `honouredReferents` decides what counts.
  settlesWith: memberIdSchema.optional().catch(undefined),
});
export type Member = z.infer<typeof memberSchema>;

const memberInputSchema = z.strictObject(memberShape);

// Each member once.
const membersOf = <T extends { id: string }>(member: z.ZodType<T>) =>
  z
    .array(member)
    .min(1)
    .refine((members) => new Set(members.map(({ id }) => id)).size === members.length, 'duplicate_member');

/**
 * A group as the server sends it (`GET /api/groups/:token` and the routes that edit it): its title and its members in the order they were added;
 * operations come by the changes. Tolerant of unknown fields, like `memberSchema`. `photos` tells that the instance keeps photos: without it, the
 * app offers none and no member has one. `icon`: the icon of the group, absent until someone chooses one. `emoji`: the emoji of the group, alive
 * and deleted, given by an instance that keeps photos, whose KV holds their images too; absent when the group has none. `tagTypes` and `tags`: the
 * types of tag and the tags of the group alive, always sent by the server, empty lists included, yet optional to read a copy saved on the phone
 * before they existed. `preview`: the picture of the link's preview, given by an instance that keeps photos once a phone sent one; one this version
 * cannot read is left out, a phone then drawing it again. `refundThreshold`: the threshold of the relaunch of the refunds, in cents, always sent by the
 * server, absent from a copy saved before it existed, which then reads `DEFAULT_REFUND_THRESHOLD`.
 */
export const groupResponseSchema = z.object({
  title: groupTitleSchema,
  icon: readEmojiSchema,
  members: membersOf(memberSchema),
  photos: z.literal(true).optional(),
  // Each emoji read on its own: one this version cannot read (written by a newer one) is left out, an operation that names it showing the default
  // emoji, rather than making the whole group, and the changes read after it, unreadable.
  emoji: z
    .array(z.unknown())
    .transform((emoji) => emoji.flatMap((entry) => groupEmojiSchema.safeParse(entry).data ?? []))
    .refine((emoji) => new Set(emoji.map(({ id }) => id)).size === emoji.length, 'duplicate_emoji')
    .optional(),
  tagTypes: readTagTypesSchema.optional(),
  tags: readTagsSchema.optional(),
  preview: groupPreviewSchema.optional().catch(undefined),
  // One this version cannot read is left out, the app then reading the default, rather than making the whole group unreadable.
  refundThreshold: refundThresholdSchema.optional().catch(undefined),
});
export type GroupResponse = z.infer<typeof groupResponseSchema>;

/**
 * Answer of a photo change (`PUT`, `DELETE` and undo of `/api/groups/:token/members/:id/photo`): the group, and the body of the undo of that change,
 * absent when there is nothing to put back. Only the server knows the version the change replaced: another phone may have changed the photo since
 * this one last read the group.
 */
export const photoChangeResponseSchema = groupResponseSchema.extend({ undo: photoUndoSchema.optional() });
export type PhotoChangeResponse = z.infer<typeof photoChangeResponseSchema>;

/** Secret of a group's link: whoever has it reads and writes the group. Long and random, so that it cannot be guessed. */
export const groupTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/);

type FillRandom = (bytes: Uint8Array<ArrayBuffer>) => Uint8Array;

// The core is typed without the DOM nor Node: Web Crypto, which browsers, workerd and Node all have, is named here alone.
const webRandom: FillRandom = (bytes) =>
  (globalThis as unknown as { readonly crypto: { readonly getRandomValues: FillRandom } }).crypto.getRandomValues(bytes);

/**
 * A new token for a group's link, drawn by whoever creates the group (the app, the import): 32 random bytes in base64url without padding, 43
 * characters, far beyond guessing. `fill` is the random source, Web Crypto's unless a test gives one.
 */
export function drawGroupToken(fill: FillRandom = webRandom): string {
  return toBase64Url(fill(new Uint8Array(32)));
}

/**
 * Group as the admin route sets it (`PUT /api/admin/groups/:id`): title, link token and members, created or updated. A member left out is kept, as
 * operations may name it; operations themselves go through the sync API.
 */
export const adminGroupSchema = z.strictObject({ title: groupTitleSchema, token: groupTokenSchema, members: membersOf(memberInputSchema) });
export type AdminGroup = z.infer<typeof adminGroupSchema>;

/**
 * Fields of the group changed from the app (`PATCH /api/groups/:token`), at least one; those left out stay as they are. `icon: null` removes the icon.
 * `refundThreshold` in cents, from one cent to `MAX_CENTS`.
 */
export const groupUpdateSchema = z
  .strictObject({
    title: enteredGroupTitleSchema.optional(),
    icon: emojiSchema.nullable().optional(),
    refundThreshold: refundThresholdSchema.optional(),
  })
  .refine((update) => Object.values(update).some((value) => value !== undefined), 'nothing_to_update');
export type GroupUpdate = z.infer<typeof groupUpdateSchema>;

/**
 * Member added from the app (`POST /api/groups/:token/members`), at the end of the list. Its id is drawn by the phone, so that a request sent again
 * after a lost answer finds the member it created instead of adding a second one.
 */
export const newMemberSchema = z.strictObject({ id: memberIdSchema, name: enteredMemberNameSchema });
export type NewMember = z.infer<typeof newMemberSchema>;

/**
 * Group created from the app (`PUT /api/groups/:token`, the token drawn by the phone): title, icon if chosen, and members, the first being the one
 * who creates it. Names are distinct by `memberNameKey`, as the app refuses a name already taken. Only an emoji of Unicode as the icon: an emoji of
 * the group cannot exist before the group.
 */
export const newGroupSchema = z.strictObject({
  title: enteredGroupTitleSchema,
  icon: standardEmojiSchema.optional(),
  members: membersOf(newMemberSchema)
    .max(MAX_GROUP_MEMBERS)
    .refine((members) => new Set(members.map(({ name }) => memberNameKey(name))).size === members.length, 'duplicate_member_name'),
});
export type NewGroup = z.infer<typeof newGroupSchema>;

/**
 * Fields of a member changed from the app (`PATCH /api/groups/:token/members/:id`), at least one; those left out stay as they are. `paymentMethods`
 * replaces the whole list, `[]` removing them all; `settlesWith: null` makes the member settle with the group again.
 */
export const memberUpdateSchema = z
  .strictObject({
    name: enteredMemberNameSchema.optional(),
    paymentMethods: paymentMethodsSchema.optional(),
    settlesWith: memberIdSchema.nullable().optional(),
  })
  .refine((update) => Object.values(update).some((value) => value !== undefined), 'nothing_to_update');
export type MemberUpdate = z.infer<typeof memberUpdateSchema>;

/**
 * What two names of the same group must not share, the app refusing a second member under a name already taken: the name without its accents
 * (“Élodie” and “Elodie” are the same name), without the characters a screen does not draw nor spaces at its ends, in lower case as in French.
 * SQLite's `lower()` changes ASCII letters only, so the comparison runs here, on the server and on the phone alike.
 */
export function memberNameKey(name: string): string {
  return withoutAccents(withoutInvisible(name)).trim().toLocaleLowerCase('fr-FR');
}
