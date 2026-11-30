import { isAcceptedEmojiImage } from '@la-pince/core';

import { fitInSquare, hasOpaqueEdges } from '../model/groupEmoji.ts';
import { reductionSides } from '../model/photo.ts';
import { decode, type ReduceError } from './reducePhoto.ts';

/** A picture made into the image of an emoji of the group, with what the screen to import says of it. */
export interface ReducedEmoji {
  /** The PNG the server keeps. */
  readonly image: Blob;
  /** Side of its square, in pixels. */
  readonly side: number;
  /** Whether the picture was made smaller, a smaller one being never enlarged. */
  readonly reduced: boolean;
  /** Whether the picture has a background, said as a warning that never blocks the import (`hasOpaqueEdges`). */
  readonly opaque: boolean;
}

export type ReduceEmojiResult = ({ readonly ok: true } & ReducedEmoji) | { readonly ok: false; readonly error: ReduceError };

const toPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png');
  });

/**
 * A picture chosen on the phone made into the image of an emoji of the group (decision `docs/decisions/emoji.md`, point 12): whole, its longest side
 * brought down to `MAX_EMOJI_IMAGE_SIDE` and never up, centered in a square whose margins stay transparent, encoded as a PNG, without a background
 * added nor its EXIF. Of an animated GIF, the browser decodes the first image only.
 */
export async function reduceEmoji(file: Blob): Promise<ReduceEmojiResult> {
  const decoded = await decode(file);
  if (decoded === undefined || decoded.width === 0 || decoded.height === 0) {
    return { ok: false, error: 'unreadable' };
  }
  const fitted = fitInSquare(decoded.width, decoded.height);
  let pixels: Uint8ClampedArray;
  const square = document.createElement('canvas');
  try {
    const longest = Math.max(decoded.width, decoded.height);
    // Halved on canvases of their own while more than twice too large, as a photo is, then drawn once into the square.
    let source = decoded.source;
    let from = { width: decoded.width, height: decoded.height };
    for (const side of reductionSides(longest, fitted.side).slice(0, -1)) {
      const next = document.createElement('canvas');
      next.width = Math.max(1, Math.round((decoded.width * side) / longest));
      next.height = Math.max(1, Math.round((decoded.height * side) / longest));
      const context = next.getContext('2d');
      if (context === null) {
        return { ok: false, error: 'not_encoded' };
      }
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, from.width, from.height, 0, 0, next.width, next.height);
      source = next;
      from = { width: next.width, height: next.height };
    }
    square.width = fitted.side;
    square.height = fitted.side;
    const context = square.getContext('2d');
    if (context === null) {
      return { ok: false, error: 'not_encoded' };
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, from.width, from.height, fitted.x, fitted.y, fitted.width, fitted.height);
    pixels = context.getImageData(0, 0, fitted.side, fitted.side).data;
  } finally {
    decoded.close();
  }
  const blob = await toPng(square);
  if (blob?.type !== 'image/png' || !isAcceptedEmojiImage(new Uint8Array(await blob.arrayBuffer()))) {
    return { ok: false, error: 'not_encoded' };
  }
  return { ok: true, image: blob, side: fitted.side, reduced: fitted.reduced, opaque: hasOpaqueEdges(pixels, fitted) };
}
