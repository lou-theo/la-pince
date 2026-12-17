import { type Entry, type EntryItemV3, type EntryV2, entryV2Schema, type EntryV3, type FullEntry } from './entry.ts';
import type { MemberId } from './ids.ts';

/** What an expense to complete still misses (docs/decisions/depense-a-completer.md). */
export interface Completion {
  /** Nothing is missing: the expense counts in the balances and the statistics. */
  readonly complete: boolean;
  /** The separate amounts without members, discounts included, in the order of the entry. */
  readonly toAssign: readonly EntryItemV3[];
  /** What the fixed amounts and every separate amount above zero leave of the total, in cents. */
  readonly looseRest: number;
  /** What nobody took of the total: `looseRest` and the separate amounts above zero without members, in cents. */
  readonly left: number;
  /** The participants without a fixed amount nor a separate amount of their own, in the order of the entry. */
  readonly missing: readonly MemberId[];
  /** Who may complete it: those missing; when something is left though nobody is, every participant and payer. Nobody once complete. */
  readonly waitingFor: readonly MemberId[];
}

/**
 * The participants who have nothing of their own: no fixed amount, and no separate amount to pay besides common costs, a discount giving them nothing
 * to pay either. One shared with others is theirs too. A delivery alone, all given out, leaves nothing else to take: its members then miss nothing,
 * and a participant left out of it still does, so that nobody vanishes from the version 2. The only place that says so.
 */
function withoutOwn({ participants, lines, items = [] }: EntryV3, assigned: boolean): MemberId[] {
  const toPay = items.filter((item) => item.amount > 0);
  const commonAlone = assigned && lines.length === 0 && toPay.every((item) => item.common === true);
  const own = commonAlone ? toPay : toPay.filter((item) => item.common !== true);
  const served = new Set([...lines.map((line) => line.member), ...own.flatMap((item) => item.members)]);
  return participants.filter((member) => !served.has(member));
}

/**
 * What an expense entered in version 3 still misses: complete once all its total and discounts are given and each participant has something of their
 * own, or it is made of common costs alone that every participant shares.
 */
export function completionOf(entry: EntryV3): Completion {
  const items = entry.items ?? [];
  const toAssign = items.filter((item) => item.members.length === 0);
  const toPay = (list: readonly EntryItemV3[]) => list.reduce((sum, item) => sum + Math.max(item.amount, 0), 0);
  // Never below zero: the entry schema refuses amounts above the total.
  const looseRest = entry.total - toPay(items) - entry.lines.reduce((sum, line) => sum + line.amount, 0);
  const left = looseRest + toPay(toAssign);
  const assigned = left === 0 && toAssign.length === 0;
  const missing = withoutOwn(entry, assigned);
  const complete = assigned && missing.length === 0;
  const everyone = [...new Set([...entry.participants, entry.payer, ...(entry.coPayers ?? []).map((coPayer) => coPayer.member)])];
  return { complete, toAssign, looseRest, left, missing, waitingFor: complete ? [] : missing.length > 0 ? missing : everyone };
}

/** The version 2 that says the same as a version 3 that misses nothing, with the same shares and payments; `undefined` while something is missing. */
export function completedEntry(entry: EntryV3): EntryV2 | undefined {
  if (!completionOf(entry).complete) {
    return undefined;
  }
  const { payer, kind, coPayers, total, lines, items } = entry;
  return entryV2Schema.parse({ version: 2, kind, payer, ...(coPayers && { coPayers }), total, lines, ...(items && { items }) });
}

/** The entry to compute from, whatever its version; `undefined` for an expense to complete, which counts for nothing until it is. */
export function fullEntry(entry: Entry): FullEntry | undefined {
  return entry.version === 3 ? completedEntry(entry) : entry;
}
