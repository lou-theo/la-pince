import {
  type Cents,
  type Change,
  computeEffect,
  type GroupEmoji,
  type Kind,
  type MemberId,
  type Operation,
  operationEffect,
  type OperationId,
  type RevisionDiff,
  revisionHistory,
  type RevisionId,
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

type LiveRevision = Extract<Operation, { entry: unknown }>;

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
  /** Its number, as the history gives it, a deletion counting as one. */
  readonly number: number;
  /** How many versions the operation has, deletions included. */
  readonly count: number;
  /** The first number with something to show: a deletion before any entry, which the server accepts, has nothing. */
  readonly first: number;
  /** Who wrote it; none for a version of the Tricount import. */
  readonly author: MemberId | undefined;
  /** When the phone that wrote it recorded it (ISO, UTC), if known. */
  readonly recordedAt: string | undefined;
  /** It deletes the operation: `operation` is then the operation as the version before left it. */
  readonly deleted: boolean;
  /** The operation as this version left it, with this version's author, time and wait in the outbox. */
  readonly operation: OperationView;
}

/**
 * Version `number` (from 1) of an operation, numbered as its history numbers them; `undefined` for an operation the phone does not know or a number
 * it has no version for.
 */
export function operationVersion(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
  number: number,
): OperationVersion | undefined {
  const { versions, sent } = versionsOf(id, revisions, outbox);
  const revision = versions[number - 1];
  // A deletion shows what it deleted: the last version with an entry before it.
  const content = versions.slice(0, number).findLast(isLive);
  if (revision === undefined || content === undefined) {
    return undefined;
  }
  const { author, recordedAt } = revision;
  const { title, date, emoji, entry } = content;
  return {
    number,
    count: versions.length,
    first: versions.findIndex(isLive) + 1,
    author,
    recordedAt,
    deleted: !isLive(revision),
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
      pending: number > sent.length,
    },
  };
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
