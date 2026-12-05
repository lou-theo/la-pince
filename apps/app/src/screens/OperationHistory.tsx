import {
  type ChangedField,
  type Emoji,
  type EntryItem,
  type FieldChange,
  type Kind,
  type MemberAmounts,
  operationIdSchema,
  type RevisionId,
} from '@la-pince/core';
import { type ReactNode, useMemo, useState } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { formatDayShort, formatRecorded } from '../model/dates.ts';
import { iconOf } from '../model/emojiDisplay.ts';
import { emojiName } from '../model/emojiPicker.ts';
import { type HistoryEntry, operationHistory, shareBadges } from '../model/history.ts';
import { formatCents } from '../model/money.ts';
import { Avatar } from './Avatar.tsx';
import { AvatarStack } from './AvatarStack.tsx';
import { Chevron } from './Chevron.tsx';
import { OperationEmoji } from './EmojiGlyph.tsx';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import styles from './OperationHistory.module.css';
import { useToday } from './useToday.ts';
import { type GroupView, joinNames, meFirst, meLast, memberOf, shortName } from './view.ts';

/**
 * The history of an operation (decision `docs/decisions/detail-et-historique.md`, point 5): its versions, the latest first, each with its number,
 * its author or Tricount, when it was recorded, the fields it changed and what it did to my share; each version unfolds on the fields it changed,
 * the former value struck, and leads to the screen of the version.
 */
export function OperationHistory({ view, id }: { readonly view: GroupView; readonly id: string }): ReactNode {
  const today = useToday();
  const [unfolded, setUnfolded] = useState<ReadonlySet<RevisionId>>(() => new Set());
  const history = useMemo(() => {
    // An address typed by hand may name no operation at all.
    const parsed = operationIdSchema.safeParse(id);
    return parsed.success ? operationHistory(parsed.data, view.history.get(parsed.data), view.outbox, view.me, view.groupEmoji) : undefined;
  }, [id, view.history, view.outbox, view.me, view.groupEmoji]);
  const back = (label: string) => <BackBar href={`/operations/${id}`} label={label} title={m.history_title()} />;
  if (history === undefined) {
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
                href={`/operations/${id}/versions/${String(entry.number)}`}
                today={today}
                unfolded={unfolded.has(entry.revisionId)}
                onToggle={() => {
                  const next = new Set(unfolded);
                  if (!next.delete(entry.revisionId)) {
                    next.add(entry.revisionId);
                  }
                  setUnfolded(next);
                }}
              />
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

/** The word of each field in the summary of a version; a reimbursement says who reimburses and who receives. */
function fieldWord(field: ChangedField, kind: Kind): string {
  switch (field) {
    case 'title':
      return m.history_field_title();
    case 'emoji':
      return m.history_field_emoji();
    case 'date':
      return m.history_field_date();
    case 'amount':
      return m.history_field_amount();
    case 'payers':
      return (kind === 'expense' ? m.history_field_payers : m.history_field_payers_reimbursement)();
    case 'split':
      return (kind === 'expense' ? m.history_field_split : m.history_field_split_reimbursement)();
  }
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

const capitalized = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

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
      return ` · ${entry.diff.changes.length === 0 ? m.history_no_change() : entry.diff.changes.map((change) => fieldWord(change.field, kind)).join(', ')}`;
  }
}

function Version({
  view,
  entry,
  href,
  today,
  unfolded,
  onToggle,
}: {
  readonly view: GroupView;
  readonly entry: HistoryEntry;
  /** The screen of this version. */
  readonly href: string;
  readonly today: string;
  readonly unfolded: boolean;
  readonly onToggle: () => void;
}) {
  const { author, recordedAt, diff, total, kind } = entry;
  const meta = [
    m.history_version({ number: String(entry.number) }),
    ...(recordedAt === undefined ? [] : [formatRecorded(recordedAt, today)]),
    ...(diff.kind === 'added' && total !== undefined ? [formatCents(total)] : []),
    ...(entry.pending ? [m.history_pending()] : []),
  ].join(' · ');
  const summary = (
    <>
      {author === undefined ? <img className={styles.mascot} src="/icon.svg" alt="" /> : <Avatar member={memberOf(view, author)} view={view} />}
      <span className={styles.text}>
        {author === view.me && diff.kind !== 'changed' ? (
          whatIDid(diff.kind, kind)
        ) : (
          <>
            <strong>{author === undefined ? m.history_tricount() : shortName(view, author)}</strong>
            {whatItDid(entry, kind)}
          </>
        )}
        <span className={styles.meta}>{meta}</span>
      </span>
    </>
  );
  const dot = unfolded ? styles.dotUnfolded : diff.kind === 'added' ? styles.dotAdded : undefined;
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
        {shareBadges(diff, kind).map((badge) => (
          <p key={badge.kind} className={styles.badge}>
            {{ share: m.history_my_share, received: m.history_received, sent: m.history_sent }[badge.kind]()}{' '}
            {badge.before === undefined ? null : <Becomes before={formatCents(badge.before)} />}
            {formatCents(badge.after)}
          </p>
        ))}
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

/** A former value and the arrow to the new one, read as « X devient ». */
function Becomes({ before, struck = false }: { readonly before: ReactNode; readonly struck?: boolean }) {
  return (
    <>
      {struck ? <s className={styles.before}>{before}</s> : before}{' '}
      <span aria-hidden="true" className={styles.arrow}>
        →
      </span>
      <span className={layout.visuallyHidden}>{m.history_becomes()}</span>{' '}
    </>
  );
}

/** One field a version changed, unfolded: the former value struck and the new one, the amounts of each member, the separate amounts. */
function FieldDiff({ view, change, kind }: { readonly view: GroupView; readonly change: FieldChange; readonly kind: Kind }) {
  const label = capitalized(fieldWord(change.field, kind));
  const shift = (before: ReactNode, after: ReactNode) => (
    <div className={styles.field}>
      <span className={styles.fieldLabel}>{label}</span>
      <span className={styles.shift}>
        <Becomes before={before} struck />
        <strong>{after}</strong>
      </span>
    </div>
  );
  switch (change.field) {
    case 'title':
      return shift(change.before, change.after);
    case 'date':
      return shift(formatDayShort(change.before), formatDayShort(change.after));
    case 'amount':
      return shift(formatCents(change.before), formatCents(change.after));
    case 'emoji': {
      const icon = iconOf(view.icon, view.groupEmoji);
      // The glyphs are not read: the emoji itself, or the name of an emoji of the group, is.
      const shown = (emoji: Emoji | undefined) => (
        <span className={styles.emoji}>
          <OperationEmoji operation={{ kind: 'expense', emoji }} view={view} icon={icon} />
          <span className={layout.visuallyHidden}>
            {emoji === undefined ? m.history_default_emoji() : emojiName(emoji, view.groupEmoji, undefined)}
          </span>
        </span>
      );
      return shift(shown(change.before), shown(change.after));
    }
    case 'payers':
      return <Members view={view} label={label} members={change.members} added={[]} removed={[]} />;
    case 'split':
      return <Members view={view} label={label} members={change.members} added={change.addedItems} removed={change.removedItems} />;
  }
}

/** The members whose amount moved, who I am first, then the separate amounts added and removed. */
function Members({
  view,
  label,
  members,
  added,
  removed,
}: {
  readonly view: GroupView;
  readonly label: string;
  readonly members: readonly MemberAmounts[];
  readonly added: readonly EntryItem[];
  readonly removed: readonly EntryItem[];
}) {
  return (
    <div className={styles.members}>
      <span className={`${styles.fieldLabel ?? ''} ${styles.membersLabel ?? ''}`}>{label}</span>
      {members.length === 0 ? null : (
        <ul className={styles.list}>
          {meFirst(view, members, (amounts) => amounts.member).map((amounts) => (
            <li key={amounts.member} className={amounts.member === view.me ? `${styles.member ?? ''} ${styles.mine ?? ''}` : styles.member}>
              <Avatar member={memberOf(view, amounts.member)} view={view} />
              <span className={styles.memberName}>{shortName(view, amounts.member)}</span>
              <Becomes before={formatCents(amounts.before)} struck />
              <strong className={styles.after}>{formatCents(amounts.after)}</strong>
            </li>
          ))}
        </ul>
      )}
      {added.length + removed.length === 0 ? null : (
        <ul className={styles.list}>
          {[...added.map((item) => ({ item, sign: '+' as const })), ...removed.map((item) => ({ item, sign: '−' as const }))].map(
            ({ item, sign }, index) => {
              const people = meFirst(view, item.members, (member) => member);
              return (
                // eslint-disable-next-line react-x/no-array-index-key -- two separate amounts may be identical, and the list never reorders.
                <li key={index} className={styles.item}>
                  <span className={styles.sign} aria-hidden="true">
                    {sign}
                  </span>
                  <span className={styles.itemText}>
                    <span className={layout.visuallyHidden}>{(sign === '+' ? m.history_item_added : m.history_item_removed)()} </span>
                    {m.history_item({ label: item.label ?? m.operation_item_unnamed(), amount: formatCents(item.amount) })}
                    <span className={layout.visuallyHidden}>
                      {' '}
                      {m.operation_item_for({ name: joinNames(meLast(view, people).map((member) => shortName(view, member, 'object'))) })}
                    </span>
                  </span>
                  <AvatarStack members={people.map((member) => memberOf(view, member))} view={view} />
                </li>
              );
            },
          )}
        </ul>
      )}
    </div>
  );
}
