import { fullEntry } from './completion.ts';
import { computeEffect, type Effect } from './effect.ts';
import type { Entry } from './entry.ts';
import type { OperationId } from './ids.ts';

/** What the rule of the balances reads of the current version of an operation: its entry, none once deleted, and the expense an income gives money back on. */
export interface CurrentVersion {
  readonly id: OperationId;
  readonly entry?: Entry | undefined;
  readonly refundOf?: OperationId | undefined;
}

/**
 * Where an operation stands in the balances: it counts (`counted`); it is deleted, or an income on an expense deleted, which goes with it (`deleted`);
 * an expense to complete (`to_complete`); or an income on an expense to complete, which waits with it (`awaiting`) (docs/decisions/revenus.md).
 */
export type Standing = 'counted' | 'deleted' | 'to_complete' | 'awaiting';

/**
 * The standing of an operation among the current versions of every operation of the group, `current`. An income on an expense missing from them counts:
 * a phone may know the income before the expense.
 */
export function balanceStandings(current: Iterable<CurrentVersion>): (version: CurrentVersion) => Standing {
  const deleted = new Set<OperationId>();
  const toComplete = new Set<OperationId>();
  for (const { id, entry } of current) {
    if (entry === undefined) {
      deleted.add(id);
    } else if (fullEntry(entry) === undefined) {
      toComplete.add(id);
    }
  }
  return ({ entry, refundOf }) => {
    if (entry === undefined || (refundOf !== undefined && deleted.has(refundOf))) {
      return 'deleted';
    }
    if (fullEntry(entry) === undefined) {
      return 'to_complete';
    }
    return refundOf !== undefined && toComplete.has(refundOf) ? 'awaiting' : 'counted';
  };
}

/**
 * The effects of the operations that count in the balances, from the current version of every operation of the group: what `computeBalances` and the
 * suggested transfers read. The phone reaches the same ones through `balanceStandings`, which also sorts what does not count for its screens.
 */
export function countedEffects(current: Iterable<CurrentVersion>): Effect[] {
  const versions = [...current];
  const standingOf = balanceStandings(versions);
  return versions.flatMap((version) => {
    const effect = version.entry === undefined ? undefined : computeEffect(version.id, version.entry);
    return effect !== undefined && standingOf(version) === 'counted' ? [effect] : [];
  });
}
