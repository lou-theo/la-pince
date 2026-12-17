import type { Conflict, ItemId, MemberId } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { CloseIcon } from './FormFrame.tsx';
import styles from './Operations.module.css';
import { type GroupView, inGroupOrder, joinNames, meLast, shortName } from './view.ts';

/** The separate amount or the member a conflict is about, whose line stands out in the split. */
export interface Concerned {
  readonly item?: ItemId | undefined;
  readonly member?: MemberId | undefined;
}

export const concernedBy = (conflict: Conflict): Concerned => ({
  item: 'item' in conflict ? conflict.item?.id : undefined,
  member: conflict.kind === 'already_answered' ? conflict.member : undefined,
});

/** On the detail of an expense, over what it still misses: my answer was not added to those received, and why; the expense under it is up to date. */
export function RefusedBanner({
  view,
  conflict,
  dishesLeft,
  onClose,
}: {
  readonly view: GroupView;
  readonly conflict: Conflict;
  readonly dishesLeft: boolean;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <div className={`${styles.notice ?? ''} ${styles.refused ?? ''}`} role="alert">
      <p className={styles.noticeText}>
        <strong>{m.refused_title()}</strong> {conflictText(view, conflict, dishesLeft)}
      </p>
      <button className={styles.noticeClose} type="button" aria-label={m.refused_close()} onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
}

type ConflictItem = Extract<Conflict, { kind: 'item_taken' }>['item'];

function itemName({ label, amount }: ConflictItem): string {
  return label === undefined
    ? (amount < 0 ? m.refused_item_discount : m.refused_item_unnamed)({ amount: formatCents(Math.abs(amount)) })
    : m.refused_item({ label });
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Why an answer was not added, in one sentence. `dishesLeft`: separate amounts are for nobody, which the amount left of a conflict does not count,
 * unlike what the detail says is left.
 */
export function conflictText(view: GroupView, conflict: Conflict, dishesLeft: boolean): string {
  const namesOf = (members: readonly MemberId[], place: 'subject' | 'object') =>
    joinNames(
      meLast(
        view,
        inGroupOrder(view, members, (member) => member),
      ).map((member, index) => shortName(view, member, index === 0 ? place : 'object')),
    );
  const isMe = (member: MemberId) => member === view.me;
  // Never that they answered: someone may have answered for them.
  const shareText = (member: MemberId) => (isMe(member) ? m.refused_share_me() : m.refused_share({ name: shortName(view, member) }));
  switch (conflict.kind) {
    case 'item_taken': {
      const item = itemName(conflict.item);
      const { members } = conflict;
      if (members.length === 0) {
        return sentence(m.refused_item_left({ item }));
      }
      if (members.some(isMe)) {
        return sentence(m.refused_item_taken_us({ item, names: namesOf(members, 'object') }));
      }
      return (members.length === 1 ? m.refused_item_taken_one : m.refused_item_taken)({ names: namesOf(members, 'subject'), item });
    }
    case 'item_removed':
      return sentence(m.refused_item_removed({ item: itemName(conflict.item) }));
    case 'item_price_changed':
      return sentence(m.refused_item_price({ item: itemName(conflict.item), after: formatCents(Math.abs(conflict.after)) }));
    case 'total_changed':
      return m.refused_total({ before: formatCents(conflict.before), after: formatCents(conflict.after) });
    case 'not_enough_left':
      if (conflict.left === 0) {
        return (dishesLeft ? m.refused_nothing_left_apart : m.refused_nothing_left)();
      }
      return (dishesLeft ? m.refused_left_apart : m.refused_left)({ left: formatCents(conflict.left), asked: formatCents(conflict.asked) });
    case 'already_answered':
      return shareText(conflict.member);
    case 'answered_since': {
      const [only, ...others] = conflict.members;
      return only === undefined || others.length > 0 ? m.refused_shares({ names: namesOf(conflict.members, 'object') }) : shareText(only);
    }
    case 'member_removed':
      return isMe(conflict.member) ? m.refused_removed_me() : m.refused_removed({ name: shortName(view, conflict.member) });
    case 'split_changed':
      return m.refused_split();
    case 'completed_since':
      return m.refused_completed();
    case 'deleted':
      return conflict.author === undefined
        ? m.refused_deleted()
        : isMe(conflict.author)
          ? m.refused_deleted_me()
          : m.refused_deleted_by({ name: shortName(view, conflict.author) });
    case 'both_changed':
      return {
        payers: m.refused_payers,
        label: m.refused_label,
        description: m.refused_description,
        common: m.refused_common,
        captures: m.refused_captures,
      }[conflict.field]();
    case 'unknown_base':
    case 'other':
      return m.refused_other();
  }
}
