import { z } from 'zod';

import { type Completion, completionOf } from './completion.ts';
import { coPayersOf, type Entry, type EntryV3, itemsOf } from './entry.ts';
import { memberNameSchema } from './group.ts';
import { groupIdSchema, type MemberId, memberIdSchema, type OperationId, operationIdSchema } from './ids.ts';
import { type Operation, operationEffect, operationTitleSchema } from './operation.ts';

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

/** An expense still waiting for this member to complete it: nobody wrote anything, so no author. Read and not sent yet. */
const reminderSchema = z.strictObject({ kind: z.literal('reminder'), ...noticeFields });

/** One operation a notification tells about: what happened to it, and its title in the revision. */
export const noticeSchema = z.discriminatedUnion('kind', [authoredNoticeSchema, reminderSchema]);
export type Notice = z.infer<typeof noticeSchema>;

// Everyone an entry names; in an expense to complete, its participants and payers, whose shares are not known yet.
function namedMembers(entry: Entry): MemberId[] {
  return [
    entry.payer,
    ...coPayersOf(entry).map((coPayer) => coPayer.member),
    ...(entry.version === 3 ? entry.participants : []),
    ...entry.lines.map((line) => line.member),
    ...itemsOf(entry).flatMap((item) => item.members),
  ];
}

type Pending = Completion & Pick<EntryV3, 'participants'>;

// The participants of an expense to complete and what it misses; nothing for any other version, a complete version 3 included.
function pendingOf(version: Operation | undefined): Pending | undefined {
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

// What happened to an operation from one version to another, for one member; nothing when it does not concern them.
function kindOf(member: MemberId, before: Operation | undefined, after: Operation): AuthoredNotice['kind'] | undefined {
  const affectedBefore = affectedMembers(before).includes(member);
  if ('deleted' in after) {
    return affectedBefore ? 'deleted' : undefined;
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
  if (!affectedBefore && !affectedMembers(after).includes(member)) {
    return undefined;
  }
  return lives(before) ? 'changed' : 'added';
}

// What one member is told about an operation the batch wrote: the revisions entered by others than them, from the version just before the first of
// them to the last of them.
function noticeFor(member: MemberId, versions: readonly [Operation | undefined, ...Operation[]]): AuthoredNotice | undefined {
  const byOthers = (version: Operation | undefined, index: number) => index > 0 && version?.author !== undefined && version.author !== member;
  const first = versions.findIndex(byOthers);
  const after = versions[versions.findLastIndex(byOthers)];
  if (first === -1 || after?.author === undefined) {
    return undefined;
  }
  const kind = kindOf(member, versions[first - 1], after);
  // Their own later revision in the batch may have given what the others left them to complete.
  const settled = kind === 'to_complete' && pendingOf(versions.at(-1))?.waitingFor.includes(member) !== true;
  return kind === undefined || settled ? undefined : { kind, operationId: after.id, title: after.title, author: after.author };
}

/**
 * Notices of each member about the revisions written by one batch, one per operation, in the order first written: a member is told about an
 * operation when it affects them (a payer, a non-zero share, or a part to complete) before or after the revisions others entered in the batch, which
 * `kindOf` details. `previous` holds the version of each operation just before `written`. A revision without an author, which only an import writes, tells no one, so
 * that importing a group again does not notify every member of its whole history.
 */
export function noticesByMember(previous: ReadonlyMap<OperationId, Operation>, written: readonly Operation[]): Map<MemberId, AuthoredNotice[]> {
  const revisions = Map.groupBy(written, (operation) => operation.id);
  const byMember = new Map<MemberId, AuthoredNotice[]>();
  for (const [id, ofOperation] of revisions) {
    const versions = [previous.get(id), ...ofOperation] as const;
    // Added then deleted by the batch: whoever entered which revision, they came from one phone and nobody else saw any of them.
    if (!lives(versions[0]) && !lives(ofOperation.at(-1))) {
      continue;
    }
    for (const member of new Set(versions.flatMap((version) => (version !== undefined && 'entry' in version ? namedMembers(version.entry) : [])))) {
      const notice = noticeFor(member, versions);
      if (notice !== undefined) {
        byMember.set(member, [...(byMember.get(member) ?? []), notice]);
      }
    }
  }
  return byMember;
}

/** Most notices one push message carries, the server dropping more to fit its push size; `count` tells how many there were. */
export const MAX_PUSH_NOTICES = 5;

/**
 * What the service worker of a phone receives, encrypted for it alone: `test` when the person asked for a test notification, `operations` with the
 * first notices of a batch for the member the phone is subscribed as, each that has an author with their name at the time it was sent.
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
]);
export type PushMessage = z.infer<typeof pushMessageSchema>;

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

/** Body of the subscription of a phone to a group's notifications, as the member it says it is; sent again when that member changes. */
export const subscribeRequestSchema = z.strictObject({ member: memberIdSchema, subscription: pushSubscriptionSchema });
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
