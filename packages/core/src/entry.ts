import { z } from 'zod';

import { centsSchema, MAX_CENTS } from './amount.ts';
import { memberIdSchema } from './ids.ts';
import { textSchema } from './text.ts';

// Keeps `amount × weight` (at most MAX_CENTS × MAX_WEIGHT, about 1e13) an exact integer while sharing out what the fixed amounts leave.
export const MAX_WEIGHT = 1_000;
// Same cap as MAX_WEIGHT, in hundredths: MAX_CENTS × 100 000, about 1e15, stays below 2^53.
export const MAX_WEIGHT_HUNDREDTHS = 100 * MAX_WEIGHT;
// Far above a group's size; keeps the sum of fixed amounts and of weights exact.
const MAX_LINES = 100;
// Far above the separate amounts of a receipt; with MAX_CENTS each, their sum stays an exact integer.
export const MAX_ENTRY_ITEMS = 100;
// Same bound as an operation's title.
const MAX_ITEM_LABEL_LENGTH = 100;
// Room for the choices of a dish read on a receipt (« Oignons, Cordon bleu, Curry ×2 »), which run longer than its name.
export const MAX_ITEM_DESCRIPTION_LENGTH = 200;

const positiveCentsSchema = centsSchema.refine((amount) => amount > 0, 'zero_amount');

const fixedLineSchema = z.strictObject({ member: memberIdSchema, amount: positiveCentsSchema });
const weightedLineSchema = z.strictObject({ member: memberIdSchema, weight: z.int().positive().max(MAX_WEIGHT) });

/** Line of one member of the split: a fixed amount, or a weight in the sharing of what the fixed amounts leave of the total. */
export const entryLineSchema = z.union([fixedLineSchema, weightedLineSchema]);
export type EntryLine = z.infer<typeof entryLineSchema>;

/**
 * Line of the version 2: a fixed amount, or a weight in hundredths (150 is one share and a half). A key distinct from the version 1 `weight`, so that
 * code reading a version 1 line never takes hundredths for whole shares.
 */
export const entryLineV2Schema = z.union([
  fixedLineSchema,
  z.strictObject({ member: memberIdSchema, weightHundredths: z.int().positive().max(MAX_WEIGHT_HUNDREDTHS) }),
]);
export type EntryLineV2 = z.infer<typeof entryLineV2Schema>;

// Below zero, a discount; never zero, and capped on both sides as any amount.
const itemAmountSchema = z
  .int()
  .min(-MAX_CENTS)
  .max(MAX_CENTS)
  .refine((amount) => amount !== 0, 'zero_amount')
  .brand<'SignedCents'>();

/**
 * Separate amount of a version 2 entry, shared equally between its members. Above zero (a bottle, a delivery), taken out of the total before the
 * lines; below zero, a discount (a promo code), taken off the shares of its members and off what was paid, never shared by the lines.
 */
export const entryItemSchema = z.strictObject({
  /** What the amount paid for; absent when none was typed, never an empty text. */
  label: textSchema(MAX_ITEM_LABEL_LENGTH).optional(),
  /** What it holds beyond its label (the choices of a dish), shown under it; absent when none was typed, never an empty text. */
  description: textSchema(MAX_ITEM_DESCRIPTION_LENGTH).optional(),
  amount: itemAmountSchema,
  members: z.array(memberIdSchema).min(1).max(MAX_LINES),
});
export type EntryItem = z.infer<typeof entryItemSchema>;

/** A payer of a version 2 entry beside `payer`, with the amount they paid; `payer` pays what the co-payers leave of what was paid. */
export const coPayerSchema = z.strictObject({ member: memberIdSchema, amount: positiveCentsSchema });
export type CoPayer = z.infer<typeof coPayerSchema>;

/** What a version 2 entry says was paid: its total, the amount before discounts, less its discounts; above zero once the entry is valid. */
export const paidOf = (entry: { readonly total: number; readonly items?: readonly { readonly amount: number }[] | undefined }): number =>
  entry.total + (entry.items ?? []).reduce((sum, item) => sum + Math.min(item.amount, 0), 0);

/** `income`: money a member received for others (a refund, a deposit given back), `payer` naming who received it and each share what is due to its member. */
export const kindSchema = z.enum(['expense', 'reimbursement', 'income']);
export type Kind = z.infer<typeof kindSchema>;

/**
 * What a person entered for an operation, version 1: one payer and one line per member of the split. Equal split: same weight on every line;
 * exact amounts: fixed amounts only, the total being their sum; both can be mixed. Only an entry parsed by an entry schema can be computed.
 */
export const entryV1Schema = z
  .strictObject({
    version: z.literal(1),
    kind: kindSchema,
    payer: memberIdSchema,
    total: centsSchema.optional(),
    lines: z.array(entryLineSchema).min(1).max(MAX_LINES),
  })
  .superRefine((entry, context) => {
    const members = new Set(entry.lines.map((line) => line.member));
    if (members.size !== entry.lines.length) {
      context.addIssue({ code: 'custom', message: 'duplicate_member', path: ['lines'] });
    }
    const fixed = entry.lines.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
    const weighted = entry.lines.some((line) => 'weight' in line);
    if (entry.total === undefined) {
      if (weighted) {
        context.addIssue({ code: 'custom', message: 'total_required', path: ['total'] });
      } else if (fixed > MAX_CENTS) {
        context.addIssue({ code: 'custom', message: 'total_too_large', path: ['lines'] });
      }
    } else if (weighted ? entry.total <= fixed : entry.total !== fixed) {
      // With weights, something must be left for them to share; without, the total is only a check of the amounts (docs/decisions/saisie-par-montants.md).
      context.addIssue({ code: 'custom', message: weighted ? 'nothing_left_for_weights' : 'total_mismatch', path: ['total'] });
    }
  })
  .brand('EntryV1');
export type EntryV1 = z.infer<typeof entryV1Schema>;

/**
 * What a person entered for an expense or an income, version 2 (docs/decisions/saisie-version-2.md): who paid, `payer` paying what the co-payers leave of what
 * was paid (`paidOf`); the total, always given, the amount before discounts; separate amounts and discounts, each shared equally between its
 * members; then one line per member, a fixed amount or a weight in hundredths in the sharing of what the separate amounts leave. A reimbursement
 * stays in version 1.
 */
export const entryV2Schema = z
  .strictObject({
    version: z.literal(2),
    kind: kindSchema.exclude(['reimbursement']),
    payer: memberIdSchema,
    // Absent with a single payer, so that such an expense keeps the shape of the version 1; at least one when present.
    coPayers: z.array(coPayerSchema).min(1).max(MAX_LINES).optional(),
    total: positiveCentsSchema,
    // Empty when the separate amounts above zero cover the whole total.
    lines: z.array(entryLineV2Schema).max(MAX_LINES),
    // At least one when present: “none” has a single spelling.
    items: z.array(entryItemSchema).min(1).max(MAX_ENTRY_ITEMS).optional(),
  })
  .superRefine((entry, context) => {
    if (new Set(entry.lines.map((line) => line.member)).size !== entry.lines.length) {
      context.addIssue({ code: 'custom', message: 'duplicate_member', path: ['lines'] });
    }
    const paid = paidOf(entry);
    // Discounts that leave nothing paid are an error of their own; a zero total without discounts is the total's.
    const discountsReachTotal = paid <= 0 && paid !== entry.total;
    const coPayers = entry.coPayers ?? [];
    if (new Set([entry.payer, ...coPayers.map((coPayer) => coPayer.member)]).size !== coPayers.length + 1) {
      context.addIssue({ code: 'custom', message: 'duplicate_payer', path: ['coPayers'] });
    }
    // `payer` pays what the co-payers leave of what was paid, more than nothing.
    if (!discountsReachTotal && coPayers.reduce((sum, coPayer) => sum + coPayer.amount, 0) >= paid) {
      context.addIssue({ code: 'custom', message: 'copayers_reach_total', path: ['coPayers'] });
    }
    const items = entry.items ?? [];
    for (const [index, item] of items.entries()) {
      if (new Set(item.members).size !== item.members.length) {
        context.addIssue({ code: 'custom', message: 'duplicate_item_member', path: ['items', index, 'members'] });
      }
    }
    // Something is still paid: a discount comes off what was paid, never more.
    if (discountsReachTotal) {
      context.addIssue({ code: 'custom', message: 'discounts_reach_total', path: ['items'] });
    }
    // The discounts take nothing out of the total that the lines share: they are taken off the shares of their members instead.
    const taken =
      items.reduce((sum, item) => sum + Math.max(item.amount, 0), 0) +
      entry.lines.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
    const weighted = entry.lines.some((line) => 'weightHundredths' in line);
    if (taken > entry.total) {
      context.addIssue({ code: 'custom', message: 'amounts_exceed_total', path: ['total'] });
    } else if (weighted && taken === entry.total) {
      context.addIssue({ code: 'custom', message: 'nothing_left_for_weights', path: ['total'] });
    } else if (!weighted && taken !== entry.total) {
      // Unlike the version 1, the total is never inferred: what nobody's share covers is an error, not a smaller total.
      context.addIssue({ code: 'custom', message: 'unassigned_rest', path: ['total'] });
    }
  })
  .brand('EntryV2');
export type EntryV2 = z.infer<typeof entryV2Schema>;

/** An entry of any version, told apart by `version`; a reader that knows only one version narrows on it before reading the lines. */
export const entrySchema = z.discriminatedUnion('version', [entryV1Schema, entryV2Schema]);
export type Entry = z.infer<typeof entrySchema>;
