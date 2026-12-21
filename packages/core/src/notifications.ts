import { z } from 'zod';

import { type Completion, completionOf } from './completion.ts';
import { type EntryV3, namedMembers } from './entry.ts';
import { memberNameSchema } from './group.ts';
import { groupIdSchema, type MemberId, memberIdSchema, type OperationId, operationIdSchema } from './ids.ts';
import { type Operation, operationEffect, operationTitleSchema } from './operation.ts';
import { MAX_NAMED_CREDITORS } from './refundReminder.ts';

const noticeFields = { operationId: operationIdSchema, title: operationTitleSchema };

/**
 * What a revision did to its operation, from the point of view of a member who sees the operation in the list, with who entered it. `to_complete`:
 * an expense misses something this member may give; `completed`: it misses nothing any more (docs/decisions/depense-a-completer.md).
 */
const authoredNoticeSchema = z.strictObject({
  kind: z.enum(['added', 'changed', 'deleted', 'to_complete', 'completed']),
  ...noticeFields,
  author: memberIdSchema,
});
export type AuthoredNotice = z.infer<typeof authoredNoticeSchema>;

/** An expense still waiting for this member to complete it: nobody wrote anything, so no author. */
const reminderSchema = z.strictObject({ kind: z.literal('reminder'), ...noticeFields });

/** One operation a notification tells about: what happened to it, and its title in the revision. */
export const noticeSchema = z.discriminatedUnion('kind', [authoredNoticeSchema, reminderSchema]);
export type Notice = z.infer<typeof noticeSchema>;

type Pending = Completion & Pick<EntryV3, 'participants'>;

/** The participants of an expense to complete and what it misses; nothing for any other version, a complete version 3 included. */
export function pendingOf(version: Operation | undefined): Pending | undefined {
  if (version === undefined || 'deleted' in version || version.entry.version !== 3) {
    return undefined;
  }
  const completion = completionOf(version.entry);
  return completion.complete ? undefined : { ...completion, participants: version.entry.participants };
}

// Members a version of an operation affects: its payers, co-payers included, and every member with a non-zero share (wider than “involved”), or
// with a part still to come in an expense to complete; none for a deletion.
function affectedMembers(version: Operation | undefined): MemberId[] {
  if (version === undefined || 'deleted' in version) {
    return [];
  }
  const effect = operationEffect(version);
  return effect === undefined
    ? namedMembers(version.entry)
    : [...effect.payments.map((payment) => payment.member), ...effect.shares.map((share) => share.member)];
}

const lives = (version: Operation | undefined) => version !== undefined && !('deleted' in version);

// Whether a member is asked to complete an expense: when it starts waiting for them, then nothing while the others answer, except to a participant
// added since, and to everyone once something is left though nobody is missing, which nobody would otherwise know they can settle.
function isAsked(member: MemberId, before: Pending | undefined, after: Pending): boolean {
  if (!after.waitingFor.includes(member)) {
    return false;
  }
  if (before === undefined || (before.missing.length > 0 && after.missing.length === 0)) {
    return true;
  }
  return after.participants.includes(member) && !before.participants.includes(member);
}

// What happened to an operation from one version to another, for one member it concerns; nothing when they need not know.
function kindOf(member: MemberId, before: Operation | undefined, after: Operation): AuthoredNotice['kind'] | undefined {
  const affectedBefore = affectedMembers(before).includes(member);
  if ('deleted' in after) {
    return 'deleted';
  }
  const wasPending = pendingOf(before);
  const pending = pendingOf(after);
  if (pending !== undefined) {
    if (isAsked(member, wasPending, pending)) {
      return 'to_complete';
    }
    return wasPending === undefined && affectedBefore ? 'changed' : undefined;
  }
  if (wasPending !== undefined) {
    // Named rather than affected: a participant whose discount takes all their share away was waited for too.
    return namedMembers(after.entry).includes(member) ? 'completed' : undefined;
  }
  return lives(before) ? 'changed' : 'added';
}

// What a member the operation does not concern is told, should they want the other expenses of the group too: that it came, changed or went.
function plainKindOf(before: Operation | undefined, after: Operation): AuthoredNotice['kind'] | undefined {
  if ('deleted' in after) {
    return lives(before) ? 'deleted' : undefined;
  }
  return lives(before) ? 'changed' : 'added';
}

// The setting a notice depends on. A restoration, told as an addition, counts as a change (docs/decisions/notifications.md).
function settingOf(kind: AuthoredNotice['kind'], concerned: boolean, before: Operation | undefined): NoticeSetting {
  if (kind === 'to_complete') {
    return 'toComplete';
  }
  if (kind === 'completed') {
    return 'completed';
  }
  const change = kind === 'added' && before === undefined ? 'added' : 'changed';
  return `${concerned ? 'concerning' : 'others'}_${change}`;
}

// What one member is told about an operation the batch wrote: the revisions entered by others than them, from the version just before the first of
// them to the last of them.
function noticeFor(member: MemberId, versions: readonly [Operation | undefined, ...Operation[]], asOther: boolean): SetNotice | undefined {
  const byOthers = (version: Operation | undefined, index: number) => index > 0 && version?.author !== undefined && version.author !== member;
  const first = versions.findIndex(byOthers);
  const after = versions[versions.findLastIndex(byOthers)];
  if (first === -1 || after?.author === undefined) {
    return undefined;
  }
  const before = versions[first - 1];
  const concerned = affectedMembers(before).includes(member) || affectedMembers(after).includes(member);
  if (!concerned && !asOther) {
    return undefined;
  }
  const kind = concerned ? kindOf(member, before, after) : plainKindOf(before, after);
  // Their own later revision in the batch may have given what the others left them to complete.
  const settled = kind === 'to_complete' && pendingOf(versions.at(-1))?.waitingFor.includes(member) !== true;
  return kind === undefined || settled
    ? undefined
    : { kind, operationId: after.id, title: after.title, author: after.author, setting: settingOf(kind, concerned, before) };
}

/**
 * Notices of each member about the revisions written by one batch, one per operation, in the order first written, each with the setting that lets it
 * through (`allows`). A member is told as concerned about an operation that affects them (a payer, a non-zero share, or a part to complete) before or
 * after the revisions others entered in the batch, which `kindOf` details; each of `members` it does not concern, as one of the others, that it was
 * added, changed or deleted (`members` left out, only those it concerns are told). `previous` holds the version of each operation just before
 * `written`. A revision without an author, which only an import writes, tells no one, so that importing a group again does not notify every member
 * of its whole history.
 */
export function noticesByMember(
  previous: ReadonlyMap<OperationId, Operation>,
  written: readonly Operation[],
  members: readonly MemberId[] = [],
): Map<MemberId, SetNotice[]> {
  const revisions = Map.groupBy(written, (operation) => operation.id);
  const byMember = new Map<MemberId, SetNotice[]>();
  const others = new Set(members);
  for (const [id, ofOperation] of revisions) {
    const versions = [previous.get(id), ...ofOperation] as const;
    // Added then deleted by the batch: whoever entered which revision, they came from one phone and nobody else saw any of them.
    if (!lives(versions[0]) && !lives(ofOperation.at(-1))) {
      continue;
    }
    const named = versions.flatMap((version) => (version !== undefined && 'entry' in version ? namedMembers(version.entry) : []));
    for (const member of new Set([...named, ...members])) {
      const notice = noticeFor(member, versions, others.has(member));
      if (notice !== undefined) {
        byMember.set(member, [...(byMember.get(member) ?? []), notice]);
      }
    }
  }
  return byMember;
}

const expenseNoticesSchema = z.enum(['none', 'added', 'added_and_changed']);

/**
 * What a phone wants to be told of a group, kept with its subscription. Expenses that concern the member (`concerning`) and the others of the group
 * (`others`): none, their additions, or their additions and changes (a change, a deletion or a restoration); expenses to complete: when one waits for
 * the member (`toComplete`), when one is complete (`completed`), and the reminders (`reminders`); refunds: when the member comes to owe more than the
 * group's threshold (`belowThreshold`), every week while they do (`weeklyBelowThreshold`), and the refund requests they receive (`refundRequests`).
 * A missing key takes its default (`DEFAULT_NOTIFICATION_PREFERENCES`), so that a setting added later starts at its default for the phones that never
 * saw it.
 */
export const notificationPreferencesSchema = z.strictObject({
  concerning: expenseNoticesSchema.optional(),
  others: expenseNoticesSchema.optional(),
  toComplete: z.boolean().optional(),
  completed: z.boolean().optional(),
  reminders: z.boolean().optional(),
  belowThreshold: z.boolean().optional(),
  weeklyBelowThreshold: z.boolean().optional(),
  refundRequests: z.boolean().optional(),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

/** What a phone without preferences receives: everything but the expenses of the others, what the group received before there were settings. */
export const DEFAULT_NOTIFICATION_PREFERENCES: { readonly [Key in keyof NotificationPreferences]-?: NonNullable<NotificationPreferences[Key]> } = {
  concerning: 'added_and_changed',
  others: 'none',
  toComplete: true,
  completed: true,
  reminders: true,
  belowThreshold: true,
  weeklyBelowThreshold: true,
  refundRequests: true,
};

/** The setting a notice depends on: the expenses concerning the member or the others, added or changed, or one of the other settings, each on or off. */
export type NoticeSetting =
  | `${'concerning' | 'others'}_${'added' | 'changed'}`
  | 'toComplete'
  | 'completed'
  | 'reminders'
  | 'belowThreshold'
  | 'weeklyBelowThreshold'
  | 'refundRequests';

/** A notice to a member, with the setting a phone must allow for it to be sent there. */
export type SetNotice = AuthoredNotice & { readonly setting: NoticeSetting };

/** Whether preferences let through a notice that depends on the setting; a missing preference takes its default. */
export function allows(preferences: NotificationPreferences, setting: NoticeSetting): boolean {
  const chosen = <K extends keyof NotificationPreferences>(key: K) => preferences[key] ?? DEFAULT_NOTIFICATION_PREFERENCES[key];
  switch (setting) {
    case 'concerning_added':
      return chosen('concerning') !== 'none';
    case 'concerning_changed':
      return chosen('concerning') === 'added_and_changed';
    case 'others_added':
      return chosen('others') !== 'none';
    case 'others_changed':
      return chosen('others') === 'added_and_changed';
    case 'toComplete':
    case 'completed':
    case 'reminders':
    case 'belowThreshold':
    case 'weeklyBelowThreshold':
    case 'refundRequests':
      return chosen(setting);
  }
}

/** Most notices one push message carries, the server dropping more to fit its push size; `count` tells how many there were. */
export const MAX_PUSH_NOTICES = 5;

/**
 * What the service worker of a phone receives, encrypted for it alone: `test` when the person asked for a test notification, `operations` with the
 * first notices of a batch for the member the phone is subscribed as, each that has an author with their name at the time it was sent. A reminder
 * carries a single notice, the first expense waiting for the member, `count` telling how many do. `refund_request` when a member asks the one the
 * phone is subscribed as to pay them back, with the creditor's name at the time it was sent and the amount of the suggested transfer, in cents.
 * `refund_reminder` when the member comes to owe more than the group's threshold (`crossed`) or still does a week after (`weekly`), with what they owe
 * in all, in cents, the names of their first creditors at the time it was sent, the largest first, and how many creditors they have.
 */
export const pushMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('test'), groupId: groupIdSchema }),
  z
    .strictObject({
      type: z.literal('operations'),
      groupId: groupIdSchema,
      count: z.int().positive(),
      notices: z
        .array(z.discriminatedUnion('kind', [authoredNoticeSchema.extend({ authorName: memberNameSchema }), reminderSchema]))
        .min(1)
        .max(MAX_PUSH_NOTICES),
    })
    .refine((message) => message.count >= message.notices.length, { message: 'count_below_notices', path: ['count'] }),
  z.strictObject({
    type: z.literal('refund_request'),
    groupId: groupIdSchema,
    creditor: memberIdSchema,
    creditorName: memberNameSchema,
    amount: z.int().positive(),
  }),
  z
    .strictObject({
      type: z.literal('refund_reminder'),
      groupId: groupIdSchema,
      kind: z.enum(['crossed', 'weekly']),
      amount: z.int().positive(),
      creditorNames: z.array(memberNameSchema).min(1).max(MAX_NAMED_CREDITORS),
      creditorCount: z.int().positive(),
    })
    // Every name up to the most, so that the others a phone counts are never fewer than two.
    .refine((message) => message.creditorNames.length === Math.min(message.creditorCount, MAX_NAMED_CREDITORS), {
      message: 'names_not_first_creditors',
      path: ['creditorNames'],
    }),
]);
export type PushMessage = z.infer<typeof pushMessageSchema>;

/** Whether a message only reminds: the next one of the group, which counts every expense again, then takes its place. */
export const isReminder = (message: PushMessage): boolean =>
  message.type === 'operations' && message.notices.every((notice) => notice.kind === 'reminder');

// Hosts of the push services of the browsers the app runs on (Chrome and the Android browsers on FCM, Firefox, Safari, Edge). The server sends
// to the endpoint a phone gives: any other address would let a holder of the link make the server send requests wherever they like.
const PUSH_SERVICE_HOSTS = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];

function isPushServiceEndpoint(endpoint: string): boolean {
  let url: URL;
  // Zod runs the refinement even on a string `z.url()` refused; `URL.canParse` is too recent for Safari 16, where the app also runs.
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && PUSH_SERVICE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it; other fields are dropped. */
export const pushSubscriptionSchema = z.object({
  endpoint: z.url().max(1000).refine(isPushServiceEndpoint, 'unknown_push_service'),
  keys: z.object({
    // The phone's public key (65 bytes) and its authentication secret (16 bytes), in base64url without padding.
    p256dh: z.base64url().length(87),
    auth: z.base64url().length(22),
  }),
});
export type PushSubscriptionJson = z.infer<typeof pushSubscriptionSchema>;

/**
 * Body of the subscription of a phone to a group's notifications, as the member it says it is, with what it wants to be told; sent again when that
 * member changes. Without preferences, the server keeps those it has, a phone from before the settings having none to give.
 */
export const subscribeRequestSchema = z.strictObject({
  member: memberIdSchema,
  subscription: pushSubscriptionSchema,
  preferences: notificationPreferencesSchema.optional(),
});
export type SubscribeRequest = z.infer<typeof subscribeRequestSchema>;

/** Answer to a subscription: the id of the group, which the push messages carry, so that the phone finds the group's link when one arrives. */
export const subscribeResponseSchema = z.strictObject({ groupId: groupIdSchema });
export type SubscribeResponse = z.infer<typeof subscribeResponseSchema>;

/** Body of the requests about one subscription of the group: stopping it, or sending it a test notification. */
export const endpointRequestSchema = z.strictObject({ endpoint: z.url().max(1000) });
export type EndpointRequest = z.infer<typeof endpointRequestSchema>;

/** The instance's public VAPID key, which the phone gives its push service when it subscribes. */
export const pushKeyResponseSchema = z.strictObject({ publicKey: z.base64url().length(87) });
export type PushKeyResponse = z.infer<typeof pushKeyResponseSchema>;
