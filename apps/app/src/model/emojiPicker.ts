import {
  type Emoji,
  type EmojiCatalog,
  type GroupEmoji,
  type PastOperation,
  searchWords,
  type StandardEmoji,
  suggestEmoji,
  type SuggestionSources,
} from '@la-pince/core';

import type { OperationView } from './group.ts';

/** How two emoji compare: one of Unicode by its characters, one of the group by its identifier. */
export const emojiKey = (emoji: Emoji): string => (typeof emoji === 'string' ? emoji : `group:${emoji.group}`);

/** The expenses of the group as the suggestion reads them, the oldest first: a reimbursement is not named by its title. */
export function historyOf(operations: readonly OperationView[]): PastOperation[] {
  return operations
    .filter((operation) => operation.kind === 'expense')
    .toReversed()
    .map(({ title, emoji }) => ({ title, emoji }));
}

/** Emoji shown under the title, beside the button that opens the picker. */
export const ROW_SIZE = 4;

/** Emoji offered in the sections « Pour « titre » » and « Fréquents » of the picker. */
export const SECTION_SIZE = 16;

export interface EmojiRow {
  readonly emoji: readonly Emoji[];
  /** The emoji saved with the expense: the one chosen, else the first suggested for the title; none without either, the default emoji showing. */
  readonly selected: Emoji | undefined;
  /** Nothing typed nor chosen yet: the emoji the group uses most, greyed, keep the row in its place until the first letter. */
  readonly faded: boolean;
}

/** The emoji in their order, each once. */
export function unique(emoji: readonly Emoji[]): Emoji[] {
  const seen = new Set<string>();
  return emoji.filter((candidate) => {
    const key = emojiKey(candidate);
    const first = !seen.has(key);
    seen.add(key);
    return first;
  });
}

const hasWords = (text: string) => searchWords(text).length > 0;

/** Whether a search typed in the picker looks for something: a text without a word (an emoji, a sign) shows the sections as without a search. */
export const isSearch = (query: string): boolean => hasWords(query);

/**
 * The row under the title (decision `docs/decisions/emoji.md`, point 3): those suggested for the title, then those the group uses most, so that
 * the row keeps its size whatever is typed; the emoji chosen keeps its place when the row shows it, else comes first. The first suggested is
 * selected until one is chosen.
 *
 * The rows of one set of sources: the emoji the group uses most are read once, and the last row is kept, a form reading it several times a
 * render, each read going through every expense of the group (some 3 ms for 2,700 on a laptop).
 */
export function emojiRows(sources: SuggestionSources): (title: string, chosen: Emoji | undefined) => EmojiRow {
  let frequent: Emoji[] | undefined;
  let last: { readonly title: string; readonly chosen: Emoji | undefined; readonly row: EmojiRow } | undefined;
  return (title, chosen) => {
    if (last?.title === title && last.chosen === chosen) {
      return last.row;
    }
    frequent ??= suggestEmoji('', sources);
    const suggested = hasWords(title) ? suggestEmoji(title, sources) : [];
    const offered = unique([...suggested, ...frequent]).slice(0, ROW_SIZE);
    // A touch on an emoji of the row leaves it under the finger.
    const shown = chosen === undefined || offered.some((emoji) => emojiKey(emoji) === emojiKey(chosen)) ? offered : [chosen, ...offered];
    const row = {
      emoji: shown.slice(0, ROW_SIZE),
      selected: chosen ?? suggested[0],
      faded: chosen === undefined && !hasWords(title),
    };
    last = { title, chosen, row };
    return row;
  };
}

/** A section of the picker, in its order: what the title suggests, what the group uses, its own emoji, then those of Unicode; or what a search finds. */
export type PickerSection =
  | { readonly kind: 'title' | 'frequent' | 'group' | 'foundGroup' | 'found'; readonly emoji: readonly Emoji[] }
  | { readonly kind: 'standard'; readonly section: number; readonly emoji: readonly StandardEmoji[] };

// Sections of Unicode by emoji of the catalog, read once per catalog.
const sectionsOf = new WeakMap<EmojiCatalog, PickerSection[]>();
function standardSections(catalog: EmojiCatalog): PickerSection[] {
  const known = sectionsOf.get(catalog);
  if (known !== undefined) {
    return known;
  }
  const sections = catalog.sections
    .map((_, section) => ({
      kind: 'standard' as const,
      section,
      emoji: catalog.emoji.filter((entry) => entry.section === section).map((entry) => entry.emoji),
    }))
    .filter((section) => section.emoji.length > 0);
  sectionsOf.set(catalog, sections);
  return sections;
}

/**
 * The sections of the picker (decision `docs/decisions/emoji.md`, point 4), empty ones left out: with a search, the emoji of the group then those of
 * Unicode that it finds, in French or in English; without, what the title suggests, the most used, the emoji of the group alive, then the sections
 * of Unicode, which wait for the catalog. `excluded`, an emoji the picker must not offer (an emoji of the group that another one replaces).
 */
export function pickerSections(title: string, query: string, sources: SuggestionSources, excluded?: Emoji): PickerSection[] {
  const { groupEmoji, catalog } = sources;
  const sections: PickerSection[] = isSearch(query)
    ? searchSections(query, groupEmoji, catalog)
    : [
        { kind: 'title', emoji: hasWords(title) ? suggestEmoji(title, sources).slice(0, SECTION_SIZE) : [] },
        { kind: 'frequent', emoji: suggestEmoji('', sources).slice(0, SECTION_SIZE) },
        { kind: 'group', emoji: groupEmoji.filter((emoji) => emoji.deleted !== true).map((emoji) => ({ group: emoji.id })) },
        ...(catalog === undefined ? [] : standardSections(catalog)),
      ];
  const kept = excluded === undefined ? sections : sections.map((section) => withoutEmoji(section, emojiKey(excluded)));
  return kept.filter((section) => section.emoji.length > 0);
}

function withoutEmoji(section: PickerSection, key: string): PickerSection {
  return section.kind === 'standard'
    ? { ...section, emoji: section.emoji.filter((emoji) => emoji !== key) }
    : { ...section, emoji: section.emoji.filter((emoji) => emojiKey(emoji) !== key) };
}

function searchSections(query: string, groupEmoji: readonly GroupEmoji[], catalog: EmojiCatalog | undefined): PickerSection[] {
  const found = suggestEmoji(query, { history: [], groupEmoji, catalog });
  return [
    { kind: 'foundGroup', emoji: found.filter((emoji) => typeof emoji !== 'string') },
    { kind: 'found', emoji: found.filter((emoji) => typeof emoji === 'string') },
  ];
}

// French names of the emoji of a catalog, read once per catalog.
const namesOf = new WeakMap<EmojiCatalog, ReadonlyMap<string, readonly string[]>>();

/** What an emoji is called: an emoji of the group by its name, one of Unicode by its French name, the emoji itself while the catalog is not loaded. */
export function emojiName(emoji: Emoji, groupEmoji: readonly GroupEmoji[], catalog: EmojiCatalog | undefined): string {
  if (typeof emoji !== 'string') {
    return groupEmoji.find((entry) => entry.id === emoji.group)?.name ?? '';
  }
  if (catalog === undefined) {
    return emoji;
  }
  let names = namesOf.get(catalog);
  if (names === undefined) {
    names = new Map(catalog.emoji.map((entry) => [entry.emoji, entry.fr]));
    namesOf.set(catalog, names);
  }
  return names.get(emoji)?.[0] ?? emoji;
}

// One code point, maybe followed by the selector that asks for the emoji's look.
const ONE_CHARACTER = /^.\uFE0F?$/u;

/**
 * The emoji of the catalog that this phone draws: an emoji newer than its font shows as an empty box, a sequence as its pieces. For each version of
 * Unicode, the first emoji of one character (a variation selector aside) is drawn by `draws`, from the newest; the catalog keeps the emoji of the
 * newest version drawn and before, a version without such an emoji (12.1, 13.1, 15.1: sequences only) following the one before it, whose sequences an
 * older font shows as their pieces. `draws` answering yes to all keeps the whole catalog.
 */
export function drawnCatalog(catalog: EmojiCatalog, draws: (emoji: string) => boolean): EmojiCatalog {
  const samples = new Map<number, string>();
  for (const entry of catalog.emoji) {
    if (!samples.has(entry.version) && ONE_CHARACTER.test(entry.emoji)) {
      samples.set(entry.version, entry.emoji);
    }
  }
  const newest = [...samples].toSorted(([a], [b]) => b - a).find(([, sample]) => draws(sample))?.[0];
  // None drawn at all (no font of emoji): nothing to compare with, the catalog stays whole.
  const missing = [...samples.keys()].filter((version) => newest !== undefined && version > newest).toSorted((a, b) => a - b)[0];
  return missing === undefined ? catalog : { ...catalog, emoji: catalog.emoji.filter((entry) => entry.version < missing) };
}

/** Whether pixels of a canvas, four values each, hold a color: a font that lacks an emoji draws it of a single grey, a box or nothing. */
export function hasColor(pixels: ArrayLike<number>): boolean {
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const [red, green, blue, alpha] = [pixels[index], pixels[index + 1], pixels[index + 2], pixels[index + 3]];
    if (alpha !== 0 && (red !== green || green !== blue)) {
      return true;
    }
  }
  return false;
}
