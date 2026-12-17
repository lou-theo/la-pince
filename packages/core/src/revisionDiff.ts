import type { Cents, SignedCents } from './amount.ts';
import { fullEntry } from './completion.ts';
import { amountPaid, byMember, computeEffect, type Effect, type Payment, paymentsOf, type Share } from './effect.ts';
import type { Emoji } from './emoji.ts';
import { coPayersOf, type Entry, type EntryItem, entryV1Schema, type FullEntry, fullEntrySchema, itemsOf } from './entry.ts';
import { compareIds, type MemberId, type OperationId } from './ids.ts';
import { canonicalJson } from './json.ts';
import { isLive, type LiveRevision, type Operation, operationEffect } from './operation.ts';
import type { CaptureReference } from './storedCapture.ts';
import type { RevisionTags } from './tags.ts';

/** A member's amount in two versions, 0 where they have none; listed only when the two differ. */
export interface MemberAmounts {
  readonly member: MemberId;
  readonly before: SignedCents;
  readonly after: SignedCents;
}

/** One field of the summary of a version, with what it was and what it became. */
export type FieldChange =
  | { readonly field: 'title'; readonly before: string; readonly after: string }
  | { readonly field: 'emoji'; readonly before: Emoji | undefined; readonly after: Emoji | undefined }
  | { readonly field: 'date'; readonly before: string; readonly after: string }
  /** The expense an income gives money back on, none for an income of its own. */
  | { readonly field: 'refundOf'; readonly before: OperationId | undefined; readonly after: OperationId | undefined }
  /** The tags of each version, `{}` for none; the app leaves out beforehand those the group no longer has, the core knowing no group. */
  | { readonly field: 'tags'; readonly before: RevisionTags; readonly after: RevisionTags }
  /** The amount entered, before the discounts. */
  | { readonly field: 'amount'; readonly before: Cents; readonly after: Cents }
  /** `members`: the raw payments of the two versions, only the members whose payment moved. */
  | { readonly field: 'payers'; readonly members: readonly MemberAmounts[] }
  /**
   * `members`: the raw shares of the two versions, only the members whose share moved, possibly none when only a separate amount changed; a
   * separate amount renamed or given other members is listed as removed then added, its identifier not being read. When one of the two versions
   * is still to complete, which has no shares: the amounts fixed for a member, and who was added to the split or taken out of it.
   */
  | {
      readonly field: 'split';
      readonly members: readonly MemberAmounts[];
      readonly addedItems: readonly EntryItem[];
      readonly removedItems: readonly EntryItem[];
      /** Only between versions one of which is still to complete, and when they differ, each list ordered by member. */
      readonly participants?: { readonly added: readonly MemberId[]; readonly removed: readonly MemberId[] };
    }
  /** The captures of the receipt one version keeps and the other does not, each in the order of its version. */
  | { readonly field: 'captures'; readonly added: readonly CaptureReference[]; readonly removed: readonly CaptureReference[] };
export type ChangedField = FieldChange['field'];

/** Order of the fields in the summary of a version (docs/decisions/detail-et-historique.md, point 2); the labels go here once they exist. */
export const SUMMARY_ORDER: readonly ChangedField[] = ['title', 'emoji', 'date', 'refundOf', 'tags', 'amount', 'payers', 'split', 'captures'];

/** An amount of the member in two versions, 0 where they have none. */
export interface Shift {
  readonly before: SignedCents;
  readonly after: SignedCents;
}

/** What a version changed, from the point of view of one member. */
export interface RevisionDiff {
  /** `added`: no version before; `deleted`: a deletion; `undeleted`: a live version after a deletion; `changed` otherwise. */
  readonly kind: 'added' | 'changed' | 'deleted' | 'undeleted';
  /** In `SUMMARY_ORDER`, empty when nothing changed; empty for `added` and `deleted`, and for `undeleted` outside `revisionHistory`. */
  readonly changes: readonly FieldChange[];
  /** The expense came to miss nothing and counts (`completed`), or misses something again (`reopened`); absent otherwise, as `changes` is empty. */
  readonly completion?: 'completed' | 'reopened';
  /** The member's share, 0 where none (not involved, no version, a deletion, an expense to complete). */
  readonly myShare: Shift;
  /** What the member paid, 0 where none; or received of an income; the share alone says nothing of a reimbursement to the one who sends it. */
  readonly myPayment: Shift;
}

const amountOf = (list: readonly (Share | Payment)[] | undefined, member: MemberId): SignedCents =>
  list?.find((amount) => amount.member === member)?.amount ?? (0 as SignedCents);

/** The amount of an expense as entered, before its discounts: what was paid for a version 1, which has none. */
const enteredAmount = (entry: Entry): Cents => (entry.version === 1 ? amountPaid(entry) : entry.total);

/**
 * The amount the screens say: as entered, before its discounts (20,00 € of pizzas, 5,00 € paid with a code of 15,00 €), or of an income what was
 * received, its discounts only writing shares below zero (`shownItems`).
 */
export const shownAmount = (entry: Entry): Cents => (entry.kind === 'income' ? amountPaid(entry) : enteredAmount(entry));

/** The members whose amount differs between two lists, 0 where absent, ordered by member. */
function memberShifts(before: readonly (Share | Payment)[], after: readonly (Share | Payment)[]): MemberAmounts[] {
  return [...new Set([...before, ...after].map((amount) => amount.member))]
    .toSorted(compareIds)
    .map((member) => ({ member, before: amountOf(before, member), after: amountOf(after, member) }))
    .filter((amounts) => amounts.before !== amounts.after);
}

/**
 * The payments `entry` would give when `paid` is paid, `payer` paying what the co-payers leave, so that a payer alone whose payment follows the
 * amount or the discounts is no change of who paid; its own payments when the co-payers would leave nothing.
 */
function paymentsAt(entry: Entry, paid: Cents): readonly Payment[] {
  const coPayers = coPayersOf(entry);
  const left = paid - coPayers.reduce((sum, coPayer) => sum + coPayer.amount, 0);
  return left > 0 ? [{ member: entry.payer, amount: left as Cents }, ...coPayers] : paymentsOf(entry);
}

/**
 * The shares `entry` would give at the amount `entered`, before discounts, the way of splitting and the discounts unchanged. Amounts alone that an
 * equal split of their total gives back (a single line, as in a reimbursement, or an imported expense) stay an equal split, the form in which the
 * entry form reopens them (`editForm` in the app); any other entry only gets the new total, the weights sharing what is left. Its own shares when
 * the entry would not be valid (amounts that no longer add up to the total, discounts that reach it), which then makes the split a change.
 */
function sharesAt(id: OperationId, entry: FullEntry, effect: Effect, entered: Cents): readonly Share[] {
  // Without separate amounts, nor discounts, what was paid is the amount entered.
  if (itemsOf(entry).length === 0 && entry.lines.every((line) => 'amount' in line)) {
    const equalAt = (at: Cents) =>
      computeEffect(
        id,
        entryV1Schema.parse({
          version: 1,
          kind: entry.kind,
          payer: entry.payer,
          total: at,
          lines: entry.lines.map(({ member }) => ({ member, weight: 1 })),
        }),
      ).shares;
    if (memberShifts(equalAt(effect.total), effect.shares).length === 0) {
      return equalAt(entered);
    }
  }
  // The shares do not depend on the payers: dropped, the co-payers cannot make the entry at a smaller total invalid.
  const splitOnly = Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'coPayers'));
  const parsed = fullEntrySchema.safeParse({ ...splitOnly, total: entered });
  return parsed.success ? computeEffect(id, parsed.data).shares : effect.shares;
}

/**
 * Whether the same members keep the same part of the amount, to the rounding of a cent: an income given back on an expense is written in amounts,
 * which a new amount alone moves all.
 */
function inSameParts(was: Effect, is: Effect): boolean {
  const members = new Set(was.shares.map((share) => share.member));
  return (
    was.shares.length === is.shares.length &&
    is.shares.every(
      ({ member, amount }) => members.has(member) && Math.abs(amount * was.total - amountOf(was.shares, member) * is.total) < was.total + is.total,
    )
  );
}

/**
 * The separate amounts the screens show. An entry has no line below zero: an income writes the share below zero of a member who gives back a discount
 * as a discount of theirs, which that share already says.
 */
export const shownItems = (entry: Entry): readonly EntryItem[] =>
  entry.kind === 'income' ? itemsOf(entry).filter((item) => item.amount > 0) : itemsOf(entry);

/** What a separate amount says: neither its identifier nor the mark of common costs changes an amount, and a version written before them has none. */
const saidBy = (item: EntryItem): object => Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'id' && key !== 'common'));

const itemKey = (item: EntryItem): string => canonicalJson({ ...saidBy(item), members: item.members.toSorted(compareIds) });

/** The items of `items` that `others` does not have, each item of `others` matching one only, in the order of `items`. */
function unmatched(items: readonly EntryItem[], others: readonly EntryItem[]): EntryItem[] {
  const left = new Map<string, number>();
  for (const key of others.map(itemKey)) {
    left.set(key, (left.get(key) ?? 0) + 1);
  }
  return items.filter((item) => {
    const key = itemKey(item);
    const count = left.get(key) ?? 0;
    left.set(key, count - 1);
    return count <= 0;
  });
}

// No field and an empty object are the same tags; `canonicalJson` sorts the keys, so that their order counts for nothing.
const tagsOf = (revision: LiveRevision): RevisionTags => revision.tags ?? {};

const capturesOf = (revision: LiveRevision): readonly CaptureReference[] => revision.captures ?? [];

/** The captures of `captures` that `others` does not have, by version, a revision keeping each capture once. */
const missingFrom = (captures: readonly CaptureReference[], others: readonly CaptureReference[]): CaptureReference[] =>
  captures.filter((capture) => !others.some((other) => other.version === capture.version));

type SplitChange = Extract<FieldChange, { field: 'split' }>;

/** The split that differs between two versions that count, compared on the shares of each, or nothing. */
function sharedSplitChange(id: OperationId, before: FullEntry, after: FullEntry, items: Pick<SplitChange, 'addedItems' | 'removedItems'>) {
  const was = computeEffect(id, before);
  const is = computeEffect(id, after);
  const sameAmount = shownAmount(before) === shownAmount(after);
  const broughtToAmount = sameAmount ? was.shares : sharesAt(id, before, was, enteredAmount(after));
  const splitMoved = memberShifts(broughtToAmount, is.shares).length > 0 && !(after.kind === 'income' && !sameAmount && inSameParts(was, is));
  return splitMoved || items.addedItems.length > 0 || items.removedItems.length > 0
    ? { field: 'split' as const, members: memberShifts(was.shares, is.shares), ...items }
    : undefined;
}

const fixedAmountsOf = (entry: Entry): Payment[] =>
  entry.lines.flatMap((line) => ('amount' in line ? [{ member: line.member, amount: line.amount }] : []));

const participantsOf = (entry: Entry): MemberId[] =>
  entry.version === 3 ? entry.participants : [...entry.lines.map((line) => line.member), ...itemsOf(entry).flatMap((item) => item.members)];

/** The split that differs between two versions one of which is still to complete, compared on what was entered, or nothing. */
function enteredSplitChange(before: Entry, after: Entry, items: Pick<SplitChange, 'addedItems' | 'removedItems'>): SplitChange | undefined {
  const members = memberShifts(fixedAmountsOf(before), fixedAmountsOf(after));
  const [was, is] = [new Set(participantsOf(before)), new Set(participantsOf(after))];
  const added = [...is].filter((member) => !was.has(member)).toSorted(compareIds);
  const removed = [...was].filter((member) => !is.has(member)).toSorted(compareIds);
  const moved = added.length > 0 || removed.length > 0;
  // A version to complete has no weight: any in the other one shares something this one leaves.
  const weighted = [before, after].some((entry) => entry.lines.some((line) => !('amount' in line)));
  return moved || weighted || members.length > 0 || items.addedItems.length > 0 || items.removedItems.length > 0
    ? { field: 'split', members, ...items, ...(moved && { participants: { added, removed } }) }
    : undefined;
}

/**
 * The fields that differ between two live versions, compared on the amounts computed per member and not on the way they were entered. Who paid and
 * the split are compared to the version before brought to the new amount, and who paid to what is now paid, so that a new amount alone changes only
 * the amount, and a discount alone only the split. Between versions one of which is still to complete, the split is compared as it was entered. The
 * kind of the operation is not compared: only an import can change it.
 */
function fieldChanges(before: LiveRevision, after: LiveRevision): Pick<RevisionDiff, 'changes' | 'completion'> {
  const was = fullEntry(before.entry);
  const is = fullEntry(after.entry);
  const changes: FieldChange[] = [];
  if (before.title !== after.title) {
    changes.push({ field: 'title', before: before.title, after: after.title });
  }
  if (canonicalJson(before.emoji) !== canonicalJson(after.emoji)) {
    changes.push({ field: 'emoji', before: before.emoji, after: after.emoji });
  }
  if (before.date !== after.date) {
    changes.push({ field: 'date', before: before.date, after: after.date });
  }
  if (before.refundOf !== after.refundOf) {
    changes.push({ field: 'refundOf', before: before.refundOf, after: after.refundOf });
  }
  if (canonicalJson(tagsOf(before)) !== canonicalJson(tagsOf(after))) {
    changes.push({ field: 'tags', before: tagsOf(before), after: tagsOf(after) });
  }
  const amounts = { before: shownAmount(before.entry), after: shownAmount(after.entry) };
  if (amounts.before !== amounts.after) {
    changes.push({ field: 'amount', ...amounts });
  }
  const payments = paymentsOf(after.entry);
  if (memberShifts(paymentsAt(before.entry, amountPaid(after.entry)), payments).length > 0) {
    changes.push({ field: 'payers', members: memberShifts(paymentsOf(before.entry), payments) });
  }
  const items = {
    addedItems: unmatched(shownItems(after.entry), shownItems(before.entry)),
    removedItems: unmatched(shownItems(before.entry), shownItems(after.entry)),
  };
  const split =
    was === undefined || is === undefined ? enteredSplitChange(before.entry, after.entry, items) : sharedSplitChange(after.id, was, is, items);
  if (split !== undefined) {
    changes.push(split);
  }
  const addedCaptures = missingFrom(capturesOf(after), capturesOf(before));
  const removedCaptures = missingFrom(capturesOf(before), capturesOf(after));
  if (addedCaptures.length > 0 || removedCaptures.length > 0) {
    changes.push({ field: 'captures', added: addedCaptures, removed: removedCaptures });
  }
  // Pushed in SUMMARY_ORDER, which a test pins.
  return { changes, ...((was === undefined) !== (is === undefined) && { completion: is === undefined ? 'reopened' : 'completed' }) };
}

function kindOf(before: Operation | undefined, after: Operation): RevisionDiff['kind'] {
  if (!isLive(after)) {
    return 'deleted';
  }
  if (before === undefined) {
    return 'added';
  }
  return isLive(before) ? 'changed' : 'undeleted';
}

/**
 * What `after` changed from `before` (absent for the first version), for `member`. A live version after a deletion compares to nothing here; the
 * history compares it to the last live version (`revisionHistory`).
 */
export function compareRevisions(before: Operation | undefined, after: Operation, member: MemberId): RevisionDiff {
  const was = before === undefined ? undefined : operationEffect(before);
  const is = operationEffect(after);
  return {
    kind: kindOf(before, after),
    ...(before !== undefined && isLive(before) && isLive(after) ? fieldChanges(before, after) : { changes: [] }),
    myShare: { before: amountOf(was?.shares, member), after: amountOf(is?.shares, member) },
    myPayment: { before: amountOf(was?.payments, member), after: amountOf(is?.payments, member) },
  };
}

/**
 * The diff of each version of one operation to the one before, oldest first. A live version after a deletion compares its fields to the last live
 * version before the deletion, its share and payment starting from 0, the deleted operation counting no more. Comparing a version to restore to
 * the current one is the last diff of the history followed by that version.
 */
export function revisionHistory(versions: readonly Operation[], member: MemberId): RevisionDiff[] {
  return versions.map((after, index) => {
    const diff = compareRevisions(versions[index - 1], after, member);
    const lastLive = versions.slice(0, index).findLast(isLive);
    return diff.kind === 'undeleted' && lastLive !== undefined && isLive(after) ? { ...diff, ...fieldChanges(lastLive, after) } : diff;
  });
}

/**
 * What an entry says, whatever its version: one that misses nothing says what its version 2 says, and a separate amount what `saidBy` keeps. While
 * something is missing, the mark of common costs says something too: it decides who is waited for. The members of a list are a set: their order
 * changes no amount, and adding two answers together may change it.
 */
function entryContent(entry: Entry): object {
  const full = fullEntry(entry);
  const said = full ?? entry;
  const items = itemsOf(said);
  const coPayers = coPayersOf(said);
  const saidHere = (item: EntryItem) => ({
    ...saidBy(item),
    members: item.members.toSorted(compareIds),
    ...(full === undefined && item.common === true && { common: true }),
  });
  return {
    ...said,
    lines: said.lines.toSorted(byMember),
    ...(said.version === 3 && { participants: said.participants.toSorted(compareIds) }),
    ...(coPayers.length > 0 && { coPayers: coPayers.toSorted(byMember) }),
    ...(items.length > 0 && { items: items.map(saidHere) }),
  };
}

// The tags and the captures as `fieldChanges` compares them, the captures as a set: the app never reorders the captures of an expense without
// taking one off.
const contentOf = (revision: Operation): string =>
  canonicalJson({
    title: revision.title,
    date: revision.date,
    ...(isLive(revision)
      ? {
          emoji: revision.emoji,
          entry: entryContent(revision.entry),
          refundOf: revision.refundOf,
          tags: tagsOf(revision),
          captures: capturesOf(revision)
            .map((capture) => capture.version)
            .toSorted(),
        }
      : { deleted: true }),
  });

/**
 * Whether two versions hold the same content (title, day, emoji, entry, expense given back, tags and captures, or two deletions of the same title and day), whoever
 * entered them and whenever; restoring a version with the same content as the current one would change nothing.
 */
export function sameContent(a: Operation, b: Operation): boolean {
  return contentOf(a) === contentOf(b);
}
