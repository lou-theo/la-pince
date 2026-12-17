import {
  type Cents,
  type Change,
  compareRevisions,
  completionOf,
  computeEffect,
  type Effect,
  type EntryV3,
  fullEntry,
  type GroupEmoji,
  type Kind,
  knownTags,
  type MemberId,
  type Operation,
  type OperationId,
  operationSchema,
  type RevisionDiff,
  revisionHistory,
  type RevisionId,
  sameContent,
  type Shift,
  type SignedCents,
} from '@la-pince/core';

import { shownEmoji } from './emojiDisplay.ts';
import { enteredAmount, type GroupTags, listOrder, NO_GROUP_TAGS, queuedCreatedSeq, type ShownOperation, withEntry } from './group.ts';

/** What a change of version says beyond its fields (`RevisionDiff`) when one of the two versions is an expense to complete. */
export interface EnteredChange {
  /**
   * How the amounts of the split read: those fixed for a member, 0 for none, where two versions that count compare shares; and the sharing by weights
   * of what they leave, which only a version that counts has.
   */
  readonly entered?: { readonly weights: 'added' | 'removed' | undefined };
  /** Nothing else changed but who may complete the expense, an amount being marked as common costs, or no longer. */
  readonly waitedFor?: true;
}

/** One version of an operation as its history shows it. */
export interface HistoryEntry extends EnteredChange {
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
  /** Its amount as entered, before discounts, the one its diff compares; none for a deletion. */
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

/** The deletion of an operation, its current version, or `undefined` for one alive or unknown to the phone. */
export type DeletionOf = (id: OperationId) => Operation | undefined;

/**
 * Reads the deletions of a group as its list does, the versions of the outbox after the server's: what the history of an income needs to follow
 * the expense it gives money back on (docs/decisions/revenus.md).
 */
export function deletionsIn(history: ReadonlyMap<OperationId, readonly Change[]>, outbox: readonly Operation[]): DeletionOf {
  return (id) => {
    const current = versionsOf(id, history.get(id), outbox).versions.at(-1);
    return current === undefined || isLive(current) ? undefined : current;
  };
}

const NO_DELETION: DeletionOf = () => undefined;

/** The deletion of the expense a version of an income gives money back on, which keeps that version out of the accounts. */
const expenseDeletion = (revision: LiveRevision, deletionOf: DeletionOf): Operation | undefined =>
  revision.refundOf === undefined ? undefined : deletionOf(revision.refundOf);

/** The history of one operation: what its header says, and its versions, the latest first. */
export interface OperationHistory {
  /** The title of its last version, a deletion keeping the one it deleted. */
  readonly title: string;
  /** Of its last version that has an entry. */
  readonly kind: Kind;
  /** The amount of its last version that has an entry, as entered, before discounts. */
  readonly total: Cents;
  readonly entries: readonly HistoryEntry[];
}

/** A version that has an entry, not a deletion. */
export type LiveRevision = Extract<Operation, { entry: unknown }>;

const isLive = (revision: Operation): revision is LiveRevision => 'entry' in revision;

/** The amount of a version as entered, before discounts, as its diff compares it (`compareRevisions`). */
const amountOf = (revision: LiveRevision): Cents => enteredAmount(revision);

/**
 * A version with its emoji and tags as the screens show them. The emoji by `shownEmoji`: an emoji of the group deleted since gives its replacement,
 * or none when it was deleted for the default emoji, and a reimbursement always shows 🤝; two versions whose emoji show the same say no change of
 * emoji (decision `docs/decisions/emoji.md`, points 14 and 15). The tags by `knownTags`: a tag or a type the group no longer has counts for nothing,
 * a version that changed only those saying no change (decision `docs/decisions/etiquettes.md`, point 7).
 */
function asShown(revision: Operation, groupEmoji: readonly GroupEmoji[], groupTags: GroupTags): Operation {
  if (!isLive(revision)) {
    return revision;
  }
  const { emoji, tags, ...rest } = revision;
  const shown = shownEmoji({ kind: revision.entry.kind, emoji }, groupEmoji);
  const known = knownTags(tags, groupTags);
  return { ...rest, ...(shown === undefined ? {} : { emoji: shown }), ...(Object.keys(known).length === 0 ? {} : { tags: known }) };
}

const toComplete = (revision: LiveRevision): boolean => fullEntry(revision.entry) === undefined;

/** What the change from `before` to `after` says beyond its fields, given by `diff`; nothing between two versions that count. */
function enteredChange(before: LiveRevision, after: LiveRevision, { changes, completion }: RevisionDiff): EnteredChange {
  if (!toComplete(before) && !toComplete(after)) {
    return {};
  }
  const weighted = (revision: LiveRevision) => revision.entry.lines.some((line) => !('amount' in line));
  const entered = { weights: weighted(before) ? ('removed' as const) : weighted(after) ? ('added' as const) : undefined };
  const waiting = (entry: EntryV3) => completionOf(entry).waitingFor.toSorted().join();
  const moved =
    before.entry.version === 3 &&
    after.entry.version === 3 &&
    changes.length === 0 &&
    completion === undefined &&
    waiting(before.entry) !== waiting(after.entry);
  return { entered, ...(moved ? { waitedFor: true as const } : {}) };
}

/**
 * Whether the version at `index` can be restored: it has an entry and differs, as shown, from the current version, restoring an equal one changing
 * nothing (decision `docs/decisions/detail-et-historique.md`, points 7 and 11). The current version is never restorable, nor a deletion; every
 * version with an entry of a deleted operation is, restoring it bringing the operation back, except one of an income whose expense is deleted
 * (`deletionOf`): restored, it would still count for nothing.
 */
function restorable(
  versions: readonly Operation[],
  index: number,
  groupEmoji: readonly GroupEmoji[],
  groupTags: GroupTags,
  deletionOf: DeletionOf,
): boolean {
  const revision = versions[index];
  const current = versions.at(-1);
  return (
    revision !== undefined &&
    current !== undefined &&
    isLive(revision) &&
    expenseDeletion(revision, deletionOf) === undefined &&
    (!isLive(current) || !sameContent(asShown(revision, groupEmoji, groupTags), asShown(current, groupEmoji, groupTags)))
  );
}

/**
 * The history of an operation seen by `member`: the versions the server sent (`revisions`, by increasing seq), then those of the outbox not on the
 * server yet, as the screens show them over the server's copy; `undefined` for an operation the phone does not know. The tags are compared as the
 * group still has them, none without them; `deletionOf` tells the versions of an income whose expense is deleted, which cannot be restored.
 */
export function operationHistory(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
  member: MemberId,
  groupEmoji: readonly GroupEmoji[],
  groupTags: GroupTags = NO_GROUP_TAGS,
  deletionOf: DeletionOf = NO_DELETION,
): OperationHistory | undefined {
  const { versions, sent } = versionsOf(id, revisions, outbox);
  const last = versions.at(-1);
  const lastLive = versions.findLast(isLive);
  // An operation always has a version with an entry before its deletion; one without any is unknown to the phone.
  if (last === undefined || lastLive === undefined) {
    return undefined;
  }
  const diffs = revisionHistory(
    versions.map((revision) => asShown(revision, groupEmoji, groupTags)),
    member,
  );
  const numberOf = new Map(versions.map((revision, index) => [revision.revisionId, index + 1]));
  const entries = zip(versions, diffs).map(([revision, diff], index): HistoryEntry => {
    // What the version shows: itself, or for a deletion the version it deleted.
    const content = versions.slice(0, index + 1).findLast(isLive);
    const before = versions.slice(0, index).findLast(isLive);
    return {
      number: index + 1,
      revisionId: revision.revisionId,
      author: revision.author,
      recordedAt: revision.recordedAt,
      diff,
      kind: (content ?? lastLive).entry.kind,
      total: isLive(revision) ? amountOf(revision) : undefined,
      pending: index >= sent.length,
      viewable: content !== undefined,
      restorable: restorable(versions, index, groupEmoji, groupTags, deletionOf),
      restoredFrom: isLive(revision) && revision.restoredFrom !== undefined ? numberOf.get(revision.restoredFrom) : undefined,
      ...(before !== undefined && isLive(revision) ? enteredChange(before, revision, diff) : {}),
    };
  });
  return {
    title: last.title,
    kind: lastLive.entry.kind,
    total: amountOf(lastLive),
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
  /** The version after it, if it has something to show. */
  readonly next: RevisionId | undefined;
  /** Who wrote it; none for a version of the Tricount import. */
  readonly author: MemberId | undefined;
  /** When the phone that wrote it recorded it (ISO, UTC), if known. */
  readonly recordedAt: string | undefined;
  /** It deletes the operation: `operation` is then the operation as the version before left it. */
  readonly deleted: boolean;
  /** The version whose content it shows: itself, or for a deletion the last version with an entry before it, which restoring the operation copies. */
  readonly content: RevisionId;
  /** It can be restored (`restoration`). */
  readonly restorable: boolean;
  /** The operation as this version left it, with this version's author, time and wait in the outbox. */
  readonly operation: ShownOperation;
}

/**
 * The version `revisionId` of an operation, numbered as its history numbers them; `undefined` for an operation the phone does not know, a version
 * it does not have. Named by its id and not its number: a version of another phone arriving
 * before one of the outbox is sent takes its number. Its tags are read against those of the group (`knownTags`), none without them; `deletionOf` as
 * for the history.
 */
export function operationVersion(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
  revisionId: string,
  groupEmoji: readonly GroupEmoji[],
  groupTags: GroupTags = NO_GROUP_TAGS,
  deletionOf: DeletionOf = NO_DELETION,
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
  const { title, date, emoji, captures, refundOf } = content;
  const number = index + 1;
  // The version at a place, unless it has nothing to show: a deletion before any entry.
  const shownAt = (place: number): RevisionId | undefined =>
    versions.slice(0, Math.max(place + 1, 0)).some(isLive) ? versions[place]?.revisionId : undefined;
  return {
    revisionId: revision.revisionId,
    number,
    count: versions.length,
    previous: shownAt(index - 1),
    next: shownAt(index + 1),
    author,
    recordedAt,
    deleted: !isLive(revision),
    content: content.revisionId,
    restorable: restorable(versions, index, groupEmoji, groupTags, deletionOf),
    operation: withEntry(
      {
        id,
        title,
        date,
        kind: content.entry.kind,
        author,
        recordedAt,
        edited: number > 1,
        emoji,
        captures,
        tags: knownTags(content.tags, groupTags),
        refundOf,
        // Orders a deleted operation in the list, as `overlay` orders the live ones; unused by the screen of a version, as are `edited`, `author` and
        // `recordedAt`.
        createdSeq:
          sent[0]?.createdSeq ??
          queuedCreatedSeq(
            outbox,
            outbox.findIndex((queued) => queued.id === id),
          ),
        pending: index >= sent.length,
      },
      content.entry,
    ),
  };
}

/** The expense an income was deleted with: its id, and its title as its deletion keeps it. */
export type DeletedExpense = Pick<Operation, 'id' | 'title'>;

/** A deleted operation as its detail shows it: its deletion, or for an income deleted with its expense, the version that comes back with it. */
export interface DeletedDetail extends OperationVersion {
  /** The expense it was deleted with, for an income nobody deleted itself. */
  readonly with: DeletedExpense | undefined;
  /** Whether restoring its content brings it back: not while the expense an income gives money back on is deleted. */
  readonly revivable: boolean;
}

/**
 * A deleted operation as its detail shows it (decision `docs/decisions/detail-et-historique.md`, point 11): its deletion, the current version, shown
 * as the version before left it; or an income whose expense is deleted (`deletionOf`), as it is; `undefined` for an operation not deleted, unknown,
 * or whose versions the phone has not read yet.
 */
export function deletedOperation(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
  groupEmoji: readonly GroupEmoji[],
  groupTags: GroupTags = NO_GROUP_TAGS,
  deletionOf: DeletionOf = NO_DELETION,
): DeletedDetail | undefined {
  const { versions } = versionsOf(id, revisions, outbox);
  const current = versions.at(-1);
  const content = versions.findLast(isLive);
  if (current === undefined || content === undefined) {
    return undefined;
  }
  const expense = expenseDeletion(content, deletionOf);
  const alive = isLive(current);
  if (alive && expense === undefined) {
    return undefined;
  }
  const version = operationVersion(id, revisions, outbox, current.revisionId, groupEmoji, groupTags, deletionOf);
  return version && { ...version, with: alive ? expense : undefined, revivable: expense === undefined };
}

/** Who deleted an operation, and when: of an income deleted with its expense (`with`), the deletion of the expense, none by an import. */
export type Deletion = {
  /** When the phone that deleted it recorded it (ISO, UTC), if known. */
  readonly recordedAt: string | undefined;
} & ({ readonly author: MemberId; readonly with?: undefined } | { readonly author: MemberId | undefined; readonly with: DeletedExpense });

/** A line of the list: an operation, live or, with who deleted it, as its last version before the deletion left it. */
export interface ListLine {
  readonly operation: ShownOperation;
  readonly deletion: Deletion | undefined;
}

export type DeletedOperation = ListLine & { readonly deletion: Deletion };

/**
 * The operations a member deleted, as the list shows them among the others (decision `docs/decisions/detail-et-historique.md`, point 10), in the
 * order of the list: those the import deleted, without author, never show, and neither does one whose versions before its deletion the phone has not
 * read yet. The incomes deleted with their expense are among them, the import included.
 */
export function deletedOperations(
  history: ReadonlyMap<OperationId, readonly Change[]>,
  outbox: readonly Operation[],
  groupEmoji: readonly GroupEmoji[],
  groupTags: GroupTags = NO_GROUP_TAGS,
): DeletedOperation[] {
  const ids = new Set([...history.keys(), ...outbox.map((revision) => revision.id)]);
  const deleted: DeletedOperation[] = [];
  const deletionOf = deletionsIn(history, outbox);
  for (const id of ids) {
    const revisions = history.get(id);
    const current = versionsOf(id, revisions, outbox).versions.at(-1);
    const deletion = current === undefined ? undefined : deletionAs(current, deletionOf);
    if (current !== undefined && deletion !== undefined) {
      const version = operationVersion(id, revisions, outbox, current.revisionId, groupEmoji, groupTags);
      if (version !== undefined) {
        deleted.push({ operation: version.operation, deletion });
      }
    }
  }
  return deleted.sort((a, b) => listOrder(a.operation, b.operation));
}

/**
 * The incomes that come back with an expense deleted once it is restored, those deleted on their own staying so; each by what it gave back
 * (`refundedTotal`).
 */
export function refundsOfDeleted(
  expense: OperationId,
  history: ReadonlyMap<OperationId, readonly Change[]>,
  outbox: readonly Operation[],
): readonly { readonly effect: Effect }[] {
  const ids = new Set([...history.keys(), ...outbox.map((revision) => revision.id)]);
  return [...ids].flatMap((id) => {
    const current = versionsOf(id, history.get(id), outbox).versions.at(-1);
    const effect = current !== undefined && isLive(current) && current.refundOf === expense ? computeEffect(id, current.entry) : undefined;
    return effect === undefined ? [] : [{ effect }];
  });
}

/** The deletion the list says of an operation, from its current version; none for one alive, or deleted by the import. */
function deletionAs(current: Operation, deletionOf: DeletionOf): Deletion | undefined {
  if (!isLive(current)) {
    return current.author === undefined ? undefined : { author: current.author, recordedAt: current.recordedAt };
  }
  const expense = expenseDeletion(current, deletionOf);
  return expense && { author: expense.author, recordedAt: expense.recordedAt, with: expense };
}

/** What restoring a version would do, as the sheet that asks for it says (decision `docs/decisions/detail-et-historique.md`, point 7). */
export interface Restoration extends EnteredChange {
  /** The number of the version restored, as the history gives it. */
  readonly number: number;
  /** Who wrote the version restored, and when. */
  readonly author: MemberId | undefined;
  readonly recordedAt: string | undefined;
  readonly kind: Kind;
  /**
   * What restoring it changes to the current version, for who I am, the emoji compared as shown; to an operation deleted, what it changes to the
   * last version before the deletion, my share starting from 0.
   */
  readonly diff: RevisionDiff;
  /** Its amount as entered, before discounts. */
  readonly total: Cents;
  /** The deletion it undoes, when the operation is deleted: who deleted it. */
  readonly deletion: { readonly author: MemberId | undefined } | undefined;
  /** The version restored is an expense to complete: brought back, it stays out of the accounts. */
  readonly toComplete: boolean;
  /** It is the last version before the deletion of a deleted operation: restoring it brings the operation back as it was. */
  readonly latest: boolean;
  /** The version restored as it was written, its emoji and tags as written: an emoji of the group deleted since stays itself, and so does a tag. */
  readonly source: LiveRevision;
  /** The current version, which the restoration follows: undoing the restoration restores it. */
  readonly current: RevisionId;
}

/**
 * Restoring the version `revisionId` of an operation, seen by `member`, against its current version; `undefined` when that version cannot be
 * restored (unknown, current, a deletion, equal to the current one, or of an income whose expense is deleted, by `deletionOf`). The tags are compared as the group still has them, none without them; the
 * version written copies them as they are (`restorationOf`).
 */
export function restoration(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
  revisionId: RevisionId,
  member: MemberId,
  groupEmoji: readonly GroupEmoji[],
  groupTags: GroupTags = NO_GROUP_TAGS,
  deletionOf: DeletionOf = NO_DELETION,
): Restoration | undefined {
  const { versions } = versionsOf(id, revisions, outbox);
  const index = versions.findIndex((candidate) => candidate.revisionId === revisionId);
  const source = versions[index];
  const current = versions.at(-1);
  if (source === undefined || current === undefined || !isLive(source) || !restorable(versions, index, groupEmoji, groupTags, deletionOf)) {
    return undefined;
  }
  const lastLive = versions.slice(index + 1).findLast(isLive) ?? source;
  const deleted = !isLive(current);
  const shown = (revision: Operation) => asShown(revision, groupEmoji, groupTags);
  // As the history says it (`revisionHistory`): the fields against the last version with an entry, the current one unless it is a deletion, from which
  // my share starts from 0.
  const { myShare, myPayment, kind } = compareRevisions(shown(current), shown(source), member);
  const diff: RevisionDiff = { ...compareRevisions(shown(lastLive), shown(source), member), kind, myShare, myPayment };
  return {
    number: index + 1,
    author: source.author,
    recordedAt: source.recordedAt,
    kind: source.entry.kind,
    diff,
    ...enteredChange(lastLive, source, diff),
    toComplete: toComplete(source),
    total: amountOf(source),
    deletion: deleted ? { author: current.author } : undefined,
    latest: deleted && lastLive.revisionId === source.revisionId,
    source,
    current: current.revisionId,
  };
}

/** How to undo a restoration: restore the version it followed, or delete the operation again when it brought a deleted operation back. */
export type Undo = { readonly kind: 'restore'; readonly target: Restoration } | { readonly kind: 'delete'; readonly operation: LiveRevision };

/**
 * How to undo the restoration `restored`, made on the version `previous`, seen by `member`; `undefined` once another version arrived since, after it
 * or ranked before it while it waited in the outbox, which undoing it would undo too (decision d5), or when undoing it would change nothing.
 */
export function undoOf(
  id: OperationId,
  revisions: readonly Change[] | undefined,
  outbox: readonly Operation[],
  { restored, previous }: { readonly restored: RevisionId; readonly previous: RevisionId },
  member: MemberId,
  groupEmoji: readonly GroupEmoji[],
  groupTags: GroupTags = NO_GROUP_TAGS,
): Undo | undefined {
  const { versions } = versionsOf(id, revisions, outbox);
  const current = versions.at(-1);
  const before = versions.at(-2);
  if (current === undefined || before === undefined || current.revisionId !== restored || before.revisionId !== previous || !isLive(current)) {
    return undefined;
  }
  if (!isLive(before)) {
    return { kind: 'delete', operation: current };
  }
  // Whatever became of the expense of an income meanwhile: undoing gives back the version it followed, which follows its expense again.
  const target = restoration(id, revisions, outbox, previous, member, groupEmoji, groupTags);
  return target === undefined ? undefined : { kind: 'restore', target };
}

/**
 * The version that restores `source`: a copy of its title, day, emoji and tags (as written), captures, expense given back and entry, by `author`, naming the version it
 * restores; the phone sets its time as it queues it. A change like any other for the balances and the notifications.
 */
export function restorationOf(source: LiveRevision, { revisionId, author }: { revisionId: RevisionId; author: MemberId }): Operation {
  const { id, title, date, emoji, captures, tags, refundOf, entry } = source;
  return operationSchema.parse({
    id,
    revisionId,
    title,
    date,
    author,
    ...(emoji === undefined ? {} : { emoji }),
    ...(captures === undefined ? {} : { captures }),
    ...(tags === undefined ? {} : { tags }),
    ...(refundOf === undefined ? {} : { refundOf }),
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
 * share telling them apart; on an income, what I received of it and my share. Each only when it moved, never 0 → 0; the first version has no before.
 */
export interface ShareBadge {
  readonly kind: 'share' | 'received' | 'sent';
  readonly before: SignedCents | undefined;
  readonly after: SignedCents;
}

export function shareBadges(diff: RevisionDiff, kind: Kind): ShareBadge[] {
  const badge = (badgeKind: ShareBadge['kind'], shift: Shift): ShareBadge[] =>
    shift.before === shift.after ? [] : [{ kind: badgeKind, before: diff.kind === 'added' ? undefined : shift.before, after: shift.after }];
  switch (kind) {
    case 'expense':
      return badge('share', diff.myShare);
    case 'reimbursement':
      return [...badge('sent', diff.myPayment), ...badge('received', diff.myShare)];
    case 'income':
      return [...badge('received', diff.myPayment), ...badge('share', diff.myShare)];
  }
}
