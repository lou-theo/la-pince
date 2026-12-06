import type { Effect, MemberId } from '@la-pince/core';

import { myPayment, myShare } from './group.ts';

/** What a set of operations adds up to for a member, in whole cents: only what counts as spending (docs/decisions/nature-et-statistiques.md). */
export interface SpendingFigures {
  /** Operations that count as spending, and their total. */
  readonly count: number;
  readonly total: number;
  /** The member's share of them. */
  readonly share: number;
  /** Those the member paid, alone or with others, and what they paid of them. */
  readonly paidCount: number;
  readonly paid: number;
  /**
   * What the member paid beyond their own share, operation by operation: what they advanced for the others, as the line of the list says it; a
   * discount that brings their share below zero counts as advanced too, beyond what they paid (decision Import de ticket); a co-payer who paid less
   * than their share advanced nothing.
   */
  readonly paidForOthers: number;
}

/** The figures of a member over operations, reading their effect alone, so that a form of entry left out of the statistics needs no change here. */
export function spendingFigures(operations: readonly { readonly effect: Effect }[], member: MemberId): SpendingFigures {
  let count = 0;
  let total = 0;
  let share = 0;
  let paidCount = 0;
  let paid = 0;
  let paidForOthers = 0;
  for (const { effect } of operations) {
    if (!effect.countsAsSpending) {
      continue;
    }
    const mine = myShare(effect, member);
    count += 1;
    total += effect.total;
    share += mine;
    const payment = myPayment(effect, member);
    if (payment > 0) {
      paidCount += 1;
      paid += payment;
      paidForOthers += Math.max(0, payment - mine);
    }
  }
  return { count, total, share, paidCount, paid, paidForOthers };
}

/** The operations that do not count as spending (reimbursements) and their total, in whole cents. */
export function reimbursementFigures(operations: readonly { readonly effect: Effect }[]): { readonly count: number; readonly total: number } {
  const kept = operations.filter(({ effect }) => !effect.countsAsSpending);
  return { count: kept.length, total: kept.reduce((sum, { effect }) => sum + effect.total, 0) };
}
