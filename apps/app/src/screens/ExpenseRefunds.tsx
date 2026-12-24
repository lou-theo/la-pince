import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { formatDayShort } from '../model/dates.ts';
import { type OperationView, paidSide, type ShownOperation } from '../model/group.ts';
import { formatCents } from '../model/money.ts';
import { leftToRefund, refundedTotal } from '../model/refund.ts';
import { Avatar } from './Avatar.tsx';
import { Chevron } from './Chevron.tsx';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import styles from './Operations.module.css';
import { type GroupView, memberOf, payerNames, payersInOrder, refundedText } from './view.ts';

/**
 * Under the top of an expense, what was given back on it and what is left, or what came back beyond it: leading to the income, or to the list of
 * several (decision `docs/decisions/revenus.md`). Nothing without an income.
 */
export function RefundedLine({
  view,
  expense,
  refunds,
  line,
}: {
  readonly view: GroupView;
  readonly expense: ShownOperation;
  readonly refunds: readonly OperationView[];
  /** Takes the focus once an income was saved from the sheet of the expense. */
  readonly line: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const [listed, setListed] = useState(false);
  const [first] = refunds;
  if (first === undefined) {
    return null;
  }
  const total = refundedTotal(refunds);
  const beyond = total - paidSide(expense).total;
  const words =
    beyond === 0
      ? m.operation_refunded_wholly()
      : refundedText(total, refunds.length, {
          one: m.operation_refunded_one,
          many: m.operation_refunded,
          oneTimes: m.operation_refunded_times_one,
          manyTimes: m.operation_refunded_times,
        });
  const content = (
    <>
      <strong className={styles.leadText}>{words}</strong>{' '}
      {beyond === 0 ? null : (
        <span className={styles.refundLeft}>
          {beyond > 0
            ? m.operation_refund_beyond({ amount: formatCents(beyond) })
            : m.operation_refund_left({ amount: formatCents(leftToRefund(expense, total)) })}
        </span>
      )}
      <Chevron />
    </>
  );
  const className = `${styles.card ?? ''} ${styles.leadLine ?? ''}`;
  return (
    <>
      <div ref={line} className={styles.refunded} tabIndex={-1}>
        {refunds.length === 1 ? (
          <Link className={className} href={`/operations/${first.id}`}>
            {content}
          </Link>
        ) : (
          <button
            className={className}
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              setListed(true);
            }}
          >
            {content}
          </button>
        )}
      </div>
      {listed ? (
        <RefundList
          view={view}
          title={refundedText(total, 1, {
            one: ({ amount }) => m.refunds_title_one({ amount, title: expense.title }),
            many: ({ amount }) => m.refunds_title({ amount, title: expense.title }),
          })}
          refunds={refunds}
          onClosed={() => {
            setListed(false);
          }}
        />
      ) : null}
    </>
  );
}

/** « 60,00 € rendus pour « Chalet » », opened as it mounts: each income given back, the latest first, leading to its detail. */
function RefundList({
  view,
  title,
  refunds,
  onClosed,
}: {
  readonly view: GroupView;
  readonly title: string;
  readonly refunds: readonly OperationView[];
  readonly onClosed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <ConfirmSheet dialog={dialog} title={title} busy={false} onClosed={onClosed}>
      <ul className={styles.refundList}>
        {refunds.map((refund) => {
          const receivers = payersInOrder(view, refund);
          const name = payerNames(view, receivers, 'object');
          return (
            <li key={refund.id}>
              <Link className={styles.refundRow} href={`/operations/${refund.id}`}>
                <Avatar member={memberOf(view, refund.entry.payer)} view={view} />
                <span className={styles.refundText}>
                  <span className={styles.refundTitle}>
                    {refundedText(refund.effect.total, 1, {
                      one: ({ amount }) => m.refunds_received_one({ amount, name }),
                      many: ({ amount }) => m.refunds_received({ amount, name }),
                    })}
                  </span>
                  <span className={styles.day}>{formatDayShort(refund.date)}</span>
                </span>
                <Chevron />
              </Link>
            </li>
          );
        })}
      </ul>
    </ConfirmSheet>
  );
}
