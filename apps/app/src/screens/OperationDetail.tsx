import { type Conflict, type Kind, type OperationId, operationIdSchema, type RevisionId } from '@la-pince/core';
import { type ReactNode, useId, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { formatDayShort, formatRecorded } from '../model/dates.ts';
import { iconOf } from '../model/emojiDisplay.ts';
import { enteredAmount, isToComplete, isWaiting, myPayment, paidSide, type ShownOperation } from '../model/group.ts';
import { type DeletedExpense, deletedOperation, deletionsIn, type OperationVersion } from '../model/history.ts';
import { formatCents } from '../model/money.ts';
import { sharedRest } from '../model/operationForm.ts';
import { leftToRefund, refundedTotal, refundsOf } from '../model/refund.ts';
import { typedTags } from '../model/tags.ts';
import { Avatar } from './Avatar.tsx';
import { useBand } from './Band.tsx';
import { Chevron } from './Chevron.tsx';
import { DeleteSheet } from './DeleteSheet.tsx';
import { OperationEmoji } from './EmojiGlyph.tsx';
import { RefundedLine } from './ExpenseRefunds.tsx';
import { TrashIcon } from './GroupEmojiDetail.tsx';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import { RestoreIcon } from './OperationHistory.tsx';
import styles from './Operations.module.css';
import { RefundSheet } from './RefundSheet.tsx';
import { type Concerned, concernedBy, RefusedBanner } from './RefusedAnswer.tsx';
import { PencilIcon } from './RenameField.tsx';
import { type Restored, RestoredBand, RestoreSheet } from './RestoreSheet.tsx';
import { ShareRestSheet } from './ShareRestSheet.tsx';
import { SplitView } from './SplitView.tsx';
import { TagLabel } from './TagChip.tsx';
import { useMounted } from './useMounted.ts';
import { directSplit } from './useSplitStep.ts';
import { useToday } from './useToday.ts';
import { type GroupView, memberOf, payersInOrder, shortName, whoReimbursed } from './view.ts';
import { AwaitingLine, RemindBox, WaitingBox, WaitingLine } from './WaitingLine.tsx';

/**
 * One operation, as its detail shows it from top to bottom (decision `docs/decisions/detail-et-historique.md`): its emoji, title, day and amount;
 * what was given back on it; who paid it; how it is split (`SplitView`); who added it or last modified it, and when; at its foot, the way to say it
 * was given back, and its deletion. A deleted operation shows the same, struck,
 * as its last version before the deletion left it, with who deleted it and « Restaurer » in place of « Modifier » (point 11); restored, it stays
 * on the screen, back alive, with a band to undo it. An income deleted with the expense it gives money back on leads to that
 * expense, and comes back with it (decision `docs/decisions/revenus.md`). An expense to complete says what it misses (`WaitingBox`), with
 * « Relancer » for those who miss something (`RemindBox`) and « Compléter » at the bottom, which opens its form on the split, and no way to say it was
 * given back; an income given back on it says that it waits for it. `refused` says why my answer to it was not added, the operation shown as it is since (decision `docs/decisions/depense-a-completer.md`).
 */
export function OperationDetail({
  view,
  id,
  refused,
  onRefusedClosed,
}: {
  readonly view: GroupView;
  readonly id: string;
  readonly refused: Conflict | undefined;
  readonly onRefusedClosed: () => void;
}): ReactNode {
  const [, navigate] = useLocation();
  // The detail outlives its deletion button, which goes as soon as the deletion is queued: it leads back to the list, unless the person left.
  const mounted = useMounted();
  const today = useToday();
  // The version the sheet restores, kept while the operation comes back alive under it.
  const [restoring, setRestoring] = useState<RevisionId>();
  const [band, setBand] = useBand<Restored>();
  const operation = view.alive.find((candidate) => candidate.id === id);
  // An address typed by hand may name no operation at all.
  const parsed = useMemo(() => operationIdSchema.safeParse(id), [id]);
  const deleted = useMemo(
    () =>
      operation !== undefined || !parsed.success
        ? undefined
        : deletedOperation(
            parsed.data,
            view.history.get(parsed.data),
            view.outbox,
            view.groupEmoji,
            { tagTypes: view.tagTypes, tags: view.tags },
            deletionsIn(view.history, view.outbox),
          ),
    [operation, parsed, view.history, view.outbox, view.groupEmoji, view.tagTypes, view.tags],
  );
  const refundedLine = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLAnchorElement>(null);
  const restore = useRef<HTMLButtonElement>(null);
  const [sharing, setSharing] = useState(false);
  const shared = operation !== undefined && isToComplete(operation) ? sharedRest(operation) : undefined;
  // Someone answered while the sheet was open: there is nothing left to share, or not only that.
  if (sharing && shared === undefined) {
    setSharing(false);
  }
  const banner =
    refused === undefined ? null : (
      <RefusedBanner
        view={view}
        conflict={refused}
        dishesLeft={operation !== undefined && isToComplete(operation) && operation.completion.toAssign.length > 0}
        onClose={() => {
          onRefusedClosed();
          // Its close button goes with it.
          (edit.current ?? restore.current)?.focus();
        }}
      />
    );
  const words = WORDS[operation?.kind ?? deleted?.operation.kind ?? 'expense'];
  let bar: ReactNode;
  let body: ReactNode;
  if (operation !== undefined) {
    const refunds = refundsOf(view.alive, operation.id);
    bar = (
      <BackBar href="/" label={m.operation_back()} title={words.title()}>
        <Link ref={edit} className={isToComplete(operation) ? styles.editSecond : styles.edit} href={`/operations/${operation.id}/modifier`}>
          <PencilIcon />
          {m.operation_edit()}
        </Link>
      </BackBar>
    );
    body = (
      <article className={styles.detail}>
        <OperationBody
          view={view}
          operation={operation}
          notice={
            <>
              {banner}
              {!isToComplete(operation) ? null : shared === undefined ? (
                <RemindBox
                  key={operation.id}
                  view={view}
                  operation={operation}
                  onFocusLost={() => {
                    edit.current?.focus();
                  }}
                />
              ) : (
                <WaitingBox
                  view={view}
                  operation={operation}
                  action={{
                    kind: 'share',
                    label: m.form_share_rest({ count: String(shared.checked.length) }),
                    onClick: () => {
                      setSharing(true);
                    },
                  }}
                />
              )}
            </>
          }
          concerned={refused && concernedBy(refused)}
          refunded={<RefundedLine key={operation.id} view={view} expense={operation} refunds={refunds} line={refundedLine} />}
        />
        <RevisionLine view={view} operation={operation} />
        <Foot
          key={operation.id}
          view={view}
          operation={operation}
          refundable={operation.kind === 'expense' && !isToComplete(operation) && leftToRefund(operation, refundedTotal(refunds)) > 0}
          onRefunded={() => {
            refundedLine.current?.focus();
          }}
          onDeleted={() => {
            if (mounted.current) {
              navigate('/', { replace: true });
            }
          }}
        />
        {isToComplete(operation) ? (
          <div className={styles.completeBar} data-bottom-bar>
            <Link className={styles.complete} {...directSplit(`/operations/${operation.id}/modifier`)}>
              {m.operation_complete()}
            </Link>
          </div>
        ) : null}
        {sharing && shared !== undefined && isToComplete(operation) ? (
          <ShareRestSheet
            view={view}
            shared={shared}
            rest={operation.completion.looseRest}
            onClosed={() => {
              setSharing(false);
            }}
            onFocusLost={() => {
              edit.current?.focus();
            }}
          />
        ) : null}
      </article>
    );
  } else if (deleted !== undefined) {
    bar = (
      <BackBar href="/" label={m.operation_back()} title={words.deleted()}>
        {deleted.revivable ? (
          <button
            ref={restore}
            className={`${styles.edit ?? ''} ${styles.restore ?? ''}`}
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              setRestoring(deleted.content);
            }}
          >
            <RestoreIcon />
            {m.history_restore()}
          </button>
        ) : null}
      </BackBar>
    );
    body = (
      <article className={styles.detail}>
        <OperationBody
          view={view}
          operation={deleted.operation}
          notice={banner}
          deletion={
            deleted.with === undefined ? (
              <DeletionLine view={view} version={deleted} today={today} history={`/operations/${id}/historique`} />
            ) : (
              <DeletedWithLine expense={deleted.with} />
            )
          }
          followed={deleted.with !== undefined}
        />
        {deleted.with === undefined ? null : <RevisionLine view={view} operation={deleted.operation} />}
      </article>
    );
  } else {
    bar = <BackBar href="/" label={m.operation_back()} title={m.operation_expense()} />;
    // Before its versions are read, the phone knows of a deleted operation its deletion alone.
    body = <p className={layout.muted}>{view.historyComplete ? m.operation_unknown() : m.operation_not_found()}</p>;
  }
  // Each in its place whatever the operation's state, so that the sheet stays open while the operation it restores comes back alive.
  return (
    <>
      {bar}
      {body}
      {restoring !== undefined && parsed.success ? (
        <RestoreSheet
          view={view}
          id={parsed.data}
          revisionId={restoring}
          onClosed={() => {
            setRestoring(undefined);
          }}
          onRestored={setBand}
        />
      ) : null}
      {band?.operation === id ? (
        <RestoredBand
          view={view}
          band={band}
          // The sheet opened on a deleted operation restores a version once another phone brought it back meanwhile with other content.
          title={band.undeleted ? words.undeleted() : m.restored_band({ number: String(band.number) })}
          onChange={setBand}
        />
      ) : null}
    </>
  );
}

const WORDS: Record<
  Kind,
  { readonly title: () => string; readonly deleted: () => string; readonly undeleted: () => string; readonly remove: () => string }
> = {
  expense: {
    title: m.operation_expense,
    deleted: m.operation_deleted_expense,
    undeleted: m.undeleted_band_expense,
    remove: m.operation_delete_expense,
  },
  reimbursement: {
    title: m.operation_reimbursement,
    deleted: m.operation_deleted_reimbursement,
    undeleted: m.undeleted_band_reimbursement,
    remove: m.operation_delete_reimbursement,
  },
  income: {
    title: m.operation_income,
    deleted: m.operation_deleted_income,
    undeleted: m.undeleted_band_income,
    remove: m.operation_delete_income,
  },
};

/**
 * The top of an operation, shared by its detail and the screen of one of its versions: its emoji, title, day and amount, struck for a deletion
 * (`deletion`, a line that says who deleted it under them), and its single payer; the expense an income gives money back on, unless that line names
 * it (`followed`);
 * what it waited for as that version left it, or between who paid and the split, what the detail says of it as it is now (`notice`);
 * what was given back on an expense as it is now (`refunded`, from the detail alone); whether it waits in the outbox; who paid or received it when several did; how it is split.
 */
export function OperationBody({
  view,
  operation,
  deletion,
  refunded,
  followed = false,
  notice,
  concerned,
}: {
  readonly view: GroupView;
  readonly operation: ShownOperation;
  readonly deletion?: ReactNode;
  readonly refunded?: ReactNode;
  readonly followed?: boolean;
  readonly notice?: ReactNode;
  readonly concerned?: Concerned | undefined;
}): ReactNode {
  const paymentsTitle = useId();
  const paid = paidSide(operation);
  const received = paid.direction === 'received';
  const awaiting = isWaiting(operation) && !isToComplete(operation) ? operation.awaiting : undefined;
  const payers = payersInOrder(view, operation);
  const struck = (text: ReactNode) => (deletion === undefined ? text : <s>{text}</s>);
  const entered = enteredAmount(operation);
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
              {struck(formatCents(entered))}
            </p>
          </div>
          <div className={styles.dayRow}>
            <p className={styles.day}>{formatDayShort(operation.date)}</p>
            {/* An expense with discounts: the amount entered above, what was paid under it (« 20,00 €, 5,00 € payés »). */}
            {entered === paid.total ? null : <p className={styles.day}>{struck(m.operation_paid_amount({ amount: formatCents(paid.total) }))}</p>}
          </div>
          {/* The amount of a single payer is the total above: read, not shown again. */}
          {operation.kind === 'reimbursement' || payers.length > 1 ? null : (
            <p className={styles.payer}>
              <Avatar member={memberOf(view, operation.entry.payer)} view={view} />
              <span className={styles.rowName}>
                {(received ? m.operation_received_by_prefix : m.operation_paid_by_prefix)()}{' '}
                <strong>{shortName(view, operation.entry.payer, 'object')}</strong>
              </span>
              <span className={layout.visuallyHidden}>{formatCents(paid.total)}</span>
            </p>
          )}
          <OperationTags view={view} operation={operation} />
        </div>
      </header>
      {deletion}
      {operation.refundOf === undefined || followed || awaiting !== undefined ? null : <RefundLine view={view} expense={operation.refundOf} />}
      {refunded}
      {/* As it is now, the notice says what it waits for; deleted, the notice holds an answer refused alone. */}
      {isToComplete(operation) && (notice === undefined || deletion !== undefined) ? <WaitingLine view={view} operation={operation} /> : null}
      {awaiting === undefined ? null : <AwaitingLine expense={awaiting} />}
      {operation.pending ? <p className={styles.pending}>{m.operation_pending()}</p> : null}
      {/* A reimbursement keeps its own sentence, who gave to whom. */}
      {operation.kind === 'reimbursement' ? (
        <p>{whoReimbursed(view, operation)}</p>
      ) : payers.length > 1 ? (
        <section className={styles.detailSection} aria-labelledby={paymentsTitle}>
          <h3 id={paymentsTitle} className={styles.sectionTitle}>
            {(received ? m.operation_receipts : m.operation_payments)()}
          </h3>
          <ul className={styles.card}>
            {payers.map((member) => (
              <li key={member} className={member === view.me ? `${styles.row ?? ''} ${styles.mineRow ?? ''}` : styles.row}>
                <Avatar member={memberOf(view, member)} view={view} />
                <span className={styles.rowName}>{shortName(view, member)}</span>
                <span className={styles.rowAmount}>{formatCents(myPayment(paid, member))}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {notice}
      <SplitView view={view} operation={operation} concerned={concerned} />
    </>
  );
}

/** The expense an income gives money back on, as it is now: its title and what was paid, or that it is deleted, leading to it; unknown, words alone. */
function RefundLine({ view, expense }: { readonly view: GroupView; readonly expense: OperationId }) {
  const alive = view.alive.find((operation) => operation.id === expense);
  const deletion = alive === undefined ? deletionsIn(view.history, view.outbox)(expense) : undefined;
  const title = (alive ?? deletion)?.title;
  if (title === undefined) {
    return <p className={styles.day}>{m.operation_refund_of_unknown()}</p>;
  }
  return (
    <Link className={`${styles.card ?? ''} ${styles.leadLine ?? ''}`} href={`/operations/${expense}`}>
      <strong className={styles.leadText}>
        {alive === undefined
          ? m.operation_refund_of_deleted({ title })
          : m.operation_refund_of({ title, amount: formatCents(paidSide(alive).total) })}
      </strong>
      <Chevron />
    </Link>
  );
}

/**
 * The tags of an expense under its day, in the order of the types, each in the colors of its type and under its current name, only read (decision
 * `docs/decisions/etiquettes.md`, point 14); nothing for an expense without a tag the group has, a reimbursement carrying none.
 */
function OperationTags({ view, operation }: { readonly view: GroupView; readonly operation: ShownOperation }) {
  const shown = typedTags(operation.tags, view);
  return shown.length === 0 ? null : (
    <ul className={styles.tags} aria-label={m.operation_tags()}>
      {shown.map(({ type, tag }) => (
        <li key={type.id}>
          <TagLabel name={tag.name} hue={type.hue} />
        </li>
      ))}
    </ul>
  );
}

/**
 * Who added the operation, or who last modified it, and when the phone recorded it: the author of its current revision, its first one when it has
 * no other. A revision without author comes from the Tricount import, marked by the app's mascot, and one without time says no day. The line leads
 * to the history of the operation.
 */
function RevisionLine({ view, operation }: { readonly view: GroupView; readonly operation: ShownOperation }) {
  // An income takes the words of a reimbursement, masculine as it is.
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
    <Link className={`${styles.card ?? ''} ${styles.leadLine ?? ''}`} href={`/operations/${operation.id}/historique`}>
      {author === undefined ? <img className={styles.mascot} src="/icon.svg" alt="" /> : <ClockIcon />}
      <span className={styles.leadText}>
        {words}
        {when === undefined ? null : ` · ${when}`}
      </span>
      <span className={layout.visuallyHidden}>{m.operation_history_link()}</span>
      <Chevron />
    </Link>
  );
}

/**
 * Who deleted the operation, and when, under its struck top: « Supprimée par Basile · dim. 29 nov. à 18:40 », « dans Tricount » without author. On
 * the detail of the deleted operation, the line leads to its history (`history`).
 */
export function DeletionLine({
  view,
  version,
  today,
  history,
}: {
  readonly view: GroupView;
  readonly version: OperationVersion;
  readonly today: string;
  readonly history?: string;
}): ReactNode {
  const { author, recordedAt, operation } = version;
  const expense = operation.kind === 'expense';
  const when = recordedAt === undefined ? undefined : formatRecorded(recordedAt, today);
  const words = (
    <span className={styles.leadText}>
      {author === undefined ? (
        (expense ? m.operation_deleted_in_tricount : m.operation_deleted_in_tricount_reimbursement)()
      ) : (
        <>
          {(expense ? m.operation_deleted_by : m.operation_deleted_by_reimbursement)()} <strong>{shortName(view, author, 'object')}</strong>
        </>
      )}
      {when === undefined ? null : ` · ${when}`}
    </span>
  );
  if (history === undefined) {
    return (
      <p className={styles.deletion}>
        <TrashIcon />
        {words}
      </p>
    );
  }
  return (
    <Link className={styles.deletion} href={history}>
      <TrashIcon />
      {words}
      <span className={layout.visuallyHidden}>{m.operation_history_link()}</span>
      <Chevron />
    </Link>
  );
}

/** Under the struck top of an income deleted with the expense it gives money back on: « Supprimé avec « Chalet » », leading to that expense. */
function DeletedWithLine({ expense }: { readonly expense: DeletedExpense }) {
  return (
    <Link className={styles.deletion} href={`/operations/${expense.id}`}>
      <TrashIcon />
      <span className={styles.leadText}>{m.operation_deleted_with({ title: expense.title })}</span>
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

/**
 * The foot of the detail, its links to a sheet: the deletion, in red, beside « Annulée ou remboursée ? » on an expense with something left to give
 * back, which the sheet of the deletion offers too.
 */
function Foot({
  view,
  operation,
  refundable,
  onRefunded,
  onDeleted,
}: {
  readonly view: GroupView;
  readonly operation: ShownOperation;
  readonly refundable: boolean;
  readonly onRefunded: () => void;
  readonly onDeleted: () => void;
}) {
  const [sheet, setSheet] = useState<'refund' | 'delete'>();
  // The expense came to miss something while the sheet was open: what is given back on it would wait with it.
  if (sheet === 'refund' && isToComplete(operation)) {
    setSheet(undefined);
  }
  const openRefund = () => {
    setSheet('refund');
  };
  const remove = WORDS[operation.kind].remove();
  return (
    <div className={styles.foot}>
      <div className={styles.footLinks} data-refundable={refundable}>
        {refundable ? (
          <button className={`${layout.link ?? ''} ${styles.footLink ?? ''}`} type="button" aria-haspopup="dialog" onClick={openRefund}>
            {m.refund_open()}
          </button>
        ) : null}
        <button
          className={`${layout.link ?? ''} ${styles.footLink ?? ''} ${styles.deleteLink ?? ''}`}
          type="button"
          aria-haspopup="dialog"
          aria-label={remove}
          onClick={() => {
            setSheet('delete');
          }}
        >
          {refundable ? m.operation_delete_submit() : remove}
        </button>
      </div>
      {sheet === 'delete' ? (
        <DeleteSheet
          view={view}
          operation={operation}
          {...(refundable ? { onRefund: openRefund } : {})}
          onClosed={() => {
            // Closed for the other sheet, it leaves that one open.
            setSheet((current) => (current === 'delete' ? undefined : current));
          }}
          onDeleted={onDeleted}
        />
      ) : null}
      {/* It stays open when another phone gives back all that was left. */}
      {sheet === 'refund' && !isToComplete(operation) ? (
        <RefundSheet
          view={view}
          expense={operation}
          onClosed={(saved) => {
            setSheet(undefined);
            if (saved) {
              onRefunded();
            }
          }}
        />
      ) : null}
    </div>
  );
}
