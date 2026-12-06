import { type Emoji, emojiKey } from './emoji.ts';
import type { TagId, TagTypeId } from './ids.ts';
import { knownTags, type RevisionTags, type Tag, type TagType } from './tags.ts';
import { holdsEveryTypedWord, scoreOf, titleWords, wordsOf } from './titleMatch.ts';

/** Fewest past expenses of the title that must carry a tag for it to be preselected. */
export const PRESELECTION_MIN_EXPENSES = 2;
/** Least share of the past expenses of the title carrying a tag of the type that must carry this one for it to be preselected. */
export const PRESELECTION_SHARE = 0.75;
/** Most days between two expenses for the date of one to weigh for the tag of the other. */
export const NEARBY_DAYS = 3;

// Weights of a past expense of the title that carries a candidate, guessed (decision `docs/decisions/etiquettes.md`, point 9): the title votes, the
// other signals only add to its vote. A keyword or the name of the tag met in the title weighs as much as one past expense.
const TITLE_VOTE = 1;
const SAME_EMOJI = 0.5;
const NEARBY_DATE = 0.5;
const SAME_WEEKDAY = 0.25;
const BOTH_FROM_RECEIPT = 0.25;
const KEYWORD_MET = 1;

/** An earlier expense of the group, given from the oldest to the newest. */
export interface PastExpense {
  readonly title: string;
  /** Day of the expense, `YYYY-MM-DD`. */
  readonly date: string;
  /** Compared as given: resolved by the caller (`resolveEmoji`), an emoji of the group replaced since meets its replacement. */
  readonly emoji?: Emoji | undefined;
  /** Entered from a receipt: its revision holds captures. */
  readonly fromReceipt: boolean;
  readonly tags?: RevisionTags | undefined;
}

/** The expense being entered, as the form holds it. */
export interface ExpenseDraft {
  readonly title: string;
  /** Day of the expense, `YYYY-MM-DD`. */
  readonly date: string;
  readonly emoji?: Emoji | undefined;
  readonly fromReceipt: boolean;
}

export interface TagSources {
  readonly history: readonly PastExpense[];
  readonly tagTypes: readonly TagType[];
  readonly tags: readonly Tag[];
}

/** The tag offered for one type: chosen by the app when `preselected`, else only suggested. */
export interface TagSuggestion {
  readonly type: TagTypeId;
  readonly tag: TagId;
  readonly preselected: boolean;
}

const DAY_MS = 86_400_000;
// A day of `YYYY-MM-DD` read as UTC midnight: whole days apart, whatever the time zone of the phone.
const dayOf = (date: string) => Math.round(Date.parse(date) / DAY_MS);
// Brought back to 0 to 6 for the days before 1970, negative, so that one weekday always gives one number.
const weekdayOf = (day: number) => ((day % 7) + 7) % 7;

interface IndexedExpense {
  readonly words: ReadonlySet<string>;
  readonly day: number;
  readonly emoji: string | undefined;
  readonly fromReceipt: boolean;
  readonly tags: RevisionTags;
}

/**
 * The suggestion of tags for one set of sources: the words of each past expense and of each tag are read once, the suggestion running at each
 * change of the title, the emoji or the date. The caller leaves out of `history` the reimbursements, the deleted operations and the expense being
 * edited.
 *
 * For each type alive, in its order, at most one tag (decision `docs/decisions/etiquettes.md`, points 8 to 10), from the past expenses whose title
 * holds every word typed, the last one as the start of a word, as for the emoji. Among those carrying a tag of the type, archived or not, a tag not
 * archived carried by at least `PRESELECTION_MIN_EXPENSES` of them and `PRESELECTION_SHARE` is preselected. Else the tag not archived of best score
 * is suggested: each of those expenses votes for its tag, more when it shares the emoji, a nearby date, the weekday or a receipt with the draft, and
 * a keyword or the name of the tag met in the title adds a vote; ties go to the tag used most recently, then to the name. A title with no word
 * gives nothing. A tag or a type the group no longer has is ignored.
 */
export function tagSuggester(sources: TagSources): (draft: ExpenseDraft) => TagSuggestion[] {
  const history: readonly IndexedExpense[] = sources.history.map((expense) => ({
    words: wordsOf([expense.title]),
    day: dayOf(expense.date),
    emoji: expense.emoji === undefined ? undefined : emojiKey(expense.emoji),
    fromReceipt: expense.fromReceipt,
    tags: knownTags(expense.tags, sources),
  }));
  const lastUse = new Map<TagId, number>();
  history.forEach((expense, index) => {
    Object.values(expense.tags).forEach((tag) => lastUse.set(tag, index));
  });
  const offered = sources.tags.filter((tag) => !tag.archived).map((tag) => ({ tag, words: wordsOf([tag.name, ...tag.keywords]) }));

  return (draft) => {
    const title = titleWords(draft.title, false);
    if (title.whole.length === 0 && title.typed === undefined) {
      return [];
    }
    const past = history.filter((expense) => holdsEveryTypedWord(title, expense.words));
    const draftDay = dayOf(draft.date);
    const draftEmoji = draft.emoji === undefined ? undefined : emojiKey(draft.emoji);
    const weightOf = (expense: IndexedExpense) =>
      TITLE_VOTE +
      (draftEmoji !== undefined && expense.emoji === draftEmoji ? SAME_EMOJI : 0) +
      (Math.abs(expense.day - draftDay) <= NEARBY_DAYS ? NEARBY_DATE : 0) +
      (weekdayOf(expense.day) === weekdayOf(draftDay) ? SAME_WEEKDAY : 0) +
      (draft.fromReceipt && expense.fromReceipt ? BOTH_FROM_RECEIPT : 0);

    return sources.tagTypes.flatMap<TagSuggestion>(({ id: type }) => {
      // Past expenses of the title carrying a tag of the type, archived or not, and the votes of each tag.
      let carrying = 0;
      const votes = new Map<TagId, { count: number; weight: number }>();
      for (const expense of past) {
        // Own fields only: a type may be named after a field every object inherits (`constructor`).
        const tag = Object.hasOwn(expense.tags, type) ? expense.tags[type] : undefined;
        if (tag !== undefined) {
          carrying += 1;
          const known = votes.get(tag) ?? { count: 0, weight: 0 };
          votes.set(tag, { count: known.count + 1, weight: known.weight + weightOf(expense) });
        }
      }
      const candidates = offered.filter(({ tag }) => tag.type === type);
      const preselected = candidates.find(({ tag }) => {
        const count = votes.get(tag.id)?.count ?? 0;
        return count >= PRESELECTION_MIN_EXPENSES && count >= PRESELECTION_SHARE * carrying;
      });
      if (preselected !== undefined) {
        return [{ type, tag: preselected.tag.id, preselected: true }];
      }
      const best = candidates
        .map(({ tag, words }) => ({ tag, score: (votes.get(tag.id)?.weight ?? 0) + (scoreOf(title, words) === undefined ? 0 : KEYWORD_MET) }))
        .filter(({ score }) => score > 0)
        .toSorted((a, b) => {
          if (a.score !== b.score) {
            return b.score - a.score;
          }
          const used = (lastUse.get(b.tag.id) ?? -1) - (lastUse.get(a.tag.id) ?? -1);
          return used === 0 ? a.tag.name.localeCompare(b.tag.name, 'fr') : used;
        })
        .at(0);
      return best === undefined ? [] : [{ type, tag: best.tag.id, preselected: false }];
    });
  };
}
