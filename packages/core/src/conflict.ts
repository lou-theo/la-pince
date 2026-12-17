import { z } from 'zod';

import { centsSchema } from './amount.ts';
import { entryItemV3Schema } from './entry.ts';
import { memberIdSchema } from './ids.ts';

/** A separate amount as a conflict names it: copied, since the current version may no longer hold it. */
const conflictItemSchema = entryItemV3Schema.pick({ id: true, label: true, amount: true });

/**
 * Why an answer to an expense to complete could not be added to those received since the version it starts from, with what the app needs to say it
 * (docs/decisions/depense-a-completer.md, points 11, 12 and 25 to 33). A single one is given, the first in the order of `mergeRevision`.
 */
export const conflictSchema = z.discriminatedUnion('kind', [
  // The version the answer starts from is not known; never given by `mergeRevision`, which receives it.
  z.strictObject({ kind: z.literal('unknown_base') }),
  // The expense was deleted, by `author` when known.
  z.strictObject({ kind: z.literal('deleted'), author: memberIdSchema.optional() }),
  z.strictObject({ kind: z.literal('total_changed'), before: centsSchema, after: centsSchema }),
  z.strictObject({ kind: z.literal('item_removed'), item: conflictItemSchema }),
  // `after`: the current amount, below zero for a discount.
  z.strictObject({ kind: z.literal('item_price_changed'), item: conflictItemSchema, after: entryItemV3Schema.shape.amount }),
  // Others took the separate amount, joined it or left it; `members`: who has it now, nobody once it was left.
  z.strictObject({ kind: z.literal('item_taken'), item: conflictItemSchema, members: z.array(memberIdSchema) }),
  // The answer gives something to a participant taken out since.
  z.strictObject({ kind: z.literal('member_removed'), member: memberIdSchema }),
  // Another answer already gave `member` something else.
  z.strictObject({ kind: z.literal('already_answered'), member: memberIdSchema }),
  // `left`: what no amount covers in the current version; `asked`: what the answer adds to the amounts, less
  // what it takes off them.
  z.strictObject({ kind: z.literal('not_enough_left'), left: centsSchema, asked: centsSchema }),
  // The answer changes the total or a price `members` relied on when they answered, or takes out `members`, who were given something.
  z.strictObject({ kind: z.literal('answered_since'), members: z.array(memberIdSchema).min(1) }),
  // `item`: the separate amount whose text changed on both sides, or whose text or mark changed while the answer takes it out.
  z.strictObject({
    kind: z.literal('both_changed'),
    field: z.enum(['payers', 'label', 'description', 'common', 'captures']),
    item: conflictItemSchema.optional(),
  }),
  // One of the versions shares by weights, or holds separate amounts without identifiers: nothing tells what each side changed.
  z.strictObject({ kind: z.literal('split_changed') }),
  // The expense is complete and counts; the answer would take it out of the balances.
  z.strictObject({ kind: z.literal('completed_since') }),
  // The result breaks another rule of the operations (too many separate amounts, discounts that reach the total).
  z.strictObject({ kind: z.literal('other') }),
]);
export type Conflict = z.infer<typeof conflictSchema>;
