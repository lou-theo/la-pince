import type { Completion } from '@la-pince/core';
import type { ReactNode } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import type { WaitingExpense, WaitingIncome } from '../model/group.ts';
import { formatCents } from '../model/money.ts';
import { Chevron } from './Chevron.tsx';
import styles from './Operations.module.css';
import { type GroupView, joinNames, meLast, shortName } from './view.ts';

/**
 * Under the top of an expense to complete: what it misses, and as it is now (`current`), how to settle that nobody's turn would, and that it is not in
 * the balances yet (decision `docs/decisions/depense-a-completer.md`).
 */
export function WaitingLine({
  view,
  operation,
  current,
}: {
  readonly view: GroupView;
  readonly operation: WaitingExpense;
  readonly current: boolean;
}): ReactNode {
  return (
    <p className={styles.waiting}>{[waitingText(view, operation.completion, current), ...(current ? [m.operation_not_counted()] : [])].join(' ')}</p>
  );
}

/** What an expense to complete misses, and when asked (`howTo`), how to settle that someone has nothing. */
export function waitingText(view: GroupView, { left, missing, toAssign }: Omit<Completion, 'waitingFor'>, howTo: boolean): string {
  if (left > 0) {
    return m.operation_to_complete_left({ amount: formatCents(left) });
  }
  return missing.length > 0
    ? [missingText(view, missing), ...(howTo ? [m.operation_to_complete_uncheck()] : [])].join(' ')
    : // Nothing to pay is left and nobody misses: only discounts nobody took.
      discountsText(toAssign.length);
}

export const discountsText = (count: number): string =>
  count === 1 ? m.operation_to_complete_discount() : m.operation_to_complete_discounts({ count: String(count) });

/** « À compléter : Isidore n'a rien pris. », « Isidore et moi n'avons rien pris. ». */
export function missingText(view: GroupView, missing: Completion['missing']): string {
  const names = joinNames(meLast(view, missing).map((member) => shortName(view, member, 'object')));
  if (missing.includes(view.me)) {
    return missing.length === 1 ? m.operation_to_complete_missing_me() : m.operation_to_complete_missing_us({ names });
  }
  return (missing.length === 1 ? m.operation_to_complete_missing_one : m.operation_to_complete_missing)({ names });
}

/** Under the top of an income given back on an expense to complete: it waits for that expense, which it leads to. */
export function AwaitingLine({ expense }: { readonly expense: WaitingIncome['awaiting'] }): ReactNode {
  return (
    <Link className={styles.waiting} href={`/operations/${expense.id}`}>
      <span className={styles.revisionText}>{m.operation_awaiting_text({ title: expense.title })}</span>
      <Chevron />
    </Link>
  );
}
