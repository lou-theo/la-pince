import { z } from 'zod';

import { MAX_CENTS } from './amount.ts';
import type { MemberId } from './ids.ts';
import { type RefundingGroup, suggestedTransfersOf } from './refundRequest.ts';

/** The group's threshold when nobody has changed it: 50.00 €. */
export const DEFAULT_REFUND_THRESHOLD = 5000;

/** Days from one notice of a member to the weekly reminder that follows it, while they still owe more than the threshold. */
export const REFUND_REMINDER_DAYS = 7;

/** Most creditors a notice names, `creditorCount` telling how many there are. */
export const MAX_NAMED_CREDITORS = 3;

/** The threshold of a group, in cents: a member who owes more than it, strictly, is invited to pay back. One cent at least. */
export const refundThresholdSchema = z.int().min(1).max(MAX_CENTS);

/** What a member owes: the sum of their suggested transfers, in cents, and those they go to, the largest first, then in the order of the members. */
export interface Debt {
  readonly amount: number;
  readonly creditors: readonly MemberId[];
}

/**
 * What each member who owes something by the suggested transfers owes, guests settling with their member as `honouredReferents` reads the members:
 * a guest owes the member they settle with alone, who carries the guest's share in what they owe the others. Members owing nothing are left out.
 */
export function debtsOf(group: RefundingGroup): Map<MemberId, Debt> {
  const order = new Map(group.members.map(({ id }, index) => [id, index]));
  const byDebtor = Map.groupBy(suggestedTransfersOf(group), ({ from }) => from);
  return new Map(
    [...byDebtor].map(([debtor, transfers]) => {
      // Summed by creditor rather than taken as they come: the suggestions hold one transfer at most between two members, which a change of
      // `suggestTransfers` could break.
      const owed = new Map<MemberId, number>();
      for (const { to, amount } of transfers) {
        owed.set(to, (owed.get(to) ?? 0) + amount);
      }
      const rank = (member: MemberId) => order.get(member) ?? order.size;
      const creditors = [...owed]
        .toSorted(([a, owedA], [b, owedB]) => (owedA === owedB ? rank(a) - rank(b) : owedB - owedA))
        .map(([creditor]) => creditor);
      return [debtor, { amount: [...owed.values()].reduce((sum, amount) => sum + amount, 0), creditors }];
    }),
  );
}

/** Where the relaunch of a member stands: the UTC day they came to owe more than the threshold, and the day of their last notice, in days since 1970. */
export interface RefundReminderState {
  readonly since: number;
  readonly last: number;
}

/**
 * What the daily pass does for a member who owes `owed` cents, the group's threshold being `threshold`: `crossed` when they come to owe more than it,
 * strictly, `weekly` when they still do and their last notice is seven days old or more (a pass missed is caught up the day after), `cleared` when they
 * no longer do and the state of their relaunch is forgotten, so that owing more again is a new crossing; nothing otherwise.
 */
export function refundReminderStep(
  owed: number,
  threshold: number,
  state: RefundReminderState | undefined,
  today: number,
): 'crossed' | 'weekly' | 'cleared' | undefined {
  if (owed <= threshold) {
    return state === undefined ? undefined : 'cleared';
  }
  if (state === undefined) {
    return 'crossed';
  }
  return today - state.last >= REFUND_REMINDER_DAYS ? 'weekly' : undefined;
}
