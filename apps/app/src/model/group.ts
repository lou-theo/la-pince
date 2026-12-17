import {
  type Balance,
  type Captures,
  type Cents,
  type Change,
  type Completion,
  completionOf,
  computeBalances,
  computeEffect,
  type Effect,
  type Emoji,
  type Entry,
  type EntryV3,
  type FullEntry,
  fullEntry,
  honouredReferents,
  type Kind,
  knownTags,
  type LiveRevision,
  type Member,
  type MemberId,
  type Operation,
  type OperationId,
  paymentsOf,
  type RevisionTags,
  shownAmount,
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

/** The version an answer to an expense to complete starts from, as the server is told it (`basedOn`). */
export type AnswerStart = NonNullable<LiveRevision['basedOn']>;

/** What the screens show of an operation whether it counts or not: its current revision. */
export interface RevisionView {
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
  /** Its current revision waits in the outbox, not yet sent to the server. */
  readonly pending: boolean;
  /**
   * What a change entered from its current revision says it starts from: on an expense to complete, or one completed here by an answer the server has
   * not added yet. Absent on any other, whose change replaces it whole.
   */
  readonly answerStart?: AnswerStart | undefined;
}

/** An operation that counts, as the screens show it: its current revision and the effect computed from its entry, as on every phone. */
export interface OperationView extends RevisionView {
  /** An expense entered to be completed and that misses nothing is read as its version 2 (`fullEntry`): no reader meets a version 3. */
  readonly entry: FullEntry;
  readonly effect: Effect;
}

/** What was paid of an operation, or received of an income, and by whom: what an expense to complete says of its effect before it has one. */
export type PaidSide = Pick<Effect, 'direction' | 'payments' | 'total'>;

/** An expense that still misses something: it counts in no balance nor statistic, and has no shares (docs/decisions/depense-a-completer.md). */
export interface WaitingExpense extends RevisionView {
  readonly kind: 'expense';
  readonly entry: EntryV3;
  readonly completion: Completion;
  readonly paid: PaidSide;
}

/** An income given back on an expense to complete: it counts once that expense does. */
export interface WaitingIncome extends OperationView {
  /** The expense it waits for, with its title. */
  readonly awaiting: Pick<Operation, 'id' | 'title'>;
}

/** An operation alive that does not count yet. Apart from those that do, so that a reader that leaves it out hides a line and never a wrong balance. */
export type WaitingView = WaitingExpense | WaitingIncome;

/** An operation as the screens show it, whether it counts or not. */
export type ShownOperation = OperationView | WaitingExpense;

/** Whether an expense still misses something; on an operation read from the history, whatever it is now. */
export const isToComplete = (operation: ShownOperation): operation is WaitingExpense => 'completion' in operation;

/** Whether an operation alive does not count yet: an expense to complete, or an income that waits for one. */
export const isWaiting = (operation: ShownOperation): operation is WaitingView => isToComplete(operation) || 'awaiting' in operation;

export const paidSide = (operation: ShownOperation): PaidSide => (isToComplete(operation) ? operation.paid : operation.effect);

/**
 * What an expense to complete expects of that member: to complete it (`mine`, everyone when something is left though nobody is missing), to wait for the
 * others when they take part in it or paid it (`others`), or nothing (`none`).
 */
export function waitingRole({ completion, entry, paid }: WaitingExpense, me: MemberId): 'mine' | 'others' | 'none' {
  if (completion.waitingFor.includes(me)) {
    return 'mine';
  }
  return entry.participants.includes(me) || isPayer(paid, me) ? 'others' : 'none';
}

/** The operations of a group that are not deleted, those that count and those that do not yet, each list in the order of the list. */
export interface LiveOperations {
  readonly operations: readonly OperationView[];
  readonly waiting: readonly WaitingView[];
  /** Both together, for what shows or names an operation whether it counts or not, never for an amount of the accounts. */
  readonly alive: readonly ShownOperation[];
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
 * The server's copy overlaid with the outbox, in the order of entry. A revision the server has and the outbox not yet given up is shown as the server
 * wrote it, with the answers of others it may have added, and so is its operation when the outbox has nothing after it. An operation entered on this phone and not yet on the server comes after every
 * operation of the server, in the order of entry, until the server gives it its own `createdSeq`.
 */
export function overlay(changes: ReadonlyMap<OperationId, Change>, outbox: readonly Operation[]): Overlaid {
  const revisions = new Map<OperationId, Revision>(changes);
  const pending = new Set<OperationId>();
  // Where the server's current revision of each operation is in the outbox: what comes up to there is on the server, its read saved before the outbox
  // emptied.
  const written = new Map(outbox.flatMap(({ id, revisionId }, index) => (changes.get(id)?.revisionId === revisionId ? [[id, index]] : [])));
  outbox.forEach((operation, index) => {
    pending.add(operation.id);
    if (index <= (written.get(operation.id) ?? -1)) {
      return;
    }
    const before = revisions.get(operation.id);
    const createdSeq = before?.createdSeq ?? queuedCreatedSeq(outbox, index);
    revisions.set(operation.id, { ...operation, createdSeq, edited: before !== undefined });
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

/** See `RevisionView.answerStart`. What the server wrote may hold the answers of others; what waits here is still as it was sent. */
function answerStartOf(revision: Revision & LiveRevision): AnswerStart | undefined {
  if (fullEntry(revision.entry) !== undefined && revision.basedOn === undefined) {
    return undefined;
  }
  return { revision: revision.revisionId, as: 'seq' in revision ? 'written' : 'sent' };
}

/**
 * Operations of the group that are not deleted, those that count apart from those that do not yet, each list the latest day first and, within a day,
 * the latest entered first; their tags read against those of the group, none without them. An income follows the expense it gives money back on:
 * deleted with it, back with it, nothing being written (docs/decisions/revenus.md), and waiting with it while it is to complete. `revisions` is then
 * every current revision of the group, an expense missing from it leaving its income counted.
 */
export function splitOperations(
  revisions: Iterable<Revision>,
  pending: ReadonlySet<OperationId> = new Set(),
  groupTags: GroupTags = NO_GROUP_TAGS,
): LiveOperations {
  const operations: OperationView[] = [];
  const waiting: WaitingView[] = [];
  const current = [...revisions];
  const deleted = new Set(current.filter((revision) => 'deleted' in revision).map((revision) => revision.id));
  const toComplete = new Map(
    current.filter((revision) => 'entry' in revision && fullEntry(revision.entry) === undefined).map(({ id, title }) => [id, { id, title }]),
  );
  for (const revision of current) {
    if ('entry' in revision && !(revision.refundOf !== undefined && deleted.has(revision.refundOf))) {
      const { id, title, date, author, recordedAt, emoji, captures, refundOf, createdSeq, entry } = revision;
      const tags = knownTags(revision.tags, groupTags);
      const view: RevisionView = {
        id,
        title,
        date,
        kind: entry.kind,
        author,
        recordedAt,
        edited: isEdited(revision),
        emoji,
        captures,
        tags,
        rawTags: revision.tags,
        refundOf,
        createdSeq,
        pending: pending.has(id),
        answerStart: answerStartOf(revision),
      };
      const operation = withEntry(view, entry);
      const awaiting = refundOf === undefined ? undefined : toComplete.get(refundOf);
      if (isToComplete(operation)) {
        waiting.push(operation);
      } else if (awaiting === undefined) {
        operations.push(operation);
      } else {
        waiting.push({ ...operation, awaiting });
      }
    }
  }
  operations.sort(listOrder);
  waiting.sort(listOrder);
  // Nothing waiting: the same array, so that the uses kept by array (`tagUses`, `emojiUses`) are computed once.
  return { operations, waiting, alive: waiting.length === 0 ? operations : [...operations, ...waiting].sort(listOrder) };
}

/** A revision with what its entry says: its effect, or of an expense to complete what is missing and who paid. */
export function withEntry(view: RevisionView, entry: Entry): ShownOperation {
  const full = fullEntry(entry);
  if (full !== undefined) {
    return { ...view, entry: full, effect: computeEffect(view.id, full) };
  }
  // Only a version 3 may miss something.
  const missing = entry as EntryV3;
  const payments = paymentsOf(missing);
  const total = payments.reduce((sum, payment) => sum + payment.amount, 0) as Cents;
  return { ...view, kind: 'expense', entry: missing, completion: completionOf(missing), paid: { direction: 'paid', payments, total } };
}

/** The operations that count among those alive (`splitOperations`). */
export const liveOperations = (...group: Parameters<typeof splitOperations>): readonly OperationView[] => splitOperations(...group).operations;

/** The order of the list, as a comparator: the latest day first and, within a day, the latest entered first. */
export function listOrder(a: Pick<OperationView, 'date' | 'createdSeq'>, b: Pick<OperationView, 'date' | 'createdSeq'>): number {
  // ISO days compare as strings.
  return a.date === b.date ? b.createdSeq - a.createdSeq : a.date < b.date ? 1 : -1;
}

/** “My share”: what the operation puts on that member, 0 when they are not involved. */
export function myShare(effect: Effect, member: MemberId): number {
  return effect.shares.find((share) => share.member === member)?.amount ?? 0;
}

/** The amount the screens say of an operation, before its discounts, or received of an income (`shownAmount`): its effect's total is what was paid. */
export function enteredAmount(operation: { readonly entry: Entry }): Cents {
  return shownAmount(operation.entry);
}

/** What that member paid of the operation, or received of an income, 0 when they are none of its payers. */
export function myPayment(effect: Pick<Effect, 'payments'>, member: MemberId): number {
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
export function isPayer(effect: Pick<Effect, 'payments'>, member: MemberId): boolean {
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
export interface GroupTotals extends LiveOperations {
  readonly balances: readonly BalanceLine[];
  readonly transfers: readonly SuggestedTransfer[];
  /** Operations whose revision waits in the outbox, those that do not count yet included. */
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
  const { operations, waiting, alive } = splitOperations(revisions, pending, groupTags);
  const balances = sortedBalances(members, operations);
  return { operations, waiting, alive, balances, transfers: transfers(balances, members), pendingCount: pending.size };
}

/**
 * How many operations whose revision waits in the outbox the balances say otherwise than the server's copy: one that counts, or one the server still
 * counts (deleted, or to complete again). An expense to complete on both sides changes nothing to them.
 */
export function pendingInBalances({
  operations,
  outbox,
  history,
}: {
  readonly operations: readonly Pick<OperationView, 'id' | 'pending'>[];
  readonly outbox: readonly Operation[];
  /** Every version the server sent of each operation, by increasing seq. */
  readonly history: ReadonlyMap<OperationId, readonly Change[]>;
}): number {
  const current = (id: OperationId) => history.get(id)?.at(-1);
  const misses = (revision: Change) => !('entry' in revision) || fullEntry(revision.entry) === undefined;
  const counted = (id: OperationId): boolean => {
    const revision = current(id);
    if (revision === undefined || !('entry' in revision) || misses(revision)) {
      return false;
    }
    // An expense the phone does not know leaves its income counted, as in `splitOperations`.
    const expense = revision.refundOf === undefined ? undefined : current(revision.refundOf);
    return expense === undefined || !misses(expense);
  };
  const here = new Set(operations.filter((operation) => operation.pending).map((operation) => operation.id));
  return [...new Set(outbox.map((revision) => revision.id))].filter((id) => here.has(id) || counted(id)).length;
}
