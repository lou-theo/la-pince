import type { Cents } from './amount.ts';
import {
  MAX_RECEIPT_TEXT_LENGTH,
  readReceiptCapture,
  type ReceiptCaptureRead,
  type ReceiptPlatform,
  type ReceiptRow,
  type ReceiptRowRole,
  splitLinePrice,
} from './receiptCapture.ts';
import type { ReceiptCaptureOcr } from './receiptOcr.ts';
import type {
  ReceiptCaptureReading,
  ReceiptCharge,
  ReceiptDish,
  ReceiptLineRef,
  ReceiptOrder,
  ReceiptOrderName,
  ReceiptReading,
  ReceiptReadingRow,
  ReceiptSource,
  TotalCheck,
} from './receiptReading.ts';
import { cutText, keyText } from './receiptText.ts';

type LineRole = Extract<ReceiptRowRole, 'dish' | 'fee' | 'discount' | 'subtotal' | 'total'>;
const LINE_ROLES: ReadonlySet<ReceiptRowRole> = new Set<LineRole>(['dish', 'fee', 'discount', 'subtotal', 'total']);
const LISTS = { dish: 'dishes', fee: 'fees', discount: 'discounts' } as const;
const isSum = (role: ReceiptRowRole) => role === 'total' || role === 'subtotal';

// The corrections tried against the total: every choice of reading of the lines read two ways, times a line seen on two captures taken off or not.
// Beyond this many, no correction is tried: with so many, two would likely land on the total by chance.
const MAX_COMBINATIONS = 64;
// Two texts read on two captures say the same when they differ by at most one character in this many.
const CHARACTERS_PER_ERROR = 10;

// Uber Eats's receipt names no restaurant; Deliveroo always does, on the capture of the header.
const UBER_EATS_TITLE = 'Uber Eats';

/** A line of the order, seen on one capture or more. */
interface Line {
  readonly role: LineRole;
  readonly text: string;
  readonly quantity: number;
  readonly options: readonly string[];
  /** The amounts it may have, as its readings and captures agree: the one retained first. */
  readonly amounts: readonly Cents[];
  /** Where it was seen, the capture placed first in the order first. */
  readonly sources: readonly ReceiptSource[];
  /**
   * A dish the bottom of an Uber Eats capture cuts, the last row read on it: its last option may be a sentence that goes on under the cut, or a
   * question whose answers are there. Deliveroo writes a choice a line, which a cut takes whole or leaves out.
   */
  readonly cut: boolean;
}

/** The items of both lists at the same places, as far as the shorter goes. */
function zip<T, U>(left: readonly T[], right: readonly U[]): (readonly [T, U])[] {
  return left.flatMap((item, index) => right.slice(index, index + 1).map((other) => [item, other] as const));
}

/** The first item of a list that always has one: a line has an amount retained and a capture where it was first seen. */
const first = <T>(items: readonly T[]): T => items.reduce((kept) => kept);

/** The letters and digits of a text, compared without case nor accents. */
function letters(text: string): string {
  return keyText(text).replace(/[^\p{L}\p{N}]/gu, '');
}

/** The number of characters to add, remove or replace to change one text into the other. */
function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      current.push(Math.min(Number(previous[j]) + 1, Number(current[j - 1]) + 1, Number(previous[j - 1]) + (left[i - 1] === right[j - 1] ? 0 : 1)));
    }
    previous = current;
  }
  return Number(previous[right.length]);
}

/** Whether two names read the same thing, one character in ten read wrong, at least one for a short name. */
function alike(left: string, right: string): boolean {
  const [one, other] = [letters(left), letters(right)];
  return editDistance(one, other) <= Math.max(1, Math.floor(Math.max(one.length, other.length) / CHARACTERS_PER_ERROR));
}

/** Whether two labels start the same: a name cut at the bottom of a capture goes on at the top of the next. */
function sameStart(left: string, right: string): boolean {
  const [one, other] = [letters(left), letters(right)];
  const length = Math.min(one.length, other.length);
  return editDistance(one.slice(0, length), other.slice(0, length)) <= Math.floor(length / CHARACTERS_PER_ERROR);
}

/**
 * Whether two lists of options can be the same dish's, the shorter cut at the bottom of a capture. The last option of a cut dish may be the start
 * of the other's, its sentence going on under the cut, or anything when the other list is longer: a question whose answers lie under the cut.
 */
function sameOptionsStart(left: Line, right: Line): boolean {
  const unsure = (line: Line, other: Line, index: number, start: string, whole: string) =>
    line.cut && index === line.options.length - 1 && (whole.startsWith(start) || other.options.length > line.options.length);
  return zip(left.options, right.options).every(([one, other], index) => {
    const [mine, theirs] = [letters(one), letters(other)];
    return mine === theirs || unsure(left, right, index, mine, theirs) || unsure(right, left, index, theirs, mine);
  });
}

/** The options of one line from two readings of it: those of the one no capture cuts, or the longer. */
function wholeOptions(upper: Line, lower: Line): readonly string[] {
  if (upper.cut !== lower.cut) {
    return upper.cut ? lower.options : upper.options;
  }
  return lower.options.length > upper.options.length ? lower.options : upper.options;
}

function sharesAmount(left: Line, right: Line): boolean {
  return left.amounts.some((amount) => right.amounts.includes(amount));
}

/** Whether two lines read on two captures are the same line of the order. */
function sameLine(left: Line, right: Line): boolean {
  if (left.role !== right.role || !sharesAmount(left, right)) {
    return false;
  }
  if (isSum(left.role)) {
    return true;
  }
  return left.quantity === right.quantity && sameStart(left.text, right.text) && sameOptionsStart(left, right);
}

/** One line from two readings of it: the longer label and options, the amounts both allow, the first one's retained. */
function mergeLines(upper: Line, lower: Line): Line {
  return {
    ...upper,
    text: lower.text.length > upper.text.length ? lower.text : upper.text,
    options: wholeOptions(upper, lower),
    cut: upper.cut && lower.cut,
    amounts: upper.amounts.filter((amount) => lower.amounts.includes(amount)),
    sources: [...upper.sources, ...lower.sources],
  };
}

type LineRow = ReceiptRow & { readonly role: LineRole; readonly amount: Cents };

const isLineRow = (row: ReceiptRow): row is LineRow => LINE_ROLES.has(row.role) && row.amount !== undefined;

/**
 * The lines a capture shows. A dish ordered several times is priced for its whole row; outside Deliveroo, where this was checked, its price may
 * also be the price of one, which the total settles.
 */
/** The amounts a row may stand for: its reading, its other one, and outside Deliveroo, for a dish of several items, each times their number. */
function amountsOf(row: LineRow, platform: ReceiptCaptureRead['platform']): Cents[] {
  const quantity = row.quantity ?? 1;
  const readings = row.otherReading === undefined ? [row.amount] : [row.amount, row.otherReading];
  const perItem = row.role === 'dish' && quantity > 1 && platform !== 'deliveroo' ? readings.map((amount) => (amount * quantity) as Cents) : [];
  return [...new Set([...readings, ...perItem])];
}

function linesOf(read: ReceiptCaptureRead, capture: number): Line[] {
  return read.rows.flatMap((row, index) => {
    if (!isLineRow(row)) {
      return [];
    }
    return [
      {
        role: row.role,
        text: row.text,
        quantity: row.quantity ?? 1,
        options: row.options ?? [],
        amounts: amountsOf(row, read.platform),
        sources: [{ capture, row: index }],
        cut: read.platform === 'uberEats' && row.role === 'dish' && index === read.rows.length - 1,
      },
    ];
  });
}

/**
 * Where `next` lies on `lines`: from which line of `lines` they show the same lines, over the longest run. The end of `lines` and the start of
 * `next` (a capture and the one under it), or `next` wholly within `lines` (a capture showing nothing new).
 */
function overlap(lines: readonly Line[], next: readonly Line[]): { readonly offset: number; readonly length: number } | undefined {
  let best: { readonly offset: number; readonly length: number } | undefined;
  lines.forEach((_, offset) => {
    const pairs = zip(lines.slice(offset), next);
    if (pairs.every(([line, other]) => sameLine(line, other)) && (best === undefined || pairs.length >= best.length)) {
      best = { offset, length: pairs.length };
    }
  });
  return best;
}

/** A run of captures already placed one after the other, and their lines. */
interface Run {
  readonly captures: readonly number[];
  readonly lines: readonly Line[];
  /** Where it goes when no line places it: 0 with the header or a total above the dishes, 1 ending on a dish, 2 ending on any other line. */
  readonly rank: number;
}

function rankOf(read: ReceiptCaptureRead, lines: readonly Line[]): number {
  const header = read.rows.some((row) => row.role === 'title' || row.role === 'date' || row.role === 'orderNumber');
  // Uber Eats's receipt prints its total above the dishes.
  if (header || lines[0]?.role === 'total') {
    return 0;
  }
  return lines.at(-1)?.role === 'dish' ? 1 : 2;
}

/**
 * The lines of the order, the captures put back in order: runs of captures joined two by two at their longest overlap, whatever order they were
 * given in, then the runs that share no line, the header first and the fees last.
 */
function placeLines(reads: readonly ReceiptCaptureRead[]): Line[] {
  let runs: Run[] = reads.flatMap((read, capture) => {
    const lines = linesOf(read, capture);
    return lines.length === 0 ? [] : [{ captures: [capture], lines, rank: rankOf(read, lines) }];
  });
  for (;;) {
    let best: { readonly upper: Run; readonly lower: Run; readonly offset: number; readonly length: number } | undefined;
    for (const upper of runs) {
      for (const lower of runs) {
        const found = upper === lower ? undefined : overlap(upper.lines, lower.lines);
        if (found !== undefined && (best === undefined || found.length > best.length)) {
          best = { upper, lower, ...found };
        }
      }
    }
    if (best === undefined) {
      break;
    }
    const { upper, lower, offset, length } = best;
    const shared = zip(upper.lines.slice(offset), lower.lines).map(([line, other]) => mergeLines(line, other));
    const joined: Run = {
      captures: [...upper.captures, ...lower.captures],
      lines: [...upper.lines.slice(0, offset), ...shared, ...upper.lines.slice(offset + length), ...lower.lines.slice(length)],
      rank: Math.min(upper.rank, lower.rank),
    };
    runs = [...runs.filter((run) => run !== upper && run !== lower), joined];
  }
  // By rank, then in the order the captures were given.
  const place = (run: Run) => run.rank * reads.length + Math.min(...run.captures);
  return runs.sort((left, right) => place(left) - place(right)).flatMap((run) => run.lines);
}

/** Lines of the same sum on captures that share none: the same total read twice, kept once, at the amounts both allow. */
function joinSums(lines: readonly Line[]): Line[] {
  const joined: Line[] = [];
  for (const line of lines) {
    const same = joined.find((other) => other.role === line.role && isSum(line.role) && sharesAmount(other, line));
    if (same === undefined) {
      joined.push(line);
    } else {
      joined[joined.indexOf(same)] = mergeLines(same, line);
    }
  }
  return joined;
}

/**
 * Compares the sum of the lines to pay with the amount of the expense, before discounts: on reading the captures, the dishes and fees against the
 * total plus the discounts; made to be called again after each edit, with the lines to pay and the amount typed.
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

/** Each choice of one index under each of `sizes`. */
function combinations(sizes: readonly number[]): number[][] {
  return sizes.reduce<number[][]>((done, size) => done.flatMap((choice) => Array.from({ length: size }, (_, index) => [...choice, index])), [[]]);
}

/** Whether the lines, at the amounts chosen, land on the total, or the dishes on the subtotal when no total was read; `dropped` counts for none. */
function landsOnTarget(lines: readonly (readonly [Line, number])[], dropped: Line | undefined): boolean {
  let dishes = 0;
  let toPay = 0;
  let total: number | undefined;
  let subtotal: number | undefined;
  for (const [line, amount] of lines) {
    if (line === dropped) {
      continue;
    }
    if (line.role === 'total') {
      total ??= amount;
    } else if (line.role === 'subtotal') {
      subtotal ??= amount;
    } else {
      dishes += line.role === 'dish' ? amount : 0;
      toPay += line.role === 'discount' ? -amount : amount;
    }
  }
  return total === undefined ? dishes === subtotal : toPay === total;
}

/** Whether two lines may be one seen on two captures that the captures did not join, its label misread on one. */
function seenTwice(upper: Line, lower: Line): boolean {
  return (
    upper.role === lower.role &&
    !isSum(upper.role) &&
    upper.quantity === lower.quantity &&
    sharesAmount(upper, lower) &&
    !upper.sources.some((source) => lower.sources.some((other) => other.capture === source.capture))
  );
}

/**
 * The lines once checked against the total, or the subtotal when no total was read: when they miss it, the single combination that lands on it, of
 * the other reading of a line that counts and of a line seen on two captures taken off once; none when several do, or none.
 */
function settle(lines: readonly Line[]): Line[] {
  const total = lines.find((line) => line.role === 'total');
  const subtotal = lines.find((line) => line.role === 'subtotal');
  const target = total ?? subtotal;
  const at = (choice: readonly number[]) =>
    zip(lines, choice).flatMap(([line, pick]) => line.amounts.slice(pick, pick + 1).map((amount) => [line, amount] as const));
  if (target === undefined || landsOnTarget(at(lines.map(() => 0)), undefined)) {
    return [...lines];
  }
  // Only the readings of the lines the target sums vary: another line read two ways would make every landing combination twice, which reads as
  // ambiguous and leaves the order uncorrected.
  const counts = (line: Line) => line === target || (total === undefined ? line.role === 'dish' : !isSum(line.role));
  const sizes = lines.map((line) => (counts(line) ? line.amounts.length : 1));
  // A line the target does not sum lands the same whether taken off or not: only those it sums are candidates.
  const twice = lines.flatMap((lower, index) => {
    const upper = lines.slice(0, index).find((line) => seenTwice(line, lower));
    return upper === undefined || !counts(lower) ? [] : [{ upper, lower }];
  });
  const drops = [undefined, ...twice];
  // Counted before listing them, so that a capture read badly enough to have dozens of lines read two ways costs nothing.
  if (sizes.reduce((product, size) => product * size, drops.length) > MAX_COMBINATIONS) {
    return [...lines];
  }
  const landing = combinations(sizes).flatMap((choice) =>
    // A line taken off keeps its first reading, its other one changing nothing.
    drops
      .filter((drop) => (drop === undefined || choice[lines.indexOf(drop.lower)] === 0) && landsOnTarget(at(choice), drop?.lower))
      .map((drop) => ({ choice, drop })),
  );
  const [found] = landing;
  if (found === undefined || landing.length > 1) {
    return [...lines];
  }
  const { choice, drop } = found;
  return zip(lines, choice).flatMap(([line, pick]): Line[] => {
    if (line === drop?.lower) {
      return [];
    }
    const amounts = [...line.amounts.slice(pick, pick + 1), ...line.amounts.filter((_, index) => index !== pick)];
    return [{ ...line, amounts, sources: line === drop?.upper ? [...line.sources, ...drop.lower.sources] : line.sources }];
  });
}

/**
 * The labels of the dishes: a dish's label, and for dishes of the same name with other options, the fewest options that tell it apart from each,
 * in lower case between brackets (« Burger (cheddar) », « Burger (bacon) »). Dishes of the same name and options keep the same label.
 */
function dishLabels(dishes: readonly Line[]): string[] {
  return dishes.map((dish) => {
    const sameName = dishes.filter((other) => keyText(other.text) === keyText(dish.text));
    const optionKeys = (line: Line) => line.options.map(letters);
    let left = sameName.filter((other) => optionKeys(other).join('|') !== optionKeys(dish).join('|'));
    const chosen: string[] = [];
    for (;;) {
      const lacking = (option: string) => left.filter((other) => !optionKeys(other).includes(letters(option))).length;
      const best = dish.options.reduce<string | undefined>(
        (found, option) => (lacking(option) > (found === undefined ? 0 : lacking(found)) ? option : found),
        undefined,
      );
      if (best === undefined) {
        break;
      }
      chosen.push(best);
      left = left.filter((other) => optionKeys(other).includes(letters(best)));
    }
    const label = chosen.length === 0 ? dish.text : `${dish.text} (${chosen.map((option) => option.toLowerCase()).join(', ')})`;
    return cutText(label, MAX_RECEIPT_TEXT_LENGTH);
  });
}

/** A dish's choices, each once in the order first shown, a choice shown several times followed by its number (« Curry ×2 »). */
function countedChoices(options: readonly string[]): string[] {
  const counted: { readonly choice: string; readonly key: string; count: number }[] = [];
  for (const choice of options) {
    const key = letters(choice);
    const same = counted.find((other) => other.key === key);
    if (same === undefined) {
      counted.push({ choice, key, count: 1 });
    } else {
      same.count += 1;
    }
  }
  return counted.map(({ choice, count }) => {
    const times = count === 1 ? '' : ` ×${String(count)}`;
    return `${cutText(choice, MAX_RECEIPT_TEXT_LENGTH - times.length)}${times}`;
  });
}

const sameSource = (left: ReceiptSource, right: ReceiptSource) => left.capture === right.capture && left.row === right.row;

/**
 * Captures that bring nothing, not to be kept with the expense: every line on them is on another capture kept, the one with
 * fewer lines going first, then the later one; and a capture where no line of the order was read.
 */
function uselessCaptures(reads: readonly ReceiptCaptureRead[], lines: readonly Line[]): Set<number> {
  const linesOn = (capture: number) => lines.filter((line) => line.sources.some((source) => source.capture === capture));
  const useless = new Set(reads.flatMap((read, capture) => (read.status === 'read' ? [] : [capture])));
  const candidates = reads
    .map((_, capture) => capture)
    .filter((capture) => !useless.has(capture))
    // Fewer lines first, then the later one, so that of two identical captures the first is kept; one key, the second term below `reads.length`.
    .sort((left, right) => (linesOn(left).length - linesOn(right).length) * reads.length + right - left);
  for (const capture of candidates) {
    // Elsewhere means read there as one of its amounts, the one retained among them: a capture whose reading alone gave the price retained stays.
    const readThere = (source: ReceiptSource, amount: Cents) =>
      reads.slice(source.capture, source.capture + 1).some((read) =>
        read.rows
          .slice(source.row, source.row + 1)
          .filter(isLineRow)
          .some((row) => amountsOf(row, read.platform).includes(amount)),
      );
    const elsewhere = linesOn(capture).every((line) =>
      line.sources.some((source) => source.capture !== capture && !useless.has(source.capture) && readThere(source, first(line.amounts))),
    );
    if (elsewhere) {
      useless.add(capture);
    }
  }
  return useless;
}

function capturesAsRead(reads: readonly ReceiptCaptureRead[]): ReceiptCaptureReading[] {
  return reads.map((read) => ({
    status: read.status,
    platform: read.platform,
    rows: read.rows.map((row) => ({ ...row, alreadyRead: false })),
    useless: read.status === 'unrecognized',
  }));
}

/** What a capture says of its order, to tell two orders apart. */
interface OrderSigns {
  title?: string | undefined;
  orderNumber?: string | undefined;
  platform?: ReceiptPlatform | undefined;
  totals?: readonly Cents[] | undefined;
}

function signsOf(read: ReceiptCaptureRead): OrderSigns {
  const text = (role: ReceiptRowRole) => read.rows.find((row) => row.role === role)?.text;
  const total = read.rows.find((row) => row.role === 'total');
  return {
    title: text('title'),
    orderNumber: text('orderNumber'),
    platform: read.platform === 'unknown' ? undefined : read.platform,
    totals: total?.amount === undefined ? undefined : [total.amount, ...(total.otherReading === undefined ? [] : [total.otherReading])],
  };
}

/** Whether two captures belong to two orders: two restaurants, two order numbers (one character apart is the same), two platforms, or two totals no reading of which agrees. */
function differ(left: OrderSigns, right: OrderSigns): boolean {
  const both = <T>(one: T | undefined, other: T | undefined, same: (one: T, other: T) => boolean) =>
    one !== undefined && other !== undefined && !same(one, other);
  return (
    both(left.title, right.title, alike) ||
    both(left.orderNumber, right.orderNumber, (one, other) => editDistance(letters(one), letters(other)) <= 1) ||
    both(left.platform, right.platform, (one, other) => one === other) ||
    both(left.totals, right.totals, (one, other) => one.some((amount) => other.includes(amount)))
  );
}

/** The orders the captures come from, each named by what its captures say; captures that say nothing go with any. */
function ordersOf(reads: readonly ReceiptCaptureRead[]): OrderSigns[] {
  const orders: OrderSigns[] = [];
  for (const read of reads) {
    const signs = signsOf(read);
    const order = orders.find((other) => !differ(other, signs));
    if (order === undefined) {
      orders.push(signs);
    } else {
      order.title ??= signs.title;
      order.orderNumber ??= signs.orderNumber;
      order.platform ??= signs.platform;
      // The totals both allow: a later capture whose total neither allows is another order.
      const { totals } = signs;
      order.totals = totals === undefined ? order.totals : (order.totals?.filter((amount) => totals.includes(amount)) ?? totals);
    }
  }
  return orders;
}

function orderName(order: OrderSigns): ReceiptOrderName {
  const total = order.totals?.[0];
  return {
    ...(order.title === undefined ? {} : { title: order.title }),
    ...(order.orderNumber === undefined ? {} : { orderNumber: order.orderNumber }),
    ...(total === undefined ? {} : { total }),
  };
}

const sum = (amounts: readonly number[]) => amounts.reduce((done, amount) => done + amount, 0);

/**
 * Reads together the captures of one order, each already read by `readReceiptCapture`, given in any order: kept with its capture, a reading merges
 * with a capture added later without reading the image again. Lines two captures both show count once; when the lines miss the total, a line
 * read two ways or seen twice is settled by it; several orders mixed are told apart; captures that bring nothing are marked.
 */
export function readReceiptOrder(reads: readonly ReceiptCaptureRead[]): ReceiptReading {
  const read = reads.filter((capture) => capture.status === 'read');
  if (read.length === 0) {
    return { kind: 'nothing', captures: capturesAsRead(reads) };
  }
  const orders = ordersOf(read);
  if (orders.length > 1) {
    return { kind: 'severalOrders', orders: orders.map(orderName), captures: capturesAsRead(reads) };
  }
  const placed = settle(joinSums(placeLines(reads)));
  const useless = uselessCaptures(reads, placed);
  // A line counts first where it is kept: a capture placed above but not kept leaves its line « Déjà lu » on no capture kept.
  const lines = placed.map((line) => ({
    ...line,
    sources: [...line.sources.filter((source) => !useless.has(source.capture)), ...line.sources.filter((source) => useless.has(source.capture))],
  }));
  const retained = (line: Line) => first(line.amounts);
  const ofRole = (role: LineRole) => lines.filter((line) => line.role === role);
  const dishLines = ofRole('dish');
  const dishes: ReceiptDish[] = zip(dishLines, dishLabels(dishLines)).map(([line, label]) => {
    // Less than a cent a line: the quantity was misread, the row is one line.
    const quantity = retained(line) < line.quantity ? 1 : line.quantity;
    const options = countedChoices(line.options);
    return {
      label,
      quantity,
      amounts: splitLinePrice(retained(line), quantity),
      ...(options.length === 0 ? {} : { options }),
      sources: line.sources,
    };
  });
  const charges = (role: LineRole): ReceiptCharge[] =>
    ofRole(role).map((line) => ({ label: cutText(line.text, MAX_RECEIPT_TEXT_LENGTH), amount: retained(line), sources: line.sources }));
  const fees = charges('fee');
  const discounts = charges('discount');
  const [total] = ofRole('total');
  const [subtotal] = ofRole('subtotal');
  const amount = total === undefined ? undefined : ((retained(total) + sum(discounts.map((discount) => discount.amount))) as Cents);
  const toPay = sum(dishLines.map(retained)) + sum(fees.map((fee) => fee.amount));

  const signs = first(orders);
  const platform = signs.platform ?? 'unknown';
  const firstOf = (role: ReceiptRowRole) => read.flatMap((capture) => capture.rows).find((row) => row.role === role);
  const title = signs.title ?? (platform === 'uberEats' ? UBER_EATS_TITLE : undefined);
  const date = firstOf('date')?.day;
  const order: ReceiptOrder = {
    platform,
    ...(title === undefined ? {} : { title }),
    ...(date === undefined ? {} : { date }),
    ...(signs.orderNumber === undefined ? {} : { orderNumber: signs.orderNumber }),
    dishes,
    fees,
    discounts,
    ...(subtotal === undefined ? {} : { subtotal: retained(subtotal) }),
    ...(total === undefined ? {} : { total: retained(total) }),
    ...(amount === undefined ? {} : { amount }),
    check: totalCheck(toPay, amount),
  };

  const refs = new Map<Line, ReceiptLineRef>();
  for (const role of ['dish', 'fee', 'discount'] as const) {
    ofRole(role).forEach((line, index) => refs.set(line, { list: LISTS[role], index }));
  }
  const captures = reads.map((capture, index): ReceiptCaptureReading => ({
    status: capture.status,
    platform: capture.platform,
    rows: capture.rows.map((row, rowIndex): ReceiptReadingRow => {
      const source = { capture: index, row: rowIndex };
      const line = lines.find((candidate) => candidate.sources.some((other) => sameSource(other, source)));
      const ref = line === undefined ? undefined : refs.get(line);
      return {
        ...row,
        alreadyRead: line !== undefined && !sameSource(first(line.sources), source),
        ...(ref === undefined ? {} : { line: ref }),
      };
    }),
    useless: useless.has(index),
  }));
  return { kind: 'order', order, captures };
}

/** Reads the captures of one order, given in any order: each capture with `readReceiptCapture`, then all together with `readReceiptOrder`. */
export function readReceipt(captures: readonly ReceiptCaptureOcr[], context: { readonly today: string }): ReceiptReading {
  return readReceiptOrder(captures.map((capture) => readReceiptCapture(capture, context)));
}
