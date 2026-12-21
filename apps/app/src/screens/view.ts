import type {
  Change,
  Emoji,
  GroupEmoji,
  GroupEmojiId,
  GroupEmojiUpdate,
  Member,
  MemberId,
  MemberUpdate,
  NewGroupEmoji,
  NewMember,
  NewTag,
  NewTagType,
  Operation,
  OperationId,
  PhotoUndo,
  RefundRequestedResponse,
  RefundRequestsResponse,
  RemindedResponse,
  RemindersResponse,
  Share,
  SuggestedTransfer,
  Tag,
  TagId,
  TagType,
  TagTypeId,
  TagTypeUpdate,
  TagUpdate,
} from '@la-pince/core';

import { m } from '../i18n/paraglide/messages.js';
import type { CaptureAddress } from '../model/capturesOnPhone.ts';
import { type BalanceLine, type OperationView, paidSide, type ShownOperation, type WaitingView } from '../model/group.ts';
import { formatCents } from '../model/money.ts';
import type { CaptureState } from '../sync/captureLoader.ts';
import type { ApiResult, EmojiError, GroupEditError, PhotoError, RefundRequestError, ReminderError, TagError } from '../sync/client.ts';
import type { GroupStore } from '../sync/groupStore.ts';

export type EditResult = { readonly ok: true } | { readonly ok: false; readonly error: GroupEditError };

export type EmojiResult = { readonly ok: true } | { readonly ok: false; readonly error: EmojiError };

export type TagResult = { readonly ok: true } | { readonly ok: false; readonly error: TagError };

/** A change of photo made, with the undo the server gave for it, absent when there is nothing to put back; or why it failed. */
export type PhotoResult = { readonly ok: true; readonly undo?: PhotoUndo } | { readonly ok: false; readonly error: PhotoError };

/** Edits of the group, sent at once to the server, whose answer the screens show: they need the network (docs/decisions/edition-du-groupe.md, point h). */
export interface GroupEdit {
  /** Whether the server can be reached: no read failed for want of network, and the browser does not say it is offline. */
  readonly online: boolean;
  readonly renameGroup: (title: string) => Promise<EditResult>;
  /** Sets the icon of the group, `null` removing it, the mascot showing again. */
  readonly setIcon: (icon: Emoji | null) => Promise<EditResult>;
  /** Sets the threshold of the relaunch of the refunds, in cents. */
  readonly setRefundThreshold: (cents: number) => Promise<EditResult>;
  /** Adds a member whose id was drawn when the sheet to add one opened, sent again with each try. */
  readonly addMember: (member: NewMember) => Promise<EditResult>;
  /** Changes fields of a member: their name, their payment methods (the whole list), who they settle with. */
  readonly updateMember: (id: MemberId, update: MemberUpdate) => Promise<EditResult>;
  /** Whether the instance keeps photos: without it, nothing offers to change one (docs/decisions/edition-du-groupe.md, point i). */
  readonly photos: boolean;
  /** Sets a member's photo, a JPEG reduced on the phone. */
  readonly setPhoto: (id: MemberId, photo: Blob) => Promise<PhotoResult>;
  readonly removePhoto: (id: MemberId) => Promise<PhotoResult>;
  /** Undoes a change of photo by the undo its answer gave. */
  readonly undoPhoto: (id: MemberId, undo: PhotoUndo) => Promise<PhotoResult>;
  /** Imports an emoji of the group whose id was drawn when the screen to import opened, sent again with each try, its image a PNG reduced on the phone. */
  readonly createEmoji: (emoji: NewGroupEmoji, image: Blob) => Promise<EmojiResult>;
  /** Replaces the image of an emoji of the group by a PNG reduced on the phone; the expenses keep the emoji. */
  readonly replaceEmojiImage: (id: GroupEmojiId, image: Blob) => Promise<EmojiResult>;
  /** Renames an emoji of the group or changes its keywords. */
  readonly updateEmoji: (id: GroupEmojiId, update: GroupEmojiUpdate) => Promise<EmojiResult>;
  /** Deletes an emoji of the group, `replacement` shown where it was used, `null` for the default emoji (and the mascot for the icon). */
  readonly deleteEmoji: (id: GroupEmojiId, replacement: Emoji | null) => Promise<EmojiResult>;
  /** Creates a type of tag whose id was drawn when the screen to create it opened, sent again with each try. */
  readonly createTagType: (type: NewTagType) => Promise<TagResult>;
  /** Renames a type of tag or changes its hue. */
  readonly updateTagType: (id: TagTypeId, update: TagTypeUpdate) => Promise<TagResult>;
  /** Deletes a type of tag and every tag of it; the expenses keep naming them, shown nowhere (`OperationView.tags`). */
  readonly deleteTagType: (id: TagTypeId) => Promise<TagResult>;
  /** Creates a tag in a type, its id drawn when the screen to create it opened, sent again with each try. */
  readonly createTag: (tag: NewTag) => Promise<TagResult>;
  /** Renames a tag, replaces its keywords (the whole list), archives it or brings it back. */
  readonly updateTag: (id: TagId, update: TagUpdate) => Promise<TagResult>;
  /** Deletes a tag; the expenses keep naming it, shown nowhere. */
  readonly deleteTag: (id: TagId) => Promise<TagResult>;
}

/** Reminders of those who miss something in an expense to complete, asked by `me`: they need the network, and never wait in the outbox. */
export interface GroupReminders {
  readonly read: (operation: OperationId, me: MemberId) => Promise<ApiResult<RemindersResponse, ReminderError>>;
  readonly send: (operation: OperationId, me: MemberId) => Promise<ApiResult<RemindedResponse, ReminderError>>;
}

/** Requests of `me` to the members who owe them to pay them back: they need the network, and never wait in the outbox. */
export interface GroupRefundRequests {
  readonly read: (me: MemberId) => Promise<ApiResult<RefundRequestsResponse, RefundRequestError>>;
  readonly send: (me: MemberId, debtor: MemberId) => Promise<ApiResult<RefundRequestedResponse, RefundRequestError>>;
}

/** What the group's screens read: its operations alive and balances, the server's copy overlaid with the outbox, seen as “who I am”. */
export interface GroupView {
  /** The operations that count in the balances; those alive that do not yet are in `waiting`. */
  readonly operations: readonly OperationView[];
  readonly waiting: readonly WaitingView[];
  /** Both together, in the order of the list: what a screen that shows, names or counts operations reads, never one that adds up money. */
  readonly alive: readonly ShownOperation[];
  readonly balances: readonly BalanceLine[];
  readonly transfers: readonly SuggestedTransfer[];
  readonly me: MemberId;
  readonly nameOf: (id: MemberId) => string;
  /** Members in the order they were added, which orders the lines of a split. */
  readonly members: readonly Member[];
  /** Address of a member's photo, or `undefined` for one without, or on an instance that keeps none. */
  readonly photoOf: (member: Member) => string | undefined;
  /** Emoji of the group, alive and deleted, in the order the server gives them. */
  readonly groupEmoji: readonly GroupEmoji[];
  /** Address of the image of an emoji of the group, `undefined` for one deleted. */
  readonly emojiImageOf: (emoji: GroupEmoji) => string | undefined;
  /** Types of tag of the group alive, in the order they were created, « Catégorie » first until deleted; empty on a copy saved before the tags. */
  readonly tagTypes: readonly TagType[];
  /** Tags of the group alive, archived ones included, in the order of their ids: each screen orders them itself. */
  readonly tags: readonly Tag[];
  /** Queues a revision of an operation on the phone, shown at once, sent as soon as the server answers, with the captures of a receipt it brings. */
  readonly enqueue: GroupStore['enqueue'];
  /** Operations whose revision waits in the outbox, those that do not count yet included. */
  readonly pendingCount: number;
  /** Every version the server sent of each operation, deleted ones included, by increasing seq. */
  readonly history: ReadonlyMap<OperationId, readonly Change[]>;
  /** Whether `history` holds every version yet: until the phone has read them, it holds the current version of each operation alone. */
  readonly historyComplete: boolean;
  /** Versions entered on this phone and not yet sent, in the order they were entered; the history shows them after the server's. */
  readonly outbox: readonly Operation[];
  /** When the last complete read of the group ended, in milliseconds since the epoch. */
  readonly readAt: number;
  /** Title of the group, in the bar of the screens that take the whole screen. */
  readonly title: string;
  /** Icon of the group as stored, `undefined` for none; shown resolved (`iconOf`). */
  readonly icon: Emoji | undefined;
  /** Threshold of the relaunch of the refunds, in cents: who owes more than it is invited to pay back (`thresholdOf`). */
  readonly refundThreshold: number;
  readonly edit: GroupEdit;
  readonly reminders: GroupReminders;
  readonly refundRequests: GroupRefundRequests;
  /** The image and the reading of a capture kept with an expense, from this phone or the server; `disabled` on an instance that keeps none. */
  readonly loadCapture: (capture: CaptureAddress) => Promise<CaptureState>;
}

/** Items in the order their members were added to the group, a member missing from the group's list last. */
export function inGroupOrder<T>(view: GroupView, items: readonly T[], memberIdOf: (item: T) => MemberId): T[] {
  const position = (member: MemberId) => {
    const index = view.members.findIndex((candidate) => candidate.id === member);
    return index === -1 ? view.members.length : index;
  };
  return items.toSorted((a, b) => position(memberIdOf(a)) - position(memberIdOf(b)));
}

/** Shares of an operation in the order members were added, a member missing from the group's list last. */
export function sharesInOrder(view: GroupView, operation: OperationView): Share[] {
  return inGroupOrder(view, operation.effect.shares, (share) => share.member);
}

/** Names as a sentence lists them: « Alice », « Alice et Bob », « Alice, Bob et moi ». */
export function joinNames(names: readonly string[]): string {
  const [last, ...others] = names.toReversed();
  return last === undefined || others.length === 0 ? (last ?? '') : m.names_and({ names: others.toReversed().join(', '), last });
}

/** Who paid an operation, co-payers included, in the order members were added and who I am last; never empty, an operation having a payer at least. */
export function payersInOrder(view: GroupView, operation: ShownOperation): MemberId[] {
  return meLast(
    view,
    inGroupOrder(view, paidSide(operation).payments, (payment) => payment.member).map((payment) => payment.member),
  );
}

/** Who reimbursed whom, as the detail of a reimbursement says it. */
export function whoReimbursed(view: GroupView, operation: OperationView): string {
  const [payer = view.me] = payersInOrder(view, operation);
  // A reimbursement's lines are the members who received it, a single one from Tricount.
  const members = meLast(
    view,
    sharesInOrder(view, operation).map((share) => share.member),
  );
  const to = joinNames(members.map((member) => shortName(view, member, 'object')));
  if (payer === view.me) {
    return m.operation_you_reimbursed({ to });
  }
  return members.length === 1 && members[0] === view.me
    ? m.operation_reimbursed_you({ from: view.nameOf(payer) })
    : m.operation_reimbursed({ from: view.nameOf(payer), to });
}

/** A member of the group, or one an operation names who is missing from its list, under their identifier as the balances keep them. */
export function memberOf(view: GroupView, id: MemberId): Member {
  return view.members.find((member) => member.id === id) ?? { id, name: id };
}

/** A member of the group's list, as opposed to one an operation names who left it: the forms only offer the former. */
export function isMember(view: GroupView, id: MemberId): boolean {
  return view.members.some((member) => member.id === id);
}

/** “Moi” for who I am, at the start of a line, or “moi” after “à”; a member's name otherwise. */
export function shortName(view: GroupView, id: MemberId, place: 'subject' | 'object' = 'subject'): string {
  if (id === view.me) {
    return place === 'subject' ? m.form_you() : m.you();
  }
  return memberOf(view, id).name;
}

/** Items of members with who I am first, then the order members were added: the split's lines and members, as in the form. */
export function meFirst<T>(view: GroupView, items: readonly T[], memberIdOf: (item: T) => MemberId): T[] {
  return [
    ...items.filter((item) => memberIdOf(item) === view.me),
    ...inGroupOrder(
      view,
      items.filter((item) => memberIdOf(item) !== view.me),
      memberIdOf,
    ),
  ];
}

/** The same members with who I am last: a list of people names me after the others (« Joséphine et moi »). */
export function meLast(view: GroupView, members: readonly MemberId[]): MemberId[] {
  return [...members.filter((id) => id !== view.me), ...members.filter((id) => id === view.me)];
}

/** Who paid, as a form says it: one alone as `shortName` does, several by their names and « moi » last (« Joséphine et moi »). */
export function payerNames(view: GroupView, members: readonly MemberId[], place: 'subject' | 'object' = 'subject'): string {
  const ordered = meLast(view, members);
  const [alone] = ordered;
  return ordered.length === 1 && alone !== undefined ? shortName(view, alone, place) : joinNames(ordered.map((id) => shortName(view, id, 'object')));
}

/**
 * A sentence about the money given back on an expense, in `count` times: French puts an amount under 2,00 € in the singular, and several times are
 * said as such when `oneTimes` and `manyTimes` are given.
 */
export function refundedText(
  total: number,
  count: number,
  words: Readonly<Record<'one' | 'many', (inputs: { amount: string }) => string>> &
    Partial<Readonly<Record<'oneTimes' | 'manyTimes', (inputs: { amount: string; count: string }) => string>>>,
): string {
  const amount = formatCents(total);
  const times = total < 200 ? words.oneTimes : words.manyTimes;
  return count > 1 && times !== undefined ? times({ amount, count: String(count) }) : (total < 200 ? words.one : words.many)({ amount });
}
