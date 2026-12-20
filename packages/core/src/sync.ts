import { z } from 'zod';

import { type Conflict, conflictSchema } from './conflict.ts';
import { revisionIdSchema } from './ids.ts';
import { changeSchema, operationSchema, seqSchema } from './operation.ts';

/** Most revisions a phone sends in one request; a longer outbox is sent in several. */
export const MAX_BATCH_REVISIONS = 50;

/**
 * Most changes the server sends back in one page, and the page size when the phone asks for none. Never raised as is: a phone on an older app
 * asks for no size and refuses a page longer than its own maximum, so a larger page would have to be asked for by the phone.
 */
export const MAX_CHANGES = 500;

/**
 * Revisions sent by a phone in one request, in the order they were made: the server writes them in that order, the last one arrived winning. The
 * outbox sends its revisions in order, one request at a time, without merging one it has not seen acknowledged: an old revision arriving for the
 * first time after a newer one would win.
 */
export const operationBatchSchema = z.strictObject({ operations: z.array(operationSchema).min(1).max(MAX_BATCH_REVISIONS) });
export type OperationBatch = z.infer<typeof operationBatchSchema>;

/**
 * Position in the server's history of changes: the counter of the last change a phone has received, 0 before the first. The counter only grows, so
 * asking for what changed since a cursor never misses a change, whatever the phones' clocks. A restored database takes the counter back with it and
 * gives the numbers after the restored point again, to other revisions: the phone names the revision it received at its cursor, so that the server
 * tells such a cursor from a valid one (`unknown_cursor`).
 */
export const cursorSchema = z.int().nonnegative().brand('Cursor');
export type Cursor = z.infer<typeof cursorSchema>;

// Digits only: `Number` alone would accept “1e3”, “0x10” or an empty string; 15 digits stay an exact integer.
const queryIntegerSchema = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform(Number);

/**
 * Query of a read of the changes (`?since=&revision=&limit=`), as strings; other parameters are ignored. `revision` is the revision the phone
 * received at its cursor: given with every cursor past 0, and only then.
 */
export const changesQuerySchema = z
  .object({
    since: queryIntegerSchema.pipe(cursorSchema).default(cursorSchema.parse(0)),
    revision: revisionIdSchema.optional(),
    limit: queryIntegerSchema.pipe(z.int().min(1).max(MAX_CHANGES)).default(MAX_CHANGES),
  })
  .refine((query) => (query.since === 0) === (query.revision === undefined), { message: 'revision_with_cursor', path: ['revision'] });
export type ChangesQuery = z.infer<typeof changesQuerySchema>;

/**
 * Page of changes since a cursor: every revision written since then, by increasing `seq`, so that the last revision read of an operation is its
 * current one, and the cursor to ask from next (the `seq` of the last change, or the cursor asked when nothing changed, which `pageFollowsQuery`
 * checks). `hasMore` says another page is waiting: balances computed before a page with `hasMore: false` has been read leave out operations, and
 * are wrong.
 */
export const changesResponseSchema = z
  .strictObject({
    changes: z.array(changeSchema).max(MAX_CHANGES),
    cursor: cursorSchema,
    hasMore: z.boolean(),
  })
  .superRefine((page, context) => {
    // A seq is positive: 0 is below the first one.
    let previous = 0;
    for (const { seq } of page.changes) {
      if (seq <= previous) {
        context.addIssue({ code: 'custom', message: 'unordered_changes', path: ['changes'] });
        break;
      }
      previous = seq;
    }
    const last = page.changes.at(-1)?.seq;
    if (last === undefined ? page.hasMore : page.cursor !== last) {
      // An empty page with more to come, or a cursor behind or past the last change, would make the phone skip or loop over changes.
      context.addIssue({ code: 'custom', message: 'inconsistent_cursor', path: ['cursor'] });
    }
  });
export type ChangesResponse = z.infer<typeof changesResponseSchema>;

/**
 * Whether a page answers the query it was asked with: no longer than asked, only changes after the cursor asked, and the same cursor back when
 * nothing changed. A server that answered otherwise would make the phone read everything again, or skip the changes to come.
 */
export function pageFollowsQuery(query: ChangesQuery, page: ChangesResponse): boolean {
  const first = page.changes[0]?.seq;
  return page.changes.length <= query.limit && (first === undefined ? page.cursor === query.since : first > query.since);
}

/** Why the server refused one revision of a batch, but for an answer it could not add (`not_added`, with its `Conflict`); the other revisions of the batch are applied all the same. */
export const rejectionReasonSchema = z.enum([
  // The revision does not match `operationSchema`: unknown field, entry that does not add up, malformed title.
  'invalid_operation',
  // The payer, a co-payer, a line, a member of a separate amount or the author is not a member of the group (`unknownMembers`).
  'unknown_member',
  // The operation id belongs to another group.
  'operation_in_other_group',
  // The revision id was already received with another content, or in another group.
  'revision_conflict',
]);
export type RejectionReason = z.infer<typeof rejectionReasonSchema>;

/**
 * Outcome of one revision: `written` with the seq it got, `duplicate` when the same revision had already been received (a resend), or `rejected`
 * with its reason. The outbox drops the revision in all three cases, so that no revision blocks the ones behind it. The phone shows the server's
 * copy of each operation overlaid with the revisions still in its outbox: a rejected revision leaves the outbox and its operation falls back to the
 * server's copy. `not_added` answers only a revision that names the version it starts from (`basedOn`): an app that never sends one, which would refuse
 * the whole answer over a reason it does not know, never receives it. Its conflict is read leniently, one of a later server being `other`: the
 * revision leaves the outbox all the same. The cursor moves only by reading changes, never by the seq of a `written` answer, which may come after changes not read yet.
 */
export const revisionResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ revisionId: revisionIdSchema, status: z.literal('written'), seq: seqSchema }),
  z.strictObject({ revisionId: revisionIdSchema, status: z.literal('duplicate') }),
  z.discriminatedUnion('reason', [
    z.strictObject({ revisionId: revisionIdSchema, status: z.literal('rejected'), reason: rejectionReasonSchema }),
    z.strictObject({
      revisionId: revisionIdSchema,
      status: z.literal('rejected'),
      reason: z.literal('not_added'),
      conflict: conflictSchema.catch({ kind: 'other' } satisfies Conflict),
    }),
  ]),
]);
export type RevisionResult = z.infer<typeof revisionResultSchema>;

/** Answer to a batch: one result per revision sent, in the same order. */
export const operationBatchResponseSchema = z.strictObject({ results: z.array(revisionResultSchema).min(1).max(MAX_BATCH_REVISIONS) });
export type OperationBatchResponse = z.infer<typeof operationBatchResponseSchema>;

/**
 * Error of a whole request. `invalid_request`: a body or a query the server cannot read, a bug of the client; `group_not_found`: no group behind the
 * link; `unknown_cursor`: the group no longer has the revision named at the cursor (the database was restored to an earlier point), so the phone
 * drops its copy of the group and reads again from 0; `unauthorized`: missing or wrong admin token; `token_in_use`: the admin route was given the
 * link token of another group; `notifications_disabled`: the instance has no push keys or no queue; `subscription_not_found`: no subscription of
 * the group behind the endpoint; `too_many_subscriptions`: the group holds the most subscriptions the server keeps for it; `member_not_found`: the
 * group has no member with that id; `too_many_members`: the group already holds `MAX_GROUP_MEMBERS`;
 * `member_name_taken`: another member of the group has the same name (`memberNameKey`); `photos_disabled`: the instance keeps no photos;
 * `photo_not_found`: no photo stored under that version; `photo_changed`: the photo an undo names was changed in between by someone else;
 * `photos_unavailable`: the store of the photos refused to write (daily quota spent, or an outage), to try again later; the emoji of the group,
 * whose images live in the same store, answer these three too, as the picture of the link's preview, whose `preview_not_found` says that no picture
 * is stored under that version. `emoji_not_found`: the group has no emoji with that id, or it is deleted (a
 * deletion sent again is a replay), or no image is stored under that version; `emoji_name_taken`: another emoji of the group alive has the same
 * name (`memberNameKey`); `too_many_emoji`: the group already holds `MAX_GROUP_EMOJI` alive; `replacement_unavailable`: the emoji of the group
 * chosen as a replacement is the one deleted, unknown or deleted. `settles_with_refused`: the member named in `settlesWith` is unknown or a guest,
 * or another member already settles with the one edited (`settlesWithRefusal`). Captures of a receipt, kept in the store of the photos, answer
 * `photos_disabled` and `photos_unavailable` too, and `capture_not_found` when no capture of that operation is stored under that version. Tags of
 * the group: `tag_type_not_found` and `tag_not_found`, no type or tag alive with that id; `tag_type_name_taken`, another type alive of the group has
 * the same name, `tag_name_taken`, another tag alive of the same type (`memberNameKey`, an archived tag keeping its name); `tag_type_unavailable`,
 * the type of a new tag is unknown or deleted; `too_many_tag_types` and `too_many_tags`, the group already holds `MAX_TAG_TYPES` or `MAX_TAGS`.
 * `operation_not_waiting`: the expense to remind about is complete, deleted or unknown, or nobody misses in it any more, so the phone reads the group
 * again; `notifications_unavailable`: the queue refused the reminder, which did not reach everyone, to ask again later.
 * `busy`: others kept writing the same expense while the server added the answers of the batch, which may be written in part: to send again as it is.
 */
export const apiErrorSchema = z.strictObject({
  error: z.enum([
    'invalid_request',
    'group_not_found',
    'unknown_cursor',
    'unauthorized',
    'busy',
    'token_in_use',
    'notifications_disabled',
    'subscription_not_found',
    'too_many_subscriptions',
    'member_not_found',
    'too_many_members',
    'member_name_taken',
    'photos_disabled',
    'photo_not_found',
    'photo_changed',
    'photos_unavailable',
    'preview_not_found',
    'emoji_not_found',
    'emoji_name_taken',
    'too_many_emoji',
    'replacement_unavailable',
    'settles_with_refused',
    'capture_not_found',
    'tag_type_not_found',
    'tag_not_found',
    'tag_type_name_taken',
    'tag_name_taken',
    'tag_type_unavailable',
    'too_many_tag_types',
    'too_many_tags',
    'operation_not_waiting',
    'notifications_unavailable',
    'refund_not_owed',
  ]),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
