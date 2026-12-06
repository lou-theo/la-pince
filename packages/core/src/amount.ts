import { z } from 'zod';

// Cap: 99 999 999,99 €, far above any use, and low enough that sums and weighted products of amounts stay exact integers.
export const MAX_CENTS = 9_999_999_999;

/** Amount in whole cents: the only unit of computation in the project, never a floating-point number. */
// Branded `SignedCents` too, so that an amount goes wherever a signed amount is expected, never the other way round.
export const centsSchema = z.int().nonnegative().max(MAX_CENTS).brand<'Cents' | 'SignedCents'>();
export type Cents = z.infer<typeof centsSchema>;

/** Whole cents that may be below zero: a discount, or a share that a discount brings under zero; uncapped, a computed share being a sum of amounts. */
export type SignedCents = number & z.core.$brand<'SignedCents'>;

// Accepted thousands separators: space, no-break space and narrow no-break space (the one Intl produces in French).
const SPACES = /[ \u00A0\u202F]/g;
// Integer part in groups of three (“1 234”) or as one block, then at most two decimals after a comma or a dot.
const ENTERED_AMOUNT = /^(\d{1,3}(?: \d{3})+|\d+)(?:[.,](\d{1,2}))?$/;
// Digits of MAX_CENTS in euros, checked before parsing so that a long string never becomes an inexact number.
const MAX_INTEGER_DIGITS = 8;
const INVALID_AMOUNT = 'invalid_amount';

/** Amount typed by a person (“12”, “12,5”, “1 234,56”) converted to cents; an invalid entry is rejected, never rounded. */
export const enteredAmountSchema = z
  .string({ error: INVALID_AMOUNT })
  .transform((entry, context) => {
    const parts = ENTERED_AMOUNT.exec(entry.trim().replace(SPACES, ' '));
    // Leading zeros do not count towards the cap: “000000001” is 1 €.
    const integer = parts?.[1]?.replace(SPACES, '').replace(/^0+(?=\d)/, '');
    if (integer === undefined || integer.length > MAX_INTEGER_DIGITS) {
      context.addIssue({ code: 'custom', message: INVALID_AMOUNT });
      return z.NEVER;
    }
    const decimals = (parts?.[2] ?? '').padEnd(2, '0');
    return Number.parseInt(integer, 10) * 100 + Number.parseInt(decimals, 10);
  })
  .pipe(centsSchema);
