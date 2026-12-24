import { type OperationId, type RevisionId, revisionIdSchema } from '@la-pince/core';
import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { queueErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { formatRecorded } from '../model/dates.ts';
import { isToComplete } from '../model/group.ts';
import { deletionsIn, refundsOfDeleted, type Restoration, restoration, restorationOf, type Undo, undoOf } from '../model/history.ts';
import { formatCents } from '../model/money.ts';
import { deletionOf } from '../model/operationForm.ts';
import { refundedTotal } from '../model/refund.ts';
import sheet from '../styles/sheet.module.css';
import type { QueueError } from '../sync/groupStore.ts';
import { holdUpdate } from '../update/appUpdate.ts';
import { Band, BandDetail, BandTitle } from './Band.tsx';
import layout from './Layout.module.css';
import styles from './RestoreSheet.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useMounted } from './useMounted.ts';
import { useToday } from './useToday.ts';
import { FieldDiff, ShareBadges } from './VersionDiff.tsx';
import { type GroupView, refundedText, shortName } from './view.ts';

/** A restoration just queued, which the band of the history says and can undo. */
export interface Restored {
  readonly operation: OperationId;
  /** The number of the version restored. */
  readonly number: number;
  /** The version the restoration wrote: « Annuler » is offered while it is the current one. */
  readonly revisionId: RevisionId;
  /** The version it followed, which « Annuler » restores. */
  readonly previous: RevisionId;
  /** It brought back a deleted operation. */
  readonly undeleted: boolean;
  /** Why the last try to undo it failed, « Annuler » staying. */
  readonly error?: QueueError;
}

/** Handed from the screen of a version to the history it goes back to after a restoration, which takes it as its band. */
export type RestoredHandoff = RefObject<Restored | undefined>;

/**
 * Restores a version: a new version that copies it, queued like a change (decision `docs/decisions/detail-et-historique.md`, point 7); the
 * restored version and the version it follows, or why the phone did not take it.
 */
export async function restore(
  view: GroupView,
  id: OperationId,
  target: Restoration,
): Promise<{ readonly ok: true; readonly restored: Restored } | { readonly ok: false; readonly error: QueueError }> {
  const revisionId = revisionIdSchema.parse(crypto.randomUUID());
  const operation = restorationOf(target.source, { revisionId, author: view.me });
  const release = holdUpdate();
  const result = await view.enqueue(operation).finally(release);
  return result.ok
    ? { ok: true, restored: { operation: id, number: target.number, revisionId, previous: target.current, undeleted: target.deletion !== undefined } }
    : result;
}

/**
 * Undoes a restoration: restores the version it followed, a new version again, or deletes again the operation it brought back; why the phone did not
 * take it otherwise.
 */
async function undo(
  view: GroupView,
  id: OperationId,
  how: Undo,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: QueueError }> {
  if (how.kind === 'restore') {
    return restore(view, id, how.target);
  }
  const release = holdUpdate();
  return view.enqueue(deletionOf(how.operation, { revisionId: revisionIdSchema.parse(crypto.randomUUID()), author: view.me })).finally(release);
}

/**
 * The band at the bottom of a screen after a restoration, `title` saying it, with « Annuler » while the restoration is the current version and still
 * follows the version it was made on (decision d5): another version arrived since, after it or ranked before it while it waited to be sent, undoing
 * it would undo that one too. « Annuler » restores in turn the version the restoration followed, or deletes again an operation brought back.
 */
export function RestoredBand({
  view,
  band,
  title,
  onChange,
}: {
  readonly view: GroupView;
  readonly band: Restored;
  readonly title: string;
  readonly onChange: (band: Restored | undefined) => void;
}): ReactNode {
  const [undoing, setUndoing] = useState(false);
  // A state is read at the next render: a second touch in the same frame would get through it.
  const working = useRef(false);
  const mounted = useMounted();
  const id = band.operation;
  const how = undoOf(id, view.history.get(id), view.outbox, { restored: band.revisionId, previous: band.previous }, view.me, view.groupEmoji, {
    tagTypes: view.tagTypes,
    tags: view.tags,
  });
  const onUndo = async (chosen: Undo) => {
    if (working.current) {
      return;
    }
    working.current = true;
    setUndoing(true);
    const result = await undo(view, id, chosen);
    working.current = false;
    if (mounted.current) {
      setUndoing(false);
      onChange(result.ok ? undefined : { ...band, error: result.error });
    }
  };
  return (
    <Band
      nav={false}
      {...(how !== undefined
        ? {
            action: {
              text: undoing ? m.undo_cancelling() : m.undo_button(),
              label: m.restored_undo_label(),
              disabled: undoing,
              onClick: () => void onUndo(how),
            },
          }
        : {})}
    >
      <BandTitle>{title}</BandTitle>
      {band.error === undefined ? undefined : <BandDetail alert>{queueErrorMessage(band.error)}</BandDetail>}
    </Band>
  );
}

interface RestoreSheetProps {
  readonly view: GroupView;
  readonly id: OperationId;
  /** The version to restore. */
  readonly revisionId: RevisionId;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
  /** Called once the restoration is queued, the sheet closing. */
  readonly onRestored: (restored: Restored) => void;
}

/**
 * « Restaurer la version N ? », a modal sheet opened as it mounts: who wrote the version and when, what restoring it changes to the current version,
 * what it does to my share, then Restaurer and Annuler; the queue's refusal said in it. On a deleted operation, its last version before the deletion
 * asks « Restaurer « titre » ? », with who left it so and my share, without fields (decision `docs/decisions/detail-et-historique.md`, point 11).
 * It follows the versions as they arrive, and closes when the version cannot be restored any more (the current one become equal to it).
 */
export function RestoreSheet({ view, id, revisionId, onClosed, onRestored }: RestoreSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const today = useToday();
  const mounted = useMounted();
  const live = useMemo(
    () =>
      restoration(
        id,
        view.history.get(id),
        view.outbox,
        revisionId,
        view.me,
        view.groupEmoji,
        { tagTypes: view.tagTypes, tags: view.tags },
        deletionsIn(view.history, view.outbox),
      ),
    [id, view.history, view.outbox, revisionId, view.me, view.groupEmoji, view.tagTypes, view.tags],
  );
  // Kept while the restoration is queued: once in the outbox, the version restored is the current one, and restores nothing more.
  const [sending, setSending] = useState<Restoration>();
  const [error, setError] = useState<QueueError>();
  // A state is read at the next render: a second touch in the same frame would get through it.
  const working = useRef(false);
  const shown = sending ?? live;
  // The incomes given back on an expense come back with it (decision `docs/decisions/revenus.md`).
  const refunds = useMemo(() => refundsOfDeleted(id, view.history, view.outbox), [id, view.history, view.outbox]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (shown === undefined) {
      dialog.current?.close();
    }
  }, [shown]);
  const close = () => {
    dialog.current?.close();
  };
  const confirm = async () => {
    if (working.current || live === undefined) {
      return;
    }
    working.current = true;
    setSending(live);
    setError(undefined);
    const result = await restore(view, id, live);
    working.current = false;
    if (result.ok) {
      onRestored(result.restored);
      close();
    } else if (mounted.current) {
      setSending(undefined);
      setError(result.error);
    }
  };
  return createPortal(
    <dialog
      ref={dialog}
      className={`${sheet.sheet ?? ''} ${styles.sheet ?? ''}`}
      aria-labelledby={titleId}
      onClose={onClosed}
      onCancel={(event) => {
        if (sending !== undefined) {
          event.preventDefault();
        }
      }}
      onPointerDown={backdrop.onPointerDown}
      onClick={(event) => {
        if (sending === undefined) {
          backdrop.onClick(event);
        }
      }}
    >
      {shown === undefined ? null : (
        <Content
          view={view}
          target={shown}
          refunds={refunds}
          titleId={titleId}
          today={today}
          sending={sending !== undefined}
          error={error}
          onConfirm={confirm}
          onCancel={close}
        />
      )}
    </dialog>,
    document.body,
  );
}

function Content({
  view,
  target,
  refunds,
  titleId,
  today,
  sending,
  error,
  onConfirm,
  onCancel,
}: {
  readonly view: GroupView;
  readonly target: Restoration;
  readonly refunds: ReturnType<typeof refundsOfDeleted>;
  readonly titleId: string;
  readonly today: string;
  readonly sending: boolean;
  readonly error: QueueError | undefined;
  readonly onConfirm: () => Promise<void>;
  readonly onCancel: () => void;
}) {
  const { kind, diff, deletion } = target;
  // The deleted operation brought back as it was: no field changes, what it was and who left it so said instead.
  const back = deletion !== undefined && target.latest;
  let text: string;
  if (back) {
    text = undeleteText(view, target);
  } else {
    const changes = target.waitedFor === true ? [m.restore_waited_for()] : diff.changes.length === 0 ? [] : [m.restore_changes()];
    // Amounts computed alike, entered otherwise, change no field: the sentence then stands alone.
    text = [restoreText(view, target, today), ...countingText(view, target, refunds.length > 0), ...changes].join(' ');
  }
  return (
    <div className={sheet.sheetContent}>
      <span className={sheet.handle} aria-hidden="true" />
      <h2 id={titleId} className={sheet.sheetTitle}>
        {back ? m.undelete_title({ title: target.source.title }) : m.restore_title({ number: String(target.number) })}
      </h2>
      <p className={styles.text}>
        {text}
        {deletion === undefined || refunds.length === 0
          ? null
          : ` ${refundedText(refundedTotal(refunds), refunds.length, {
              one: m.undelete_refund_one,
              many: m.undelete_refund,
              oneTimes: m.undelete_refunds_one,
              manyTimes: m.undelete_refunds,
            })}`}
      </p>
      {back || diff.changes.length === 0 ? null : (
        <div className={styles.changes}>
          {diff.changes.map((change) => (
            <FieldDiff key={change.field} view={view} change={change} kind={kind} entered={target.entered} />
          ))}
        </div>
      )}
      <div className={styles.badges}>
        <ShareBadges diff={diff} kind={kind} />
      </div>
      <p className={styles.notice}>
        {deletion === undefined
          ? m.restore_notice()
          : { expense: m.undelete_notice_expense, reimbursement: m.undelete_notice_reimbursement, income: m.undelete_notice_income }[kind]()}
      </p>
      {error === undefined ? null : (
        <p className={layout.error} role="alert">
          {queueErrorMessage(error)}
        </p>
      )}
      <div className={styles.buttons}>
        <button className={`${layout.button ?? ''} ${styles.button ?? ''}`} type="button" disabled={sending} onClick={() => void onConfirm()}>
          {sending ? m.restore_sending() : m.restore_confirm()}
        </button>
        <button className={`${styles.button ?? ''} ${styles.cancel ?? ''}`} type="button" disabled={sending} onClick={onCancel}>
          {m.restore_cancel()}
        </button>
      </div>
    </div>
  );
}

/** « La dépense redevient celle saisie par Basile le sam. 21 nov. à 23:12. »: who wrote the version restored, and when. */
function restoreText(view: GroupView, { author, recordedAt, kind }: Restoration, today: string): string {
  const when = recordedAt === undefined ? '' : m.restore_when({ moment: formatRecorded(recordedAt, today) });
  const words = {
    expense: { tricount: m.restore_text_expense_tricount, mine: m.restore_text_expense_mine, by: m.restore_text_expense_by },
    reimbursement: { tricount: m.restore_text_reimbursement_tricount, mine: m.restore_text_reimbursement_mine, by: m.restore_text_reimbursement_by },
    income: { tricount: m.restore_text_income_tricount, mine: m.restore_text_income_mine, by: m.restore_text_income_by },
  }[kind];
  if (author === undefined) {
    return words.tricount({ when });
  }
  return author === view.me ? words.mine({ when }) : words.by({ name: shortName(view, author), when });
}

/** The expense to complete the version restored, of an income, would wait for. */
const awaitedBy = (view: GroupView, { source }: Restoration) =>
  view.alive.find((operation) => operation.id === source.refundOf && isToComplete(operation));

/**
 * What restoring a version does to the balances when it makes an expense complete, or to complete again, the incomes given back on it (`refunded`)
 * following it; on a deleted expense, that one to complete still counts for nothing.
 */
function countingText(view: GroupView, target: Restoration, refunded: boolean): string[] {
  const { kind, diff, deletion, toComplete, source } = target;
  if (kind === 'income') {
    const awaited = awaitedBy(view, target);
    if (awaited !== undefined) {
      return [m.restore_income_awaiting({ title: awaited.title })];
    }
    return view.waiting.some((operation) => operation.id === source.id) ? [m.restore_income_counts()] : [];
  }
  if (deletion !== undefined && toComplete) {
    return [m.restore_still_to_complete()];
  }
  if (diff.completion === undefined) {
    return [];
  }
  const words =
    diff.completion === 'completed'
      ? { alone: m.restore_completed, refunded: m.restore_completed_refunded }
      : { alone: m.restore_reopened, refunded: m.restore_reopened_refunded };
  // The sheet of a deleted expense says on its own that what was given back comes back too.
  return [(refunded && deletion === undefined ? words.refunded : words.alone)()];
}

/**
 * « La dépense revient telle que Basile l'avait laissée avant de la supprimer (version 2, 38,50 €), et compte de nouveau dans les soldes. »: who
 * left the deleted operation as it comes back, « avant de la supprimer » when they deleted it too; an expense to complete, or an income given back on
 * one, comes back without counting.
 */
function undeleteText(view: GroupView, target: Restoration): string {
  const { author, kind, number, total, deletion, toComplete } = target;
  const awaited = awaitedBy(view, target);
  const outcome = toComplete ? m.undelete_to_complete() : awaited === undefined ? m.undelete_counts() : m.undelete_awaiting({ title: awaited.title });
  const words = {
    expense: {
      tricount: m.undelete_text_expense_tricount,
      mine: m.undelete_text_expense_mine,
      by: m.undelete_text_expense_by,
      before: m.undelete_before_expense,
    },
    reimbursement: {
      tricount: m.undelete_text_reimbursement_tricount,
      mine: m.undelete_text_reimbursement_mine,
      by: m.undelete_text_reimbursement_by,
      before: m.undelete_before_reimbursement,
    },
    income: {
      tricount: m.undelete_text_income_tricount,
      mine: m.undelete_text_income_mine,
      by: m.undelete_text_income_by,
      before: m.undelete_before_reimbursement,
    },
  }[kind];
  const version = m.undelete_version({ number: String(number), amount: formatCents(total) });
  if (author === undefined) {
    return words.tricount({ version, outcome });
  }
  const before = deletion?.author === author ? words.before() : '';
  if (author === view.me) {
    return words.mine({ before, version, outcome });
  }
  const name = shortName(view, author);
  return words.by({ that: that(name), name, before, version, outcome });
}

/** « que », elided before a vowel: « qu'Agathe », « que Basile »; not before an « h », mute in « Hélène » but aspirated in « Hugues ». */
function that(name: string): string {
  const first = name.normalize('NFD').charAt(0).toLowerCase();
  return first !== '' && 'aeiouy'.includes(first) ? m.undelete_that_elided() : m.undelete_that();
}
