import { groupTokenSchema } from '@la-pince/core';
import { z } from 'zod';

/** Where the removals begun and not finished are kept, so that a removal stopped halfway (app killed) ends at the next start. */
export const removalsKey = 'la-pince:removals';

/** What is left to do, in this order, once the group is out of the list: its notifications, its database, the answers kept for it. */
export const removalSteps = ['notifications', 'database', 'caches'] as const;
export type RemovalStep = (typeof removalSteps)[number];

const removalSchema = z.object({ token: groupTokenSchema, step: z.enum(removalSteps) });
export type Removal = z.infer<typeof removalSchema>;

// Where the browser refuses to write it (storage full or refused), the journal lives for the page, as the list of groups does, and is read from here
// while it does: the stored one, still readable, misses the removal.
let memory: string | undefined;

export function readJournal(): Removal[] {
  let raw: string | null = memory ?? null;
  if (memory === undefined) {
    try {
      raw = localStorage.getItem(removalsKey);
    } catch {
      raw = null;
    }
  }
  let stored: unknown;
  try {
    stored = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  return (Array.isArray(stored) ? stored : []).flatMap((entry) => {
    const parsed = removalSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Writes the journal `change` gives from the one stored now, read again just before. */
export function updateJournal(change: (removals: Removal[]) => Removal[]): void {
  const raw = JSON.stringify(change(readJournal()));
  try {
    localStorage.setItem(removalsKey, raw);
    memory = undefined;
  } catch {
    memory = raw;
  }
}

/** The tokens of the removals not ended yet, which the take-over of an older app's groups leaves out. */
export const pendingRemovals = (): readonly string[] => readJournal().map((removal) => removal.token);
