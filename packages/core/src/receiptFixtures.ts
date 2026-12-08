import { type OcrBox, type OcrInk, type OcrLine, type OcrWord, PRICE_BAND_START, type ReceiptCaptureOcr } from './receiptOcr.ts';

// Invented captures for the tests of the receipt reader, laid out like the receipts of the delivery apps: one row per line of text, the label at
// the left, the price aligned at the right, the options smaller and set in. Every content is invented.

/** A row of an invented capture. */
export interface FixtureRow {
  /** Text at the left, its words separated by spaces. */
  readonly text: string;
  /** Price printed in the column at the right. */
  readonly price?: string;
  /** What the reading of the page makes of the price: the printed price by default, `null` when it misses it. */
  readonly pageReads?: string | null;
  /** What the reading of the band of prices makes of it: the printed price by default, `null` when it misses it. */
  readonly bandReads?: string | null;
  /** Left edge of the text, in word heights. */
  readonly indent?: number;
  /** Height of its letters, as a share of a word height. */
  readonly size?: number;
  /** Space above the row, in word heights. */
  readonly space?: number;
  /** Ink of its words, label and price, as the app measures it; none by default, as when the app could not read the pixels. */
  readonly ink?: OcrInk;
  /** Ink of some of its words, by their text, rather than `ink`: an emoji, a quantity in grey. */
  readonly inks?: Readonly<Record<string, OcrInk>>;
}

// Inks measured on real receipts: black text, the grey of choices, a coloured emoji, a black one (a heart), which fills its box as no letter does.
export const BLACK_INK: OcrInk = { contrast: 97, chroma: 1, fill: 26 };
export const GREY_INK: OcrInk = { contrast: 66, chroma: 2, fill: 27 };
export const EMOJI_INK: OcrInk = { contrast: 61, chroma: 67, fill: 79 };
export const BLACK_EMOJI_INK: OcrInk = { contrast: 89, chroma: 0, fill: 62 };

export interface FixtureOptions {
  /** Size of the capture: every pixel multiplied by it. */
  readonly scale?: number;
  /** The page reading gives the label and the price as two lines, as some engines do; one line per row by default, as Tesseract on Uber Eats. */
  readonly splitPrice?: boolean;
  /** `false`: the second reading failed. */
  readonly band?: boolean;
  readonly modifiedAt?: string;
}

// A word height of 30 px and a width of 36 of them, the proportions of a phone's screenshot.
const WORD_HEIGHT = 30;
const WIDTH = 36;
const CHARACTER = 0.5;

type InkOf = (word: string) => OcrInk | undefined;

function laidOut(text: string, start: number, top: number, size: number, scale: number, inkOf: InkOf): OcrWord[] {
  const unit = WORD_HEIGHT * scale;
  let left = start;
  return text
    .split(' ')
    .filter((word) => word !== '')
    .map((word) => {
      const width = word.length * CHARACTER * size * unit;
      const box = { x0: left, y0: top, x1: left + width, y1: top + size * unit };
      left += width + CHARACTER * size * unit;
      const ink = inkOf(word);
      return ink === undefined ? { text: word, box, confidence: 90 } : { text: word, box, confidence: 90, ink };
    });
}

function rightAligned(text: string, top: number, size: number, scale: number, inkOf: InkOf): OcrWord[] {
  const unit = WORD_HEIGHT * scale;
  const width = text.length * CHARACTER * size * unit;
  return laidOut(text, (WIDTH - 1) * unit - width, top, size, scale, inkOf);
}

function line(words: readonly OcrWord[]): OcrLine[] {
  if (words.length === 0) {
    return [];
  }
  const box: OcrBox = {
    x0: Math.min(...words.map((word) => word.box.x0)),
    y0: Math.min(...words.map((word) => word.box.y0)),
    x1: Math.max(...words.map((word) => word.box.x1)),
    y1: Math.max(...words.map((word) => word.box.y1)),
  };
  return [{ text: words.map((word) => word.text).join(' '), box, confidence: 90, words }];
}

/** The two readings an engine would give of a capture showing `rows`, top to bottom. */
export function fixtureCapture(rows: readonly FixtureRow[], options: FixtureOptions = {}): ReceiptCaptureOcr {
  const scale = options.scale ?? 1;
  const unit = WORD_HEIGHT * scale;
  const width = WIDTH * unit;
  const page: OcrLine[] = [];
  const band: OcrLine[] = [];
  let top = 0;
  for (const row of rows) {
    const size = row.size ?? 1;
    top += (row.space ?? 1) * unit;
    const inkOf: InkOf = (word) => row.inks?.[word] ?? row.ink;
    const label = laidOut(row.text, (row.indent ?? 1) * unit, top, size, scale, inkOf);
    const pagePrice = row.pageReads === undefined ? row.price : row.pageReads;
    const bandPrice = row.bandReads === undefined ? row.price : row.bandReads;
    const pricedPage = pagePrice === undefined || pagePrice === null ? [] : rightAligned(pagePrice, top, size, scale, inkOf);
    if (options.splitPrice === true) {
      page.push(...line(label), ...line(pricedPage));
    } else {
      page.push(...line([...label, ...pricedPage]));
    }
    if (bandPrice !== undefined && bandPrice !== null) {
      band.push(...line(rightAligned(bandPrice, top, size, scale, () => undefined)));
    }
    top += size * unit;
  }
  const height = top + unit;
  const ocr = {
    width,
    height,
    page: { area: { x0: 0, y0: 0, x1: width, y1: height }, lines: page },
    prices: options.band === false ? null : { area: { x0: PRICE_BAND_START * width, y0: 0, x1: width, y1: height }, lines: band },
  };
  return options.modifiedAt === undefined ? ocr : { ...ocr, modifiedAt: options.modifiedAt };
}

const option = (text: string): FixtureRow => ({ text, indent: 3, size: 0.75, space: 0.4 });

/** A dish as Deliveroo shows it: “2 x Name”, the price of the whole row, then its options set in, without prices. */
export function deliverooDish(quantity: number, name: string, price: string, options: readonly string[] = []): FixtureRow[] {
  return [{ text: `${String(quantity)} x ${name}`, price }, ...options.map(option)];
}

/** A dish as Uber Eats shows it: “2 Name”, its price, then its options set in, with their extra written at their left, already in the price. */
export function uberEatsDish(quantity: number, name: string, price: string, options: readonly string[] = []): FixtureRow[] {
  return [{ text: `${String(quantity)} ${name}`, price }, ...options.map(option)];
}
