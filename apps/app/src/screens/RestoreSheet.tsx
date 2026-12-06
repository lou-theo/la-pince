import { type OperationId, type RevisionId, revisionIdSchema } from '@la-pince/core';
import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { queueErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { formatRecorded } from '../model/dates.ts';
import { type Restoration, restoration, restorationOf } from '../model/history.ts';
import type { QueueError } from '../sync/groupStore.ts';
import { holdUpdate } from '../update/appUpdate.ts';
import layout from './Layout.module.css';
import sheet from './Me.module.css';
import styles from './RestoreSheet.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useMounted } from './useMounted.ts';
import { useToday } from './useToday.ts';
import { FieldDiff, ShareBadges } from './VersionDiff.tsx';
import { type GroupView, shortName } from './view.ts';

/** A restoration just queued, which the band of the history says and can undo. */
export interface Restored {
  readonly operation: OperationId;
  /** The number of the version restored. */
  readonly number: number;
  /** The version the restoration wrote: « Annuler » is offered while it is the current one. */
  readonly revisionId: RevisionId;
  /** The version it followed, which « Annuler » restores. */
  readonly previous: RevisionId;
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
  return result.ok ? { ok: true, restored: { operation: id, number: target.number, revisionId, previous: target.current } } : result;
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
 * what it does to my share, then Restaurer and Annuler; the queue's refusal said in it. It follows the versions as they arrive, and closes when the
 * version cannot be restored any more (the current one become equal to it, or the operation deleted).
 */
export function RestoreSheet({ view, id, revisionId, onClosed, onRestored }: RestoreSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const today = useToday();
  const mounted = useMounted();
  const live = useMemo(
    () => restoration(id, view.history.get(id), view.outbox, revisionId, view.me, view.groupEmoji),
    [id, view.history, view.outbox, revisionId, view.me, view.groupEmoji],
  );
  // Kept while the restoration is queued: once in the outbox, the version restored is the current one, and restores nothing more.
  const [sending, setSending] = useState<Restoration>();
  const [error, setError] = useState<QueueError>();
  // A state is read at the next render: a second touch in the same frame would get through it.
  const working = useRef(false);
  const shown = sending ?? live;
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
  titleId,
  today,
  sending,
  error,
  onConfirm,
  onCancel,
}: {
  readonly view: GroupView;
  readonly target: Restoration;
  readonly titleId: string;
  readonly today: string;
  readonly sending: boolean;
  readonly error: QueueError | undefined;
  readonly onConfirm: () => Promise<void>;
  readonly onCancel: () => void;
}) {
  const { author, recordedAt, kind, diff } = target;
  const when = recordedAt === undefined ? '' : m.restore_when({ moment: formatRecorded(recordedAt, today) });
  const expense = kind === 'expense';
  const text =
    author === undefined
      ? (expense ? m.restore_text_expense_tricount : m.restore_text_reimbursement_tricount)({ when })
      : author === view.me
        ? (expense ? m.restore_text_expense_mine : m.restore_text_reimbursement_mine)({ when })
        : (expense ? m.restore_text_expense_by : m.restore_text_reimbursement_by)({ name: shortName(view, author), when });
  return (
    <div className={sheet.sheetContent}>
      <span className={sheet.handle} aria-hidden="true" />
      <h2 id={titleId} className={sheet.sheetTitle}>
        {m.restore_title({ number: String(target.number) })}
      </h2>
      {/* Amounts computed alike, entered otherwise, change no field: the sentence then stands alone. */}
      <p className={styles.text}>{diff.changes.length === 0 ? text : `${text} ${m.restore_changes()}`}</p>
      {diff.changes.length === 0 ? null : (
        <div className={styles.changes}>
          {diff.changes.map((change) => (
            <FieldDiff key={change.field} view={view} change={change} kind={kind} />
          ))}
        </div>
      )}
      <div className={styles.badges}>
        <ShareBadges diff={diff} kind={kind} />
      </div>
      <p className={styles.notice}>{m.restore_notice()}</p>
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
