import type { Completion } from '@la-pince/core';
import type { ReactNode } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import type { WaitingExpense, WaitingIncome } from '../model/group.ts';
import { formatCents } from '../model/money.ts';
import { Chevron } from './Chevron.tsx';
import styles from './Operations.module.css';
import { type GroupView, joinNames, meLast, shortName } from './view.ts';

/** Under the top of a version of an expense that left it to complete: what it missed then (decision `docs/decisions/depense-a-completer.md`). */
export function WaitingLine({ view, operation }: { readonly view: GroupView; readonly operation: WaitingExpense }): ReactNode {
  return <p className={styles.waiting}>{waitingText(view, operation.completion, false)}</p>;
}

/**
 * Over the split of an expense to complete as it is now: what is left to give out and who has nothing yet, or how to settle what nobody's turn would.
 * `action` is what the box offers to do, green when that is all the expense misses.
 */
export function WaitingBox({
  view,
  operation,
  action,
}: {
  readonly view: GroupView;
  readonly operation: WaitingExpense;
  readonly action?: { readonly label: string; readonly onClick: () => void } | undefined;
}): ReactNode {
  const { left, missing } = operation.completion;
  const amount = formatCents(left);
  const text =
    left === 0
      ? waitingText(view, operation.completion, true)
      : missing.length === 0
        ? m.operation_left({ amount })
        : missing.length === 1 && missing[0] === view.me
          ? m.operation_left_missing_me({ amount })
          : m.operation_left_missing({ amount, names: joinNames(meLast(view, missing).map((member) => shortName(view, member, 'object'))) });
  const [before = '', after] = text.split(amount);
  return (
    <div className={`${styles.notice ?? ''} ${(action === undefined ? styles.toComplete : styles.toShare) ?? ''}`}>
      <p className={styles.noticeText}>
        {after === undefined ? (
          text
        ) : (
          <>
            {before}
            <strong>{amount}</strong>
            {after}
          </>
        )}
      </p>
      {action === undefined ? null : (
        <button className={styles.noticeAction} type="button" aria-haspopup="dialog" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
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
