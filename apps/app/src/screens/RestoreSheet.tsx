import { type OperationId, type RevisionId, revisionIdSchema } from '@la-pince/core';
import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { queueErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { isToComplete } from '../model/group.ts';
import { deletionsIn, refundsOfDeleted, type Restoration, restoration, restorationOf, shareBadges, type Undo, undoOf } from '../model/history.ts';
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
import { FieldDiff, ShareFigures } from './VersionDiff.tsx';
import { type GroupView, refundedText } from './view.ts';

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
    ? { ok: true, restored: { operation: id, number: target.number, revisionId, previous: target.current, undeleted: target.deleted } }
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
 * « Restaurer la version N ? », a modal sheet opened as it mounts: what restoring it does to my share, then what else it changes to the current
 * version, one line saying what the figures do not (`consequencesText`), then Restaurer and Annuler; the queue's refusal said in it. On a deleted
 * operation, its last version before the deletion asks « Restaurer « titre » ? », without fields (decision `docs/decisions/detail-et-historique.md`,
 * point 11).
 * It follows the versions as they arrive, and closes when the version cannot be restored any more (the current one become equal to it).
 */
export function RestoreSheet({ view, id, revisionId, onClosed, onRestored }: RestoreSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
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
      className={sheet.sheet}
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
  sending,
  error,
  onConfirm,
  onCancel,
}: {
  readonly view: GroupView;
  readonly target: Restoration;
  readonly refunds: ReturnType<typeof refundsOfDeleted>;
  readonly titleId: string;
  readonly sending: boolean;
  readonly error: QueueError | undefined;
  readonly onConfirm: () => Promise<void>;
  readonly onCancel: () => void;
}) {
  const { kind, diff } = target;
  // The deleted operation brought back as it was: no field changes.
  const back = target.deleted && target.latest;
  const changes = back ? [] : diff.changes;
  const badges = shareBadges(diff, kind);
  const moved = ({ before, after }: Restoration['diff']['myShare']) => before !== after;
  const consequences = consequencesText(view, target, refunds);
  const text =
    consequences.length > 0 || badges.length > 0
      ? consequences.join(' ')
      : target.deleted
        ? { expense: m.undelete_counts_expense, reimbursement: m.undelete_counts_reimbursement, income: m.undelete_counts_income }[kind]()
        : changes.length > 0
          ? m.restore_changes()
          : '';
  return (
    <div className={sheet.sheetContent}>
      <span className={sheet.handle} aria-hidden="true" />
      <h2 id={titleId} className={sheet.sheetTitle}>
        {back ? m.undelete_title({ title: target.source.title }) : m.restore_title({ number: String(target.number) })}
      </h2>
      {badges.length === 0 ? null : (
        <div className={styles.shares}>
          <ShareFigures badges={badges} />
        </div>
      )}
      {text === '' ? null : <p className={styles.text}>{text}</p>}
      {changes.length === 0 ? null : (
        <div className={styles.changes}>
          {changes.map((change) => (
            <FieldDiff
              key={change.field}
              view={view}
              change={change}
              kind={kind}
              entered={target.entered}
              oneLine
              mineSaid={moved(change.field === 'payers' ? diff.myPayment : diff.myShare)}
            />
          ))}
        </div>
      )}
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

/**
 * What restoring a version does beyond the fields and my share: an expense complete, or to complete again, the incomes given back on it (`refunds`)
 * following it; who has to complete it; an income that waits for its expense, or stops waiting; the incomes that come back with a deleted expense.
 */
function consequencesText(view: GroupView, target: Restoration, refunds: ReturnType<typeof refundsOfDeleted>): string[] {
  const { kind, diff, deleted, toComplete, source } = target;
  if (kind === 'income') {
    const awaited = view.alive.find((operation) => operation.id === source.refundOf && isToComplete(operation));
    if (awaited !== undefined) {
      return [m.restore_income_awaiting({ title: awaited.title })];
    }
    return view.waiting.some((operation) => operation.id === source.id) ? [m.restore_income_counts()] : [];
  }
  const counting = () => {
    if (deleted && toComplete) {
      return [m.restore_still_to_complete()];
    }
    if (diff.completion === undefined) {
      return [];
    }
    const words =
      diff.completion === 'completed'
        ? { alone: m.restore_completed, refunded: m.restore_completed_refunded }
        : { alone: m.restore_reopened, refunded: m.restore_reopened_refunded };
    return [(refunds.length > 0 && !deleted ? words.refunded : words.alone)()];
  };
  return [
    ...counting(),
    ...(target.waitedFor === true ? [m.restore_waited_for()] : []),
    ...(!deleted || refunds.length === 0
      ? []
      : [
          refundedText(refundedTotal(refunds), refunds.length, {
            one: m.undelete_refund_one,
            many: m.undelete_refund,
            oneTimes: m.undelete_refunds_one,
            manyTimes: m.undelete_refunds,
          }),
        ]),
  ];
}
