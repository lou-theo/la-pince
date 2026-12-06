import { withoutAccents, withoutInvisible } from './text.ts';

// How a title meets the words of a candidate, shared by the suggestion of the emoji and that of the tags, so that both read a title alike.

// Plural of French and English nouns: “-aux” for “-al” (“journaux”, but “bateaux”; “tuyaux” lost to “tuyau”, rare in expenses), else a final s or x, kept on words of three letters or less (“bus”, “gaz”),
// which a phone types whole anyway.
function singular(word: string): string {
  if (word.length > 4 && word.endsWith('aux') && !word.endsWith('eaux')) {
    return `${word.slice(0, -3)}al`;
  }
  return word.length > 3 && /[sx]$/.test(word) ? word.slice(0, -1) : word;
}

/**
 * Words of a text as the suggestion compares them: lower case, without accents nor invisible characters, split at anything but a letter or a digit
 * (“petit-déjeuner” gives two words), the plural taken off.
 */
export function searchWords(text: string): string[] {
  return (
    withoutAccents(withoutInvisible(text))
      .toLocaleLowerCase('fr-FR')
      // Ligatures are not accents, but typed apart on a keyboard (“boeuf”).
      .replaceAll('œ', 'oe')
      .replaceAll('æ', 'ae')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== '')
      .map(singular)
  );
}

/** How a candidate meets the title: the more title words it meets in full, then the more it meets at all, the higher. */
interface Score {
  readonly exact: number;
  readonly matched: number;
}

/**
 * Words of the title, the last one a prefix while it is being typed: “piz” already meets “pizza”. A title that ends with a space or one taken as
 * written in full (an import) compares every word whole.
 */
export interface TitleWords {
  readonly whole: readonly string[];
  readonly typed: string | undefined;
}

// Words that tie the others together (“courses de la semaine”), which the keywords of Unicode hold by chance: never compared once typed in full.
const LINKING_WORDS: ReadonlySet<string> = new Set([
  ...['a', 'au', 'aux', 'avec', 'd', 'de', 'des', 'du', 'en', 'et', 'l', 'la', 'le', 'les', 'pour', 'sur', 'un', 'une'],
  ...['and', 'for', 'of', 'the', 'with'],
]);

export function titleWords(title: string, complete: boolean): TitleWords {
  // Read on the text as compared, so that an invisible character or a decomposed accent at the end does not end the word being typed.
  const text = withoutAccents(withoutInvisible(title));
  const words = searchWords(text);
  const typing = !complete && /[\p{L}\p{N}]$/u.test(text);
  const whole = (typing ? words.slice(0, -1) : words).filter((word) => !LINKING_WORDS.has(word));
  return { whole, typed: typing ? words.at(-1) : undefined };
}

/** Score of a candidate known by these words, or `undefined` when it meets no word of the title. */
export function scoreOf(title: TitleWords, words: ReadonlySet<string>): Score | undefined {
  const exact = title.whole.filter((word) => words.has(word)).length + (title.typed !== undefined && words.has(title.typed) ? 1 : 0);
  const { typed } = title;
  const prefix = typed !== undefined && !words.has(typed) && [...words].some((word) => word.startsWith(typed)) ? 1 : 0;
  return exact + prefix === 0 ? undefined : { exact, matched: exact + prefix };
}

/** Whether a text known by these words holds every word of the title, the word being typed as the start of one of them. */
export function holdsEveryTypedWord(title: TitleWords, words: ReadonlySet<string>): boolean {
  const { typed } = title;
  return (
    title.whole.every((word) => words.has(word)) && (typed === undefined || words.has(typed) || [...words].some((word) => word.startsWith(typed)))
  );
}

export const wordsOf = (texts: readonly string[]): Set<string> => new Set(texts.flatMap(searchWords));
