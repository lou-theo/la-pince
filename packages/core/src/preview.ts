import { z } from 'zod';

import { pngSize } from './groupEmoji.ts';

/** Size of the picture of a group's link preview, in pixels: the one the robots of previews expect for a large picture (`summary_large_image`). */
export const PREVIEW_WIDTH = 1200;
export const PREVIEW_HEIGHT = 630;
/** Largest picture of a preview, in bytes: the drawing weighs under 200 KB with an emoji of Unicode and under 350 KB with the most detailed image of an emoji of the group, so only a bug or a forged client reaches it. */
export const MAX_PREVIEW_BYTES = 400 * 1024;

/**
 * Version of the picture of a group's preview: 16 random bytes in base64url, drawn by the server for each picture sent. It names the stored picture
 * and its address, which never change.
 */
export const previewVersionSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{22}$/)
  .brand('PreviewVersion');
export type PreviewVersion = z.infer<typeof previewVersionSchema>;

/**
 * What a picture was drawn from, sent by the phone that drew it: `drawing`, the number of the app's drawing, raised when the drawing changes;
 * `source`, the print of what it shows (title, icon), computed by the app alone, the server keeping it as is. A phone draws the picture again when
 * the group's print differs from its own, or when its drawing is newer: a phone still running the previous app leaves a newer drawing of the same
 * title and icon alone, so that two versions of the app never draw in turn.
 */
const sourceShape = { drawing: z.coerce.number().int().min(1).max(1_000_000), source: z.string().regex(/^[A-Za-z0-9_-]{22}$/) };
export const previewSourceSchema = z.strictObject(sourceShape);
export type PreviewSource = z.infer<typeof previewSourceSchema>;

/**
 * The picture of a group's preview, in the group's answer of an instance that keeps photos, absent until a phone sends one. Tolerant of unknown
 * fields, as the rest of the group.
 */
export const groupPreviewSchema = z.object({ ...sourceShape, version: previewVersionSchema });
export type GroupPreview = z.infer<typeof groupPreviewSchema>;

/** Whether the server keeps these bytes as the picture of a preview: a PNG of `MAX_PREVIEW_BYTES` at most, of `PREVIEW_WIDTH` by `PREVIEW_HEIGHT`. */
export function isAcceptedPreview(bytes: Uint8Array): boolean {
  if (bytes.length > MAX_PREVIEW_BYTES) {
    return false;
  }
  const size = pngSize(bytes);
  return size?.width === PREVIEW_WIDTH && size.height === PREVIEW_HEIGHT;
}
