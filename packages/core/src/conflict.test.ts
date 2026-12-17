import { describe, expect, it } from 'vitest';

import { conflictSchema } from './conflict.ts';

describe('conflictSchema', () => {
  it('holds the one conflict the comparison never gives, told by who looks the base up', () => {
    expect(conflictSchema.parse({ kind: 'unknown_base' })).toStrictEqual({ kind: 'unknown_base' });
  });

  it('refuses a conflict without what the app needs to say it, or with more', () => {
    for (const conflict of [
      { kind: 'total_changed', before: 6_000 },
      { kind: 'answered_since', members: [] },
      { kind: 'item_removed', item: { label: 'Calzone', amount: 1_200 } },
      { kind: 'item_removed', item: { id: 'calzone', amount: 1_200, members: [] } },
      { kind: 'both_changed', field: 'title' },
      { kind: 'deleted', reason: 'typo' },
    ]) {
      expect(conflictSchema.safeParse(conflict).success).toBe(false);
    }
  });
});
