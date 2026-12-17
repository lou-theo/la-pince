import { z } from 'zod';

import { fullEntry } from './completion.ts';
import { computeEffect, type Effect } from './effect.ts';
import { emojiSchema, readEmojiSchema } from './emoji.ts';
import { type Entry, entrySchema, namedMembers } from './entry.ts';
import { type MemberId, memberIdSchema, operationIdSchema, revisionIdSchema } from './ids.ts';
import { capturesSchema } from './storedCapture.ts';
import { revisionTagsSchema } from './tags.ts';
import { textSchema } from './text.ts';

// Far above the longest title of the group's history (41 characters); bounds what a sent operation makes the server store.
const MAX_TITLE_LENGTH = 100;

/** Title of an operation, shared with the Tricount conversion so that an import never sends a title the server rejects. */
export const operationTitleSchema = textSchema(MAX_TITLE_LENGTH);

const revisionFields = {
  id: operationIdSchema,
  revisionId: revisionIdSchema,
  title: operationTitleSchema,
  /** Calendar day, `YYYY-MM-DD`, as the person entered it; never a time, which would move the day with the time zone. */
  date: z.iso.date(),
  /** The member who entered this revision (“who I am” on the phone that sent it), when known. */
  author: memberIdSchema.optional(),
  /**
   * Instant the phone recorded this revision, UTC (`new Date().toISOString()`), set by the phone since a change made offline reaches the server
   * later; absent from the revisions written before it existed. The import sets the time the operation was entered in Tricount, when the export
   * gives it. Only shown, never computed with: a wrong clock gives a wrong time in the history, never a wrong amount.
   */
  recordedAt: z.iso.datetime().optional(),
};

// The emoji sits next to the title, out of the entry: a phone on an older app leaves out a field it does not know only at the root of a revision,
// the entry staying strict. Never on a deletion.
const entryFields = {
  ...revisionFields,
  emoji: emojiSchema.optional(),
  /**
   * Revision that a restoration copies, set by the phone on the new revision it writes, so that the history tells a restoration from a change
   * made by hand that comes back to an earlier state. Never on a deletion, which a restoration never writes. The server does not check that it
   * names a revision of the same operation: a wrong one changes no amount.
   */
  restoredFrom: revisionIdSchema.optional(),
  /**
   * Captures of the receipt the expense was entered from, kept with the revision: a change or a restoration copies them, and a deletion has
   * none, so that restoring the expense brings them back. On an expense only. The server does not check that their bytes are stored: they are
   * sent before the revision, and a missing one changes no amount.
   */
  captures: capturesSchema.optional(),
  /** Tags of the expense, one per type (`revisionTagsSchema`); on an expense only, never on a deletion. */
  tags: revisionTagsSchema.optional(),
  /**
   * The expense an income gives money back on, absent for an income of its own; on an income only, never itself. It never changes an amount, but
   * the app counts the income as deleted while that expense is (docs/decisions/revenus.md). The server does not check that it names an expense:
   * the expense may still wait in the outbox of another phone, and one the phone does not know leaves the income counted.
   */
  refundOf: operationIdSchema.optional(),
  entry: entrySchema,
};
const entryRevisionSchema = z
  .strictObject({
    ...entryFields,
    /**
     * The version an answer to an expense to complete starts from, for the server to add what it changed to the current one instead of replacing it
     * (docs/decisions/depense-a-completer.md, points 34 to 41). `as` tells which content the phone held under that identifier: the one a phone `sent`,
     * or the one the server has `written`, which may hold the answers of others too. On an expense only, never with a restoration, which replaces
     * the operation as a deletion does. The server takes it out of what it writes.
     */
    basedOn: z.strictObject({ revision: revisionIdSchema, as: z.enum(['sent', 'written']) }).optional(),
  })
  .refine((revision) => revision.captures === undefined || revision.entry.kind === 'expense', {
    message: 'captures_not_on_expense',
    path: ['captures'],
  })
  .refine((revision) => revision.tags === undefined || revision.entry.kind === 'expense', { message: 'tags_not_on_expense', path: ['tags'] })
  .refine((revision) => revision.refundOf === undefined || revision.entry.kind === 'income', {
    message: 'refund_not_on_income',
    path: ['refundOf'],
  })
  .refine((revision) => revision.refundOf !== revision.id, { message: 'refund_of_itself', path: ['refundOf'] })
  .refine((revision) => revision.basedOn === undefined || (revision.entry.kind === 'expense' && revision.restoredFrom === undefined), {
    message: 'answer_not_on_expense',
    path: ['basedOn'],
  });
const deletionSchema = z.strictObject({ ...revisionFields, deleted: z.literal(true) });

/**
 * One revision of an operation, as a phone sends it: an entry, or the mark of a deleted operation, kept so that the deletion reaches the other
 * phones like any change. Strict: a revision carrying both, or an unknown field, is rejected.
 */
export const operationSchema = z.union([entryRevisionSchema, deletionSchema]);
export type Operation = z.infer<typeof operationSchema>;

/** A revision that carries an entry, unlike a deletion. */
export type LiveRevision = Extract<Operation, { entry: Entry }>;

export const isLive = (revision: Operation): revision is LiveRevision => 'entry' in revision;

/** Given by the server to each revision it writes, from a counter that only grows: a new revision of the operation gets a larger one. */
export const seqSchema = z.int().positive();

// `createdSeq`, the seq of the operation's first revision, does not move when the operation changes: it orders operations as they were entered.
const changeFields = { seq: seqSchema, createdSeq: seqSchema };

// Read leniently, like the emoji: no computation reads them, and a malformed one must not make the phone refuse the whole page.
const readRecordedAtSchema = revisionFields.recordedAt.catch(undefined);
const readRestoredFromSchema = entryFields.restoredFrom.catch(undefined);
const readCapturesSchema = entryFields.captures.catch(undefined);
const readRevisionTagsSchema = entryFields.tags.catch(undefined);
const readRefundOfSchema = entryFields.refundOf.catch(undefined);

/**
 * One revision of an operation as the server sends it back, with the seq that wrote it and the seq of the operation's first revision; the read of
 * the changes sends every revision, an operation's last one being its current revision.
 * Tolerant of unknown fields, which it leaves out, unlike `operationSchema`: a field added later to a revision does not make a phone still on an
 * older app refuse the whole page of changes, nor wipe its local copy, read back through this schema.
 * So are the emoji (`readEmojiSchema`), the time it was recorded, the revision it restores, the captures, the tags and the expense an income gives
 * money back on: a malformed one is left out, as are captures and tags outside an expense and the expense named outside an income.
 * A revision with both an entry and the deletion mark is checked on the raw value, before the union drops one of the two as unknown.
 */
export const changeSchema = z
  .unknown()
  .refine((raw) => !(typeof raw === 'object' && raw !== null && 'entry' in raw && 'deleted' in raw), 'entry_and_deleted')
  .pipe(
    z.union([
      z
        .object({
          // Without `basedOn`, which the server takes out of what it writes.
          ...entryFields,
          emoji: readEmojiSchema,
          recordedAt: readRecordedAtSchema,
          restoredFrom: readRestoredFromSchema,
          captures: readCapturesSchema,
          tags: readRevisionTagsSchema,
          refundOf: readRefundOfSchema,
          ...changeFields,
        })
        // The copy of the shape leaves out the refinements: what its kind does not carry is dropped here, so that a change or a
        // restoration of it never copies it into a revision `operationSchema` refuses.
        .transform((change) => (change.captures === undefined || change.entry.kind === 'expense' ? change : { ...change, captures: undefined }))
        .transform((change) => (change.tags === undefined || change.entry.kind === 'expense' ? change : { ...change, tags: undefined }))
        .transform((change) =>
          change.refundOf === undefined || (change.entry.kind === 'income' && change.refundOf !== change.id)
            ? change
            : { ...change, refundOf: undefined },
        ),
      z.object({ ...deletionSchema.shape, recordedAt: readRecordedAtSchema, ...changeFields }),
    ]),
  )
  .refine((change) => change.createdSeq <= change.seq, { message: 'created_after_change', path: ['createdSeq'] });
export type Change = z.infer<typeof changeSchema>;

/** Effect of the operation on the accounts, computed from its entry as on every phone; none for a deleted operation, nor for an expense to complete. */
export function operationEffect(operation: Operation): Effect | undefined {
  return 'entry' in operation ? computeEffect(operation.id, operation.entry) : undefined;
}

/**
 * Members the operation names (payer, co-payers, participants, lines, members of the separate amounts, author) that are not members of the group, each once, in that order; the server rejects an operation
 * that names one, and the phone runs the same check before queuing it.
 */
export function unknownMembers(operation: Operation, members: ReadonlySet<MemberId>): MemberId[] {
  const named = [...('entry' in operation ? namedMembers(operation.entry) : []), ...(operation.author !== undefined ? [operation.author] : [])];
  return [...new Set(named)].filter((member) => !members.has(member));
}

/**
 * The revision the server writes for one it received and does not add to another: without the version it starts from, and in version 2 once the
 * expense misses nothing, so that a version 3 written is an expense to complete.
 */
export function writtenRevision(operation: Operation): Operation {
  if (!isLive(operation)) {
    return operation;
  }
  const written = { ...operation, entry: fullEntry(operation.entry) ?? operation.entry };
  delete written.basedOn;
  return written;
}
