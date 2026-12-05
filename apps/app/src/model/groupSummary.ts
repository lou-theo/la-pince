import type { Change, EmojiImageVersion, GroupEmojiId, GroupResponse, MemberId, Operation, OperationId, StandardEmoji } from '@la-pince/core';

import { balanceOf } from './balances.ts';
import { groupEmojiById, iconOf } from './emojiDisplay.ts';
import { liveOperations, overlay, sortedBalances } from './group.ts';

/**
 * Raised when a change of the core or of this computation makes a summary kept on the phone differ from what its copy now gives: a summary of another
 * version is computed again from the group's copy at the next start of the app.
 */
export const SUMMARY_VERSION = 1;

/** The icon of a group as shown, drawn without its copy: an emoji of Unicode, or the image of an emoji of the group, kept by the phone's cache. */
export type SummaryIcon = StandardEmoji | { readonly emoji: GroupEmojiId; readonly image: EmojiImageVersion };

/** My balance in a group, in cents: what the group owes me if positive, what I owe it if negative. */
export interface SummaryBalance {
  readonly member: MemberId;
  readonly cents: number;
}

/** What the list of this phone's groups shows of a group, kept so that it opens no copy. */
export interface GroupSummary {
  readonly title: string;
  /** Absent for a group without an icon, or whose emoji of the group has no image: the mascot shows in its place. */
  readonly icon?: SummaryIcon;
  /** Absent while this phone does not know who I am among the members. */
  readonly balance?: SummaryBalance;
}

/**
 * The summary of a group as its home would show it: its icon resolved, and my balance computed by the same core over the copy and what waits to be
 * sent.
 */
export function summaryOf(
  group: GroupResponse,
  changes: ReadonlyMap<OperationId, Change>,
  outbox: readonly Operation[],
  currentMember: MemberId | undefined,
): GroupSummary {
  const groupEmoji = group.emoji ?? [];
  const shown = iconOf(group.icon, groupEmoji);
  // An emoji of the group is shown only alive, and alive it has an image.
  const known = typeof shown === 'object' ? groupEmojiById(shown.group, groupEmoji) : undefined;
  const icon: SummaryIcon | undefined =
    typeof shown === 'string' ? shown : known?.image === undefined ? undefined : { emoji: known.id, image: known.image };
  const member = group.members.find((candidate) => candidate.id === currentMember);
  let balance: SummaryBalance | undefined;
  if (member !== undefined) {
    const { revisions, pending } = overlay(changes, outbox);
    balance = { member: member.id, cents: balanceOf(sortedBalances(group.members, liveOperations(revisions, pending)), member.id) };
  }
  return { title: group.title, ...(icon === undefined ? {} : { icon }), ...(balance === undefined ? {} : { balance }) };
}
