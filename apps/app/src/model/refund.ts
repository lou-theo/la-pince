import { type MemberId, type OperationId, type RefundedExpense, refundReceiver, refundSuggester } from '@la-pince/core';

import type { OperationView } from './group.ts';

// What was given back on an expense, read from the operations that count: an income deleted, or deleted with its expense, is none of them.

/** The incomes given back on an expense, in the order of the list; `except`, one being modified, left out. */
export function refundsOf(operations: readonly OperationView[], expense: OperationId, except?: OperationId): OperationView[] {
  return operations.filter((operation) => operation.refundOf === expense && operation.id !== except);
}

/** What these incomes gave back together. */
export const refundedTotal = (refunds: readonly Pick<OperationView, 'effect'>[]): number =>
  refunds.reduce((sum, refund) => sum + refund.effect.total, 0);

/** What is left to give back of what was paid on an expense, 0 once it all came back, or more. */
export const leftToRefund = (expense: Pick<OperationView, 'effect'>, refunded: number): number => Math.max(0, expense.effect.total - refunded);

/** What the rule that shares an income out needs of an expense. */
export function refundedExpense(operations: readonly OperationView[], expense: OperationView, except?: OperationId): RefundedExpense {
  return { effect: expense.effect, refunds: refundsOf(operations, expense.id, except).map((refund) => refund.effect.shares) };
}

/** An expense as an income may choose it. */
export interface RefundableExpense {
  readonly expense: OperationView;
  readonly title: string;
  /** What is left to give back of what was paid, 0 once it all came back, or more. */
  readonly left: number;
}

/** The expenses of the group an income may give money back on, the newest first, `except`, the income being modified, counted in none. */
export function refundableExpenses(operations: readonly OperationView[], except?: OperationId): RefundableExpense[] {
  const refunded = new Map<OperationId, number>();
  for (const { id, refundOf, effect } of operations) {
    if (refundOf !== undefined && id !== except) {
      refunded.set(refundOf, (refunded.get(refundOf) ?? 0) + effect.total);
    }
  }
  return operations
    .filter((operation) => operation.kind === 'expense')
    .map((expense) => ({ expense, title: expense.title, left: leftToRefund(expense, refunded.get(expense.id) ?? 0) }));
}

/** The expenses offered under the title of an income (`refundSuggester`), those wholly given back never among them. */
export const refundOffers = (expenses: readonly RefundableExpense[]): ((title: string) => RefundableExpense[]) =>
  refundSuggester(expenses.filter(({ left }) => left > 0));

/** Who an income given back on this expense is first said to be received by. */
export const proposedReceiver = (expense: OperationView, me: MemberId): MemberId => refundReceiver(expense.entry, expense.effect, me);
