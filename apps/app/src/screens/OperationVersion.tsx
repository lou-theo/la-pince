import { operationIdSchema } from '@la-pince/core';
import { type ReactNode, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { formatRecorded, formatRecordedShort } from '../model/dates.ts';
import { type OperationVersion as Version, operationVersion } from '../model/history.ts';
import { CloseIcon } from './FormFrame.tsx';
import { TrashIcon } from './GroupEmojiDetail.tsx';
import layout from './Layout.module.css';
import { ScreenBar } from './Layout.tsx';
import { OperationBody } from './OperationDetail.tsx';
import { RestoreIcon } from './OperationHistory.tsx';
import operations from './Operations.module.css';
import styles from './OperationVersion.module.css';
import { type RestoredHandoff, RestoreSheet } from './RestoreSheet.tsx';
import { useMounted } from './useMounted.ts';
import { useToday } from './useToday.ts';
import { type GroupView, shortName } from './view.ts';

/**
 * One version of an operation, as it was (decision `docs/decisions/detail-et-historique.md`, points 6 and 7): the top of its detail, without the
 * line of its history nor its deletion, under a bar that goes from one version to the next and closes back to the history; « Restaurer cette
 * version » under it when it can be restored, which leads back to the history once done. A deletion shows what it deleted, struck, and who deleted
 * it. The address names the version by its id, so that the version shown, and restored, stays the same whatever arrives meanwhile.
 */
export function OperationVersion({
  view,
  id,
  revision,
  handoffRef,
}: {
  readonly view: GroupView;
  readonly id: string;
  readonly revision: string;
  readonly handoffRef: RestoredHandoff;
}): ReactNode {
  const today = useToday();
  const [, navigate] = useLocation();
  const mounted = useMounted();
  const [restoring, setRestoring] = useState(false);
  const parsed = useMemo(() => operationIdSchema.safeParse(id), [id]);
  // An address typed by hand may name no operation, or no version.
  const version = useMemo(
    () => (parsed.success ? operationVersion(parsed.data, view.history.get(parsed.data), view.outbox, revision, view.groupEmoji) : undefined),
    [parsed, revision, view.history, view.outbox, view.groupEmoji],
  );
  const close = (
    <Link className={layout.iconButton} href={`/operations/${id}/historique`} aria-label={m.version_back()}>
      <CloseIcon />
    </Link>
  );
  // Until the phone has read every version, it knows the current one alone, which numbers would call the first.
  if (!view.historyComplete || version === undefined || !parsed.success) {
    return (
      <>
        <ScreenBar>
          {close}
          <h1 className={layout.name}>{m.history_title()}</h1>
        </ScreenBar>
        <p className={layout.muted}>{view.historyComplete ? m.version_not_found() : m.history_incomplete()}</p>
      </>
    );
  }
  const { operation, deleted } = version;
  return (
    <>
      <ScreenBar>
        {close}
        <VersionNav view={view} id={id} version={version} today={today} />
        {/* As wide as the cross, so that the number stands in the middle of the bar. */}
        <span className={styles.balance} aria-hidden="true" />
      </ScreenBar>
      <article className={operations.detail}>
        <OperationBody
          view={view}
          operation={operation}
          deletion={deleted ? <DeletionLine view={view} version={version} today={today} /> : undefined}
        />
        {version.restorable ? (
          <button
            className={`${layout.button ?? ''} ${styles.restore ?? ''}`}
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              setRestoring(true);
            }}
          >
            <RestoreIcon />
            {m.version_restore()}
          </button>
        ) : null}
      </article>
      {restoring ? (
        <RestoreSheet
          view={view}
          id={parsed.data}
          revisionId={version.revisionId}
          onClosed={() => {
            setRestoring(false);
          }}
          onRestored={(restored) => {
            // Back to the history, which says the restoration; not when the person left meanwhile.
            if (mounted.current) {
              handoffRef.current = restored;
              navigate(`/operations/${id}/historique`, { replace: true });
            }
          }}
        />
      ) : null}
    </>
  );
}

/** « ‹ Version N / M › », who wrote it and when under it; an arrow at either end greyed. */
function VersionNav({
  view,
  id,
  version,
  today,
}: {
  readonly view: GroupView;
  readonly id: string;
  readonly version: Version;
  readonly today: string;
}) {
  const { number, count, previous, next, author, recordedAt } = version;
  const arrow = (to: string | undefined, label: string, path: string) =>
    to === undefined ? (
      <button className={layout.iconButton} type="button" disabled aria-label={label}>
        <ArrowIcon path={path} />
      </button>
    ) : (
      // Each step replaces the one before: back, or the cross, leads to the history whatever the number of steps.
      <Link className={layout.iconButton} href={`/operations/${id}/versions/${to}`} replace aria-label={label}>
        <ArrowIcon path={path} />
      </Link>
    );
  const when = recordedAt === undefined ? undefined : formatRecordedShort(recordedAt, today);
  return (
    <div className={styles.nav}>
      {arrow(previous, m.version_previous(), 'M15 6l-6 6 6 6')}
      <div className={styles.heading}>
        <h1 className={styles.number}>{m.version_title({ number: String(number), count: String(count) })}</h1>
        <p className={styles.byline}>
          {author === undefined ? <img className={operations.mascot} src="/icon.svg" alt="" /> : null}
          <span className={styles.bylineText}>
            {author === undefined ? m.version_in_tricount() : shortName(view, author)}
            {when === undefined ? null : ` · ${when}`}
          </span>
        </p>
      </div>
      {arrow(next, m.version_next(), 'M9 6l6 6-6 6')}
    </div>
  );
}

function ArrowIcon({ path }: { readonly path: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/** Who deleted the operation, and when, under its struck top: « Supprimée par Basile · dim. 29 nov. à 18:40 ». */
function DeletionLine({ view, version, today }: { readonly view: GroupView; readonly version: Version; readonly today: string }) {
  const { author, recordedAt, operation } = version;
  const expense = operation.kind === 'expense';
  const when = recordedAt === undefined ? undefined : formatRecorded(recordedAt, today);
  return (
    <p className={styles.deletion}>
      <TrashIcon />
      <span>
        {author === undefined ? (
          (expense ? m.operation_deleted_in_tricount : m.operation_deleted_in_tricount_reimbursement)()
        ) : (
          <>
            {(expense ? m.operation_deleted_by : m.operation_deleted_by_reimbursement)()} <strong>{shortName(view, author, 'object')}</strong>
          </>
        )}
        {when === undefined ? null : ` · ${when}`}
      </span>
    </p>
  );
}
