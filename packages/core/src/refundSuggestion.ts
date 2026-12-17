import { scoreOf, titleWords, wordsOf } from './titleMatch.ts';

/** Most expenses offered for a title: more would not fit on two lines of a phone with the way to the others. */
export const MAX_REFUND_SUGGESTIONS = 2;

/**
 * The expenses an income most likely gives money back on, from its title as typed. `expenses`, given from the newest to the oldest, leaves out those
 * with nothing left to give back; their words are read once, the suggestion running at each key.
 *
 * An expense must share a word with the title, the last one typed as the start of a word. One word is enough, unlike the suggestion of the tags:
 * « Remboursement chalet » finds « Chalet ». Most words met first, then the largest part of the expense's own words met, so that « Caution chalet »
 * gives « Chalet » before « Caution voiture », then the newest.
 */
export function refundSuggester<T extends { readonly title: string }>(expenses: readonly T[]): (title: string) => T[] {
  const indexed = expenses.map((expense) => ({ expense, words: wordsOf([expense.title]), own: new Set(titleWords(expense.title, true).whole) }));
  return (typed) => {
    const title = titleWords(typed, false);
    return indexed
      .flatMap(({ expense, words, own }) => {
        const score = scoreOf(title, words);
        return score === undefined ? [] : [{ expense, ...score, part: score.matched / Math.max(own.size, 1) }];
      })
      .toSorted((a, b) => (a.exact !== b.exact ? b.exact - a.exact : a.matched !== b.matched ? b.matched - a.matched : b.part - a.part))
      .slice(0, MAX_REFUND_SUGGESTIONS)
      .map(({ expense }) => expense);
  };
}
