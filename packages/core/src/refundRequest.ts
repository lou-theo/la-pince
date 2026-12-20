import { z } from 'zod';

import { computeBalances } from './balances.ts';
import { countedEffects, type CurrentVersion } from './counted.ts';
import { honouredReferents, type SettlingMember } from './guests.ts';
import { type MemberId, memberIdSchema } from './ids.ts';
import { type SuggestedTransfer, suggestTransfers } from './transfers.ts';

/** What the suggested transfers of a group are computed from: its members, read for the guests, and the current version of each operation. */
export interface RefundingGroup {
  readonly members: readonly SettlingMember[];
  readonly operations: Iterable<CurrentVersion>;
}

/** The suggested transfers of a group, from what counts in the balances (`countedEffects`), guests settling with their member (`honouredReferents`). */
export const suggestedTransfersOf = (group: RefundingGroup): SuggestedTransfer[] =>
  suggestTransfers(computeBalances(countedEffects(group.operations)), honouredReferents(group.members));

/**
 * What a refund request of `creditor` asks of each member who owes them by the suggested transfers (guests settling with their member, as
 * `honouredReferents` reads the members): the amount of the transfer from that member to the creditor, in cents, the members owing them nothing left
 * out. In the order of the suggested transfers.
 */
export function requestedRefunds(group: RefundingGroup, creditor: MemberId): ReadonlyMap<MemberId, number> {
  const owed = new Map<MemberId, number>();
  for (const { from, to, amount } of suggestedTransfersOf(group)) {
    // Summed rather than found: the suggestions hold one transfer at most between two members, which a change of `suggestTransfers` could break.
    if (to === creditor) {
      owed.set(from, (owed.get(from) ?? 0) + amount);
    }
  }
  return owed;
}

/** A member asking a member who owes them, by the suggested transfers, to pay them back. */
export const refundRequestSchema = z
  .strictObject({ creditor: memberIdSchema, debtor: memberIdSchema })
  .refine(({ creditor, debtor }) => creditor !== debtor, { message: 'debtor_is_creditor', path: ['debtor'] });
export type RefundRequest = z.infer<typeof refundRequestSchema>;

/** The creditor whose requests are read. */
export const refundRequestsQuerySchema = z.strictObject({ member: memberIdSchema });

/**
 * Where a request to one debtor stands: the amount it asks (`requestedRefunds`, on the server's copy), whether a phone of the debtor lets it through
 * (`reachable`, false both without a phone and with the requests turned off on each), whether one went today (UTC day), and when the last one went.
 */
const debtorRequestSchema = z.strictObject({
  debtor: memberIdSchema,
  amount: z.int().positive(),
  reachable: z.boolean(),
  requestedToday: z.boolean(),
  lastRequestedAt: z.iso.datetime().optional(),
});
export type DebtorRequest = z.infer<typeof debtorRequestSchema>;

/** Answer to the read of the requests of a creditor: one line for each member who owes them, in the order of the suggested transfers. */
export const refundRequestsResponseSchema = z.strictObject({ debtors: z.array(debtorRequestSchema) });
export type RefundRequestsResponse = z.infer<typeof refundRequestsResponseSchema>;

/** Answer to a request: where it stands afterwards, and whether this one was sent; not when a request already went today, nor to an unreachable debtor. */
export const refundRequestedResponseSchema = debtorRequestSchema.extend({ sent: z.boolean() });
export type RefundRequestedResponse = z.infer<typeof refundRequestedResponseSchema>;
