import { withoutAccents } from './text.ts';

/**
 * A price read at the end of a row, in cents, whether a minus sign came before it (a discount), and whether a space set the minus apart: the
 * engine reading it as a word, or a dash between a dish's name and its price.
 */
export interface ReadPrice {
  readonly cents: number;
  readonly negative: boolean;
  readonly apart: boolean;
}

// A price closing the text, after a space, a colon or the start: “12,90 €”, “12.90€”, “2,49 E” (the euro sign read as an E), “-5,00 €” or “- 5,00 €” (the engine reading the minus as a word). Without a
// separator, three to six digits only before a euro sign, the last two being the cents: “1290 €”, “1650 €”. A malformed price (“16,250 €”) or one
// glued to a letter (“S5,99 €”) is refused rather than guessed, so that the other reading of the capture decides.
const PRICE_AT_END = /(?:^|[\s:])([-\u2212\u2013\u2014]\s?)?(\d{1,4}[,.]\d{2}|\d{1,3} \d{2}(?= ?[€E]$)|\d{3,6}(?= ?[€E]$))(?: ?[€E])?$/u;

// A price between brackets, “(1,00 €)”: the extra of an option, already counted in its dish; a space after its comma where a sentence's lines
// were joined (“(1, 00 €)”).
const PRICE_IN_BRACKETS = /\(\s*[-+]?\d{1,4}[,.]\s?\d{2}\s*[€E]?\s*\)/gu;

/** An option's extra closing a row, “+1,00 €”: already in its dish's price, even when written in the column of the prices. */
export const EXTRA_AT_END = /\+\s?\d{1,4}[,.]\d{2}\s?[€E]?\s*$/u;

function cents(digits: string): number {
  const plain = digits.replace(/[ ,.]/gu, '');
  return Number.parseInt(plain, 10);
}

/** The price closing `text`, if any, and the text before it. */
export function readTrailingPrice(text: string): { readonly price: ReadPrice; readonly rest: string } | undefined {
  const trimmed = text.trimEnd();
  const match = PRICE_AT_END.exec(trimmed);
  const digits = match?.[2];
  if (match === null || digits === undefined) {
    return undefined;
  }
  const rest = trimmed.slice(0, match.index);
  // The end of a price cut by a space (“16, 250 €”), not a price of its own.
  if (/\d[,.]\s*$/u.test(rest)) {
    return undefined;
  }
  const sign = match[1];
  return { price: { cents: cents(digits), negative: sign !== undefined, apart: sign !== undefined && sign.length > 1 }, rest };
}

/**
 * The price a row ends with, and the text before it. When two prices close the row (a struck-out price, then the price paid), the smaller one is
 * kept: the struck-out price is the higher.
 */
export function readRowPrice(text: string): { readonly price: ReadPrice; readonly rest: string } | undefined {
  const last = readTrailingPrice(text);
  if (last === undefined) {
    return undefined;
  }
  const before = readTrailingPrice(last.rest);
  if (before?.price.negative !== last.price.negative) {
    return last;
  }
  return { price: before.price.cents < last.price.cents ? before.price : last.price, rest: before.rest };
}

// “2 x ”, “2x ”, “2 ×” or a lone “2 ” before a dish's name: Deliveroo writes the x, Uber Eats only the number.
const QUANTITY = /^(\d{1,2})(?:\s*[x×X])?\s+(?=\S)/u;

/** The quantity opening a dish's row, and the text after it; `undefined` when the row has none, or 0. */
export function readQuantity(text: string): { readonly quantity: number; readonly rest: string } | undefined {
  const match = QUANTITY.exec(text);
  const digits = match?.[1];
  if (match === null || digits === undefined) {
    return undefined;
  }
  const quantity = Number.parseInt(digits, 10);
  return quantity > 0 ? { quantity, rest: text.slice(match[0].length) } : undefined;
}

// A word that carries no letter nor digit: an icon read as a sign, a bullet, a bar between an option's group and its choice.
const NO_LETTER = /^[^\p{L}\p{N}]+$/u;

/** The text without the signs an icon or a bullet leaves at its ends and without bars or bullets inside, spaces normalized. */
export function cleanText(text: string): string {
  const words = text.split(/\s+/u).filter((word) => word !== '' && !/^[|•·]+$/u.test(word));
  const first = words.findIndex((word) => !NO_LETTER.test(word));
  const last = words.findLastIndex((word) => !NO_LETTER.test(word));
  return words.slice(first, last + 1).join(' ');
}

// The bar between an option's group and its choice, read as a word: Deliveroo's « SAUCE | Barbecue ».
const GROUP_BAR = /(?:^|\s)\|(?:\s|$)/u;
const UP_TO_GROUP_BAR = /^.*(?:^|\s)\|(?:\s|$)/u;

/** Whether a row shows an option's group and its choice, « SAUCE | Barbecue », never the name of a dish. */
export function hasGroupBar(text: string): boolean {
  return GROUP_BAR.test(text);
}

/** The text of an option without the prices it shows, which are already counted in its dish, nor the group of its choice (« SAUCE | »). */
export function optionText(text: string): string {
  const withoutBrackets = text.replace(UP_TO_GROUP_BAR, '').replace(PRICE_IN_BRACKETS, ' ').replace(EXTRA_AT_END, '');
  return cleanText(readRowPrice(withoutBrackets)?.rest ?? withoutBrackets).replaceAll(' ,', ',');
}

// A word of one or two characters mixing a letter or a digit with a sign, « Æ# », « à) », « Q. »: an emoji read as text. Only at the ends of a
// choice, and never with the signs a menu writes in a short word (« 0% », « n° », « +1 », « l’ », « 2-3 »); a letter alone, which an emoji is also
// read as, could be a word and stays.
const EMOJI_WORD = /^(?=.*[\p{L}\p{N}])(?=.*[^\p{L}\p{N}'’%°+-])\S{1,2}$/u;
// A comma between two choices, not in a number (« 0,5 L »).
const CHOICE_COMMA = /,(?!\d)|(?<!\d),/u;

/** The choices an option's text lists, separated by commas, not those of a number, without the emoji read as text at their ends. */
export function choicesOf(text: string): string[] {
  return text.split(CHOICE_COMMA).flatMap((part) => {
    const words = cleanText(part).split(' ');
    const first = words.findIndex((word) => !EMOJI_WORD.test(word));
    const last = words.findLastIndex((word) => !EMOJI_WORD.test(word));
    const choice = cleanText(words.slice(first, last + 1).join(' '));
    return choice === '' ? [] : [choice];
  });
}

/** At most `max` characters, cut at the end of a word when there is one, without an ellipsis. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  // Never half of a character written with two code units (an emoji), which storage in UTF-8 would change.
  const last = text.charCodeAt(max - 1);
  const cut = text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : cut).trimEnd();
}

/** The text in lower case without accents, as keywords are compared. */
export function keyText(text: string): string {
  return withoutAccents(text).toLowerCase();
}

const MONTHS: Readonly<Record<string, number>> = {
  janv: 1,
  janvier: 1,
  fev: 2,
  fevr: 2,
  fevrier: 2,
  mars: 3,
  avr: 4,
  avril: 4,
  mai: 5,
  juin: 6,
  juil: 7,
  juillet: 7,
  aout: 8,
  sept: 9,
  septembre: 9,
  oct: 10,
  octobre: 10,
  nov: 11,
  novembre: 11,
  dec: 12,
  decembre: 12,
};

// “4 décembre 2026”, “1er déc.”, “22 juil 2025”, on a key text (lower case, without accents).
const DAY_MONTH = /(?:^|[^\p{L}\p{N}])(\d{1,2})(?:er)?\s+(\p{L}+)\.?(?:\s+(\d{4}))?(?!\p{L})/gu;
const RELATIVE = /(?:^|[^\p{L}])(hier|aujourd\s?['’]?\s?hui)(?!\p{L})/u;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})/u;

function isoDay(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return undefined;
  }
  return date.toISOString().slice(0, 10);
}

function dayBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function validDay(text: string | undefined): string | undefined {
  const match = ISO_DAY.exec(text ?? '');
  if (match === null) {
    return undefined;
  }
  return isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

/**
 * The day a row gives, in ISO (`AAAA-MM-JJ`). Without a year, the latest such day that is not after the day the capture was taken (`captureDay`,
 * the start of an ISO date), or `today` without it. « Hier » and « Aujourd'hui » count from the day the capture was taken, not from the day of the
 * import; without it, no day.
 */
export function readDate(text: string, today: string, captureDay: string | undefined): string | undefined {
  const key = keyText(text);
  const relative = RELATIVE.exec(key);
  if (relative !== null) {
    const day = validDay(captureDay);
    return day === undefined || relative[1] !== 'hier' ? day : dayBefore(day);
  }
  const [found] = [...key.matchAll(DAY_MONTH)].flatMap((match) => {
    const month = MONTHS[String(match[2])];
    return month === undefined ? [] : [{ day: Number(match[1]), month, year: match[3] }];
  });
  if (found === undefined) {
    return undefined;
  }
  const { day, month } = found;
  if (found.year !== undefined) {
    return isoDay(Number(found.year), month, day);
  }
  const taken = validDay(captureDay);
  const todayDay = validDay(today);
  const latest = taken !== undefined && (todayDay === undefined || taken < todayDay) ? taken : todayDay;
  if (latest === undefined) {
    return undefined;
  }
  // Eight years reach back to a 29 February past a century that is no leap year.
  const year = Number(latest.slice(0, 4));
  return Array.from({ length: 9 }, (_, back) => isoDay(year - back, month, day)).find((candidate) => candidate !== undefined && candidate <= latest);
}
