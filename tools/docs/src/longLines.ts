/** Longest line the architecture docs may hold: past it, a paragraph carries several facts and two PRs that each add one collide on the same line. */
export const MAX_LINE_LENGTH = 800;

export interface LongLine {
  line: number;
  length: number;
}

export function longLines(text: string, max = MAX_LINE_LENGTH): LongLine[] {
  return text
    .split('\n')
    .map((content, index) => ({ line: index + 1, length: content.length }))
    .filter(({ length }) => length > max);
}
