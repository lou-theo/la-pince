import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { longLines, MAX_LINE_LENGTH } from './longLines.ts';

describe('longLines', () => {
  it('reports each line over the limit with its number and its length', () => {
    expect(longLines(['short', 'x'.repeat(11), '', 'y'.repeat(12)].join('\n'), 10)).toStrictEqual([
      { line: 2, length: 11 },
      { line: 4, length: 12 },
    ]);
  });

  it('accepts a line at the limit', () => {
    expect(longLines('x'.repeat(MAX_LINE_LENGTH))).toStrictEqual([]);
    expect(longLines('x'.repeat(MAX_LINE_LENGTH + 1))).toStrictEqual([{ line: 1, length: MAX_LINE_LENGTH + 1 }]);
  });
});

describe('architecture docs', () => {
  it('keep every line under the limit: one fact per paragraph, a new fact in a new paragraph', () => {
    const docs = new URL('../../../docs/', import.meta.url);
    const files = [
      'architecture.md',
      ...readdirSync(new URL('architecture/', docs), { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.md'))
        .map((name) => `architecture/${name}`),
    ];

    const found = files.flatMap((file) =>
      longLines(readFileSync(new URL(file, docs), 'utf8')).map(
        ({ line, length }) => `docs/${file}:${String(line)} holds ${String(length)} characters`,
      ),
    );

    expect(files.length).toBeGreaterThan(1);
    expect(found).toStrictEqual([]);
  });
});
