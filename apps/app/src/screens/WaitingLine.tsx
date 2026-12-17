import type { Completion, MemberId } from '@la-pince/core';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import type { WaitingExpense, WaitingIncome } from '../model/group.ts';
import { formatCents } from '../model/money.ts';
import { remindedText } from '../model/reminders.ts';
import { Chevron } from './Chevron.tsx';
import styles from './Operations.module.css';
import { useReminder } from './useReminder.ts';
import { type GroupView, joinNames, meLast, shortName } from './view.ts';

// Those who miss something are named up to two, and counted past that.
const MAX_NAMED = 2;

const namesOf = (view: GroupView, members: readonly MemberId[]) =>
  joinNames(meLast(view, members).map((member) => shortName(view, member, 'object')));

/** Under the top of a version of an expense that left it to complete: what it missed then (decision `docs/decisions/depense-a-completer.md`). */
export function WaitingLine({ view, operation }: { readonly view: GroupView; readonly operation: WaitingExpense }): ReactNode {
  return <p className={styles.waiting}>{waitingText(view, operation.completion, false)}</p>;
}

/** What the box of an expense to complete offers to do: `share` what is left, which is then all the expense misses, or `remind` those who miss something. */
interface WaitingAction {
  readonly kind: 'share' | 'remind';
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  /** The button left the screen while in focus: the focus has to go somewhere. */
  readonly onFocusLost?: () => void;
}

function NoticeButton({ kind, label, onClick, disabled, onFocusLost }: WaitingAction): ReactNode {
  const button = useRef<HTMLButtonElement>(null);
  const focusLost = useRef(onFocusLost);
  useLayoutEffect(() => {
    const own = button.current;
    const lost = focusLost.current;
    // Before the button is taken out of the page, when it can still be told from one that never had the focus.
    return () => {
      if (document.activeElement === own) {
        lost?.();
      }
    };
  }, []);
  return (
    <button
      ref={button}
      className={`${styles.noticeAction ?? ''} ${(kind === 'remind' ? styles.remind : undefined) ?? ''}`}
      type="button"
      aria-haspopup={kind === 'share' ? 'dialog' : undefined}
      aria-disabled={disabled}
      onClick={disabled === true ? undefined : onClick}
    >
      {label}
    </button>
  );
}

/**
 * Over the split of an expense to complete as it is now: what is left to give out and who has nothing yet, by name up to two, or how to settle what
 * nobody's turn would. `note` is said under it, and aloud when it changes.
 */
export function WaitingBox({
  view,
  operation,
  action,
  note,
}: {
  readonly view: GroupView;
  readonly operation: WaitingExpense;
  readonly action?: WaitingAction | undefined;
  readonly note?: string | undefined;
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
          : missing.length <= MAX_NAMED
            ? m.operation_left_missing({ amount, names: namesOf(view, missing) })
            : (missing.includes(view.me) ? m.operation_left_missing_many_me : m.operation_left_missing_many)({
                amount,
                count: String(missing.length),
              });
  const [before = '', after] = text.split(amount);
  return (
    <div className={`${styles.notice ?? ''} ${(action?.kind === 'share' ? styles.toShare : styles.toComplete) ?? ''}`}>
      <div className={styles.noticeText}>
        <p>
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
        {/* There before it says anything, so that a screen reader tells what comes in it. */}
        <p className={styles.noticeNote} role="status">
          {note}
        </p>
      </div>
      {action === undefined ? null : <NoticeButton {...action} />}
    </div>
  );
}

/**
 * The box of an expense someone misses something in, with « Relancer » for those but who I am (decision `docs/decisions/depense-a-completer.md`,
 * points 42 to 46): never refused to who touches it, it says who already had their reminder today. Not offered for a version still in the outbox, which
 * the server does not know, nor on an instance without notifications, nor when nobody has them on.
 */
export function RemindBox({
  view,
  operation,
  onFocusLost,
}: {
  readonly view: GroupView;
  readonly operation: WaitingExpense;
  readonly onFocusLost: () => void;
}): ReactNode {
  const { missing } = operation.completion;
  const others = operation.pending ? [] : missing.filter((member) => member !== view.me);
  const { state, possible, busy, outcome, ask } = useReminder(view, operation.id, others);
  if (others.length === 0 || !possible) {
    return <WaitingBox view={view} operation={operation} />;
  }
  if (!view.edit.online) {
    const action = { kind: 'remind', label: m.remind_submit(), onClick: ask, disabled: true, onFocusLost } as const;
    return <WaitingBox view={view} operation={operation} note={m.remind_offline()} action={action} />;
  }
  const named = missing.length <= MAX_NAMED ? { names: namesOf(view, others), count: others.length } : undefined;
  const note =
    outcome === 'failed'
      ? m.remind_failed()
      : outcome === 'unanswered'
        ? m.remind_unanswered()
        : outcome === 'changed'
          ? m.remind_changed()
          : state && remindedText(state, outcome === 'sent', named);
  // Greyed once my touch leaves nobody to remind today, not before: who touches is told rather than refused.
  const done = (outcome === 'sent' || outcome === 'nobody') && state?.remindedToday === state?.reachable;
  return (
    <WaitingBox
      view={view}
      operation={operation}
      note={note}
      action={
        state?.reachable === 0
          ? undefined
          : { kind: 'remind', label: done ? m.remind_done() : m.remind_submit(), onClick: ask, disabled: busy || done, onFocusLost }
      }
    />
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
  const names = namesOf(view, missing);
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
