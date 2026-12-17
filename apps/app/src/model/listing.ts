import type { MemberId } from '@la-pince/core';

import { isPayer, myPayment, myShare, type OperationView, type WaitingExpense, waitingRole } from './group.ts';

/**
 * What an operation means for “who I am”, as its line in the list says it in words: an expense someone else paid puts my share on me (`owe`), or
 * when a discount brings my share below zero, the expense owes me the difference (`owed`); one I paid, alone or with others, says what I paid minus
 * my share: what I advanced (`advanced`), what I still owe (`owe`), or my own share when the two are equal (`own`); a reimbursement is `received`
 * or `sent`; an income owes me my share (`owed`), or when I received it, puts on me what goes beyond my share (`owe`); anything else does not
 * involve me.
 */
export type MyPart =
  { readonly kind: 'owe' | 'owed' | 'advanced' | 'own' | 'received' | 'sent'; readonly amount: number } | { readonly kind: 'not_involved' };

export function myPart(operation: Pick<OperationView, 'kind' | 'effect'>, me: MemberId): MyPart {
  const { effect } = operation;
  const share = myShare(effect, me);
  if (operation.kind === 'reimbursement') {
    if (isPayer(effect, me)) {
      return { kind: 'sent', amount: effect.total };
    }
    return share > 0 ? { kind: 'received', amount: share } : { kind: 'not_involved' };
  }
  if (operation.kind === 'income') {
    const due = share - myPayment(effect, me);
    if (due === 0) {
      return share === 0 ? { kind: 'not_involved' } : { kind: 'own', amount: share };
    }
    return due > 0 ? { kind: 'owed', amount: due } : { kind: 'owe', amount: -due };
  }
  if (isPayer(effect, me)) {
    const net = myPayment(effect, me) - share;
    if (net > 0) {
      return { kind: 'advanced', amount: net };
    }
    return net < 0 ? { kind: 'owe', amount: -net } : { kind: 'own', amount: share };
  }
  if (share < 0) {
    return { kind: 'owed', amount: -share };
  }
  return share > 0 ? { kind: 'owe', amount: share } : { kind: 'not_involved' };
}

export interface Day<T> {
  /** `YYYY-MM-DD`. */
  readonly day: string;
  readonly operations: readonly T[];
}

/** Lines already in the order of the list, cut into one run per day of their operation, so that the day is said once above its operations. */
export function byDay<T extends { readonly operation: { readonly date: string } }>(lines: readonly T[]): Day<T>[] {
  const days: { day: string; operations: T[] }[] = [];
  for (const line of lines) {
    const last = days.at(-1);
    if (last?.day === line.operation.date) {
      last.operations.push(line);
    } else {
      days.push({ day: line.operation.date, operations: [line] });
    }
  }
  return days;
}

/** The expenses to complete, in the order of the list: those that expect me, then those that wait for others, whether they concern me or not. */
export function byRole(expenses: readonly WaitingExpense[], me: MemberId): { readonly mine: WaitingExpense[]; readonly others: WaitingExpense[] } {
  const expectsMe = (expense: WaitingExpense) => waitingRole(expense, me) === 'mine';
  return { mine: expenses.filter(expectsMe), others: expenses.filter((expense) => !expectsMe(expense)) };
}
