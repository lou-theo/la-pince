import { z } from 'zod';

import { isWellFormed } from './text.ts';

// What the phone's OCR engine read on one capture of a receipt: types only, with nothing of the engine, so that the core reads a capture as a pure
// function. The app adapts the engine's output to these types.

/** Rectangle in pixels of the original capture, origin at the top left, y downwards. */
export interface OcrBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/**
 * What the pixels of a word's box say of its text, each a whole number from 0 to 100, measured by the app on the page read: `contrast`, how far
 * the text stands from the background of its box, whatever the theme (100 black on white or white on black, about 50 a mid grey on either);
 * `chroma`, how coloured the text is (0 for grey, black or white); `fill`, the share of the box the text covers (a letter leaves most of its box
 * empty, an emoji fills it).
 */
export interface OcrInk {
  readonly contrast: number;
  readonly chroma: number;
  readonly fill: number;
}

/** A word read, with its box and the engine's confidence, from 0 to 100; `ink` when the app could read the pixels of its box. */
export interface OcrWord {
  readonly text: string;
  readonly box: OcrBox;
  readonly confidence: number;
  readonly ink?: OcrInk;
}

/** A line as the engine grouped it: one row of a receipt can come as one line or as several (label, price), which the reader regroups. */
export interface OcrLine {
  readonly text: string;
  readonly box: OcrBox;
  readonly confidence: number;
  readonly words: readonly OcrWord[];
}

/** One reading of a capture: the area that was read, and its lines in the coordinates of the original capture. */
export interface OcrPass {
  readonly area: OcrBox;
  readonly lines: readonly OcrLine[];
}

/**
 * A capture read twice: the whole page, then the band of the prices at the right, enlarged and read with digits only, which mends prices the first
 * reading got wrong. Both passes give their boxes in the pixels of the original capture.
 */
export interface ReceiptCaptureOcr {
  readonly width: number;
  readonly height: number;
  readonly page: OcrPass;
  /** `null` when the second reading failed. */
  readonly prices: OcrPass | null;
  /**
   * When the capture was taken (`File.lastModified`), in ISO 8601 with the phone's offset (`2026-12-04T20:41:00+01:00`), so that its first ten
   * characters give the local day: « Hier » and « Aujourd'hui » on a receipt count from it.
   */
  readonly modifiedAt?: string;
}

// Far above what a screenshot holds (about a hundred lines of a few words), low enough to keep a reading sent to the server small; the app's
// adapter cuts what the engine read to them.
export const MAX_OCR_LINES = 500;
export const MAX_OCR_WORDS = 100;
export const MAX_OCR_TEXT_LENGTH = 500;

/** Where the band of the prices starts, as a share of the capture's width: the app reads it from there, the core's fixtures lay it out so. */
export const PRICE_BAND_START = 0.55;

const coordinateSchema = z.number().nonnegative();
const ocrBoxSchema = z.strictObject({ x0: coordinateSchema, y0: coordinateSchema, x1: coordinateSchema, y1: coordinateSchema });
const ocrTextSchema = z.string().max(MAX_OCR_TEXT_LENGTH).refine(isWellFormed, 'malformed_text');
const shareSchema = z.number().min(0).max(100);
const inkShareSchema = shareSchema.int();
const ocrInkSchema = z.strictObject({ contrast: inkShareSchema, chroma: inkShareSchema, fill: inkShareSchema });
const ocrWordSchema = z.strictObject({ text: ocrTextSchema, box: ocrBoxSchema, confidence: shareSchema, ink: ocrInkSchema.exactOptional() });
const ocrLineSchema = z.strictObject({
  text: ocrTextSchema,
  box: ocrBoxSchema,
  confidence: shareSchema,
  words: z.array(ocrWordSchema).max(MAX_OCR_WORDS),
});
const ocrPassSchema = z.strictObject({ area: ocrBoxSchema, lines: z.array(ocrLineSchema).max(MAX_OCR_LINES) });

/**
 * What the engine read on a capture, checked with bounds on its size. Typed by the interfaces above, which the app's adapter was written against,
 * rather than inferred: the annotation keeps both in step.
 */
export const receiptCaptureOcrSchema: z.ZodType<ReceiptCaptureOcr> = z.strictObject({
  width: z.number().positive(),
  height: z.number().positive(),
  page: ocrPassSchema,
  prices: ocrPassSchema.nullable(),
  // An instant in UTC (“Z”) would give the day at Greenwich, a day off for a capture taken after midnight in Paris.
  modifiedAt: z.iso
    .datetime({ offset: true })
    .refine((instant) => !instant.endsWith('Z'), 'offset_required')
    .exactOptional(),
});
