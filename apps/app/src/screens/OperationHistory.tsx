import { type Kind, type OperationId, operationIdSchema, type RevisionId } from '@la-pince/core';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';

import { queueErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { formatRecorded } from '../model/dates.ts';
import { type HistoryEntry, operationHistory, type Restoration, restoration } from '../model/history.ts';
import { formatCents } from '../model/money.ts';
import { Avatar } from './Avatar.tsx';
import { Band, BandDetail, BandTitle, useBand } from './Band.tsx';
import { Chevron } from './Chevron.tsx';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import styles from './OperationHistory.module.css';
import { restore, type Restored, type RestoredHandoff, RestoreSheet } from './RestoreSheet.tsx';
import { useMounted } from './useMounted.ts';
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
    () => (parsed.success ? operationHistory(parsed.data, view.history.get(parsed.data), view.outbox, view.me, view.groupEmoji) : undefined),
    [parsed, view.history, view.outbox, view.me, view.groupEmoji],
  );
  const back = (label: string) => <BackBar href={`/operations/${id}`} label={label} title={m.history_title()} />;
  if (history === undefined || !parsed.success) {
    return (
      <>
        {back(m.history_back_expense())}
        <p className={layout.muted}>{m.operation_not_found()}</p>
      </>
    );
  }
  const { kind, entries } = history;
  const [latest] = entries;
  return (
    <>
      {back((kind === 'expense' ? m.history_back_expense : m.history_back_reimbursement)())}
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
            <RestoredBand view={view} id={parsed.data} band={band} current={latest.revisionId} before={entries[1]?.revisionId} onChange={setBand} />
          )}
        </div>
      )}
    </>
  );
}

/**
 * « Version N restaurée » at the bottom of the history, with « Annuler » while the restoration is the current version and still follows the version
 * it was made on (decision d5): another version arrived since, after it or ranked before it while it waited to be sent, undoing it would undo that one
 * too. « Annuler » restores in turn the version the restoration followed, a new version again.
 */
function RestoredBand({
  view,
  id,
  band,
  current,
  before,
  onChange,
}: {
  readonly view: GroupView;
  readonly id: OperationId;
  readonly band: Restored;
  readonly current: RevisionId;
  /** The version before the current one, if any. */
  readonly before: RevisionId | undefined;
  readonly onChange: (band: Restored | undefined) => void;
}) {
  const [undoing, setUndoing] = useState(false);
  // A state is read at the next render: a second touch in the same frame would get through it.
  const working = useRef(false);
  const mounted = useMounted();
  const target =
    current === band.revisionId && before === band.previous
      ? restoration(id, view.history.get(id), view.outbox, band.previous, view.me, view.groupEmoji)
      : undefined;
  const undo = async (previous: Restoration) => {
    if (working.current) {
      return;
    }
    working.current = true;
    setUndoing(true);
    const result = await restore(view, id, previous);
    working.current = false;
    if (mounted.current) {
      setUndoing(false);
      onChange(result.ok ? undefined : { ...band, error: result.error });
    }
  };
  return (
    <Band
      nav={false}
      {...(target !== undefined
        ? {
            action: {
              text: undoing ? m.undo_cancelling() : m.undo_button(),
              label: m.restored_undo_label(),
              disabled: undoing,
              onClick: () => void undo(target),
            },
          }
        : {})}
    >
      <BandTitle>{m.restored_band({ number: String(band.number) })}</BandTitle>
      {band.error === undefined ? undefined : <BandDetail alert>{queueErrorMessage(band.error)}</BandDetail>}
    </Band>
  );
}

/** A version I added, deleted or restored, said in the first person like the rest of the app (« J'ai remboursé »). */
function whatIDid(kind: 'added' | 'deleted' | 'undeleted', operationKind: Kind): string {
  const expense = operationKind === 'expense';
  switch (kind) {
    case 'added':
      return (expense ? m.history_i_added_expense : m.history_i_added_reimbursement)();
    case 'deleted':
      return (expense ? m.history_i_deleted_expense : m.history_i_deleted_reimbursement)();
    case 'undeleted':
      return (expense ? m.history_i_undeleted_expense : m.history_i_undeleted_reimbursement)();
  }
}

/** The fields a version changed, in the order of the summary, or « aucun changement ». */
const changedFields = (entry: HistoryEntry, kind: Kind) =>
  entry.diff.changes.length === 0 ? m.history_no_change() : entry.diff.changes.map((change) => fieldWord(change.field, kind)).join(', ');

/** What the version did, after its author: added, deleted or restored the operation, or the fields it changed. */
function whatItDid(entry: HistoryEntry, kind: Kind): string {
  const expense = kind === 'expense';
  switch (entry.diff.kind) {
    case 'added':
      return ` ${(expense ? m.history_added_expense : m.history_added_reimbursement)()}`;
    case 'deleted':
      return ` ${(expense ? m.history_deleted_expense : m.history_deleted_reimbursement)()}`;
    case 'undeleted':
      return ` ${(expense ? m.history_undeleted_expense : m.history_undeleted_reimbursement)()}`;
    case 'changed':
      return ` · ${changedFields(entry, kind)}`;
  }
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
              <FieldDiff key={change.field} view={view} change={change} kind={kind} />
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
