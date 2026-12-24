import {
  type Emoji,
  type EmojiImageVersion,
  type GroupEmoji,
  type GroupEmojiId,
  type GroupPreview,
  PREVIEW_HEIGHT,
  PREVIEW_WIDTH,
  type PreviewSource,
} from '@la-pince/core';

import { groupEmojiById, iconOf } from './emojiDisplay.ts';

/** Number of the drawing of the picture of a link preview (`drawPreview.ts`): raised at each change of the drawing, so that phones draw it again. */
export const PREVIEW_DRAWING = 3;

/** What the picture shows: the group's title, and its icon, by its characters or the address of a version of its image, absent without an icon. */
export interface PreviewContent {
  readonly title: string;
  readonly emoji?: { readonly text: string } | { readonly image: string; readonly version: EmojiImageVersion };
}

/**
 * What the picture of a group shows, its icon as the app shows it (an emoji of the group deleted giving its replacement, one unknown none).
 * `imageOf` gives the address of a version of the image of an emoji of the group.
 */
export function previewContent(
  title: string,
  icon: Emoji | undefined,
  groupEmoji: readonly GroupEmoji[],
  imageOf: (emoji: GroupEmojiId, image: EmojiImageVersion) => string,
): PreviewContent {
  const shown = iconOf(icon, groupEmoji);
  if (shown === undefined) {
    return { title };
  }
  if (typeof shown === 'string') {
    return { title, emoji: { text: shown } };
  }
  const known = groupEmojiById(shown.group, groupEmoji);
  // A resolved emoji of the group is alive, with its image, unless the group does not know it.
  return known?.image === undefined ? { title } : { title, emoji: { image: imageOf(known.id, known.image), version: known.image } };
}

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * The print of what the picture shows, with the number of the drawing: the first 11 bytes of the SHA-256 of the title and the characters of the
 * emoji or the version of its image, in hexadecimal (the 22 characters of `previewSourceSchema`). Neither the address of the image, which names the
 * link's token, nor the shape of `PreviewContent` enter it: a new link or another version of the app showing the same group keeps the print, so that
 * phones never redraw it in turn.
 */
export async function previewSource(content: PreviewContent): Promise<PreviewSource> {
  const icon = content.emoji === undefined ? null : 'text' in content.emoji ? { text: content.emoji.text } : { image: content.emoji.version };
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([content.title, icon])));
  return { drawing: PREVIEW_DRAWING, source: hex(new Uint8Array(digest, 0, 11)) };
}

/**
 * Whether this phone draws the group's picture again: none yet, one of another content, or one of an older drawing. One of a newer drawing of the
 * same content is left alone (`previewSourceSchema`).
 */
export function previewIsStale(preview: GroupPreview | undefined, wanted: PreviewSource): boolean {
  return preview?.source !== wanted.source || preview.drawing < wanted.drawing;
}

/**
 * Where the drawing puts each thing, in pixels of the picture. With an icon, the group first: its emoji large above the title, the logo small in the
 * top left corner; without one, the logo takes the place of the emoji.
 */
export const PREVIEW_LAYOUT = {
  width: PREVIEW_WIDTH,
  height: PREVIEW_HEIGHT,
  withIcon: { logo: { x: 30, y: 24, side: 174 }, emoji: { x: 600, y: 260, size: 288 }, titleY: 488 },
  withoutIcon: { logo: { x: 375, y: 47, side: 450 }, titleY: 543 },
  title: { size: 66, smallest: 42, maxWidth: 1080 },
} as const;

/**
 * The title as drawn: at the largest size that holds in the width, down to the smallest, then cut with an ellipsis at that size. `measure` gives the
 * width of a text at a size.
 */
export function fitTitle(title: string, measure: (text: string, size: number) => number): { readonly text: string; readonly size: number } {
  const { size, smallest, maxWidth } = PREVIEW_LAYOUT.title;
  const width = measure(title, size);
  if (width <= maxWidth) {
    return { text: title, size };
  }
  const fitted = Math.max(smallest, Math.floor((size * maxWidth) / width));
  // The size scaled down, else the smallest: a width not quite proportional to the size (kerning) never cuts a title that holds.
  for (const tried of new Set([fitted, smallest])) {
    if (measure(title, tried) <= maxWidth) {
      return { text: title, size: tried };
    }
  }
  // Characters as the reader sees them, an emoji or an accent never cut in two.
  const characters = [...new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(title)].map(({ segment }) => segment);
  let kept = characters.length;
  while (kept > 0 && measure(`${characters.slice(0, kept).join('').trimEnd()}…`, smallest) > maxWidth) {
    kept -= 1;
  }
  return { text: `${characters.slice(0, kept).join('').trimEnd()}…`, size: smallest };
}
