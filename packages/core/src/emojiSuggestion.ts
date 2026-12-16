import { z } from 'zod';

import { type Emoji, emojiKey, type StandardEmoji, standardEmojiSchema } from './emoji.ts';
import { type GroupEmoji, resolveEmoji } from './groupEmoji.ts';
import { holdsEveryTypedWord, scoreOf, type TitleWords, titleWords, wordsOf } from './titleMatch.ts';

/**
 * The standard emoji the app offers, written from emojibase by `pnpm generate` (`@la-pince/core/emoji-catalog.json`): the sections of the picker,
 * then each emoji in the order of Unicode with its section, the Unicode version that brought it, and its name then keywords in French and in English.
 */
export const emojiCatalogSchema = z.object({
  source: z.string(),
  sections: z.array(z.object({ fr: z.string(), en: z.string() })),
  emoji: z.array(
    z.object({
      emoji: standardEmojiSchema,
      section: z.int().nonnegative(),
      version: z.number().nonnegative(),
      fr: z.array(z.string()).min(1),
      en: z.array(z.string()).min(1),
    }),
  ),
});
export type EmojiCatalog = z.infer<typeof emojiCatalogSchema>;

/**
 * Words of expenses that the keywords of Unicode miss or get wrong (nothing for “resto”, “loyer” or “raclette”, clothes for “courses”), checked
 * before them. One word each, compared as `searchWords` gives it.
 */
export const HOUSE_WORDS: readonly (readonly [string, readonly string[]])[] = [
  ['🛒', ['courses', 'supermarché', 'épicerie', 'supérette', 'hypermarché', 'drive', 'groceries']],
  ['🍽️', ['restaurant', 'resto', 'dîner', 'déjeuner', 'repas', 'cantine', 'traiteur']],
  ['🍳', ['brunch', 'breakfast']],
  ['🍻', ['apéro', 'apéritif', 'bar', 'pinte', 'tournée']],
  ['🍺', ['bière', 'binouze', 'beer']],
  ['🍷', ['vin', 'pinard', 'wine', 'cave']],
  ['🍾', ['champagne', 'crémant']],
  ['🍕', ['pizza']],
  ['🥙', ['kebab', 'tacos', 'grec']],
  ['🥞', ['crêpe', 'galette', 'pancake']],
  ['🥘', ['tapas', 'paella']],
  ['🍔', ['burger', 'mcdo']],
  ['🍣', ['sushi', 'japonais', 'maki']],
  ['🍜', ['ramen', 'pho', 'nouilles']],
  ['🥗', ['salade']],
  ['🍝', ['pâtes']],
  ['🧀', ['fromage', 'raclette', 'fondue', 'tartiflette']],
  ['🍖', ['barbecue', 'bbq', 'grillade', 'viande', 'boucherie']],
  ['🥖', ['pain', 'baguette', 'boulangerie']],
  ['🥐', ['croissant', 'viennoiserie', 'chocolatine']],
  ['🍎', ['fruit', 'primeur']],
  ['🥦', ['légume']],
  ['🍦', ['glace', 'glacier']],
  ['🎂', ['gâteau', 'anniversaire', 'anniv', 'pâtisserie']],
  ['☕', ['café', 'coffee']],
  ['🎬', ['cinéma', 'ciné', 'film']],
  ['🎤', ['karaoké']],
  ['🎳', ['bowling']],
  ['🔐', ['escape']],
  // Before 🎲: “jeu vidéo” meets both.
  ['🎮', ['vidéo']],
  ['🎲', ['jeu']],
  ['🎵', ['concert', 'festival']],
  ['🎉', ['soirée', 'fête', 'teuf']],
  ['🎁', ['cadeau']],
  ['⛽', ['essence', 'carburant', 'gasoil', 'gazole', 'diesel', 'plein']],
  ['🛣️', ['péage', 'autoroute']],
  ['🅿️', ['parking', 'stationnement']],
  ['🚗', ['voiture']],
  ['🚆', ['train', 'sncf', 'tgv', 'ouigo']],
  ['✈️', ['avion', 'vol']],
  ['🚕', ['taxi', 'uber', 'vtc']],
  ['🚌', ['bus', 'car']],
  ['🚇', ['métro', 'navigo']],
  ['🚲', ['vélo']],
  ['⛵', ['bateau']],
  ['🏡', ['gîte', 'airbnb', 'location', 'logement']],
  ['🏨', ['hôtel']],
  ['⛺', ['camping']],
  ['⛷️', ['ski', 'forfait']],
  ['🏠', ['loyer', 'charges']],
  ['💡', ['électricité', 'edf']],
  ['💧', ['eau']],
  ['📶', ['internet', 'wifi', 'box']],
  ['📱', ['téléphone', 'mobile']],
  ['💊', ['pharmacie', 'médicament']],
  ['📰', ['journal', 'presse', 'magazine']],
  ['📚', ['livre', 'librairie']],
  ['🛍️', ['shopping', 'vêtement']],
  ['🎫', ['billet', 'ticket', 'entrée']],
  ['🧹', ['ménage']],
];

// The words of the catalog, read once per catalog: the suggestion runs at each letter typed.
const catalogWords = new WeakMap<EmojiCatalog, readonly { emoji: StandardEmoji; words: ReadonlySet<string> }[]>();
function indexOf(catalog: EmojiCatalog) {
  const known = catalogWords.get(catalog);
  if (known !== undefined) {
    return known;
  }
  const index = catalog.emoji.map((entry) => ({ emoji: entry.emoji, words: wordsOf([...entry.fr, ...entry.en]) }));
  catalogWords.set(catalog, index);
  return index;
}

/** Candidates that meet the title, best first, the order given kept between equals. */
function ranked<T>(title: TitleWords, candidates: readonly T[], words: (candidate: T) => ReadonlySet<string>): T[] {
  return candidates
    .flatMap((candidate) => {
      const score = scoreOf(title, words(candidate));
      return score === undefined ? [] : [{ candidate, score }];
    })
    .toSorted((a, b) => (b.score.exact === a.score.exact ? b.score.matched - a.score.matched : b.score.exact - a.score.exact))
    .map(({ candidate }) => candidate);
}

const houseWords = HOUSE_WORDS.map(([emoji, words]) => ({ emoji: standardEmojiSchema.parse(emoji), words: wordsOf(words) }));

/** The emoji of a reimbursement, written by the import. */
export const REIMBURSEMENT_EMOJI: StandardEmoji = standardEmojiSchema.parse('🤝');

/** The emoji of an income. */
export const INCOME_EMOJI: StandardEmoji = standardEmojiSchema.parse('💰');

/** An earlier operation of the group: its title, and its emoji when it has one. Given from the oldest to the newest. */
export interface PastOperation {
  readonly title: string;
  readonly emoji?: Emoji | undefined;
}

export interface SuggestionSources {
  readonly history: readonly PastOperation[];
  readonly groupEmoji: readonly GroupEmoji[];
  /** Absent while the app has not loaded it: the other sources still answer. */
  readonly catalog?: EmojiCatalog | undefined;
}

/** Emoji of the past operations, the most used first, then the most recently used; each followed to its replacement, those deleted for none left out. */
function byUse(operations: readonly PastOperation[], groupEmoji: readonly GroupEmoji[]): Emoji[] {
  const uses = new Map<string, { emoji: Emoji; count: number; last: number }>();
  operations.forEach((operation, index) => {
    const emoji = operation.emoji === undefined ? undefined : resolveEmoji(operation.emoji, groupEmoji);
    if (emoji !== undefined) {
      const known = uses.get(emojiKey(emoji));
      uses.set(emojiKey(emoji), { emoji, count: (known?.count ?? 0) + 1, last: index });
    }
  });
  return [...uses.values()].toSorted((a, b) => (b.count === a.count ? b.last - a.last : b.count - a.count)).map(({ emoji }) => emoji);
}

/**
 * Emoji suggested for an operation from its title, best first, each once (decision `docs/decisions/emoji.md`, point 5): those of the earlier operations
 * of the group whose title holds every word typed, then the emoji of the group by their name and keywords, then the words of expenses of
 * `HOUSE_WORDS`, then the names and keywords of Unicode in French and in English. An empty title gives the emoji the group uses most. While the title
 * is being typed its last word is a prefix; `complete` compares it whole, for a title written in full.
 */
export function suggestEmoji(title: string, sources: SuggestionSources, complete = false): Emoji[] {
  const { history, groupEmoji, catalog } = sources;
  const words = titleWords(title, complete);
  if (words.whole.length === 0 && words.typed === undefined) {
    return byUse(history, groupEmoji);
  }
  // Every word typed must appear in the earlier title: “courses essence” brings back neither “courses” alone nor “essence” alone.
  const past = history.filter((operation) => holdsEveryTypedWord(words, wordsOf([operation.title])));
  const alive = groupEmoji.filter((emoji) => emoji.deleted !== true);
  const candidates: Emoji[] = [
    ...byUse(past, groupEmoji),
    ...ranked(words, alive, (emoji) => wordsOf([emoji.name, ...emoji.keywords])).map((emoji) => ({ group: emoji.id })),
    ...ranked(words, houseWords, (entry) => entry.words).map((entry) => entry.emoji),
    ...ranked(words, catalog === undefined ? [] : indexOf(catalog), (entry) => entry.words).map((entry) => entry.emoji),
  ];
  const seen = new Set<string>();
  return candidates.filter((emoji) => {
    const key = emojiKey(emoji);
    const first = !seen.has(key);
    seen.add(key);
    return first;
  });
}
