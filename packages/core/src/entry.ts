import { z } from 'zod';

import { centsSchema, MAX_CENTS } from './amount.ts';
import { itemIdSchema, type MemberId, memberIdSchema } from './ids.ts';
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
  /** Stable from its creation; absent on an income, and on an expense written before it was (docs/decisions/depense-a-completer.md). */
  id: itemIdSchema.optional(),
  /** What the amount paid for; absent when none was typed, never an empty text. */
  label: textSchema(MAX_ITEM_LABEL_LENGTH).optional(),
  /** What it holds beyond its label (the choices of a dish), shown under it; absent when none was typed, never an empty text. */
  description: textSchema(MAX_ITEM_DESCRIPTION_LENGTH).optional(),
  amount: itemAmountSchema,
  members: z.array(memberIdSchema).min(1).max(MAX_LINES),
  /**
   * Common costs (a delivery), which give none of their members something of their own unless the expense is made of them alone (`completionOf`);
   * absent otherwise, and never read by the shares.
   */
  common: z.literal(true).optional(),
});
export type EntryItem = z.infer<typeof entryItemSchema>;

/** Separate amount of a version 3 entry: always identified, and without members while nobody took it, a discount included. */
export const entryItemV3Schema = entryItemSchema.extend({ id: itemIdSchema, members: z.array(memberIdSchema).max(MAX_LINES) });
export type EntryItemV3 = z.infer<typeof entryItemV3Schema>;

/** A payer of a version 2 or 3 entry beside `payer`, with the amount they paid; `payer` pays what the co-payers leave of what was paid. */
export const coPayerSchema = z.strictObject({ member: memberIdSchema, amount: positiveCentsSchema });
export type CoPayer = z.infer<typeof coPayerSchema>;

/** What a version 2 or 3 entry says was paid: its total, the amount before discounts, less its discounts; above zero once the entry is valid. */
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

interface PaidEntry {
  readonly payer: string;
  readonly coPayers?: readonly CoPayer[] | undefined;
  readonly total: number;
  readonly lines: readonly { readonly member: string; readonly amount?: number }[];
  readonly items?: readonly EntryItem[] | undefined;
}

/**
 * Reports what the versions 2 and 3 both refuse: a member, payer or separate amount given twice, co-payers or discounts that leave nothing to the
 * payer, a common discount. Returns what the fixed amounts and the separate amounts above zero take of the total.
 */
function checkPaid(entry: PaidEntry, context: z.RefinementCtx): number {
  const issue = (message: string, ...path: (string | number)[]) => {
    context.addIssue({ code: 'custom', message, path });
  };
  if (new Set(entry.lines.map((line) => line.member)).size !== entry.lines.length) {
    issue('duplicate_member', 'lines');
  }
  const paid = paidOf(entry);
  // Discounts that leave nothing paid are an error of their own; a zero total without discounts is the total's.
  const discountsReachTotal = paid <= 0 && paid !== entry.total;
  const coPayers = entry.coPayers ?? [];
  if (new Set([entry.payer, ...coPayers.map((coPayer) => coPayer.member)]).size !== coPayers.length + 1) {
    issue('duplicate_payer', 'coPayers');
  }
  // `payer` pays what the co-payers leave of what was paid, more than nothing.
  if (!discountsReachTotal && coPayers.reduce((sum, coPayer) => sum + coPayer.amount, 0) >= paid) {
    issue('copayers_reach_total', 'coPayers');
  }
  const items = entry.items ?? [];
  for (const [index, item] of items.entries()) {
    if (new Set(item.members).size !== item.members.length) {
      issue('duplicate_item_member', 'items', index, 'members');
    }
    if (item.common === true && item.amount < 0) {
      issue('common_discount', 'items', index, 'common');
    }
  }
  const ids = items.flatMap((item) => (item.id === undefined ? [] : [item.id]));
  if (new Set(ids).size !== ids.length) {
    issue('duplicate_item', 'items');
  }
  // Something is still paid: a discount comes off what was paid, never more.
  if (discountsReachTotal) {
    issue('discounts_reach_total', 'items');
  }
  // The discounts take nothing out of the total that the lines share: they are taken off the shares of their members instead.
  return items.reduce((sum, item) => sum + Math.max(item.amount, 0), 0) + entry.lines.reduce((sum, line) => sum + (line.amount ?? 0), 0);
}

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
    const taken = checkPaid(entry, context);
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

/**
 * What a person entered for an expense whose split may still miss something, version 3 (docs/decisions/depense-a-completer.md): who paid and the total as
 * in version 2; the participants, all named so that one who has nothing yet is known; the amounts fixed for some of them; the separate amounts, some
 * still without members. What is missing is never an error here but told by `completionOf`, which alone says whether the expense counts: an entry of
 * this version that misses nothing is accepted and counts.
 */
export const entryV3Schema = z
  .strictObject({
    version: z.literal(3),
    kind: kindSchema.extract(['expense']),
    payer: memberIdSchema,
    // As in version 2: absent with a single payer.
    coPayers: z.array(coPayerSchema).min(1).max(MAX_LINES).optional(),
    total: positiveCentsSchema,
    // Who shares the expense, the payer only when they do.
    participants: z.array(memberIdSchema).min(1).max(MAX_LINES),
    // A participant without a line nor a separate amount is still to complete; no weight, which would leave nothing missing.
    lines: z.array(fixedLineSchema).max(MAX_LINES),
    items: z.array(entryItemV3Schema).min(1).max(MAX_ENTRY_ITEMS).optional(),
  })
  .superRefine((entry, context) => {
    const taken = checkPaid(entry, context);
    const participants = new Set(entry.participants);
    if (participants.size !== entry.participants.length) {
      context.addIssue({ code: 'custom', message: 'duplicate_participant', path: ['participants'] });
    }
    if (entry.lines.some((line) => !participants.has(line.member))) {
      context.addIssue({ code: 'custom', message: 'unknown_participant', path: ['lines'] });
    }
    for (const [index, item] of (entry.items ?? []).entries()) {
      if (item.members.some((member) => !participants.has(member))) {
        context.addIssue({ code: 'custom', message: 'unknown_participant', path: ['items', index, 'members'] });
      }
      if (item.common === true && item.members.length === 0) {
        context.addIssue({ code: 'custom', message: 'common_without_members', path: ['items', index, 'members'] });
      }
    }
    // The separate amounts nobody took yet count too: they are part of the total all the same.
    if (taken > entry.total) {
      context.addIssue({ code: 'custom', message: 'amounts_exceed_total', path: ['total'] });
    }
  })
  .brand('EntryV3');
export type EntryV3 = z.infer<typeof entryV3Schema>;

/** An entry of a version that always shares out its whole total, so that its effect can always be computed. */
export const fullEntrySchema = z.discriminatedUnion('version', [entryV1Schema, entryV2Schema]);
export type FullEntry = z.infer<typeof fullEntrySchema>;

/** An entry of any version, told apart by `version`; a reader that knows only one version narrows on it before reading the lines. */
export const entrySchema = z.discriminatedUnion('version', [entryV1Schema, entryV2Schema, entryV3Schema]);
export type Entry = z.infer<typeof entrySchema>;

/** The co-payers of an entry, none for a version 1, which has a single payer. */
export const coPayersOf = (entry: Entry): readonly CoPayer[] => (entry.version === 1 ? [] : (entry.coPayers ?? []));

/** The separate amounts of an entry, none for a version 1; without members, those of a version 3 nobody took yet. */
export const itemsOf = (entry: Entry): readonly EntryItem[] => (entry.version === 1 ? [] : (entry.items ?? []));

/** Everyone an entry names, some more than once; in an expense to complete, its participants and payers, whose shares are not known yet. */
export const namedMembers = (entry: Entry): MemberId[] => [
  entry.payer,
  ...coPayersOf(entry).map((coPayer) => coPayer.member),
  ...(entry.version === 3 ? entry.participants : []),
  ...entry.lines.map((line) => line.member),
  ...itemsOf(entry).flatMap((item) => item.members),
];
