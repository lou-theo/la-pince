import { z } from 'zod';

import { type Emoji, emojiSchema, readEmojiSchema } from './emoji.ts';
import { groupEmojiIdSchema } from './ids.ts';
import { enteredTextSchema, textSchema } from './text.ts';

/** Most emoji of the group alive at once: 200 images of 300 KB at most keep a group under 60 MB of KV. */
export const MAX_GROUP_EMOJI = 200;
/** Largest image of an emoji of the group, in bytes: a 256 px PNG with transparency weighs 256 KB at most before compression. */
export const MAX_EMOJI_IMAGE_BYTES = 300 * 1024;
/** Longest side of the image of an emoji of the group, in pixels: sharp at the largest size the app shows it (`docs/decisions/emoji.md`, point 12). */
export const MAX_EMOJI_IMAGE_SIDE = 256;
// Names as long as a member's; keywords short, a few per emoji.
export const MAX_EMOJI_NAME_LENGTH = 50;
export const MAX_EMOJI_KEYWORDS = 20;
export const MAX_EMOJI_KEYWORD_LENGTH = 30;

/**
 * Version of the image of an emoji of the group: 16 random bytes in base64url, drawn by the server for each image sent. It names the stored image and
 * its address, which never change.
 */
export const emojiImageVersionSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{22}$/)
  .brand('EmojiImageVersion');
export type EmojiImageVersion = z.infer<typeof emojiImageVersionSchema>;

/**
 * Header of the answer to an import or a replacement of an image that names the version this request wrote: the group answered is read after the
 * write and may already show the image another phone sent in between, so that only this header proves which version holds the bytes sent.
 */
export const EMOJI_IMAGE_VERSION_HEADER = 'Emoji-Image-Version';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Length 13 and type `IHDR` of the header chunk, which a PNG starts with; `IEND`, its last chunk, empty, with its fixed CRC.
const HEADER_CHUNK = [0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
const END_CHUNK = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

/**
 * Width and height of a PNG, read from its header chunk, or `undefined` when the bytes do not start with the signature and the header, do not end
 * with the end chunk, or give a side of 0. Never throws, whatever the bytes; the image data itself is not decoded.
 */
export function pngSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | undefined {
  const at = (index: number) => bytes[index] ?? -1;
  const starts = [...PNG_SIGNATURE, ...HEADER_CHUNK].every((byte, index) => at(index) === byte);
  const ends = END_CHUNK.every((byte, index) => at(bytes.length - END_CHUNK.length + index) === byte);
  // Signature (8 bytes), header chunk (25) and end chunk (12): the shortest PNG. The header holds the width then the height, 4 bytes each, big-endian.
  if (!starts || !ends || bytes.length < 33 + END_CHUNK.length) {
    return undefined;
  }
  const word = (index: number) => ((at(index) << 24) | (at(index + 1) << 16) | (at(index + 2) << 8) | at(index + 3)) >>> 0;
  const width = word(16);
  const height = word(20);
  return width === 0 || height === 0 ? undefined : { width, height };
}

/** Whether the server keeps these bytes as the image of an emoji: a PNG of `MAX_EMOJI_IMAGE_BYTES` at most, neither side over `MAX_EMOJI_IMAGE_SIDE`. */
export function isAcceptedEmojiImage(bytes: Uint8Array): boolean {
  if (bytes.length > MAX_EMOJI_IMAGE_BYTES) {
    return false;
  }
  const size = pngSize(bytes);
  return size !== undefined && size.width <= MAX_EMOJI_IMAGE_SIDE && size.height <= MAX_EMOJI_IMAGE_SIDE;
}

const keywordsOf = <T extends z.ZodType<string>>(keyword: T) => z.array(keyword).max(MAX_EMOJI_KEYWORDS);

/**
 * An emoji of the group as the server sends it, in the group's answer: alive, with its image, or deleted, without one, naming the emoji that replaces
 * it (absent for none), whose own deletion moves the line to the next replacement so that a replacement is always alive. Tolerant of unknown fields,
 * like the group; a replacement of a kind this version does not know is left out, as none.
 */
export const groupEmojiSchema = z
  .object({
    id: groupEmojiIdSchema,
    name: textSchema(MAX_EMOJI_NAME_LENGTH),
    keywords: keywordsOf(textSchema(MAX_EMOJI_KEYWORD_LENGTH)),
    image: emojiImageVersionSchema.optional(),
    deleted: z.literal(true).optional(),
    replacement: readEmojiSchema,
  })
  .refine((emoji) => (emoji.deleted === true) === (emoji.image === undefined), 'image_of_a_live_emoji')
  .refine((emoji) => emoji.deleted === true || emoji.replacement === undefined, 'replacement_of_a_live_emoji');
export type GroupEmoji = z.infer<typeof groupEmojiSchema>;

// Name and keywords as typed in the app: trimmed, refused with a control character.
const enteredNameSchema = enteredTextSchema(MAX_EMOJI_NAME_LENGTH);
const enteredKeywordsSchema = keywordsOf(enteredTextSchema(MAX_EMOJI_KEYWORD_LENGTH));

/**
 * Emoji imported from the app (`POST /api/groups/:token/emoji`, the image sent beside these fields). Its id is drawn by the phone, so that a request
 * sent again after a lost answer finds the emoji it created instead of adding a second one.
 */
export const newGroupEmojiSchema = z.strictObject({ id: groupEmojiIdSchema, name: enteredNameSchema, keywords: enteredKeywordsSchema });
export type NewGroupEmoji = z.infer<typeof newGroupEmojiSchema>;

/** Fields of an emoji of the group changed from the app (`PATCH /api/groups/:token/emoji/:id`), at least one; those left out stay as they are. */
export const groupEmojiUpdateSchema = z
  .strictObject({ name: enteredNameSchema.optional(), keywords: enteredKeywordsSchema.optional() })
  .refine((update) => Object.values(update).some((value) => value !== undefined), 'nothing_to_update');
export type GroupEmojiUpdate = z.infer<typeof groupEmojiUpdateSchema>;

/**
 * The emoji to show for one chosen in the app: an emoji of the group deleted gives its replacement, `undefined` for none (the app then shows the
 * default emoji), as does one unknown to the group; a replacement always names an emoji alive, so one step is enough.
 */
export function resolveEmoji(emoji: Emoji, groupEmoji: readonly GroupEmoji[]): Emoji | undefined {
  if (typeof emoji === 'string') {
    return emoji;
  }
  const known = groupEmoji.find((entry) => entry.id === emoji.group);
  return known?.deleted === true ? known.replacement : known === undefined ? undefined : emoji;
}

/** Deletion of an emoji of the group (`DELETE /api/groups/:token/emoji/:id`): the emoji that replaces it where it is used, or `null` for none. */
export const groupEmojiDeletionSchema = z.strictObject({ replacement: emojiSchema.nullable() });
export type GroupEmojiDeletion = z.infer<typeof groupEmojiDeletionSchema>;
