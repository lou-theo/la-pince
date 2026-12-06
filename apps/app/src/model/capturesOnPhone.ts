import type { CaptureVersion, Change, Operation, OperationId } from '@la-pince/core';

/** A capture as the server names it: the operation it is kept under, and its version. */
export interface CaptureAddress {
  readonly operation: OperationId;
  readonly version: CaptureVersion;
}

// A deletion has no entry, and cites no capture.
const citedBy = (revision: Change | Operation): readonly CaptureVersion[] =>
  'entry' in revision ? (revision.captures ?? []).map((capture) => capture.version) : [];

/**
 * The captures the phone keeps: those the current revision of each operation cites, the newest revisions
 * first, `max` at most. The revisions entered on this phone and not yet acknowledged come first, the last entered first, being newer than any read;
 * then those read, by decreasing seq; the captures of a revision in the order it cites them.
 */
export function capturesOnPhone(changes: ReadonlyMap<OperationId, Change>, outbox: readonly Operation[], max: number): CaptureAddress[] {
  const seen = new Set<OperationId>();
  const revisions: (Change | Operation)[] = [];
  for (const revision of [...[...outbox].reverse(), ...[...changes.values()].sort((a, b) => b.seq - a.seq)]) {
    if (!seen.has(revision.id)) {
      seen.add(revision.id);
      revisions.push(revision);
    }
  }
  return revisions.flatMap((revision) => citedBy(revision).map((version) => ({ operation: revision.id, version }))).slice(0, max);
}
