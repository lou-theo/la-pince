import type { OcrBox, OcrLine, OcrWord } from './receiptOcr.ts';

/** A row of a receipt: the words read at the same height, left to right, whatever lines the engine made of them. */
export interface ReceiptRowWords {
  readonly words: readonly OcrWord[];
  readonly box: OcrBox;
  readonly text: string;
  /** Median height of its words. */
  readonly height: number;
}

const height = (box: OcrBox) => box.y1 - box.y0;
const middle = (box: OcrBox) => (box.y0 + box.y1) / 2;

/** The median of `values`, 0 when there are none. */
export function median(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const central = sorted.slice(Math.floor((sorted.length - 1) / 2), Math.floor(sorted.length / 2) + 1);
  return central.reduce((sum, value) => sum + value, 0) / central.length;
}

/** The smallest box holding all of `boxes`, which must not be empty. */
export function unionBox(boxes: readonly OcrBox[]): OcrBox {
  return {
    x0: Math.min(...boxes.map((box) => box.x0)),
    y0: Math.min(...boxes.map((box) => box.y0)),
    x1: Math.max(...boxes.map((box) => box.x1)),
    y1: Math.max(...boxes.map((box) => box.y1)),
  };
}

/**
 * Height two boxes share, as a share of the lower of their heights: 1 when one lies within the other's height, 0 when they do not meet. Both have
 * some height, as `wordsOf` keeps only such words.
 */
export function verticalOverlap(left: OcrBox, right: OcrBox): number {
  const shared = Math.min(left.y1, right.y1) - Math.max(left.y0, right.y0);
  return Math.max(0, shared) / Math.min(height(left), height(right));
}

/** The words of `lines` that carry text, with a box of some height. */
export function wordsOf(lines: readonly OcrLine[]): OcrWord[] {
  return lines.flatMap((line) => line.words).filter((word) => word.text.trim() !== '' && height(word.box) > 0 && word.box.x1 > word.box.x0);
}

/** Median height of the words: the unit of every distance on a capture, so that the reading does not depend on its size in pixels. */
export function wordHeight(words: readonly OcrWord[]): number {
  return median(words.map((word) => height(word.box)));
}

function row(words: readonly OcrWord[]): ReceiptRowWords {
  const sorted = [...words].sort((left, right) => left.box.x0 - right.box.x0);
  return {
    words: sorted,
    box: unionBox(sorted.map((word) => word.box)),
    text: sorted.map((word) => word.text.trim()).join(' '),
    height: median(sorted.map((word) => height(word.box))),
  };
}

/**
 * The words grouped in rows, top to bottom: a word joins the row above when they share at least half of the lower height. Uber Eats comes as one
 * line per row, other engines split the label and the price, a tall price sits beside a small label: all end in the same row.
 */
export function groupRows(words: readonly OcrWord[]): ReceiptRowWords[] {
  const sorted = [...words].sort((left, right) => {
    const byHeight = middle(left.box) - middle(right.box);
    return byHeight === 0 ? left.box.x0 - right.box.x0 : byHeight;
  });
  const groups: OcrWord[][] = [];
  let current: OcrWord[] = [];
  for (const word of sorted) {
    if (current.length > 0 && verticalOverlap(unionBox(current.map((member) => member.box)), word.box) < 0.5) {
      groups.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) {
    groups.push(current);
  }
  return groups.map(row);
}
