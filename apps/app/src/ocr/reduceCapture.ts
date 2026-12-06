import { MAX_KEPT_CAPTURE_BYTES, type OcrBox } from '@la-pince/core';

import { canvasSize, type Drawing, KEPT_CAPTURE_QUALITIES, keptCaptureSizes } from '../model/ocrGeometry.ts';
import { decode, type Decoded, type ReduceError, toBlob } from '../screens/reducePhoto.ts';

/** A capture decoded by the browser, turned as its EXIF says; a HEIC capture decodes where the browser can (Safari), else is `undefined`. */
export async function decodeCapture(file: Blob): Promise<Decoded | undefined> {
  const decoded = await decode(file);
  if (decoded !== undefined && (decoded.width === 0 || decoded.height === 0)) {
    decoded.close();
    return undefined;
  }
  return decoded;
}

/** Gives back the memory of a canvas now (iPhone caps the canvases of a page in all), without waiting for the collector. */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** `area` of `source` drawn on a new canvas of `width` × `height`, smoothed, on white (a transparent capture would read as black); `undefined` without canvas. */
function drawOnWhite(source: CanvasImageSource, area: OcrBox, width: number, height: number): HTMLCanvasElement | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) {
    releaseCanvas(canvas);
    return undefined;
  }
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0, 0, 0, width, height);
  return canvas;
}

/**
 * An area of the capture drawn alone on a canvas at its scale: the engine reads a whole image, its `rectangle` option neither crops nor enlarges.
 * The caller empties the canvas once read (`releaseCanvas`).
 */
export function drawArea(capture: Decoded, drawing: Drawing): HTMLCanvasElement {
  const size = canvasSize(drawing);
  const canvas = drawOnWhite(capture.source, drawing.area, size.width, size.height);
  if (canvas === undefined) {
    throw new Error('no_canvas');
  }
  return canvas;
}

/** The capture kept with an expense: a JPEG of `MAX_KEPT_CAPTURE_BYTES` at most, and its size in pixels. */
export interface KeptCapture {
  readonly jpeg: Uint8Array<ArrayBuffer>;
  readonly width: number;
  readonly height: number;
}

export type ReduceCaptureResult = ({ readonly ok: true } & KeptCapture) | { readonly ok: false; readonly error: ReduceError };

/**
 * A capture made into the one kept with its expense (docs/decisions/import-de-ticket.md, points 18 and 21): `MAX_KEPT_CAPTURE_WIDTH` wide at most,
 * height in proportion, never enlarged, encoded as JPEG at the first quality that fits under `MAX_KEPT_CAPTURE_BYTES`, without its EXIF. Reduced
 * after the reading, which is done on the original: the reduced one changed the reading of a fifth of the orders tried.
 */
export async function reduceCapture(file: Blob): Promise<ReduceCaptureResult> {
  const decoded = await decodeCapture(file);
  if (decoded === undefined) {
    return { ok: false, error: 'unreadable' };
  }
  let canvas: HTMLCanvasElement | undefined;
  try {
    let source: CanvasImageSource = decoded.source;
    let from: { readonly width: number; readonly height: number } = decoded;
    for (const size of keptCaptureSizes(decoded.width, decoded.height)) {
      const next = drawOnWhite(source, { x0: 0, y0: 0, x1: from.width, y1: from.height }, size.width, size.height);
      if (canvas !== undefined) {
        releaseCanvas(canvas);
      }
      canvas = next;
      if (next === undefined) {
        return { ok: false, error: 'not_encoded' };
      }
      source = next;
      from = size;
    }
  } finally {
    decoded.close();
  }
  if (canvas === undefined) {
    return { ok: false, error: 'not_encoded' };
  }
  try {
    for (const quality of KEPT_CAPTURE_QUALITIES) {
      const blob = await toBlob(canvas, quality);
      if (blob?.type !== 'image/jpeg') {
        return { ok: false, error: 'not_encoded' };
      }
      if (blob.size <= MAX_KEPT_CAPTURE_BYTES) {
        return { ok: true, jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
      }
    }
    return { ok: false, error: 'not_encoded' };
  } finally {
    releaseCanvas(canvas);
  }
}
