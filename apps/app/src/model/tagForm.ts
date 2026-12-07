import {
  type Emoji,
  emojiKey,
  type GroupEmoji,
  type OperationId,
  type PastExpense,
  type RevisionTags,
  type Tag,
  type TagId,
  tagSuggester,
  type TagSuggestion,
  type TagType,
  type TagTypeId,
} from '@la-pince/core';

import { resolvedEmoji } from './emojiDisplay.ts';
import type { OperationView } from './group.ts';
import { archivedTagsOf, byRecentUse, liveTagsOf, nameTakenBy, newTagName, searchTags, type TagUses } from './tags.ts';

/**
 * What the form keeps of the tags, by type: a tag chosen, or `null` for a type whose tag was taken out, which then takes no preselection while the
 * form is open, whatever the title (decision `docs/decisions/etiquettes.md`, point 23). A type without an entry follows the suggestion, which is never
 * kept: it is read again on the form as it stands, and on saving.
 */
export type TagChoices = Readonly<Record<TagTypeId, TagId | null>>;

/** The types of tag and the tags of the group, as the form reads them. */
export interface GroupTagLists {
  readonly tagTypes: readonly TagType[];
  readonly tags: readonly Tag[];
}

/**
 * The past expenses the suggestion learns from, the oldest first: no reimbursement, nor the expense being changed; each with its emoji as shown
 * (an emoji of the group replaced since meets its replacement), its tags and whether its revision holds captures.
 */
export function tagHistory(operations: readonly OperationView[], groupEmoji: readonly GroupEmoji[], editing: OperationId): PastExpense[] {
  return operations
    .filter((operation) => operation.kind === 'expense' && operation.id !== editing)
    .toReversed()
    .map((operation) => ({
      title: operation.title,
      date: operation.date,
      emoji: operation.emoji === undefined ? undefined : resolvedEmoji(operation.emoji, groupEmoji),
      fromReceipt: operation.captures !== undefined,
      tags: operation.tags,
    }));
}

/** The expense being typed, as the suggestion reads it. */
export interface TagDraft {
  readonly title: string;
  readonly date: string;
  /** The emoji the form would save, resolved. */
  readonly emoji: Emoji | undefined;
  readonly fromReceipt: boolean;
}

/** What the suggestion of a form reads of the group. */
export interface GroupTagSources extends GroupTagLists {
  readonly operations: readonly OperationView[];
  readonly groupEmoji: readonly GroupEmoji[];
}

/**
 * The suggestion of the form of `editing`, for one set of sources: the words of every past expense are read once, and the last result is kept, a
 * form reading it several times a render. Nothing without a type.
 */
export function tagSuggestions(group: GroupTagSources, editing: OperationId): (draft: TagDraft) => readonly TagSuggestion[] {
  const suggest =
    group.tagTypes.length === 0
      ? () => []
      : tagSuggester({ history: tagHistory(group.operations, group.groupEmoji, editing), tagTypes: group.tagTypes, tags: group.tags });
  let last: { readonly key: string; readonly suggestions: readonly TagSuggestion[] } | undefined;
  return (draft) => {
    const key = JSON.stringify([draft.title, draft.date, draft.emoji === undefined ? null : emojiKey(draft.emoji), draft.fromReceipt]);
    if (last?.key !== key) {
      last = { key, suggestions: suggest(draft) };
    }
    return last.suggestions;
  };
}

/** How a type shows its tag on the form: chosen by the app, offered, or chosen by me. */
export type TagSlotState = 'preselected' | 'suggested' | 'chosen';

/** The tag a type shows on the form, at most one. */
export interface TagSlot {
  readonly type: TagType;
  readonly tag: Tag;
  readonly state: TagSlotState;
}

/** What the slots of the form read, besides what was touched. */
export interface TagSlotSources extends GroupTagLists {
  readonly suggestions: readonly TagSuggestion[];
  /** A change of an expense preselects nothing, its suggestions only offered (decision `docs/decisions/etiquettes.md`, point 22). */
  readonly editing: boolean;
}

// Own fields only: the id of a type may be that of a field every object inherits (`constructor`).
const own = <T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined =>
  record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;

/** The tag of the group of this id, filed under this type, archived or not. */
const knownTag = (tags: readonly Tag[], type: TagTypeId, id: TagId) => tags.find((tag) => tag.id === id && tag.type === type);

/**
 * What each type of the group shows on the form, in the order of the types, a type showing nothing left out: the tag chosen; for a type whose tag
 * was taken out or whose tag chosen was deleted since, its suggestion, offered only, nothing being put there without a touch; else the suggestion,
 * preselected when the suggestion says so on a new expense.
 */
export function tagSlots(choices: TagChoices | undefined, sources: TagSlotSources): TagSlot[] {
  return sources.tagTypes.flatMap((type): TagSlot[] => {
    const choice = own(choices, type.id);
    const chosen = choice === undefined || choice === null ? undefined : knownTag(sources.tags, type.id, choice);
    if (chosen !== undefined) {
      return [{ type, tag: chosen, state: 'chosen' }];
    }
    const suggestion = sources.suggestions.find((candidate) => candidate.type === type.id);
    const tag = suggestion === undefined ? undefined : knownTag(sources.tags, type.id, suggestion.tag);
    if (suggestion === undefined || tag === undefined) {
      return [];
    }
    return [{ type, tag, state: suggestion.preselected && choice === undefined && !sources.editing ? 'preselected' : 'suggested' }];
  });
}

/** What a touch on the tag of a slot leaves: one chosen by the app or by me is taken out, its type then keeping it offered only; one offered is chosen. */
export function touchSlot(choices: TagChoices | undefined, slot: TagSlot): TagChoices {
  return { ...choices, [slot.type.id]: slot.state === 'suggested' ? slot.tag.id : null };
}

/** What a touch on a tag of the sheet leaves: the tag the type shows behaves as on the form, any other is chosen in its place. */
export function touchTag(choices: TagChoices | undefined, slots: readonly TagSlot[], tag: Tag): TagChoices {
  const slot = slots.find((candidate) => candidate.tag.id === tag.id);
  return slot === undefined ? { ...choices, [tag.type]: tag.id } : touchSlot(choices, slot);
}

/**
 * The tags saved with the expense, read on the form as it stands: those chosen that the group still has, or that the expense held when the form
 * opened (a tag created by another phone may be unknown here yet), then on a new expense the preselections of the types without a tag chosen.
 */
export function savedTags(choices: TagChoices | undefined, opened: TagChoices | undefined, sources: TagSlotSources): RevisionTags {
  const saved: Record<TagTypeId, TagId> = {};
  for (const [type, tag] of Object.entries(choices ?? {}) as [TagTypeId, TagId | null][]) {
    if (tag !== null && (knownTag(sources.tags, type, tag) !== undefined || own(opened, type) === tag)) {
      saved[type] = tag;
    }
  }
  for (const slot of tagSlots(choices, sources)) {
    if (slot.state === 'preselected') {
      saved[slot.type.id] = slot.tag.id;
    }
  }
  return saved;
}

/** The tags of a revision written from the form: those chosen, none for a reimbursement, and the field left out without one. */
export function revisionTagsOf(choices: TagChoices | undefined): RevisionTags | undefined {
  const tags = Object.fromEntries(Object.entries(choices ?? {}).filter((entry): entry is [TagTypeId, TagId] => entry[1] !== null));
  return Object.keys(tags).length === 0 ? undefined : tags;
}

/** What shows while the form shows no tag: the types of the group, the first as named, the others from a small letter (« Catégorie, événement »). */
export function tagPlaceholder(types: readonly TagType[]): string {
  return types.map((type, index) => (index === 0 ? type.name : type.name.charAt(0).toLocaleLowerCase('fr-FR') + type.name.slice(1))).join(', ');
}

/**
 * The tags of a type in the sheet, in the order it opens with: the tag the type shows first, then its suggestion when another is chosen, then the
 * others not archived, the last used first and those never used by name.
 */
export function sheetOrder(type: TagTypeId, tags: readonly Tag[], slot: TagSlot | undefined, suggestion: TagId | undefined, uses: TagUses): Tag[] {
  const head = [slot?.tag, tags.find((tag) => tag.id === suggestion && tag.type === type)].filter(
    (tag, index, all): tag is Tag => tag !== undefined && all.findIndex((other) => other?.id === tag.id) === index,
  );
  return [...head, ...byRecentUse(liveTagsOf(tags, type), uses).filter((tag) => !head.includes(tag))];
}

/** What a search of the sheet shows: the types with a tag found, then the types the name searched may be created in. */
export interface SheetSearch {
  readonly found: readonly { readonly type: TagType; readonly tags: readonly Tag[] }[];
  /** The name a tag created from the search would have. */
  readonly name: string;
  /** The types where no tag has that name, archived ones included: those it may be created in. */
  readonly creatable: readonly TagType[];
}

/**
 * A search of the sheet (decision `docs/decisions/etiquettes.md`, point 12): under each type in their order, the tags found, archived ones included,
 * those not archived first, the last used first, then the archived by name; a type without a tag found is left out.
 */
export function sheetSearch(group: GroupTagLists, query: string, uses: TagUses): SheetSearch {
  const matches = searchTags(group.tags, query);
  const name = newTagName(query);
  return {
    found: group.tagTypes
      .map((type) => ({ type, tags: [...byRecentUse(liveTagsOf(matches, type.id), uses), ...archivedTagsOf(matches, type.id)] }))
      .filter((section) => section.tags.length > 0),
    name,
    creatable: name === '' ? [] : group.tagTypes.filter((type) => nameTakenBy(group.tags, type.id, name) === undefined),
  };
}

/**
 * The tags of the sheet in the order it opened with, so that a touch never moves a tag under the finger: those of `opened` the group still has,
 * archived ones included (an archived tag taken out stays, to be chosen again), then any of `current` the sheet did not open with, in their order.
 */
export function keptOrder(opened: readonly TagId[], current: readonly Tag[], group: readonly Tag[]): Tag[] {
  const byId = new Map(group.map((tag) => [tag.id, tag]));
  const kept = opened.flatMap((id) => byId.get(id) ?? []);
  return [...kept, ...current.filter((tag) => !opened.includes(tag.id))];
}
