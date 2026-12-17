import { type Kind, operationIdSchema, type RevisionId } from '@la-pince/core';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { formatRecorded } from '../model/dates.ts';
import { deletionsIn, type HistoryEntry, operationHistory } from '../model/history.ts';
import { formatCents } from '../model/money.ts';
import { Avatar } from './Avatar.tsx';
import { useBand } from './Band.tsx';
import { Chevron } from './Chevron.tsx';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import styles from './OperationHistory.module.css';
import { type Restored, RestoredBand, type RestoredHandoff, RestoreSheet } from './RestoreSheet.tsx';
import { useToday } from './useToday.ts';
import { FieldDiff, fieldWord, ShareBadges } from './VersionDiff.tsx';
import { type GroupView, memberOf, shortName } from './view.ts';

/**
 * The history of an operation (decision `docs/decisions/detail-et-historique.md`, points 5 and 7): its versions, the latest first, each with its
 * number, its author or Tricount, when it was recorded, the fields it changed and what it did to my share; each version unfolds on the fields it
 * changed, the former value struck, and leads to the screen of the version, or restores it. After a restoration, here or on the screen of a version
 * (`handoffRef`), a band says it with « Annuler ».
 */
export function OperationHistory({
  view,
  id,
  handoffRef,
}: {
  readonly view: GroupView;
  readonly id: string;
  readonly handoffRef: RestoredHandoff;
}): ReactNode {
  const today = useToday();
  const [unfolded, setUnfolded] = useState<ReadonlySet<RevisionId>>(() => new Set());
  const [restoring, setRestoring] = useState<RevisionId>();
  const [band, setBand] = useBand<Restored>(() => (handoffRef.current?.operation === id ? handoffRef.current : undefined));
  useEffect(() => {
    // Taken once: coming back to the history later shows no band.
    handoffRef.current = undefined;
  }, [handoffRef]);
  // An address typed by hand may name no operation at all.
  const parsed = useMemo(() => operationIdSchema.safeParse(id), [id]);
  const history = useMemo(
    () =>
      parsed.success
        ? operationHistory(
            parsed.data,
            view.history.get(parsed.data),
            view.outbox,
            view.me,
            view.groupEmoji,
            {
              tagTypes: view.tagTypes,
              tags: view.tags,
            },
            deletionsIn(view.history, view.outbox),
          )
        : undefined,
    [parsed, view.history, view.outbox, view.me, view.groupEmoji, view.tagTypes, view.tags],
  );
  const back = (label: string) => <BackBar href={`/operations/${id}`} label={label} title={m.history_title()} />;
  if (history === undefined || !parsed.success) {
    return (
      <>
        {back(m.history_back_expense())}
        {/* Before its versions are read, the phone knows of a deleted operation its deletion alone. */}
        <p className={layout.muted}>{view.historyComplete ? m.operation_unknown() : m.operation_not_found()}</p>
      </>
    );
  }
  const { kind, entries } = history;
  const [latest] = entries;
  return (
    <>
      {back({ expense: m.history_back_expense, reimbursement: m.history_back_reimbursement, income: m.history_back_income }[kind]())}
      {/* Until the phone has read every version, it knows the current one alone, which numbers would call the first. */}
      {!view.historyComplete || latest === undefined ? (
        <p className={layout.muted}>{m.history_incomplete()}</p>
      ) : (
        <div className={styles.history}>
          <p className={styles.header}>
            {m.history_header({ title: history.title, amount: formatCents(history.total), number: String(latest.number) })}
          </p>
          <ol className={styles.thread}>
            {entries.map((entry) => (
              <Version
                key={entry.revisionId}
                view={view}
                entry={entry}
                href={`/operations/${id}/versions/${entry.revisionId}`}
                today={today}
                unfolded={unfolded.has(entry.revisionId)}
                onToggle={() => {
                  const next = new Set(unfolded);
                  if (!next.delete(entry.revisionId)) {
                    next.add(entry.revisionId);
                  }
                  setUnfolded(next);
                }}
                onRestore={() => {
                  setRestoring(entry.revisionId);
                }}
              />
            ))}
          </ol>
          {restoring === undefined ? null : (
            <RestoreSheet
              view={view}
              id={parsed.data}
              revisionId={restoring}
              onClosed={() => {
                setRestoring(undefined);
              }}
              onRestored={setBand}
            />
          )}
          {band === undefined ? null : (
            <RestoredBand view={view} band={band} title={m.restored_band({ number: String(band.number) })} onChange={setBand} />
          )}
        </div>
      )}
    </>
  );
}

/** A version I added, deleted or restored, said in the first person like the rest of the app (« J'ai remboursé »). */
function whatIDid(kind: 'added' | 'deleted' | 'undeleted', operationKind: Kind): string {
  return {
    expense: { added: m.history_i_added_expense, deleted: m.history_i_deleted_expense, undeleted: m.history_i_undeleted_expense },
    reimbursement: {
      added: m.history_i_added_reimbursement,
      deleted: m.history_i_deleted_reimbursement,
      undeleted: m.history_i_undeleted_reimbursement,
    },
    income: { added: m.history_i_added_income, deleted: m.history_i_deleted_income, undeleted: m.history_i_undeleted_income },
  }[operationKind][kind]();
}

/** The fields a version changed, in the order of the summary, and whether it made the expense complete or to complete again; or « aucun changement ». */
function changedFields({ diff, waitedFor }: HistoryEntry, kind: Kind): string {
  const words = [
    ...diff.changes.map((change) => fieldWord(change.field, kind)),
    ...(diff.completion === undefined ? [] : [(diff.completion === 'completed' ? m.history_completed : m.history_reopened)()]),
    ...(waitedFor === true ? [m.history_waited_for()] : []),
  ];
  return words.length === 0 ? m.history_no_change() : words.join(', ');
}

/** What the version did, after its author: added, deleted or restored the operation, or the fields it changed. */
function whatItDid(entry: HistoryEntry, kind: Kind): string {
  if (entry.diff.kind === 'changed') {
    return ` · ${changedFields(entry, kind)}`;
  }
  const words = {
    expense: { added: m.history_added_expense, deleted: m.history_deleted_expense, undeleted: m.history_undeleted_expense },
    reimbursement: { added: m.history_added_reimbursement, deleted: m.history_deleted_reimbursement, undeleted: m.history_undeleted_reimbursement },
    income: { added: m.history_added_income, deleted: m.history_deleted_income, undeleted: m.history_undeleted_income },
  };
  return ` ${words[kind][entry.diff.kind]()}`;
}

function Version({
  view,
  entry,
  href,
  today,
  unfolded,
  onToggle,
  onRestore,
}: {
  readonly view: GroupView;
  readonly entry: HistoryEntry;
  /** The screen of this version. */
  readonly href: string;
  readonly today: string;
  readonly unfolded: boolean;
  readonly onToggle: () => void;
  readonly onRestore: () => void;
}) {
  const { author, recordedAt, diff, total, kind } = entry;
  // A restoration says which version it restored, the fields it changed going under it; one that follows a deletion restores the operation.
  const restoredFrom = diff.kind === 'changed' ? entry.restoredFrom : undefined;
  const meta = [
    m.history_version({ number: String(entry.number) }),
    ...(recordedAt === undefined ? [] : [formatRecorded(recordedAt, today)]),
    ...(diff.kind === 'added' && total !== undefined ? [formatCents(total)] : []),
    ...(restoredFrom === undefined ? [] : [changedFields(entry, kind)]),
    ...(entry.pending ? [m.history_pending()] : []),
  ].join(' · ');
  const name = <strong>{author === undefined ? m.history_tricount() : shortName(view, author)}</strong>;
  let words: ReactNode;
  if (restoredFrom !== undefined) {
    words =
      author === view.me ? (
        m.history_i_restored_from({ number: String(restoredFrom) })
      ) : (
        <>
          {name} {m.history_restored_from({ number: String(restoredFrom) })}
        </>
      );
  } else if (author === view.me && diff.kind !== 'changed') {
    words = whatIDid(diff.kind, kind);
  } else {
    words = (
      <>
        {name}
        {whatItDid(entry, kind)}
      </>
    );
  }
  const summary = (
    <>
      {author === undefined ? <img className={styles.mascot} src="/icon.svg" alt="" /> : <Avatar member={memberOf(view, author)} view={view} />}
      <span className={styles.text}>
        {words}
        <span className={styles.meta}>{meta}</span>
      </span>
    </>
  );
  // Green on the version that added the operation and on a restoration, as the mock-ups of the history.
  const dot = unfolded ? styles.dotUnfolded : diff.kind === 'added' || entry.restoredFrom !== undefined ? styles.dotAdded : undefined;
  return (
    <li className={styles.version}>
      <span className={`${styles.dot ?? ''} ${dot ?? ''}`} aria-hidden="true" />
      <div className={styles.card}>
        {/* A deletion before any entry, which the server accepts, has no field nor screen to unfold on. */}
        {entry.viewable ? (
          <button className={styles.summary} type="button" aria-expanded={unfolded} onClick={onToggle}>
            {summary}
            <span className={unfolded ? styles.fold : styles.unfold}>
              <Chevron />
            </span>
          </button>
        ) : (
          <div className={styles.summary}>{summary}</div>
        )}
        <ShareBadges diff={diff} kind={kind} />
        {unfolded ? (
          <>
            {diff.changes.map((change) => (
              <FieldDiff key={change.field} view={view} change={change} kind={kind} entered={entry.entered} />
            ))}
            <div className={styles.actions}>
              <Link className={styles.action} href={href} aria-label={m.history_see_label({ number: String(entry.number) })}>
                <EyeIcon />
                {m.history_see()}
              </Link>
              {entry.restorable ? (
                <button
                  className={`${styles.action ?? ''} ${styles.restore ?? ''}`}
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={m.history_restore_label({ number: String(entry.number) })}
                  onClick={onRestore}
                >
                  <RestoreIcon />
                  {m.history_restore()}
                </button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </li>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** An arrow turning back, on the ways to restore a version. */
export function RestoreIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </svg>
  );
}
