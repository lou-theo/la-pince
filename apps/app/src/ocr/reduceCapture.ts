import { canvasSize, type Drawing, KEPT_CAPTURE_QUALITIES, keptCaptureSizes, MAX_KEPT_CAPTURE_BYTES } from '../model/ocrGeometry.ts';
import { decode, type Decoded, type ReduceError } from '../screens/reducePhoto.ts';

/** A capture decoded by the browser, turned as its EXIF says; a HEIC capture decodes where the browser can (Safari), else is `undefined`. */
export async function decodeCapture(file: Blob): Promise<Decoded | undefined> {
  const decoded = await decode(file);
  if (decoded !== undefined && (decoded.width === 0 || decoded.height === 0)) {
    decoded.close();
    return undefined;
  }
  return decoded;
}

/**
 * An area of the capture drawn alone on a canvas at its scale, on white: the engine reads a whole image, its `rectangle` option neither crops nor
 * enlarges, and a transparent capture would read as black. The caller empties the canvas once read (`releaseCanvas`), Safari keeping its memory.
 */
export function drawArea(capture: Decoded, drawing: Drawing): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const size = canvasSize(drawing);
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('no_canvas');
  }
  const { area } = drawing;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, size.width, size.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(capture.source, area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0, 0, 0, size.width, size.height);
  return canvas;
}

/** Gives back the memory of a canvas now (iPhone caps the canvases of a page in all), without waiting for the collector. */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** The capture kept with an expense: a JPEG of `MAX_KEPT_CAPTURE_BYTES` at most, and its size in pixels. */
export interface KeptCapture {
  readonly jpeg: Uint8Array<ArrayBuffer>;
  readonly width: number;
  readonly height: number;
}

export type ReduceCaptureResult = ({ readonly ok: true } & KeptCapture) | { readonly ok: false; readonly error: ReduceError };

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });

/**
 * A capture made into the one kept with its expense (docs/decisions/import-de-ticket.md, points 18 and 21): `KEPT_CAPTURE_WIDTH` wide at most,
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
    let from = { width: decoded.width, height: decoded.height };
    for (const size of keptCaptureSizes(decoded.width, decoded.height)) {
      const next = document.createElement('canvas');
      next.width = size.width;
      next.height = size.height;
      const context = next.getContext('2d');
      if (context === null) {
        return { ok: false, error: 'not_encoded' };
      }
      context.fillStyle = '#fff';
      context.fillRect(0, 0, size.width, size.height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, from.width, from.height, 0, 0, size.width, size.height);
      if (canvas !== undefined) {
        releaseCanvas(canvas);
      }
      canvas = next;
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
      const blob = await toJpeg(canvas, quality);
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
