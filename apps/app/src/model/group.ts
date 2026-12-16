import {
  type Balance,
  type Captures,
  type Cents,
  type Change,
  computeBalances,
  type Effect,
  type Emoji,
  type Entry,
  honouredReferents,
  type Kind,
  knownTags,
  type Member,
  type MemberId,
  type Operation,
  operationEffect,
  type OperationId,
  type RevisionTags,
  type SuggestedTransfer,
  suggestTransfers,
  type Tag,
  type TagType,
} from '@la-pince/core';

/** The types of tag and tags of the group, against which the tags of the operations are read (`knownTags`); absent lists for none. */
export interface GroupTags {
  readonly tagTypes?: readonly TagType[] | undefined;
  readonly tags?: readonly Tag[] | undefined;
}

export const NO_GROUP_TAGS: GroupTags = {};

/** An operation as the screens show it: its current revision and the effect computed from its entry, as on every phone. */
export interface OperationView {
  readonly id: OperationId;
  readonly title: string;
  readonly date: string;
  readonly kind: Kind;
  /** Who wrote its current revision; none for a revision of the Tricount import. */
  readonly author: MemberId | undefined;
  /** When the phone that wrote its current revision recorded it (ISO, UTC); none for a revision of the import or one written before phones did. */
  readonly recordedAt: string | undefined;
  /** Its current revision follows an earlier one (modified, or restored after a deletion) rather than adding the operation. */
  readonly edited: boolean;
  /** Chosen for the operation; none shows the default emoji. */
  readonly emoji: Emoji | undefined;
  /** Captures of the receipt its current revision keeps, copied by a change; none on an expense entered without a receipt. */
  readonly captures: Captures | undefined;
  /**
   * Tags of its current revision the group still has (`knownTags`), by type: what every screen shows and counts. An empty object for none, which a
   * revision written from it leaves out, the field refusing an empty object.
   */
  readonly tags: RevisionTags;
  /**
   * Tags of its current revision as written, those the group does not know included: the form of a change saves them again, a tag created by
   * another phone being unknown until the group is read again. Absent on a version of the history.
   */
  readonly rawTags?: RevisionTags | undefined;
  /** The expense an income gives money back on; none for an income of its own, nor on any other kind. */
  readonly refundOf: OperationId | undefined;
  readonly createdSeq: number;
  readonly entry: Entry;
  readonly effect: Effect;
  /** Its current revision waits in the outbox, not yet sent to the server. */
  readonly pending: boolean;
}

/**
 * A revision of the outbox, with the seq of its operation's first revision (which orders operations as they were entered), and whether it follows an
 * earlier revision, on the server or before it in the outbox.
 */
export type PendingRevision = Operation & { readonly createdSeq: number; readonly edited: boolean };

/** A revision the phone shows: the server's, whose seq tells whether it is its operation's first, or one of the outbox. */
export type Revision = Change | PendingRevision;

/** What the phone shows: the server's copy overlaid with the revisions of the outbox, the last one of each operation winning, as on the server. */
export interface Overlaid {
  readonly revisions: readonly Revision[];
  /** Operations whose shown revision waits in the outbox. */
  readonly pending: ReadonlySet<OperationId>;
}

/**
 * The server's copy overlaid with the outbox, in the order of entry. An operation entered on this phone and not yet on the server comes after every
 * operation of the server, in the order of entry, until the server gives it its own `createdSeq`.
 */
export function overlay(changes: ReadonlyMap<OperationId, Change>, outbox: readonly Operation[]): Overlaid {
  const revisions = new Map<OperationId, Revision>(changes);
  const pending = new Set<OperationId>();
  outbox.forEach((operation, index) => {
    const before = revisions.get(operation.id);
    const createdSeq = before?.createdSeq ?? queuedCreatedSeq(outbox, index);
    // A revision already on the server and not yet out of the outbox (its read saved before the outbox emptied) is not a change of itself.
    const edited = before !== undefined && (before.revisionId !== operation.revisionId || isEdited(before));
    revisions.set(operation.id, { ...operation, createdSeq, edited });
    pending.add(operation.id);
  });
  return { revisions: [...revisions.values()], pending };
}

/** The order of entry of an operation the server does not have yet, whose first revision is at `index` in the outbox: after every one of the server. */
export function queuedCreatedSeq(outbox: readonly Operation[], index: number): number {
  return Number.MAX_SAFE_INTEGER - outbox.length + index;
}

/** Whether a revision follows an earlier one of its operation: the server's by its seq, which is not the first of the operation. */
function isEdited(revision: Revision): boolean {
  return 'seq' in revision ? revision.seq !== revision.createdSeq : revision.edited;
}

/**
 * Operations of the group that are not deleted, the latest day first and, within a day, the latest entered first; their tags read against those of
 * the group, none without them. An income follows the expense it gives money back on: deleted with it, back with it, nothing being written
 * (docs/decisions/revenus.md). `revisions` is then every current revision of the group, an expense missing from it leaving its income counted.
 */
export function liveOperations(
  revisions: Iterable<Revision>,
  pending: ReadonlySet<OperationId> = new Set(),
  groupTags: GroupTags = NO_GROUP_TAGS,
): OperationView[] {
  const operations: OperationView[] = [];
  const current = [...revisions];
  const deleted = new Set(current.filter((revision) => 'deleted' in revision).map((revision) => revision.id));
  for (const revision of current) {
    const effect = operationEffect(revision);
    if ('entry' in revision && effect !== undefined && !(revision.refundOf !== undefined && deleted.has(revision.refundOf))) {
      const { id, title, date, author, recordedAt, emoji, captures, refundOf, createdSeq } = revision;
      const tags = knownTags(revision.tags, groupTags);
      operations.push({
        id,
        title,
        date,
        kind: revision.entry.kind,
        author,
        recordedAt,
        edited: isEdited(revision),
        emoji,
        captures,
        tags,
        rawTags: revision.tags,
        refundOf,
        createdSeq,
        entry: revision.entry,
        effect,
        pending: pending.has(id),
      });
    }
  }
  return operations.sort(listOrder);
}

/** The order of the list, as a comparator: the latest day first and, within a day, the latest entered first. */
export function listOrder(a: Pick<OperationView, 'date' | 'createdSeq'>, b: Pick<OperationView, 'date' | 'createdSeq'>): number {
  // ISO days compare as strings.
  return a.date === b.date ? b.createdSeq - a.createdSeq : a.date < b.date ? 1 : -1;
}

/** “My share”: what the operation puts on that member, 0 when they are not involved. */
export function myShare(effect: Effect, member: MemberId): number {
  return effect.shares.find((share) => share.member === member)?.amount ?? 0;
}

/**
 * The amount of an operation as entered, before its discounts (20,00 € of pizzas): its effect's total is what was paid (5,00 € with a code of
 * 15,00 €), which a version 1, without discounts, always says. Of an income, what was received: its discounts only write shares below zero
 * (`shownItems`).
 */
export function enteredAmount(operation: Pick<OperationView, 'entry' | 'effect'>): Cents {
  const { entry, effect } = operation;
  return entry.version === 2 && entry.kind !== 'income' ? entry.total : effect.total;
}

/** What that member paid of the operation, or received of an income, 0 when they are none of its payers. */
export function myPayment(effect: Effect, member: MemberId): number {
  return effect.payments.find((payment) => payment.member === member)?.amount ?? 0;
}

/**
 * What the expense owes a member its discounts bring below zero: what they paid less their share (a payer with a code of 15,00 € on 20,00 € of
 * pizzas for three paid 5,00 €, their share is -8,33 €: 13,33 € owed); 0 for a share at or above zero, which the line of the list says otherwise.
 * On an income, the other way round: what that member owes, what they received and their share below zero together.
 */
export function owedTo(effect: Effect, member: MemberId): number {
  const share = myShare(effect, member);
  return share < 0 ? myPayment(effect, member) - share : 0;
}

/** Whether that member is one of the operation's payers, co-payers included, or of those who received an income. */
export function isPayer(effect: Effect, member: MemberId): boolean {
  return effect.payments.some((payment) => payment.member === member);
}

export interface BalanceLine {
  readonly member: Member;
  readonly balance: Balance;
}

/**
 * Balance of every member, the largest first (the group owes them the most), ties in the order members were added; a member named by an operation
 * but missing from the group's list keeps their balance under their identifier, so that the balances still sum to zero.
 */
export function sortedBalances(members: readonly Member[], operations: readonly OperationView[]): BalanceLine[] {
  const balances = computeBalances(operations.map((operation) => operation.effect));
  const known = new Set(members.map((member) => member.id));
  const everyone = [...members, ...[...balances.keys()].filter((id) => !known.has(id)).map((id) => ({ id, name: id }))];
  return everyone
    .map((member, position) => ({ member, balance: balances.get(member.id) ?? 0, position }))
    .sort((a, b) => (a.balance === b.balance ? a.position - b.position : b.balance - a.balance))
    .map(({ member, balance }) => ({ member, balance }));
}

/**
 * Transfers that bring the balances back to zero (core's stable greedy algorithm), each guest settling with the member they chose as the core honours
 * it (docs/decisions/remboursements-suggeres.md, section Invités).
 */
export function transfers(balances: readonly BalanceLine[], members: readonly Member[]): SuggestedTransfer[] {
  // The group's own list: a member kept only for an operation naming them is no referent, as on their sheet.
  const referents = honouredReferents(members);
  return suggestTransfers(new Map(balances.map((line) => [line.member.id, line.balance])), referents);
}

/** What the group's screens and its summary read of its operations: the server's copy overlaid with the outbox. */
export interface GroupTotals {
  readonly operations: readonly OperationView[];
  readonly balances: readonly BalanceLine[];
  readonly transfers: readonly SuggestedTransfer[];
  /** Operations whose revision waits in the outbox, counted in the balances. */
  readonly pendingCount: number;
}

/**
 * The live operations, balances and transfers of a group, counting what this phone entered and has not sent yet, computed by the same core; the tags
 * of the operations read against `groupTags`.
 */
export function groupTotals(
  members: readonly Member[],
  changes: ReadonlyMap<OperationId, Change>,
  outbox: readonly Operation[],
  groupTags: GroupTags = NO_GROUP_TAGS,
): GroupTotals {
  const { revisions, pending } = overlay(changes, outbox);
  const operations = liveOperations(revisions, pending, groupTags);
  const balances = sortedBalances(members, operations);
  return { operations, balances, transfers: transfers(balances, members), pendingCount: pending.size };
}
