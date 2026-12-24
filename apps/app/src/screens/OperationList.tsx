import type { Emoji, MemberId } from '@la-pince/core';
import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { balanceOf } from '../model/balances.ts';
import { compactDay, dayHeading, formatRecordedDay } from '../model/dates.ts';
import { iconOf } from '../model/emojiDisplay.ts';
import { isPayer, isToComplete, isWaiting, paidSide, type ShownOperation, waitingRole } from '../model/group.ts';
import type { DeletedOperation, Deletion } from '../model/history.ts';
import { isActive, type ListFilter, listHeading, type Listing, listing } from '../model/listFilter.ts';
import { byDay, byRole, type MyPart, myPart } from '../model/listing.ts';
import { formatCents } from '../model/money.ts';
import { ArchivedLine } from './Archive.tsx';
import { Avatar } from './Avatar.tsx';
import { Chevron } from './Chevron.tsx';
import { OperationEmoji } from './EmojiGlyph.tsx';
import layout from './Layout.module.css';
import { BalanceLine, ListHeading } from './ListHeading.tsx';
import styles from './OperationList.module.css';
import { ToCompleteLine } from './ToCompleteLine.tsx';
import { useToday } from './useToday.ts';
import { type GroupView, joinNames, memberOf, payersInOrder, sharesInOrder, shortName, whoReimbursed } from './view.ts';

// Payers' faces shown on a line before « +N », overlapping.
const MAX_PAYER_FACES = 2;

interface OperationListProps {
  /** The token of the group's link, by which this phone knows whether it is archived. */
  readonly token: string;
  readonly view: GroupView;
  readonly filter: ListFilter;
  /** The operations a member deleted, which the filter may show among the others. */
  readonly deleted: readonly DeletedOperation[];
  /** Shows the expenses I have to complete, by the filters « Me concerne » and « À compléter ». */
  readonly onComplete: () => void;
  /** Sets the period to « Tout », from the end of a list under « 12 mois ». */
  readonly onShowAll: () => void;
}

/**
 * The group's operations the filters keep, the latest day first, one card each, those of a day stuck together, saying what it means for me by a
 * signed amount in its color, or that it waits while it does not count, deleted ones struck among them when the filter shows them; above it, my
 * balance, how many expenses I have to complete and that the group is archived, or what a filtered list adds up to; under « À compléter », those
 * that expect me then the others, instead of days; under « 12 mois », a last line that counts the older ones and shows them.
 */
export function OperationList({ token, view, filter, deleted, onComplete, onShowAll }: OperationListProps): ReactNode {
  // The heading drops the year of the current year, and the period counts from it.
  const today = useToday();
  const active = isActive(filter);
  const shown = useMemo(() => listing(view.alive, deleted, filter, view.me, today), [view.alive, deleted, filter, view.me, today]);
  // The default emoji, read once for every line.
  const icon = iconOf(view.icon, view.groupEmoji);
  const toComplete = useMemo(() => view.waiting.filter(isToComplete), [view.waiting]);
  const groups = byRole(shown.toComplete, view.me);
  const above = listHeading(filter, shown, view.me, balanceOf(view.balances, view.me));
  // The button « Afficher » goes with the lines it shows: the focus moves to the first of them, which follow those already in the list.
  const days = useRef<HTMLDivElement>(null);
  const revealedFrom = useRef<number | undefined>(undefined);
  useEffect(() => {
    const index = revealedFrom.current;
    if (index !== undefined && shown.older === undefined) {
      revealedFrom.current = undefined;
      days.current?.querySelectorAll<HTMLElement>('li > a')[index]?.focus();
    }
  }, [shown]);
  return (
    <>
      <div className={styles.lead}>
        {active ? null : (
          <>
            {above.kind === 'balance' ? <BalanceLine balance={above.balance} standing={above.standing} /> : null}
            <ToCompleteLine count={byRole(toComplete, view.me).mine.length} onClick={onComplete} />
          </>
        )}
        <ArchivedLine token={token} />
      </div>
      {above.kind === 'balance' ? null : <ListHeading heading={above} />}
      {shown.lines.length === 0 && shown.older === undefined ? (
        active ? (
          <p className={layout.muted}>{filter.toComplete && toComplete.length === 0 ? m.filters_empty_to_complete() : m.filters_empty()}</p>
        ) : (
          <div className={styles.empty}>
            <p>{m.operations_empty()}</p>
            <p className={layout.muted}>{m.operations_empty_hint()}</p>
          </div>
        )
      ) : filter.toComplete ? (
        <div className={styles.days}>
          {[
            { role: 'mine', heading: m.list_group_mine({ count: String(groups.mine.length) }), color: styles.mine, expenses: groups.mine },
            { role: 'others', heading: m.list_group_others({ count: String(groups.others.length) }), color: undefined, expenses: groups.others },
          ].map(({ role, heading, color, expenses }) =>
            expenses.length === 0 ? null : (
              <section key={role} className={styles.day}>
                <h2 className={`${styles.dayHeading ?? ''} ${color ?? ''}`}>{heading}</h2>
                <ul className={styles.list}>
                  {expenses.map((operation) => (
                    <li key={operation.id}>
                      <Line view={view} operation={operation} icon={icon} day={compactDay(operation.date, today)} />
                    </li>
                  ))}
                </ul>
              </section>
            ),
          )}
        </div>
      ) : (
        <div ref={days} className={styles.days}>
          {byDay(shown.lines).map(({ day, operations }) => (
            <section key={day} className={styles.day}>
              <h2 className={styles.dayHeading}>{dayHeading(day, today)}</h2>
              <ul className={styles.list}>
                {operations.map(({ operation, deletion }) => (
                  <li key={operation.id}>
                    {deletion === undefined ? (
                      <Line view={view} operation={operation} icon={icon} />
                    ) : (
                      <DeletedLine view={view} operation={operation} deletion={deletion} icon={icon} today={today} />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {shown.older === undefined ? null : (
            <Older
              older={shown.older}
              onShow={() => {
                revealedFrom.current = shown.lines.length;
                onShowAll();
              }}
            />
          )}
        </div>
      )}
    </>
  );
}

/**
 * Under the heading « Plus d’un an », a line of the list that counts the lines before the 12 months, named by their kind as the button of the sheet
 * of filters names its own, and sets the period to « Tout ».
 */
function Older({ older, onShow }: { readonly older: NonNullable<Listing['older']>; readonly onShow: () => void }) {
  return (
    <section className={styles.day}>
      <h2 className={styles.dayHeading}>{m.list_older_heading()}</h2>
      <button className={`${styles.row ?? ''} ${styles.older ?? ''}`} type="button" onClick={onShow}>
        <span className={styles.olderIcon} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M3 10h18M8 3v4M16 3v4" />
          </svg>
        </span>
        <span className={`${styles.main ?? ''} ${styles.title ?? ''}`}>{olderLabel(older)}</span>
        <span className={styles.olderShow}>
          {m.list_older_show()}
          <Chevron />
        </span>
      </button>
    </section>
  );
}

function olderLabel({ count, kind }: NonNullable<Listing['older']>): string {
  if (kind === 'mixed') {
    return m.list_older_mixed({ count: String(count) });
  }
  const words = {
    expense: { one: m.list_older_one, many: m.list_older },
    reimbursement: { one: m.list_older_reimbursements_one, many: m.list_older_reimbursements },
    income: { one: m.list_older_incomes_one, many: m.list_older_incomes },
  }[kind];
  return count === 1 ? words.one() : words.many({ count: String(count) });
}

interface LineProps {
  readonly view: GroupView;
  readonly operation: ShownOperation;
  readonly icon: Emoji | undefined;
  /** Its day, said on the line where no heading says it; no-break spaces hold it together, and in the message the dot before it to the amount. */
  readonly day?: string;
}

function Line({ view, operation, icon, day }: LineProps) {
  const payers = payersInOrder(view, operation);
  const more = payers.length - MAX_PAYER_FACES;
  return (
    <Link className={styles.row} href={`/operations/${operation.id}`}>
      <span className={styles.emoji}>
        <OperationEmoji operation={operation} view={view} icon={icon} />
        {/* Hidden from a screen reader, the end of the line saying it in words. */}
        {isToComplete(operation) ? (
          <span className={styles.missing} aria-hidden="true">
            ?
          </span>
        ) : null}
      </span>
      <span className={styles.main}>
        <span className={styles.title}>{operation.title}</span>
        <span className={styles.sub}>
          <span className={styles.payer}>
            {payers.slice(0, MAX_PAYER_FACES).map((member) => (
              <span key={member} className={styles.face}>
                <Avatar member={memberOf(view, member)} view={view} />
              </span>
            ))}
            {more > 0 ? <span className={styles.facesMore}>{m.filters_more({ count: String(more) })}</span> : null}
          </span>
          <span>
            {day === undefined ? subLine(view, operation) : m.list_line_dated({ line: subLine(view, operation), day: day.replaceAll(' ', '\u00a0') })}
          </span>
        </span>
        {operation.pending ? <span className={styles.pending}>{m.operation_pending()}</span> : null}
      </span>
      <Part operation={operation} me={view.me} />
    </Link>
  );
}

// None for what is neither a debt nor a credit: my own share, a reimbursement.
const SIGNS: Readonly<Partial<Record<MyPart['kind'], string>>> = { owe: '−', owed: '+', advanced: '+' };

/**
 * At the end of a line: my part as an amount, signed when I owe it or am owed it, or that the operation does not count yet; nothing for an operation
 * that leaves me out. What the color and the sign say, a screen reader hears in words.
 */
function Part({ operation, me }: { readonly operation: ShownOperation; readonly me: MemberId }) {
  if (isToComplete(operation)) {
    switch (waitingRole(operation, me)) {
      case 'mine':
        return <span className={`${styles.part ?? ''} ${styles.mine ?? ''}`}>{m.operation_to_complete_mine()}</span>;
      case 'others':
        return <Awaiting said={m.operation_to_complete_others()} />;
      case 'none':
        return <span className={layout.visuallyHidden}>{m.operation_to_complete_not_involved()}</span>;
    }
  }
  const part = myPart(operation, me);
  if (part.kind === 'not_involved') {
    return <span className={layout.visuallyHidden}>{m.operation_not_involved()}</span>;
  }
  if (isWaiting(operation)) {
    return <Awaiting said={m.operation_awaiting({ title: operation.awaiting.title })} />;
  }
  const sign = SIGNS[part.kind];
  return (
    <span className={`${styles.part ?? ''} ${styles[part.kind] ?? ''}`}>
      <span className={layout.visuallyHidden}>{partLabel(part)}</span>
      {sign === undefined ? null : <span aria-hidden="true">{sign}</span>}
      {formatCents(part.amount)}
    </span>
  );
}

/** « En attente », and for a screen reader what it waits for. */
function Awaiting({ said }: { readonly said: string }) {
  return (
    <span className={`${styles.part ?? ''} ${styles.awaiting ?? ''}`}>
      <span aria-hidden="true">{m.operation_awaiting_short()}</span>
      <span className={layout.visuallyHidden}>{said}</span>
    </span>
  );
}

interface DeletedLineProps {
  readonly view: GroupView;
  readonly operation: ShownOperation;
  readonly deletion: Deletion;
  readonly icon: Emoji | undefined;
  readonly today: string;
}

/**
 * A deleted operation, faded and struck, as its last version before the deletion left it: who deleted it and on which day, or the expense an income was
 * deleted with, leading to its detail.
 */
function DeletedLine({ view, operation, deletion, icon, today }: DeletedLineProps) {
  const expense = operation.kind === 'expense';
  const deleted =
    deletion.with === undefined
      ? `${(expense ? m.operation_deleted_by : m.operation_deleted_by_reimbursement)()} ${shortName(view, deletion.author, 'object')}`
      : m.operation_deleted_with({ title: deletion.with.title });
  return (
    <Link className={`${styles.row ?? ''} ${styles.deleted ?? ''}`} href={`/operations/${operation.id}`}>
      <span className={styles.emoji}>
        <OperationEmoji operation={operation} view={view} icon={icon} />
      </span>
      <span className={styles.main}>
        <span className={styles.title}>{operation.title}</span>
        <span className={styles.sub}>
          {deletion.author === undefined ? null : (
            <span className={styles.payer}>
              <span className={styles.face}>
                <Avatar member={memberOf(view, deletion.author)} view={view} />
              </span>
            </span>
          )}
          <span>
            {deletion.recordedAt === undefined ? deleted : m.list_deleted_on({ deleted, day: formatRecordedDay(deletion.recordedAt, today) })}
          </span>
        </span>
      </span>
    </Link>
  );
}

/**
 * Who paid or received how much, or who reimbursed whom, in the first person for who I am, « moi » last among several payers; the amount of an operation
 * that leaves me out comes here.
 */
function subLine(view: GroupView, operation: ShownOperation): string {
  const payers = payersInOrder(view, operation);
  const [payer = view.me] = payers;
  const paid = paidSide(operation);
  const amount = formatCents(paid.total);
  if (operation.kind !== 'reimbursement') {
    const words = {
      expense: { withMe: m.operation_paid_with_me, several: m.operation_paid_several, me: m.operation_you_paid, one: m.operation_paid },
      income: {
        withMe: m.operation_received_with_me,
        several: m.operation_received_several,
        me: m.operation_you_received,
        one: m.operation_received,
      },
    }[operation.kind];
    if (payers.length > 1) {
      const others = payers.filter((member) => member !== view.me).map((member) => view.nameOf(member));
      return isPayer(paid, view.me) ? words.withMe({ names: others.join(', '), amount }) : words.several({ names: joinNames(others), amount });
    }
    return payer === view.me ? words.me({ amount }) : words.one({ name: view.nameOf(payer), amount });
  }
  const part = myPart(operation, view.me);
  const to = sharesInOrder(view, operation).map((share) => view.nameOf(share.member));
  if (part.kind === 'sent') {
    return m.operation_you_reimbursed({ to: to.join(', ') });
  }
  if (part.kind === 'received') {
    // To me alone it reads as “paid me back”; to several members, each is named.
    return to.length === 1 ? m.operation_reimbursed_you({ from: view.nameOf(payer) }) : whoReimbursed(view, operation);
  }
  return m.operation_reimbursed_amount({ from: view.nameOf(payer), amount, to: to.join(', ') });
}

function partLabel(part: Exclude<MyPart, { kind: 'not_involved' }>): string {
  switch (part.kind) {
    case 'owe':
      return m.part_owe();
    case 'owed':
      return m.part_owed();
    case 'advanced':
      return m.part_advanced();
    case 'own':
      return m.part_own();
    case 'received':
      return m.part_received();
    case 'sent':
      return m.part_sent();
  }
}
