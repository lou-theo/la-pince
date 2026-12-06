import type { Cents } from './amount.ts';
import type { ReceiptPlatform, ReceiptRow } from './receiptCapture.ts';

// What the captures of one order give once read together: the order, its lines without what two captures both showed, and for each capture what
// was read on it, for the viewer of the captures.

/** Where a line of the order was read: the capture, by its place among those given, and its row, by its place in that capture's reading. */
export interface ReceiptSource {
  readonly capture: number;
  readonly row: number;
}

/** A dish of the order: `quantity` separate amounts of the same label, which add up to the price of its row. */
export interface ReceiptDish {
  /** At most 100 characters, unique between different dishes by the option that tells them apart (« Burger (bacon) »). */
  readonly label: string;
  readonly quantity: number;
  /** One per line, each above 0. */
  readonly amounts: readonly Cents[];
  /** Every capture where it was read, the first one first: a dish read on a capture added later only is new. */
  readonly sources: readonly ReceiptSource[];
}

/** A fee or a discount of the order; a discount keeps a positive amount, taken off by the list it is in. */
export interface ReceiptCharge {
  readonly label: string;
  readonly amount: Cents;
  readonly sources: readonly ReceiptSource[];
}

/**
 * The lines to pay against the amount of the expense, before discounts: equal, above it by `cents` (`excess`), below it by `cents` (`missing`), or
 * no amount to check against.
 */
export type TotalCheck =
  | { readonly state: 'checked' }
  | { readonly state: 'excess'; readonly cents: Cents }
  | { readonly state: 'missing'; readonly cents: Cents }
  | { readonly state: 'unchecked' };

/**
 * Compares the sum of the lines to pay with the amount of the expense, before discounts: on reading the captures, the dishes and fees against the
 * total plus the discounts; made to be called again after each edit, with the lines to pay and the amount typed. Here, beside its type, and not with the reading of
 * the captures: the form calls it without loading the reader.
 */
export function totalCheck(sum: number, amount: Cents | undefined): TotalCheck {
  if (amount === undefined) {
    return { state: 'unchecked' };
  }
  if (sum === amount) {
    return { state: 'checked' };
  }
  return sum > amount ? { state: 'excess', cents: (sum - amount) as Cents } : { state: 'missing', cents: (amount - sum) as Cents };
}

export interface ReceiptOrder {
  /** `unknown` when no capture showed the marks of a platform. */
  readonly platform: ReceiptPlatform;
  /** The restaurant, or the name of the platform when no capture shows it (Uber Eats's receipt). */
  readonly title?: string;
  /** ISO day. */
  readonly date?: string;
  readonly orderNumber?: string;
  readonly dishes: readonly ReceiptDish[];
  readonly fees: readonly ReceiptCharge[];
  readonly discounts: readonly ReceiptCharge[];
  readonly subtotal?: Cents;
  /** As printed: after the discounts. */
  readonly total?: Cents;
  /** The amount of the expense, before the discounts: the total plus the discounts, which the receipt has already taken off. */
  readonly amount?: Cents;
  /** The dishes and fees against `amount`. */
  readonly check: TotalCheck;
}

/** The line of the order a row of a capture was read as. */
export interface ReceiptLineRef {
  readonly list: 'dishes' | 'fees' | 'discounts';
  readonly index: number;
}

/** A row read on a capture, and whether a capture before it in the order already showed its line (« Déjà lu », counted once). */
export type ReceiptReadingRow = ReceiptRow & { readonly alreadyRead: boolean; readonly line?: ReceiptLineRef };

/** What was read on one capture, in the order the captures were given. */
export interface ReceiptCaptureReading {
  readonly status: 'read' | 'unrecognized';
  readonly platform: ReceiptPlatform;
  readonly rows: readonly ReceiptReadingRow[];
  /** Nothing on it that the captures kept do not show, or nothing read: not kept with the expense. */
  readonly useless: boolean;
}

/** What names one of several orders whose captures were mixed. */
export interface ReceiptOrderName {
  readonly title?: string;
  readonly orderNumber?: string;
  readonly total?: Cents;
}

export type ReceiptReading =
  | { readonly kind: 'order'; readonly order: ReceiptOrder; readonly captures: readonly ReceiptCaptureReading[] }
  | { readonly kind: 'severalOrders'; readonly orders: readonly ReceiptOrderName[]; readonly captures: readonly ReceiptCaptureReading[] }
  | { readonly kind: 'nothing'; readonly captures: readonly ReceiptCaptureReading[] };
