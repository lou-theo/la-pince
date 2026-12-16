import { z } from 'zod';

import { type Cents, centsSchema } from './amount.ts';
import type { OcrBox, OcrWord, ReceiptCaptureOcr } from './receiptOcr.ts';
import { groupRows, median, type ReceiptRowWords, unionBox, verticalOverlap, wordHeight, wordsOf } from './receiptRows.ts';
import {
  choicesOf,
  cleanText,
  cutText,
  EXTRA_AT_END,
  hasGroupBar,
  keyText,
  optionText,
  readDate,
  type ReadPrice,
  readQuantity,
  readRowPrice,
} from './receiptText.ts';
import { isWellFormed } from './text.ts';

/** Same bound as the label of a separate amount and the title of an operation. */
export const MAX_RECEIPT_TEXT_LENGTH = 100;
// Far above the options of a dish (an Uber Eats menu shows a dozen with their group names), low enough to keep a stored reading small.
const MAX_OPTIONS = 50;
// Far above the rows of a capture: a receipt shows about fifteen rows on a screen.
const MAX_ROWS = 200;

// Distances on a capture, in median word heights. A price lies in the column of the prices when it ends at most this far from the rightmost one:
// the prices of Uber Eats options, shown at their left, end half a screen away.
const PRICE_COLUMN = 3;
// A row continues a dish's name when it starts this close to the name, right under it, in letters of the same size; options are smaller or set in.
const SAME_START = 0.5;
const CONTINUATION_GAP = 1;
const SAME_SIZE = 0.2;
// Uber Eats sets the question of a choice (« Sauces au choix ») this far right of its answers, which show their price at their left.
const QUESTION_INDENT = 0.75;
// Uber Eats writes a dish's choices as one sentence: its lines lie this close, closer than two sentences or two answers.
const SENTENCE_GAP = 0.75;
// A bar of the app hides what scrolls under it: a row this close above it is its icons.
const BAR_GAP = 0.75;

// The ink the app measured on the words (`OcrWord.ink`), compared within the capture, never to a fixed grey, so that a theme or a screen's light
// does not matter. A row whose contrast is under this share of another's is paler: a dish's choices in grey under its name, an answer in grey
// under Uber Eats's question.
const PALER = 0.85;
// Letters are black, grey or white: a word this coloured is an emoji read as text, which the engine reads as two letters at most; a longer word is
// in coloured letters, or on a coloured background a little wider than it, which the ink measures as the text.
const EMOJI_CHROMA = 20;
const EMOJI_LETTERS = 2;
// A black emoji (a heart, 62 to 63) fills its box as no letter does (45 at most), a box about square and about as high as its row; a bar, a bullet
// or « ! » is narrow or low.
const BLACK_EMOJI_FILL = 58;
const SQUARE = { min: 0.8, max: 1.25 };
const BLACK_EMOJI_HEIGHT = 0.75;
// The quantity before a dish's name, « 1x » or Deliveroo's « x »: grey on Android, black on an iPhone, so never the ink of the name.
const QUANTITY_WORD = /^\d{0,2}[x×X]$/u;

export const receiptPlatformSchema = z.enum(['deliveroo', 'uberEats', 'unknown']);
export type ReceiptPlatform = z.infer<typeof receiptPlatformSchema>;

/**
 * What a row of a capture was read as. `dish`, `fee`, `discount`: a line of the order; `subtotal`, `total`: the sums the receipt prints; `title`
 * (the restaurant), `orderNumber`, `date`: what the receipt says of the order. Rows of no use (payment, status bar, headings) are not kept.
 */
export const receiptRowRoleSchema = z.enum(['dish', 'fee', 'discount', 'subtotal', 'total', 'title', 'orderNumber', 'date']);
export type ReceiptRowRole = z.infer<typeof receiptRowRoleSchema>;

const coordinateSchema = z.number().nonnegative();
const boxSchema = z.strictObject({ x0: coordinateSchema, y0: coordinateSchema, x1: coordinateSchema, y1: coordinateSchema });
const positiveCentsSchema = centsSchema.refine((amount) => amount > 0, 'zero_amount');
const receiptTextSchema = z.string().max(MAX_RECEIPT_TEXT_LENGTH).refine(isWellFormed, 'malformed_text');

/** A row read on a capture, kept with its box to be highlighted on the capture. */
export const receiptRowSchema = z.strictObject({
  role: receiptRowRoleSchema,
  /** The row in pixels of the capture, with the rows that continue a dish's name; its options are not in it. */
  box: boxSchema,
  /** A dish, fee or discount: its label, possibly empty; a title: the restaurant; a number: as printed; a sum or a date: the row as printed. */
  text: receiptTextSchema,
  /**
   * The amount retained, always positive: the price of the whole row for a dish ordered several times, the amount taken off for a discount, the
   * total as printed for a total, which is after the discounts but before a voucher.
   */
  amount: positiveCentsSchema.optional(),
  /** The amount the other reading of the capture gave, when the two disagree, for the order's total to settle. */
  otherReading: positiveCentsSchema.optional(),
  /** A discount the receipt shows as a means of payment (« Payé avec crédit ou bon »): its total is before it, when it is after any other. */
  voucher: z.literal(true).optional(),
  /** A dish: how many were ordered, 1 when the row shows no number. */
  quantity: z.int().min(1).max(99).optional(),
  /** A dish: the choices shown under it (see `choicesUnder`), without their prices, which are in the dish's. */
  options: z.array(receiptTextSchema).max(MAX_OPTIONS).optional(),
  /** A date: the day, in ISO. */
  day: z.iso.date().optional(),
});
export type ReceiptRow = z.infer<typeof receiptRowSchema>;

/**
 * What one capture gave, kept with the capture so that a capture added later merges with what the earlier ones read without reading them again.
 * `unrecognized`: nothing of a receipt was read, the capture is not kept.
 */
export const receiptCaptureReadSchema = z.strictObject({
  status: z.enum(['read', 'unrecognized']),
  platform: receiptPlatformSchema,
  rows: z.array(receiptRowSchema).max(MAX_ROWS),
});
export type ReceiptCaptureRead = z.infer<typeof receiptCaptureReadSchema>;

/** A row of the page, with what its two readings gave. */
interface ReadRow {
  readonly words: ReceiptRowWords;
  readonly key: string;
  readonly price: ReadPrice | undefined;
  readonly other: ReadPrice | undefined;
  /** The row without its price. */
  readonly label: string;
  /** The label without the emoji read as text, which the name of a dish leaves out. */
  readonly labelWithoutEmoji: string;
}

/** Whether a word is an emoji read as text, by its ink: never without one. */
function isEmoji(word: OcrWord, row: ReceiptRowWords): boolean {
  const { ink, box } = word;
  if (ink === undefined) {
    return false;
  }
  if (ink.chroma >= EMOJI_CHROMA) {
    return (word.text.match(/\p{L}/gu)?.length ?? 0) <= EMOJI_LETTERS;
  }
  const height = box.y1 - box.y0;
  const shape = (box.x1 - box.x0) / height;
  return ink.fill >= BLACK_EMOJI_FILL && shape >= SQUARE.min && shape <= SQUARE.max && height >= BLACK_EMOJI_HEIGHT * row.height;
}

/**
 * The row's text with each emoji read as text replaced by `mark`, as many times as it has characters: a part of the row's text cut by its length
 * cuts the same part of this one.
 */
function withoutEmoji(row: ReceiptRowWords, mark: string): string {
  return row.words.map((word) => (isEmoji(word, row) ? mark.repeat(word.text.trim().length) : word.text.trim())).join(' ');
}

/** A word of a dish's name: of letters, not its quantity nor an emoji. */
function isNameWord(word: OcrWord, row: ReceiptRowWords): boolean {
  return /\p{L}/u.test(word.text) && !QUANTITY_WORD.test(word.text.trim()) && !isEmoji(word, row);
}

/** The contrast of a row's text, the median of its words of a name; none without ink. */
function contrastOf(row: ReceiptRowWords): number | undefined {
  const contrasts = row.words.flatMap((word) => (word.ink !== undefined && isNameWord(word, row) ? [word.ink.contrast] : []));
  return contrasts.length === 0 ? undefined : median(contrasts);
}

/** Whether `contrast` is paler than `reference`; never when either was not measured. */
function isPaler(contrast: number | undefined, reference: number | undefined): boolean {
  return contrast !== undefined && reference !== undefined && contrast < PALER * reference;
}

// Keywords at the start of a row, compared without case nor accents.
const TOTAL = /^total\b/u;
const SUBTOTAL = /^sous[\s-]?total\b/u;
const PAYMENT = /^(?:paye|paiement|regle)\b/u;
// Deliveroo's voucher, « Payé avec bon » or « Payé avec crédit ou bon »: nearly always a promotion for the whole order, so a discount.
const VOUCHER = /^paye avec (?:\S+ ou )?bons?\b/u;
const DISCOUNT = /^(?:promo|reduction|remise|code|offre|coupon|bon de reduction)/u;
const SAVINGS = /^economies?\b/u;
const FEE = /^(?:frais|pourboire|supplement|service|livraison|emballage|taxe|commission|majoration)/u;
// An unpriced row that starts the fees, “Frais de livraison Offert”; a priced one starts them by any keyword of FEE.
const FOOTER = /^(?:frais|pourboire)\b/u;
const ORDER_NUMBER = /commande\s*n\s*[°º]\s*:?\s*([\p{L}\p{N}]{3,30})/iu;
// The status bar of the phone, above the receipt: “09:15” and its icons read as letters.
const STATUS_BAR = /^\d{1,2}[:h]\d{2}\b/u;
// A short first word mixing signs with a letter or a digit, “C3)”: an icon read as text before a keyword.
const ICON = /^\S{1,3}\s+/u;
const SIGN = /[^\p{L}\p{N}]/u;
// What the bars of an app show under a dish's options: the search field, the tabs at the bottom (three of their words at least), compared on a
// key text; Android's buttons, the back arrow read as « < », on the text as read, the key text keeping no sign; the links that fold the options.
const SEARCH_BAR = /(?:^|\s)rechercher(?:\s|$)/u;
const TAB_WORDS: ReadonlySet<string> = new Set(['accueil', 'courses', 'parcourir', 'commandes', 'compte', 'panier', 'offres', 'favoris', 'profil']);
const MIN_TABS = 3;
const SYSTEM_BAR = /(?:^|\s)<(?:\s|$)/u;
const SHOW_MORE = /^afficher (?:plus|moins)\b/u;

/** The row as keywords are compared: lower case, without accents, without the icon read before them. */
function keywords(text: string): string {
  const clean = cleanText(text);
  const icon = ICON.exec(clean)?.[0];
  return keyText(icon !== undefined && SIGN.test(icon.trim()) ? clean.slice(icon.length) : clean);
}

const DELIVEROO = [/votre commande \(\d+ produits?\)/u, /\blivree (?:le )?\d/u, /pourboire livreur/u, /^paye avec\b/u];
const UBER_EATS = [/^recu$/u, /\buber\b/u, /^economies avec\b/u];
// The last word of a row and a euro sign after it: what remains of a price the page misread.
const MISREAD_PRICE = /\s+\S*\d\S*(?:\s?[€E])?\s*$/u;
// The heading of Uber Eats's receipt, never a restaurant.
const HEADING = /^recu$/u;
// The row of the delivery date, preferred to another date of the header (a restaurant named after a day).
const DELIVERED = /\blivr(?:ee?|aison)\b/u;
// A delivery date that opens its row, after what the restaurant's logo is read as: only then do the restaurant and the date share its edge.
const LOGO_THEN_DELIVERED = /^(?:\S{1,3}\s+){0,2}livr(?:ee?|aison)\b/u;
// A row that dates the order, never its restaurant, though a restaurant can be named after a day.
const ORDER_EVENT = /\b(?:commandee?|livree?|passee?)\b/u;

function readPrices(capture: ReceiptCaptureOcr, rows: readonly ReceiptRowWords[], unit: number): ReadRow[] {
  const band = groupRows(wordsOf(capture.prices?.lines ?? []));
  const priced = (row: ReceiptRowWords) => ({ row, read: readRowPrice(row.text) });
  const pageReads = rows.map(priced);
  const bandReads = band.map(priced);
  const ends = [...pageReads, ...bandReads].flatMap(({ row, read }) => (read === undefined ? [] : [row.box.x1]));
  const column = Math.max(...ends);
  const inColumn = ({ row, read }: ReturnType<typeof priced>) =>
    read !== undefined && row.box.x1 >= column - PRICE_COLUMN * unit ? read : undefined;
  return pageReads.map((page) => {
    // The label is the start of the row's text; its emoji, marked as bullets, `cleanText` drops.
    const labelled = (length: number) => ({
      label: cleanText(page.row.text.slice(0, length)),
      labelWithoutEmoji: cleanText(withoutEmoji(page.row, '•').slice(0, length)),
    });
    // An option's extra, which the band reads without its plus.
    if (EXTRA_AT_END.test(page.row.text)) {
      return { words: page.row, key: keywords(page.row.text), price: undefined, other: undefined, ...labelled(page.row.text.length) };
    }
    const fromPage = inColumn(page);
    // A band row meeting two rows of the page cannot tell which one it prices.
    const meets = (bandRow: ReceiptRowWords, row: ReceiptRowWords) => verticalOverlap(bandRow.box, row.box) >= 0.5;
    const matching = bandReads.find(
      (candidate) => meets(candidate.row, page.row) && pageReads.filter((other) => meets(candidate.row, other.row)).length === 1,
    );
    const fromBand = matching === undefined ? undefined : inColumn(matching);
    // The band is read for its digits and mends the page's misread prices; the page decides when the band read nothing there, or read 0 where the
    // page read a price: digits lost, as a free line has nothing to mend.
    const bandPrice = fromBand !== undefined && (fromBand.price.cents > 0 || fromPage === undefined) ? fromBand.price : undefined;
    const retained = bandPrice ?? fromPage?.price;
    // The sign comes from the page: the band, read for its digits, drops a minus or reads a stray one; it decides only when the page read no price.
    const sign = fromPage?.price ?? retained;
    const price = retained === undefined || sign === undefined ? undefined : { ...retained, negative: sign.negative, apart: sign.apart };
    const other = bandPrice !== undefined && fromPage !== undefined && fromPage.price.cents !== bandPrice.cents ? fromPage.price : undefined;
    // A row priced by the band alone ends with the price the page misread (“16,250 €”), which is no part of its label.
    const label = fromPage?.rest ?? (price === undefined ? page.row.text : page.row.text.replace(MISREAD_PRICE, ''));
    return { words: page.row, key: keywords(page.row.text), price, other, ...labelled(label.length) };
  });
}

/** Left edge of a dish's name, after its quantity. */
function nameStart(row: ReceiptRowWords): number {
  const name = row.words.find((word) => isNameWord(word, row));
  return name?.box.x0 ?? row.box.x0;
}

/** The words of `row` that end right of `start`, those left of it being an icon read as text; no text when none does. */
function wordsFrom(row: ReceiptRowWords, start: number): { readonly text: string; readonly box: OcrBox } {
  const words = row.words.filter((word) => word.box.x1 > start);
  return words.length === 0
    ? { text: '', box: row.box }
    : { text: words.map((word) => word.text).join(' '), box: unionBox(words.map((word) => word.box)) };
}

/** Left edge of a row, after the signs an icon leaves and the emoji. */
function cleanStart(row: ReceiptRowWords): number {
  const first = row.words.find((word) => /[\p{L}\p{N}]/u.test(word.text) && !isEmoji(word, row));
  return first?.box.x0 ?? row.box.x0;
}

function amountOf(price: ReadPrice | undefined): Cents | undefined {
  return price === undefined || price.cents === 0 ? undefined : (price.cents as Cents);
}

/**
 * What a priced row is. Under the subtotal or a row of « frais » or « pourboire », where no dish comes, a discount or a fee. Above, a minus
 * glued to the price makes a discount; a row that opens with a quantity is a dish, whatever its name (“1 x Offre duo”) or a dash set apart
 * before its price (“1 x Burger - 12,90 €”), unless « frais » or « pourboire » follows the number (“2 Frais de service”, an icon read as a
 * number). Another fee word (“Supplément frites”) does not open the fees, so that a dish misread as a fee leaves the dishes under it dishes.
 */
function rowRole(label: string, price: ReadPrice, footer: boolean): ReceiptRowRole | undefined {
  if (TOTAL.test(label)) {
    return 'total';
  }
  if (SUBTOTAL.test(label)) {
    return 'subtotal';
  }
  // The savings Uber Eats prints may already be in the dishes' prices: not counted, a discount missed shows as an excess over the total.
  if (PAYMENT.test(label) || SAVINGS.test(label)) {
    return undefined;
  }
  if (footer) {
    return price.negative || DISCOUNT.test(label) ? 'discount' : 'fee';
  }
  if (price.negative && !price.apart) {
    return 'discount';
  }
  const quantity = readQuantity(label);
  const name = quantity?.rest ?? label;
  if (quantity !== undefined && !FOOTER.test(name)) {
    return 'dish';
  }
  if (price.negative || DISCOUNT.test(name)) {
    return 'discount';
  }
  return FEE.test(name) ? 'fee' : 'dish';
}

function platformOf(keys: readonly string[]): ReceiptPlatform {
  const score = (signals: readonly RegExp[]) => keys.filter((key) => signals.some((signal) => signal.test(key))).length;
  const deliveroo = score(DELIVEROO);
  const uberEats = score(UBER_EATS);
  if (deliveroo > uberEats) {
    return 'deliveroo';
  }
  return uberEats > deliveroo ? 'uberEats' : 'unknown';
}

interface DishInProgress {
  readonly words: ReceiptRowWords;
  /** The contrast of its name. */
  readonly contrast: number | undefined;
  readonly amounts: Pick<ReceiptRow, 'amount' | 'otherReading'>;
  readonly quantity: number;
  readonly name: string[];
  readonly boxes: OcrBox[];
  readonly options: ReceiptRowWords[];
  last: ReceiptRowWords;
}

function isAppBar(row: ReceiptRowWords): boolean {
  const key = keyText(cleanText(row.text));
  return SEARCH_BAR.test(key) || SYSTEM_BAR.test(row.text) || key.split(' ').filter((word) => TAB_WORDS.has(word)).length >= MIN_TABS;
}

/**
 * The choices the rows under a dish show, without what is no choice: a bar of the app and what lies under it, the links that fold the options,
 * Uber Eats's questions, set right of the answers that show a price at their left; Uber Eats's sentence of choices joined over its lines, then cut
 * at its commas.
 */
function choicesUnder(rows: readonly ReceiptRowWords[], unit: number, platform: ReceiptPlatform): string[] {
  const bar = rows.findIndex(isAppBar);
  const [above, barRow] = bar > 0 ? rows.slice(bar - 1, bar + 1) : [];
  const icons = above !== undefined && barRow !== undefined && barRow.box.y0 - above.box.y1 <= BAR_GAP * unit ? 1 : 0;
  const shown = (bar === -1 ? rows : rows.slice(0, bar - icons)).filter((row) => !SHOW_MORE.test(keyText(cleanText(row.text))));
  const answers = shown.filter((row) => readRowPrice(row.text) !== undefined);
  // Without an answer, Infinity: every row is kept.
  const answersStart = Math.min(...answers.map((row) => row.box.x0));
  const answersContrasts = answers.flatMap((row) => contrastOf(row) ?? []);
  const answersContrast = answersContrasts.length === 0 ? undefined : median(answersContrasts);
  // A question stands right of the answers and, when the ink was measured, darker than them.
  const isQuestion = (row: ReceiptRowWords) => {
    const contrast = contrastOf(row);
    return (
      row.box.x0 >= answersStart + QUESTION_INDENT * unit &&
      (contrast === undefined || answersContrast === undefined || isPaler(answersContrast, contrast))
    );
  };
  const choices = shown.filter((row) => !isQuestion(row));
  // An emoji ends a choice on Uber Eats, which writes one before the comma its reading often loses (« Frites 🥔, Sauce »); elsewhere, a choice a
  // line, it is only taken out. Never before the bars are found nor the answers, an icon of a bar or a coloured price looking like one.
  const emojiMark = platform === 'uberEats' ? ',' : '•';
  // The rows of a sentence are joined as read, so that an extra between brackets cut over two lines (« (1, » then « 00 €) ») is still one.
  const sentences: { text: string; last: ReceiptRowWords }[] = [];
  // Never an answer nor a Deliveroo option, each a choice of its own.
  const inSentence = (row: ReceiptRowWords) => readRowPrice(row.text) === undefined && !hasGroupBar(row.text);
  for (const row of choices) {
    const sentence = sentences.at(-1);
    const goesOn =
      platform === 'uberEats' &&
      sentence !== undefined &&
      inSentence(sentence.last) &&
      inSentence(row) &&
      row.box.y0 - sentence.last.box.y1 <= SENTENCE_GAP * unit;
    if (goesOn) {
      sentence.text = `${sentence.text} ${withoutEmoji(row, emojiMark)}`;
      sentence.last = row;
    } else {
      sentences.push({ text: withoutEmoji(row, emojiMark), last: row });
    }
  }
  return sentences.flatMap((sentence) => choicesOf(optionText(sentence.text))).map((choice) => cutText(choice, MAX_RECEIPT_TEXT_LENGTH));
}

/**
 * Reads one capture of a Deliveroo or Uber Eats order: its dishes with their quantity and options, its fees, discounts, subtotal and total, and
 * what it says of the order (restaurant, number, date). `today` (ISO day) places a date printed without its year. Pure: the same capture always
 * reads the same, whatever its size in pixels.
 */
export function readReceiptCapture(capture: ReceiptCaptureOcr, context: { readonly today: string }): ReceiptCaptureRead {
  const words = wordsOf(capture.page.lines);
  const unit = wordHeight(words);
  const rows = readPrices(capture, groupRows(words), unit);
  const platform = platformOf(rows.map((row) => row.key));
  const read: { readonly top: number; readonly row: ReceiptRow }[] = [];
  const keep = (box: OcrBox, row: Omit<ReceiptRow, 'box'>) => read.push({ top: box.y0, row: { ...row, box } });
  let footer = false;
  let dish: DishInProgress | undefined;
  const dates: { readonly index: number; readonly row: ReadRow; readonly day: string }[] = [];
  let firstDish: number | undefined;

  const closeDish = () => {
    if (dish === undefined) {
      return;
    }
    const options = choicesUnder(dish.options, unit, platform).slice(0, MAX_OPTIONS);
    keep(unionBox(dish.boxes), {
      role: 'dish',
      text: cutText(dish.name.join(' '), MAX_RECEIPT_TEXT_LENGTH),
      quantity: dish.quantity,
      ...(options.length > 0 ? { options } : {}),
      ...dish.amounts,
    });
    dish = undefined;
  };

  rows.forEach((row, index) => {
    const { box } = row.words;
    // The phone's status bar: its time and icons, which the band can read as a price.
    if (STATUS_BAR.test(row.key)) {
      return;
    }
    if (row.price !== undefined) {
      closeDish();
      const key = keywords(row.label);
      const voucher = VOUCHER.test(key);
      const role = voucher ? 'discount' : rowRole(key, row.price, footer);
      footer ||= role === 'subtotal' || (role === 'fee' && FOOTER.test(readQuantity(key)?.rest ?? key));
      const amount = amountOf(row.price);
      // A payment other than a voucher is no line of the order; nor is a free dish or fee (“0,00 €”), as a separate amount is never 0.
      if (role === undefined || amount === undefined) {
        return;
      }
      const other = amountOf(row.other);
      const amounts = { amount, ...(other === undefined ? {} : { otherReading: other }) };
      if (role !== 'dish') {
        keep(box, { role, text: cutText(row.label, MAX_RECEIPT_TEXT_LENGTH), ...amounts, ...(voucher ? { voucher } : {}) });
        return;
      }
      const quantity = readQuantity(row.label);
      // The quantity read on the label as printed, the name on the label without its emoji: the same quantity taken off its start, never one read
      // anew (« 4 fromages » after an emoji read as « 2 »).
      const printed = quantity === undefined ? '' : row.label.slice(0, row.label.length - quantity.rest.length);
      const { labelWithoutEmoji } = row;
      const name = cleanText(`${labelWithoutEmoji} `.startsWith(printed) ? labelWithoutEmoji.slice(printed.length) : labelWithoutEmoji);
      firstDish ??= index;
      dish = {
        words: row.words,
        contrast: contrastOf(row.words),
        amounts,
        quantity: quantity?.quantity ?? 1,
        // A name of emoji only leaves no empty part before the rest of the name.
        name: name === '' && cleanText(quantity?.rest ?? row.label) !== '' ? [] : [name],
        boxes: [box],
        options: [],
        last: row.words,
      };
      return;
    }
    const number = ORDER_NUMBER.exec(row.words.text)?.[1];
    if (number !== undefined) {
      closeDish();
      keep(box, { role: 'orderNumber', text: number });
      return;
    }
    if (FOOTER.test(row.key) || SUBTOTAL.test(row.key)) {
      closeDish();
      footer = true;
      return;
    }
    if (TOTAL.test(row.key) || PAYMENT.test(row.key)) {
      closeDish();
      return;
    }
    if (dish !== undefined) {
      const withoutItsEmoji = cleanText(withoutEmoji(row.words, '•'));
      // A row of emoji only is neither the rest of the name nor a choice, but the next row is measured from it.
      if (withoutItsEmoji === '' && cleanText(row.words.text) !== '') {
        dish.last = row.words;
        return;
      }
      const { last } = dish;
      // A row paler than the name is a choice, though as large and as close as the rest of the name.
      const continues =
        dish.options.length === 0 &&
        !hasGroupBar(row.words.text) &&
        Math.abs(cleanStart(row.words) - nameStart(dish.words)) <= SAME_START * unit &&
        row.words.box.y0 - last.box.y1 <= CONTINUATION_GAP * unit &&
        Math.abs(row.words.height - dish.words.height) <= SAME_SIZE * dish.words.height &&
        !isPaler(contrastOf(row.words), dish.contrast);
      if (continues) {
        dish.name.push(withoutItsEmoji);
        dish.boxes.push(box);
      } else {
        dish.options.push(row.words);
      }
      dish.last = row.words;
      return;
    }
    const day = firstDish === undefined ? readDate(row.words.text, context.today, capture.modifiedAt) : undefined;
    if (day !== undefined) {
      dates.push({ index, row, day });
    }
  });
  closeDish();

  const date = dates.find(({ row }) => DELIVERED.test(row.key)) ?? dates[0];
  // The restaurant and its delivery date start at the same edge, right of the restaurant's logo, which the page reads as letters (“008”).
  const dateRow = date?.row.words;
  const opened = dateRow !== undefined && LOGO_THEN_DELIVERED.test(keyText(cleanText(dateRow.text)));
  const column = (opened ? dateRow.words.find((word) => DELIVERED.test(keyText(word.text))) : undefined)?.box.x0 ?? 0;
  if (date !== undefined) {
    const dated = wordsFrom(date.row.words, column);
    keep(dated.box, { role: 'date', text: cutText(cleanText(dated.text), MAX_RECEIPT_TEXT_LENGTH), day: date.day });
  }
  // The restaurant is the row just above the delivery date, on Deliveroo; Uber Eats's receipt shows none.
  const above = date === undefined ? undefined : rows[date.index - 1];
  const named = above === undefined ? undefined : wordsFrom(above.words, column);
  const title = named === undefined ? '' : cleanText(named.text);
  const datesOrder = above !== undefined && ORDER_EVENT.test(above.key) && dates.some(({ row }) => row === above);
  const usable = above !== undefined && above.price === undefined && /\p{L}/u.test(title) && !datesOrder;
  if (usable && named !== undefined && !ORDER_NUMBER.test(title) && !STATUS_BAR.test(title) && !HEADING.test(above.key)) {
    keep(named.box, { role: 'title', text: cutText(title, MAX_RECEIPT_TEXT_LENGTH) });
  }

  const sorted = read.sort((left, right) => left.top - right.top).map(({ row }) => row);
  return {
    status: sorted.length > 0 ? 'read' : 'unrecognized',
    platform,
    rows: sorted.slice(0, MAX_ROWS),
  };
}

/** The price of each of the `quantity` lines a dish ordered several times makes: equal, the cents left over going to the first lines. */
export function splitLinePrice(price: Cents, quantity: number): Cents[] {
  const each = Math.floor(price / quantity);
  const left = price - each * quantity;
  return Array.from({ length: quantity }, (_, index) => (each + (index < left ? 1 : 0)) as Cents);
}
