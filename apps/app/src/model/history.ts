import {
  type Cents,
  type Change,
  compareRevisions,
  computeEffect,
  type GroupEmoji,
  type Kind,
  type MemberId,
  type Operation,
  operationEffect,
  type OperationId,
  operationSchema,
  type RevisionDiff,
  revisionHistory,
  type RevisionId,
  sameContent,
  type Shift,
} from '@la-pince/core';

import { shownEmoji } from './emojiDisplay.ts';
import type { OperationView } from './group.ts';

/** One version of an operation as its history shows it. */
export interface HistoryEntry {
  /** Its rank among the versions of the operation, from 1, a deletion counting as one. */
  readonly number: number;
  readonly revisionId: RevisionId;
  /** Who wrote it; none for a version of the Tricount import. */
  readonly author: MemberId | undefined;
  /** When the phone that wrote it recorded it (ISO, UTC); none for a version written before phones did, or imported without time. */
  readonly recordedAt: string | undefined;
  /** What it changed to the version before, for who I am, the emoji compared as shown. */
  readonly diff: RevisionDiff;
  /** Its kind, a deletion taking that of the version it deleted: an import may turn an expense into a reimbursement. */
  readonly kind: Kind;
  /** Its amount; none for a deletion. */
  readonly total: Cents | undefined;
  /** It waits in the outbox, not yet sent to the server. */
  readonly pending: boolean;
  /** It has something to show on its own screen: a version with an entry, or a deletion of one; not a deletion before any entry. */
  readonly viewable: boolean;
  /** It can be restored (`restoration`). */
  readonly restorable: boolean;
  /** The number of the version it restores, when it is a restoration of a version the phone knows. */
  readonly restoredFrom: number | undefined;
}

/** The history of one operation: what its header says, and its versions, the latest first. */
export interface OperationHistory {
  /** The title of its last version, a deletion keeping the one it deleted. */
  readonly title: string;
  /** Of its last version that has an entry. */
  readonly kind: Kind;
  /** The amount of its last version that has an entry. */
  readonly total: Cents;
  readonly entries: readonly HistoryEntry[];
}

/** A version that has an entry, not a deletion. */
export type LiveRevision = Extract<Operation, { entry: unknown }>;

const isLive = (revision: Operation): revision is LiveRevision => 'entry' in revision;

/**
 * A version with its emoji as the screens show it (`shownEmoji`): an emoji of the group deleted since gives its replacement, or none when it was
 * deleted for the default emoji, and a reimbursement always shows 🤝; two versions whose emoji show the same say no change of emoji (decision
 * `docs/decisions/emoji.md`, points 14 and 15).
 */
function asShown(revision: Operation, groupEmoji: readonly GroupEmoji[]): Operation {
  if (!isLive(revision)) {
    return revision;
  }
  const { emoji, ...rest } = revision;
  const shown = shownEmoji({ kind: revision.entry.kind, emoji }, groupEmoji);
  return shown === undefined ? rest : { ...rest, emoji: shown };
}

/**
 * Whether the version at `index` can be restored: it has an entry and differs, as shown, from the current version, restoring an equal one changing
 * nothing (decision `docs/decisions/detail-et-historique.md`, point 7). The current version is never restorable, nor a deletion; neither is any
 * version of a deleted operation, whose restoration is that of the deleted operation.
 */
function restorable(versions: readonly Operation[], index: number, groupEmoji: readonly GroupEmoji[]): boolean {
  const revision = versions[index];
  const current = versions.at(-1);
  return (
    revision !== undefined &&
    current !== undefined &&
    isLive(revision) &&
    isLive(current) &&
    !sameContent(asShown(revision, groupEmoji), asShown(current, groupEmoji))
  );
}

/**
 * The history of an operation seen by `member`: the versions the server sent (`revisions`, by increasing seq), then those of the outbox not on the
 * server yet, as the screens show them over the server's copy; `undefined` for an operation the phone does not know.
 */
export function operationHistory(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
  member: MemberId,
  groupEmoji: readonly GroupEmoji[],
): OperationHistory | undefined {
  const { versions, sent } = versionsOf(id, revisions, outbox);
  const last = versions.at(-1);
  const lastLive = versions.findLast(isLive);
  // An operation always has a version with an entry before its deletion; one without any is unknown to the phone.
  if (last === undefined || lastLive === undefined) {
    return undefined;
  }
  const diffs = revisionHistory(
    versions.map((revision) => asShown(revision, groupEmoji)),
    member,
  );
  const numberOf = new Map(versions.map((revision, index) => [revision.revisionId, index + 1]));
  const entries = zip(versions, diffs).map(([revision, diff], index): HistoryEntry => {
    // What the version shows: itself, or for a deletion the version it deleted.
    const content = versions.slice(0, index + 1).findLast(isLive);
    return {
      number: index + 1,
      revisionId: revision.revisionId,
      author: revision.author,
      recordedAt: revision.recordedAt,
      diff,
      kind: (content ?? lastLive).entry.kind,
      total: operationEffect(revision)?.total,
      pending: index >= sent.length,
      viewable: content !== undefined,
      restorable: restorable(versions, index, groupEmoji),
      restoredFrom: isLive(revision) && revision.restoredFrom !== undefined ? numberOf.get(revision.restoredFrom) : undefined,
    };
  });
  return {
    title: last.title,
    kind: lastLive.entry.kind,
    total: computeEffect(lastLive.id, lastLive.entry).total,
    entries: entries.toReversed(),
  };
}

/** The versions of an operation in order: those the server sent (by increasing seq), then those of the outbox not on the server yet. */
function versionsOf(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
): { readonly versions: readonly Operation[]; readonly sent: readonly Change[] } {
  const sent = revisions ?? [];
  const known = new Set(sent.map((revision) => revision.revisionId));
  // A version still in the outbox once on the server (its read saved before the outbox emptied) is the server's.
  const queued = outbox.filter((revision) => revision.id === id && !known.has(revision.revisionId));
  return { versions: [...sent, ...queued], sent };
}

/** One version of an operation as the screen of a version shows it (decision `docs/decisions/detail-et-historique.md`, point 6). */
export interface OperationVersion {
  readonly revisionId: RevisionId;
  /** Its number, as the history gives it, a deletion counting as one. */
  readonly number: number;
  /** How many versions the operation has, deletions included. */
  readonly count: number;
  /** The version before it, if it has something to show: a deletion before any entry, which the server accepts, has nothing. */
  readonly previous: RevisionId | undefined;
  /** The version after it, if any. */
  readonly next: RevisionId | undefined;
  /** Who wrote it; none for a version of the Tricount import. */
  readonly author: MemberId | undefined;
  /** When the phone that wrote it recorded it (ISO, UTC), if known. */
  readonly recordedAt: string | undefined;
  /** It deletes the operation: `operation` is then the operation as the version before left it. */
  readonly deleted: boolean;
  /** It can be restored (`restoration`). */
  readonly restorable: boolean;
  /** The operation as this version left it, with this version's author, time and wait in the outbox. */
  readonly operation: OperationView;
}

/**
 * The version `revisionId` of an operation, numbered as its history numbers them; `undefined` for an operation the phone does not know or a version
 * it does not have. Named by its id and not its number: a version of another phone arriving before one of the outbox is sent takes its number.
 */
export function operationVersion(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
  revisionId: string,
  groupEmoji: readonly GroupEmoji[],
): OperationVersion | undefined {
  const { versions, sent } = versionsOf(id, revisions, outbox);
  const index = versions.findIndex((candidate) => candidate.revisionId === revisionId);
  const revision = versions[index];
  // A deletion shows what it deleted: the last version with an entry before it.
  const content = versions.slice(0, index + 1).findLast(isLive);
  if (revision === undefined || content === undefined) {
    return undefined;
  }
  const { author, recordedAt } = revision;
  const { title, date, emoji, entry } = content;
  const number = index + 1;
  return {
    revisionId: revision.revisionId,
    number,
    count: versions.length,
    previous: index > versions.findIndex(isLive) ? versions[index - 1]?.revisionId : undefined,
    next: versions[index + 1]?.revisionId,
    author,
    recordedAt,
    deleted: !isLive(revision),
    restorable: restorable(versions, index, groupEmoji),
    operation: {
      id,
      title,
      date,
      kind: entry.kind,
      author,
      recordedAt,
      edited: number > 1,
      emoji,
      // Required by `OperationView`, unused by the screen of a version, as are `edited`, `author` and `recordedAt`.
      createdSeq: sent[0]?.createdSeq ?? Number.MAX_SAFE_INTEGER,
      entry,
      effect: computeEffect(id, entry),
      pending: index >= sent.length,
    },
  };
}

/** What restoring a version would do, as the sheet that asks for it says (decision `docs/decisions/detail-et-historique.md`, point 7). */
export interface Restoration {
  /** The number of the version restored, as the history gives it. */
  readonly number: number;
  /** Who wrote the version restored, and when. */
  readonly author: MemberId | undefined;
  readonly recordedAt: string | undefined;
  readonly kind: Kind;
  /** What restoring it changes to the current version, for who I am, the emoji compared as shown. */
  readonly diff: RevisionDiff;
  /** The version restored as it was written, its emoji as written: an emoji of the group deleted since stays itself. */
  readonly source: LiveRevision;
  /** The current version, which the restoration follows: undoing the restoration restores it. */
  readonly current: RevisionId;
}

/**
 * Restoring the version `revisionId` of an operation, seen by `member`, against its current version; `undefined` when that version cannot be
 * restored (unknown, current, a deletion, equal to the current one, or an operation deleted).
 */
export function restoration(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
  revisionId: RevisionId,
  member: MemberId,
  groupEmoji: readonly GroupEmoji[],
): Restoration | undefined {
  const { versions } = versionsOf(id, revisions, outbox);
  const index = versions.findIndex((candidate) => candidate.revisionId === revisionId);
  const source = versions[index];
  const current = versions.at(-1);
  if (source === undefined || current === undefined || !isLive(source) || !restorable(versions, index, groupEmoji)) {
    return undefined;
  }
  return {
    number: index + 1,
    author: source.author,
    recordedAt: source.recordedAt,
    kind: source.entry.kind,
    diff: compareRevisions(asShown(current, groupEmoji), asShown(source, groupEmoji), member),
    source,
    current: current.revisionId,
  };
}

/**
 * The version that restores `source`: a copy of its title, day, emoji (as written) and entry, by `author`, naming the version it restores; the
 * phone sets its time as it queues it. A change like any other for the balances and the notifications.
 */
export function restorationOf(source: LiveRevision, { revisionId, author }: { revisionId: RevisionId; author: MemberId }): Operation {
  const { id, title, date, emoji, entry } = source;
  return operationSchema.parse({
    id,
    revisionId,
    title,
    date,
    author,
    ...(emoji === undefined ? {} : { emoji }),
    restoredFrom: source.revisionId,
    entry,
  });
}

/** Pairs of the items of two lists at the same place, as many as the shorter list has. */
export function zip<A, B>(first: readonly A[], second: readonly B[]): [A, B][] {
  return first.flatMap((a, index): [A, B][] => {
    const b = second[index];
    return b === undefined ? [] : [[a, b]];
  });
}

/**
 * What a version did to who I am, said on its card: on an expense, my share; on a reimbursement, what I sent and what I received, a payment and a
 * share telling them apart. Each only when it moved, never 0 → 0; the first version has no before.
 */
export interface ShareBadge {
  readonly kind: 'share' | 'received' | 'sent';
  readonly before: Cents | undefined;
  readonly after: Cents;
}

export function shareBadges(diff: RevisionDiff, kind: Kind): ShareBadge[] {
  const badge = (badgeKind: ShareBadge['kind'], shift: Shift): ShareBadge[] =>
    shift.before === shift.after ? [] : [{ kind: badgeKind, before: diff.kind === 'added' ? undefined : shift.before, after: shift.after }];
  return kind === 'expense' ? badge('share', diff.myShare) : [...badge('sent', diff.myPayment), ...badge('received', diff.myShare)];
}
