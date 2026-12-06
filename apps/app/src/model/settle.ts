import {
  honouredReferents,
  type Member,
  type MemberId,
  type Operation,
  type OperationId,
  type RevisionId,
  type SuggestedTransfer,
} from '@la-pince/core';

import { balanceOf, transfersByDebtor } from './balances.ts';
import type { BalanceLine } from './group.ts';
import { newReimbursement, readForm } from './operationForm.ts';

/**
 * The reimbursement that records a suggested transfer as paid, today, by who I am. It goes through the reimbursement form's reading, so that it
 * is checked as one typed by hand would be.
 */
export function settlementOf(
  transfer: SuggestedTransfer,
  { id, title, today, revisionId, author }: { id: OperationId; title: string; today: string; revisionId: RevisionId; author: MemberId },
): Operation {
  const form = newReimbursement({ id, title, today, from: transfer.from, to: transfer.to, amount: transfer.amount });
  const read = readForm(form, { revisionId, author });
  if (!read.ok) {
    throw new Error(`A suggested transfer does not read as a reimbursement: ${JSON.stringify(read.errors)}`);
  }
  return read.value;
}

/** A suggested transfer recorded on this screen by “C'est payé”, with what its deletion needs to undo it. */
export interface PaidTransfer {
  readonly transfer: SuggestedTransfer;
  readonly operation: { readonly id: OperationId; readonly title: string; readonly date: string };
}

/** A line of the transfers: one still to pay, or one paid on this screen. */
export type TransferRow = { readonly kind: 'due'; readonly transfer: SuggestedTransfer } | ({ readonly kind: 'paid' } & PaidTransfer);

/**
 * The lines of a list of transfers: those paid on this screen first, in the order they were paid, then those still due. A paid one shows only while
 * its reimbursement is `live`: undone, or deleted by someone else, it leaves, and the transfers computed again bring it back if it is still due.
 */
export function transferRows(due: readonly SuggestedTransfer[], paid: readonly PaidTransfer[], live: ReadonlySet<OperationId>): TransferRow[] {
  return [
    ...paid.filter((line) => live.has(line.operation.id)).map((line) => ({ kind: 'paid' as const, ...line })),
    ...due.map((transfer) => ({ kind: 'due' as const, transfer })),
  ];
}

/**
 * A transfer of a member with one of their guests, said under the member's card: `advances`, the guest owes them (« J'avance aussi 3,84 € pour
 * Isidore, qui me les rend ») ; `owes`, they owe the guest what the group owed them (« Je dois aussi 35,48 € à Joséphine, que le groupe me rend »).
 */
export interface GuestNote {
  readonly guest: MemberId;
  readonly amount: number;
  readonly kind: 'advances' | 'owes';
}

/**
 * A card of the transfers screen: who owes, what they owe, and their lines. A member with guests who still pays the group owes by their own balance,
 * what they advance for a guest being said apart; otherwise the sum of their lines, which then all go to their guests
 * (docs/decisions/moyens-de-remboursement.md, point 16).
 */
export interface DebtorCard {
  readonly debtor: MemberId;
  readonly total: number;
  readonly rows: readonly TransferRow[];
  /** The debtor settles with a member rather than with the group. */
  readonly guest: boolean;
  readonly notes: readonly GuestNote[];
  /** The heading is owed to the group: neither a guest's debt nor lines that all go to the debtor's guests. */
  readonly toGroup: boolean;
}

/**
 * The cards of the transfers screen. Debtors come in `order`, the order of the screen when it opened, so that nobody moves under the finger as the
 * balances change; one who was not in it comes after, in the order of `transfersByDebtor`. A debtor who paid everything keeps their card while a
 * line of theirs paid on this screen is live.
 */
export function debtorCards(
  transfers: readonly SuggestedTransfer[],
  members: readonly Member[],
  balances: readonly BalanceLine[],
  paid: readonly PaidTransfer[],
  live: ReadonlySet<OperationId>,
  order: readonly MemberId[],
): DebtorCard[] {
  const referents = honouredReferents(members);
  const owed = new Map(transfersByDebtor(transfers, members).map((debtor) => [debtor.debtor, debtor]));
  const debtors = [...owed.keys()];
  for (const line of paid) {
    if (live.has(line.operation.id) && !debtors.includes(line.transfer.from)) {
      debtors.push(line.transfer.from);
    }
  }
  const rank = (debtor: MemberId) => {
    const index = order.indexOf(debtor);
    return index === -1 ? order.length : index;
  };
  return debtors
    .toSorted((a, b) => rank(a) - rank(b))
    .map((debtor) => {
      const notes = guestNotes(transfers, debtor);
      const due = owed.get(debtor)?.transfers ?? [];
      const lines = owed.get(debtor)?.total ?? 0;
      const own = balanceOf(balances, debtor);
      // Own balance as heading only beside a line to the group: a guest owed more than the member's debt leaves no line it would sum.
      const paysGroup = due.some((transfer) => transfer.guest === undefined);
      const ownHeading = notes.length > 0 && own < 0 && paysGroup;
      return {
        debtor,
        total: ownHeading ? -own : lines,
        rows: transferRows(
          due,
          paid.filter((line) => line.transfer.from === debtor),
          live,
        ),
        guest: referents.has(debtor),
        notes,
        toGroup: !referents.has(debtor) && (ownHeading || due.every((transfer) => transfer.guest === undefined)),
      };
    });
}

/** The transfers of a member with their guests, in the order of the transfers (the core's, guests ordered by id). */
function guestNotes(transfers: readonly SuggestedTransfer[], member: MemberId): GuestNote[] {
  return transfers.flatMap(({ from, to, amount, guest }): GuestNote[] => {
    if (guest === from && to === member) {
      return [{ guest, amount, kind: 'advances' }];
    }
    return guest === to && from === member ? [{ guest, amount, kind: 'owes' }] : [];
  });
}

/** The balance said under the fields of a reimbursement: of who gives it, or of who receives it while the giver is not chosen. */
export function balanceContext(
  payer: MemberId | undefined,
  receiver: MemberId | undefined,
  balances: readonly BalanceLine[],
): BalanceLine | undefined {
  const member = payer ?? receiver;
  return balances.find((line) => line.member.id === member);
}

/**
 * Members the free reimbursement page offers for one side, in the order of the balances (the group owes the first the most), without the member of
 * the other side, nobody reimbursing themselves, nor a member who left the group.
 */
export function candidates(balances: readonly BalanceLine[], members: readonly Member[], other: MemberId | undefined): Member[] {
  const inGroup = new Set(members.map((member) => member.id));
  return balances.map((line) => line.member).filter((member) => inGroup.has(member.id) && member.id !== other);
}
