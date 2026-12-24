import type { ChangedField, Emoji, EntryItem, FieldChange, Kind, MemberAmounts, MemberId, OperationId, RevisionDiff } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { formatDayShort } from '../model/dates.ts';
import { iconOf } from '../model/emojiDisplay.ts';
import { emojiName } from '../model/emojiPicker.ts';
import { deletionsIn, type EnteredChange, type ShareBadge, shareBadges } from '../model/history.ts';
import { formatCents } from '../model/money.ts';
import { type TagShift, tagShifts } from '../model/tags.ts';
import { Avatar } from './Avatar.tsx';
import { AvatarStack, UnknownMember } from './AvatarStack.tsx';
import { OperationEmoji } from './EmojiGlyph.tsx';
import layout from './Layout.module.css';
import styles from './OperationHistory.module.css';
import { TagLabel } from './TagChip.tsx';
import { type GroupView, joinNames, meFirst, meLast, memberOf, shortName } from './view.ts';

/** The word of each field in the summary of a version; a reimbursement says who reimburses and who receives, an income who received it. */
export function fieldWord(field: ChangedField, kind: Kind): string {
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
      return {
        expense: m.history_field_payers,
        reimbursement: m.history_field_payers_reimbursement,
        income: m.history_field_payers_income,
      }[kind]();
    case 'split':
      return { expense: m.history_field_split, reimbursement: m.history_field_split_reimbursement, income: m.history_field_split }[kind]();
    case 'refundOf':
      return m.history_field_refund();
    case 'captures':
      return m.history_field_captures();
    case 'tags':
      return m.history_field_tags();
  }
}

const capitalized = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const BADGE_WORDS = { share: m.history_my_share, received: m.history_received, sent: m.history_sent };

/** What a version did to my share, on a reimbursement to what I sent and received, on an income to what I received too, each where it moved. */
export function ShareBadges({ diff, kind }: { readonly diff: RevisionDiff; readonly kind: Kind }): ReactNode {
  return shareBadges(diff, kind).map((badge) => (
    <p key={badge.kind} className={styles.badge}>
      {BADGE_WORDS[badge.kind]()} {badge.before === undefined ? null : <Becomes before={formatCents(badge.before)} />}
      {formatCents(badge.after)}
    </p>
  ));
}

/** The same on the sheet that restores a version, each a figure that leads it: its words small above, the former amount struck before the new one. */
export function ShareFigures({ badges }: { readonly badges: readonly ShareBadge[] }): ReactNode {
  return badges.map((badge) => (
    <div key={badge.kind}>
      <p className={styles.figureLabel}>{BADGE_WORDS[badge.kind]()}</p>
      <p className={styles.figure}>
        {badge.before === undefined ? null : <Becomes before={formatCents(badge.before)} struck />}
        <strong className={styles.figureAfter}>{formatCents(badge.after)}</strong>
      </p>
    </div>
  ));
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

/**
 * One field a version changed, unfolded: the former value struck and the new one, the amounts of each member, the separate amounts; `entered`, how
 * the split reads with an expense to complete on either side. `oneLine`, on the sheet that restores a version: a value on the line of its field;
 * `mineSaid`, a figure above says what I paid or my share, which then has no line.
 */
export function FieldDiff({
  view,
  change,
  kind,
  entered,
  oneLine = false,
  mineSaid = false,
}: {
  readonly view: GroupView;
  readonly change: FieldChange;
  readonly kind: Kind;
  readonly entered: EnteredChange['entered'];
  readonly oneLine?: boolean;
  readonly mineSaid?: boolean;
}): ReactNode {
  const label = capitalized(fieldWord(change.field, kind));
  const othersOnly = (members: readonly MemberAmounts[]) => (mineSaid ? members.filter(({ member }) => member !== view.me) : members);
  const shift = (before: ReactNode, after: ReactNode) => (
    <div className={oneLine ? `${styles.field ?? ''} ${styles.oneLine ?? ''}` : styles.field}>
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
    case 'refundOf': {
      const named = (expense: OperationId | undefined) => {
        if (expense === undefined) {
          return m.history_refund_none();
        }
        // Its current title, one waiting to be sent included, as the detail says it.
        const title = view.alive.find(({ id }) => id === expense)?.title ?? deletionsIn(view.history, view.outbox)(expense)?.title;
        return title === undefined ? m.history_refund_unknown() : m.history_refund_title({ title });
      };
      return shift(named(change.before), named(change.after));
    }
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
      // The figures say what I paid or received of a reimbursement or an income, not what I paid of an expense.
      return <Members view={view} label={label} members={kind === 'expense' ? change.members : othersOnly(change.members)} added={[]} removed={[]} />;
    case 'split':
      return (
        <>
          {change.participants === undefined ? null : <Participants view={view} participants={change.participants} />}
          <Members
            view={view}
            label={label}
            // The amounts fixed of an expense to complete are not the share the figures say.
            members={entered === undefined ? othersOnly(change.members) : change.members}
            added={change.addedItems}
            removed={change.removedItems}
            entered={entered}
          />
        </>
      );
    case 'captures':
      return (
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{label}</span>
          {change.added.length === 0 ? null : <span>{capturesAdded(change.added.length)}</span>}
          {change.removed.length === 0 ? null : <span>{capturesRemoved(change.removed.length)}</span>}
        </div>
      );
    case 'tags': {
      // Read again at each render: a sheet kept while its restoration is queued may outlive a type deleted meanwhile.
      const shifts = tagShifts(change.before, change.after, view);
      return shifts.length === 0 ? null : (
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{label}</span>
          {shifts.map((tagShift) => (
            <TagShiftLine key={tagShift.type.id} shift={tagShift} />
          ))}
        </div>
      );
    }
  }
}

/**
 * The tag of one type a version changed: « + Rallye » added, « − Resto » removed, as the separate amounts say it, or the former one struck and the
 * new one.
 */
function TagShiftLine({ shift }: { readonly shift: TagShift }) {
  const { hue } = shift.type;
  if (shift.kind === 'replaced') {
    return (
      <span className={styles.shift}>
        <Becomes before={<TagLabel name={shift.before.name} hue={hue} size="small" struck />} />
        <TagLabel name={shift.after.name} hue={hue} size="small" />
      </span>
    );
  }
  return (
    <span className={styles.tagLine}>
      <span className={styles.sign} aria-hidden="true">
        {shift.kind === 'added' ? '+' : '−'}
      </span>
      <span className={layout.visuallyHidden}>{(shift.kind === 'added' ? m.history_tag_added : m.history_tag_removed)()} </span>
      <TagLabel name={shift.tag.name} hue={hue} size="small" />
    </span>
  );
}

const capturesAdded = (count: number) => (count === 1 ? m.history_captures_added_one() : m.history_captures_added({ count: String(count) }));
const capturesRemoved = (count: number) => (count === 1 ? m.history_captures_removed_one() : m.history_captures_removed({ count: String(count) }));

/** Who joined the participants of an expense to complete, and who left them, a line each as the separate amounts. */
function Participants({
  view,
  participants,
}: {
  readonly view: GroupView;
  readonly participants: { readonly added: readonly MemberId[]; readonly removed: readonly MemberId[] };
}) {
  const line = (member: MemberId, sign: '+' | '−') => (
    <span key={member} className={styles.tagLine}>
      <span className={styles.sign} aria-hidden="true">
        {sign}
      </span>
      <span className={layout.visuallyHidden}>{(sign === '+' ? m.history_participant_added : m.history_participant_removed)()} </span>
      {shortName(view, member)}
    </span>
  );
  return (
    <div className={styles.field}>
      <span className={styles.fieldLabel}>{m.history_participants()}</span>
      {meFirst(view, participants.added, (member) => member).map((member) => line(member, '+'))}
      {meFirst(view, participants.removed, (member) => member).map((member) => line(member, '−'))}
    </div>
  );
}

/**
 * The members whose amount moved, who I am first, then the separate amounts added and removed; `entered`, the amounts fixed rather than the shares,
 * none being said as such, and what becomes of the sharing of the rest. Nothing when only who takes part changed, or only my amount said elsewhere.
 */
function Members({
  view,
  label,
  members,
  added,
  removed,
  entered,
}: {
  readonly view: GroupView;
  readonly label: string;
  readonly members: readonly MemberAmounts[];
  readonly added: readonly EntryItem[];
  readonly removed: readonly EntryItem[];
  readonly entered?: EnteredChange['entered'] | undefined;
}) {
  if (entered?.weights === undefined && members.length + added.length + removed.length === 0) {
    return null;
  }
  const amountText = (amount: number) => (entered !== undefined && amount === 0 ? m.history_no_amount() : formatCents(amount));
  return (
    <div className={styles.members}>
      <span className={`${styles.fieldLabel ?? ''} ${styles.membersLabel ?? ''}`}>{label}</span>
      {members.length === 0 ? null : (
        <ul className={styles.list}>
          {meFirst(view, members, (amounts) => amounts.member).map((amounts) => (
            <li key={amounts.member} className={amounts.member === view.me ? `${styles.member ?? ''} ${styles.mine ?? ''}` : styles.member}>
              <Avatar member={memberOf(view, amounts.member)} view={view} />
              <span className={styles.memberName}>{shortName(view, amounts.member)}</span>
              <Becomes before={amountText(amounts.before)} struck />
              <strong className={styles.after}>{amountText(amounts.after)}</strong>
            </li>
          ))}
        </ul>
      )}
      {entered?.weights === undefined ? null : (
        <p className={styles.weights}>{(entered.weights === 'added' ? m.history_weights_added : m.history_weights_removed)()}</p>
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
                    <span className={layout.visuallyHidden}>{itemChange(item, sign)} </span>
                    {(item.amount < 0 ? m.history_discount : m.history_item)({
                      label: item.label ?? m.operation_item_unnamed(),
                      // A discount is said by its word, never a minus (docs/decisions/import-de-ticket.md, point 13).
                      amount: formatCents(Math.abs(item.amount)),
                    })}
                    {item.description === undefined ? null : <span className={styles.itemDescription}>{item.description}</span>}
                    {people.length === 0 ? (
                      <span className={styles.itemDescription}>{m.ticket_to_assign()}</span>
                    ) : (
                      <span className={layout.visuallyHidden}>
                        {' '}
                        {m.operation_item_for({ name: joinNames(meLast(view, people).map((member) => shortName(view, member, 'object'))) })}
                      </span>
                    )}
                  </span>
                  {people.length === 0 ? <UnknownMember /> : <AvatarStack members={people.map((member) => memberOf(view, member))} view={view} />}
                </li>
              );
            },
          )}
        </ul>
      )}
    </div>
  );
}

/** What happened to a separate amount, read before it: added or removed, a discount said as such. */
function itemChange(item: EntryItem, sign: '+' | '−'): string {
  if (item.amount < 0) {
    return (sign === '+' ? m.history_discount_added : m.history_discount_removed)();
  }
  return (sign === '+' ? m.history_item_added : m.history_item_removed)();
}
