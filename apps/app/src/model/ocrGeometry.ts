import {
  MAX_CAPTURE_WIDTH,
  MAX_OCR_LINES,
  MAX_OCR_TEXT_LENGTH,
  MAX_OCR_WORDS,
  type OcrBox,
  type OcrInk,
  type OcrLine,
  type OcrWord,
  PRICE_BAND_START,
} from '@la-pince/core';

import { reductionSides } from './photo.ts';

/** Height of the slices a very tall capture is read in, and how much two slices that follow overlap, in pixels of the capture. */
export const SLICE_HEIGHT = 3_000;
export const SLICE_OVERLAP = 150;

/** How much the band of the prices is enlarged to be read (docs/architecture/ticket.md). */
export const PRICE_BAND_SCALE = 2;

/** Pixels of a canvas drawn to be read, under the 16 777 216 of Safari on iPhone, past which it draws nothing. */
export const MAX_CANVAS_PIXELS = 16_000_000;

/**
 * Qualities a kept capture is encoded at, one after the other, until it weighs what the server keeps: 60 (docs/decisions/import-de-ticket.md, point
 * 18), under 125 KB for every capture tried; the lower ones for a very long capture only.
 */
export const KEPT_CAPTURE_QUALITIES = [0.6, 0.45, 0.3] as const;

/**
 * A slice of a capture, read on its own: from `top` to `bottom`. A line read on it is kept when its middle lies between `keepFrom` and `keepTo`,
 * which share each overlap at its middle: a line cut by the edge of a slice is whole on the other, if under `SLICE_OVERLAP` high.
 */
export interface Slice {
  readonly top: number;
  readonly bottom: number;
  readonly keepFrom: number;
  readonly keepTo: number;
}

/** The slices of a capture `height` pixels high: one for a usual screenshot, slices that overlap for a very tall one (a long scrolling capture). */
export function captureSlices(height: number): Slice[] {
  const bounds: { top: number; bottom: number }[] = [];
  let top = 0;
  for (;;) {
    const bottom = Math.min(top + SLICE_HEIGHT, height);
    bounds.push({ top, bottom });
    if (bottom === height) {
      break;
    }
    top = bottom - SLICE_OVERLAP;
  }
  const half = SLICE_OVERLAP / 2;
  return bounds.map(({ top: from, bottom: to }, index) => ({
    top: from,
    bottom: to,
    keepFrom: index === 0 ? 0 : from + half,
    keepTo: index === bounds.length - 1 ? height : to - half,
  }));
}

/** An area of the capture drawn on a canvas to be read, `scale` times its size in the capture. */
export interface Drawing {
  readonly area: OcrBox;
  readonly scale: number;
}

/** The area drawn at `scale`, or smaller when the canvas would pass `MAX_CANVAS_PIXELS` (a photo of many megapixels rather than a screenshot). */
export function drawingOf(area: OcrBox, scale: number): Drawing {
  const pixels = (area.x1 - area.x0) * (area.y1 - area.y0);
  return { area, scale: Math.min(scale, Math.sqrt(MAX_CANVAS_PIXELS / pixels)) };
}

/** Size of the canvas of a drawing, one pixel at least. */
export function canvasSize({ area, scale }: Drawing): { readonly width: number; readonly height: number } {
  return { width: Math.max(1, Math.round((area.x1 - area.x0) * scale)), height: Math.max(1, Math.round((area.y1 - area.y0) * scale)) };
}

/** The whole width of a capture `width` pixels wide, from `top` to `bottom`. */
export function pageArea(width: number, top: number, bottom: number): OcrBox {
  return { x0: 0, y0: top, x1: width, y1: bottom };
}

/** The band of the prices from `top` to `bottom`: the right part of the capture, from `PRICE_BAND_START` of its width. */
export function priceBandArea(width: number, top: number, bottom: number): OcrBox {
  return { x0: Math.round(width * PRICE_BAND_START), y0: top, x1: width, y1: bottom };
}

/** What the engine gives of a box, a word, a line and a block (Tesseract.js 7, read with `{ blocks: true }`), in the pixels of its canvas. */
export interface EngineBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}
export interface EngineWord {
  readonly text: string;
  readonly confidence: number;
  readonly bbox: EngineBox;
}
export interface EngineLine extends EngineWord {
  readonly words: readonly EngineWord[];
}
export interface EngineBlock {
  readonly paragraphs: readonly { readonly lines: readonly EngineLine[] }[];
}

/** A box of the canvas brought back to the pixels of the capture, inside the area drawn. */
export function toCapture(box: EngineBox, { area, scale }: Drawing): OcrBox {
  const x = (value: number) => Math.min(area.x1, Math.max(area.x0, area.x0 + value / scale));
  const y = (value: number) => Math.min(area.y1, Math.max(area.y0, area.y0 + value / scale));
  return { x0: x(box.x0), y0: y(box.y0), x1: x(box.x1), y1: y(box.y1) };
}

/** The text trimmed and cut to what the core takes, never between the two halves of a character outside the basic plane. */
function boundedText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_OCR_TEXT_LENGTH) {
    return trimmed;
  }
  const cut = trimmed.slice(0, MAX_OCR_TEXT_LENGTH);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** The engine's confidence within 0 to 100, which it may pass on a line it barely read. */
function boundedConfidence(confidence: number): number {
  return Number.isFinite(confidence) ? Math.min(100, Math.max(0, confidence)) : 0;
}

function adaptWord(word: EngineWord, drawing: Drawing, ink: OcrInk | undefined): OcrWord {
  return {
    text: boundedText(word.text),
    box: toCapture(word.bbox, drawing),
    confidence: boundedConfidence(word.confidence),
    ...(ink === undefined ? {} : { ink }),
  };
}

/**
 * The lines the engine read on a drawing, in the pixels of the capture and within the bounds of `receiptCaptureOcrSchema`: lines and words without
 * text dropped, those whose middle falls outside the slice's share (`keepFrom` to `keepTo`) left to the slice next to it. `inkOf` gives the ink
 * of the words of a line kept, in their order (`measureLine`), the page only; its error stops the adaptation, for the caller to adapt again without.
 */
export function adaptLines(
  blocks: readonly EngineBlock[],
  drawing: Drawing,
  slice: Slice,
  inkOf?: (line: EngineLine) => readonly (OcrInk | undefined)[],
): OcrLine[] {
  const lines: OcrLine[] = [];
  for (const line of blocks.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines))) {
    const box = toCapture(line.bbox, drawing);
    const middle = (box.y0 + box.y1) / 2;
    const text = boundedText(line.text);
    if (text === '' || middle < slice.keepFrom || middle >= slice.keepTo) {
      continue;
    }
    const inks = inkOf?.(line) ?? [];
    const words = line.words
      .map((word, index) => adaptWord(word, drawing, inks[index]))
      .filter((word) => word.text !== '')
      .slice(0, MAX_OCR_WORDS);
    lines.push({ text, box, confidence: boundedConfidence(line.confidence), words });
  }
  return lines;
}

/** The lines of all the slices, top first, cut to what the core takes. */
export function joinSlices(slices: readonly (readonly OcrLine[])[]): OcrLine[] {
  return slices.flat().slice(0, MAX_OCR_LINES);
}

/** The sizes a capture goes through on its way to `MAX_CAPTURE_WIDTH` wide, halved as a photo is (`reductionSides`), the last being the kept one. */
export function keptCaptureSizes(width: number, height: number): { readonly width: number; readonly height: number }[] {
  return reductionSides(width, MAX_CAPTURE_WIDTH).map((side) => ({ width: side, height: Math.max(1, Math.round((height * side) / width)) }));
}
