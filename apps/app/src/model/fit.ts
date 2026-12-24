/** Widths of what stands on one line, in pixels. */
export interface Line {
  /** Between two items. */
  readonly gap: number;
  /** What the line has for them all. */
  readonly room: number;
  /** What « +N », the count of those left out, takes in their place. */
  readonly more: number;
}

/** How many items hold on a line, from the first: all of them, or as many as leave its place to « +N », the first one always. */
export function fitting(widths: readonly number[], { gap, room, more }: Line): number {
  const ends = widths.map((_, index) => widths.slice(0, index + 1).reduce((sum, width) => sum + width, index * gap));
  if (ends.every((end) => end <= room)) {
    return widths.length;
  }
  return Math.max(ends.filter((end) => end + gap + more <= room).length, 1);
}
