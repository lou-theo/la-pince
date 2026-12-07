import {
  type Emoji,
  emojiKey,
  type GroupEmoji,
  type GroupEmojiId,
  MAX_EMOJI_IMAGE_SIDE,
  MAX_EMOJI_KEYWORD_LENGTH,
  MAX_EMOJI_KEYWORDS,
  memberNameKey,
  searchWords,
  suggestEmoji,
  type SuggestionSources,
} from '@la-pince/core';

import { shownEmoji } from './emojiDisplay.ts';
import { unique } from './emojiPicker.ts';
import type { OperationView } from './group.ts';

/** Where a picture is drawn in the square image of an emoji of the group: whole, centered, the rest of the square left transparent. */
export interface Fitted {
  /** Side of the square image, in pixels: the picture's longest side, `MAX_EMOJI_IMAGE_SIDE` at most. */
  readonly side: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Whether the picture was made smaller; a smaller one than the image is never enlarged. */
  readonly reduced: boolean;
}

/**
 * The picture of `width` × `height` fitted whole into the square of the image (decision `docs/decisions/emoji.md`, point 12): its longest side
 * brought down to `MAX_EMOJI_IMAGE_SIDE`, never up, the other in proportion, at least a pixel, centered; a logo in length keeps its margins.
 */
export function fitInSquare(width: number, height: number): Fitted {
  const longest = Math.max(width, height);
  const side = Math.min(longest, MAX_EMOJI_IMAGE_SIDE);
  const scaled = (length: number) => Math.max(1, Math.round((length * side) / longest));
  const fittedWidth = scaled(width);
  const fittedHeight = scaled(height);
  return {
    side,
    x: Math.floor((side - fittedWidth) / 2),
    y: Math.floor((side - fittedHeight) / 2),
    width: fittedWidth,
    height: fittedHeight,
    reduced: side < longest,
  };
}

// An edge counts as a background when this share of its pixels is opaque or nearly (alpha 250 of 255 at least): a cut-out picture leaves most of
// its edge transparent, a photo none of it (decision `docs/decisions/emoji.md`, point 20).
const OPAQUE_ALPHA = 250;
const OPAQUE_SHARE = 0.9;

/**
 * Whether the picture drawn at `fitted` in the square image, whose pixels are `rgba` (4 bytes each, rows of `fitted.side`), has a background: at
 * least 90 % of the pixels along its edge opaque. Said as a warning, which never blocks the import.
 */
export function hasOpaqueEdges(rgba: Uint8ClampedArray, fitted: Fitted): boolean {
  const { side, x, y, width, height } = fitted;
  const alphaAt = (column: number, row: number) => rgba[(row * side + column) * 4 + 3] ?? 0;
  let edge = 0;
  let opaque = 0;
  const count = (column: number, row: number) => {
    edge += 1;
    if (alphaAt(column, row) >= OPAQUE_ALPHA) {
      opaque += 1;
    }
  };
  for (let column = x; column < x + width; column += 1) {
    count(column, y);
    if (height > 1) {
      count(column, y + height - 1);
    }
  }
  for (let row = y + 1; row < y + height - 1; row += 1) {
    count(x, row);
    if (width > 1) {
      count(x + width - 1, row);
    }
  }
  return opaque >= edge * OPAQUE_SHARE;
}

/** How an emoji of the group is used: the expenses that show it, and whether it is the icon of the group. */
export interface EmojiUse {
  readonly expenses: number;
  readonly icon: boolean;
}

const UNUSED: EmojiUse = { expenses: 0, icon: false };

// The uses of each list of operations, by the group's emoji and icon: the list of the group keeps its arrays until the group changes.
const usesOf = new WeakMap<
  readonly OperationView[],
  { readonly groupEmoji: readonly GroupEmoji[]; readonly icon: Emoji | undefined; readonly uses: ReadonlyMap<GroupEmojiId, EmojiUse> }
>();

/**
 * The uses of each emoji of the group (decision `docs/decisions/emoji.md`, point 20): the expenses that show it, those whose emoji was
 * deleted for it and those waiting to be sent included, reimbursements left out (they show 🤝); and the icon of the group, deleted for it included.
 * An emoji absent from the map is not used. Computed once per list of operations, of emoji and icon: some 2,700 expenses go through it.
 */
export function emojiUses(
  operations: readonly OperationView[],
  groupEmoji: readonly GroupEmoji[],
  icon: Emoji | undefined,
): ReadonlyMap<GroupEmojiId, EmojiUse> {
  const kept = usesOf.get(operations);
  if (kept?.groupEmoji === groupEmoji && kept.icon === icon) {
    return kept.uses;
  }
  const uses = new Map<GroupEmojiId, EmojiUse>();
  for (const operation of operations) {
    const shown = shownEmoji(operation, groupEmoji);
    if (shown !== undefined && typeof shown !== 'string') {
      const use = uses.get(shown.group) ?? UNUSED;
      uses.set(shown.group, { ...use, expenses: use.expenses + 1 });
    }
  }
  const iconShown = icon === undefined ? undefined : shownEmoji({ kind: 'expense', emoji: icon }, groupEmoji);
  if (iconShown !== undefined && typeof iconShown !== 'string') {
    uses.set(iconShown.group, { ...(uses.get(iconShown.group) ?? UNUSED), icon: true });
  }
  usesOf.set(operations, { groupEmoji, icon, uses });
  return uses;
}

/** The use of an emoji in the map of `emojiUses`, none when absent. */
export const emojiUseOf = (uses: ReadonlyMap<GroupEmojiId, EmojiUse>, id: GroupEmojiId): EmojiUse => uses.get(id) ?? UNUSED;

const collator = new Intl.Collator('fr-FR', { sensitivity: 'base', numeric: true });

/** The emoji of the group alive, in the order of their names, accents and case aside: as a list of names reads. */
export function aliveByName(groupEmoji: readonly GroupEmoji[]): GroupEmoji[] {
  return groupEmoji.filter((emoji) => emoji.deleted !== true).toSorted((a, b) => collator.compare(a.name, b.name));
}

/**
 * The emoji among `emoji` whose name or keywords hold every word searched, each as the start of one of their words, as the suggestion compares
 * them (case, accents and plural aside): « tet bas » finds « Tête de Basile ». A search without a word keeps them all.
 */
export function searchGroupEmoji(emoji: readonly GroupEmoji[], query: string): GroupEmoji[] {
  const searched = searchWords(query);
  return emoji.filter((candidate) => {
    const words = [candidate.name, ...candidate.keywords].flatMap(searchWords);
    return searched.every((word) => words.some((own) => own.startsWith(word)));
  });
}

/**
 * The emoji of the group alive, other than `self`, that already has the name, compared as the server does (`memberNameKey`: case, accents,
 * invisible characters and spaces at the ends aside), or `undefined`.
 */
export function nameTakenBy(name: string, groupEmoji: readonly GroupEmoji[], self?: GroupEmojiId): GroupEmoji | undefined {
  const key = memberNameKey(name);
  return key === '' ? undefined : groupEmoji.find((emoji) => emoji.deleted !== true && emoji.id !== self && memberNameKey(emoji.name) === key);
}

/**
 * The keywords with `typed` added at the end, trimmed and cut to the longest a keyword may be; unchanged for an empty text, for a keyword already
 * there (compared as names are), or once the list holds as many as the server takes.
 */
export function addKeyword(keywords: readonly string[], typed: string): readonly string[] {
  // Cut by characters, as the server counts them, never inside one.
  const keyword = Array.from(typed.trim()).slice(0, MAX_EMOJI_KEYWORD_LENGTH).join('').trim();
  const key = memberNameKey(keyword);
  if (key === '' || keywords.length >= MAX_EMOJI_KEYWORDS || keywords.some((kept) => memberNameKey(kept) === key)) {
    return keywords;
  }
  return [...keywords, keyword];
}

/** Emoji offered at most to replace an emoji of the group being deleted, beside « Aucun emoji ». */
export const REPLACEMENT_CHOICES = 5;

/**
 * The emoji offered to replace `deleted` (decision `docs/decisions/emoji.md`, point 20): those the suggestion finds for its name, then for each of
 * its keywords, then those the group uses most, each once and never `deleted` itself; `chosen`, picked from the whole picker, comes first when they
 * leave it out, so that the choice made shows. Nothing is chosen for the person: a deletion rewrites what expenses show.
 */
export function replacementChoices(deleted: GroupEmoji, sources: SuggestionSources, chosen?: Emoji): Emoji[] {
  const self = emojiKey({ group: deleted.id });
  const suggested = [deleted.name, ...deleted.keywords].flatMap((text) => suggestEmoji(text, sources, true));
  const offered = unique([...suggested, ...suggestEmoji('', sources)])
    .filter((emoji) => emojiKey(emoji) !== self)
    .slice(0, REPLACEMENT_CHOICES);
  if (chosen === undefined || offered.some((emoji) => emojiKey(emoji) === emojiKey(chosen))) {
    return offered;
  }
  return [chosen, ...offered.slice(0, REPLACEMENT_CHOICES - 1)];
}
