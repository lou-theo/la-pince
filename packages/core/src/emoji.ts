import { z } from 'zod';

import { groupEmojiIdSchema } from './ids.ts';

// Far above the longest emoji sequence of Unicode (a kiss with two skin tones, 10 code points, zod counting code points): bounds what one emoji
// makes the server store.
const MAX_STANDARD_EMOJI_LENGTH = 64;

// Only characters that make up emoji: pictographs, components (joiner, variation selector, skin tones, regional indicators, tags, keycap) and the
// digits, `#` and `*` of a keycap. Properties rather than the list of Unicode's emoji, so that an emoji newer than the server or the phone that
// reads it is still accepted: a revision refused for its emoji would leave the outbox, expense included.
const EMOJI_CHARACTERS = /^[\p{Emoji}\p{Emoji_Component}\p{Extended_Pictographic}]+$/u;
// At least one character that draws an emoji, so that digits alone (“1”, which `\p{Emoji}` holds) are refused.
const DRAWS_AN_EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}⃣]/u;

/** An emoji of Unicode as the phone shows it (“🍕”, “🇫🇷”, “1️⃣”), stored as its characters. */
export const standardEmojiSchema = z.string().max(MAX_STANDARD_EMOJI_LENGTH).regex(EMOJI_CHARACTERS).regex(DRAWS_AN_EMOJI).brand('StandardEmoji');
export type StandardEmoji = z.infer<typeof standardEmojiSchema>;

/**
 * An emoji chosen in the app: one of Unicode, as its characters, or an emoji of the group, by its identifier (`{ group }`). The emoji of the group
 * may be unknown or deleted: never refused for that, the app showing its replacement or the default emoji.
 */
export const emojiSchema = z.union([standardEmojiSchema, z.strictObject({ group: groupEmojiIdSchema })]);
export type Emoji = z.infer<typeof emojiSchema>;

/**
 * An emoji as a phone reads it from the server: one of a kind it does not know (added by a newer app) is left out rather than refused, so that it
 * never makes the phone refuse the whole page of changes or the group. Only an emoji, which no computation reads, can be left out that way.
 */
export const readEmojiSchema = emojiSchema.optional().catch(undefined);

/** One text per emoji, an emoji of Unicode and one of the group never meeting, so that emoji compare by it. */
export const emojiKey = (emoji: Emoji): string => (typeof emoji === 'string' ? emoji : `group:${emoji.group}`);
