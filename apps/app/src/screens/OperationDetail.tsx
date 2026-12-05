import { revisionIdSchema } from '@la-pince/core';
import { type ReactNode, useId, useState } from 'react';
import { Link, useLocation } from 'wouter';

import { queueErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { formatDayShort, formatRecorded } from '../model/dates.ts';
import { iconOf } from '../model/emojiDisplay.ts';
import { myPayment, type OperationView } from '../model/group.ts';
import { formatCents } from '../model/money.ts';
import { deletionOf } from '../model/operationForm.ts';
import type { QueueError } from '../sync/groupStore.ts';
import { holdUpdate } from '../update/appUpdate.ts';
import { Avatar } from './Avatar.tsx';
import { Chevron } from './Chevron.tsx';
import { OperationEmoji } from './EmojiGlyph.tsx';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import styles from './Operations.module.css';
import { PencilIcon } from './RenameField.tsx';
import { SplitView } from './SplitView.tsx';
import { useMounted } from './useMounted.ts';
import { useToday } from './useToday.ts';
import { type GroupView, memberOf, payersInOrder, shortName, whoReimbursed } from './view.ts';

/**
 * One operation, as its detail shows it from top to bottom (decision `docs/decisions/detail-et-historique.md`): its emoji, title, day and
 * amount; who paid it; how it is split (`SplitView`); who added it or last modified it, and when; its deletion.
 */
export function OperationDetail({ view, id }: { readonly view: GroupView; readonly id: string }): ReactNode {
  const [, navigate] = useLocation();
  // The detail outlives its deletion button, which goes as soon as the deletion is queued: it leads back to the list, unless the person left.
  const mounted = useMounted();
  const operation = view.operations.find((candidate) => candidate.id === id);
  if (operation === undefined) {
    return (
      <>
        <BackBar href="/" label={m.operation_back()} title={m.operation_expense()} />
        <p className={layout.muted}>{m.operation_not_found()}</p>
      </>
    );
  }
  return (
    <>
      <BackBar href="/" label={m.operation_back()} title={operation.kind === 'expense' ? m.operation_expense() : m.operation_reimbursement()}>
        <Link className={styles.edit} href={`/operations/${operation.id}/modifier`}>
          <PencilIcon />
          {m.operation_edit()}
        </Link>
      </BackBar>
      <article className={styles.detail}>
        <OperationBody view={view} operation={operation} />
        <RevisionLine view={view} operation={operation} />
        <div className={styles.foot}>
          <Delete
            view={view}
            operation={operation}
            onDeleted={() => {
              if (mounted.current) {
                navigate('/', { replace: true });
              }
            }}
          />
        </div>
      </article>
    </>
  );
}

/**
 * The top of an operation, shared by its detail and the screen of one of its versions: its emoji, title, day and amount, struck for a deletion
 * (`deletion`, a line that says who deleted it under them); whether it waits in the outbox; who paid it; how it is split.
 */
export function OperationBody({
  view,
  operation,
  deletion,
}: {
  readonly view: GroupView;
  readonly operation: OperationView;
  readonly deletion?: ReactNode;
}): ReactNode {
  const paymentsTitle = useId();
  const expense = operation.kind === 'expense';
  const payers = payersInOrder(view, operation);
  const struck = (text: ReactNode) => (deletion === undefined ? text : <s>{text}</s>);
  return (
    <>
      <header className={deletion === undefined ? styles.detailHeader : `${styles.detailHeader ?? ''} ${styles.deletedHeader ?? ''}`}>
        <span className={styles.tile}>
          <OperationEmoji operation={operation} view={view} icon={iconOf(view.icon, view.groupEmoji)} />
        </span>
        <div className={styles.heading}>
          {/* The amount beside the title's first line, however many lines the title takes. */}
          <div className={styles.titleRow}>
            <h2 className={styles.title}>{struck(operation.title)}</h2>
            <p className={styles.bigAmount}>
              <span className={layout.visuallyHidden}>{m.operation_total()} </span>
              {struck(formatCents(operation.effect.total))}
            </p>
          </div>
          <p className={styles.day}>{formatDayShort(operation.date)}</p>
        </div>
      </header>
      {deletion}
      {operation.pending ? <p className={styles.pending}>{m.operation_pending()}</p> : null}
      {/* A reimbursement keeps its own sentence, who gave to whom. */}
      {!expense ? (
        <p>{whoReimbursed(view, operation)}</p>
      ) : payers.length > 1 ? (
        <section className={styles.detailSection} aria-labelledby={paymentsTitle}>
          <h3 id={paymentsTitle} className={styles.sectionTitle}>
            {m.operation_payments()}
          </h3>
          <ul className={styles.card}>
            {payers.map((member) => (
              <li key={member} className={member === view.me ? `${styles.row ?? ''} ${styles.mineRow ?? ''}` : styles.row}>
                <Avatar member={memberOf(view, member)} view={view} />
                <span className={styles.rowName}>{shortName(view, member)}</span>
                <span className={styles.rowAmount}>{formatCents(myPayment(operation.effect, member))}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className={`${styles.card ?? ''} ${styles.row ?? ''}`}>
          <Avatar member={memberOf(view, operation.entry.payer)} view={view} />
          <span className={styles.rowName}>
            {m.operation_paid_by_prefix()} <strong>{shortName(view, operation.entry.payer, 'object')}</strong>
          </span>
          <span className={styles.rowAmount}>{formatCents(operation.effect.total)}</span>
        </p>
      )}
      <SplitView view={view} operation={operation} />
    </>
  );
}

/**
 * Who added the operation, or who last modified it, and when the phone recorded it: the author of its current revision, its first one when it has
 * no other. A revision without author comes from the Tricount import, marked by the app's mascot, and one without time says no day. The line leads
 * to the history of the operation.
 */
function RevisionLine({ view, operation }: { readonly view: GroupView; readonly operation: OperationView }) {
  const expense = operation.kind === 'expense';
  const { author, recordedAt, edited } = operation;
  const today = useToday();
  const when = recordedAt === undefined ? undefined : formatRecorded(recordedAt, today);
  let words: ReactNode;
  if (author === undefined) {
    words = edited
      ? (expense ? m.operation_edited_in_tricount : m.operation_edited_in_tricount_reimbursement)()
      : (expense ? m.operation_added_in_tricount : m.operation_added_in_tricount_reimbursement)();
  } else {
    const by = edited
      ? (expense ? m.operation_edited_by : m.operation_edited_by_reimbursement)()
      : (expense ? m.operation_added_by : m.operation_added_by_reimbursement)();
    words = (
      <>
        {by} <strong>{shortName(view, author, 'object')}</strong>
      </>
    );
  }
  return (
    <Link className={`${styles.card ?? ''} ${styles.revision ?? ''}`} href={`/operations/${operation.id}/historique`}>
      {author === undefined ? <img className={styles.mascot} src="/icon.svg" alt="" /> : <ClockIcon />}
      <span className={styles.revisionText}>
        {words}
        {when === undefined ? null : ` · ${when}`}
      </span>
      <span className={styles.historyLink}>{m.operation_history_link()}</span>
      <Chevron />
    </Link>
  );
}

function ClockIcon() {
  return (
    <svg
      className={styles.clock}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/** Deletion asks once more, since it reaches every phone of the group. */
function Delete({ view, operation, onDeleted }: { readonly view: GroupView; readonly operation: OperationView; readonly onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<QueueError>();
  if (!asking) {
    return (
      <button
        className={`${layout.link ?? ''} ${styles.deleteLink ?? ''}`}
        type="button"
        onClick={() => {
          setAsking(true);
        }}
      >
        {operation.kind === 'expense' ? m.operation_delete_expense() : m.operation_delete_reimbursement()}
      </button>
    );
  }
  const confirm = async () => {
    setSending(true);
    setError(undefined);
    const release = holdUpdate();
    const result = await view
      .enqueue(deletionOf(operation, { revisionId: revisionIdSchema.parse(crypto.randomUUID()), author: view.me }))
      .finally(release);
    setSending(false);
    if (result.ok) {
      onDeleted();
    } else {
      setError(result.error);
    }
  };
  return (
    <div className={styles.confirm}>
      <p>{m.operation_delete_confirm({ title: operation.title })}</p>
      <div className={layout.actions}>
        <button className={`${layout.button ?? ''} ${styles.danger ?? ''}`} type="button" disabled={sending} onClick={() => void confirm()}>
          {sending ? m.operation_deleting() : m.operation_delete_yes()}
        </button>
        {sending ? null : (
          <button
            className={layout.link}
            type="button"
            onClick={() => {
              setAsking(false);
            }}
          >
            {m.operation_delete_no()}
          </button>
        )}
      </div>
      {error === undefined ? null : (
        <p className={layout.error} role="alert">
          {queueErrorMessage(error)}
        </p>
      )}
    </div>
  );
}
