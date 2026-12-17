import {
  MAX_TAG_NAME_LENGTH,
  memberNameKey,
  type RevisionTags,
  searchWords,
  type Tag,
  type TagId,
  type TagType,
  type TagTypeId,
} from '@la-pince/core';

import type { ShownOperation } from './group.ts';
import type { TagChoice } from './listFilter.ts';

const collator = new Intl.Collator('fr-FR', { sensitivity: 'base', numeric: true });

/** Tags in the order of their names, accents and case aside: as a list of names reads. */
export const byName = (tags: readonly Tag[]): Tag[] => tags.toSorted((a, b) => collator.compare(a.name, b.name));

/** The tags of `type` not archived, in the order of their names: those the entry offers. */
export function liveTagsOf(tags: readonly Tag[], type: TagTypeId): Tag[] {
  return byName(tags.filter((tag) => tag.type === type && !tag.archived));
}

/** The archived tags of `type`, in the order of their names. */
export function archivedTagsOf(tags: readonly Tag[], type: TagTypeId): Tag[] {
  return byName(tags.filter((tag) => tag.type === type && tag.archived));
}

/** The tags not archived of the group, all types together: the count its line on the tab Le groupe shows. */
export const liveCount = (tags: readonly Tag[]): number => tags.filter((tag) => !tag.archived).length;

/**
 * The tags whose name or keywords hold every word searched, each as the start of one of their words, compared as the emoji of the group are (case,
 * accents and plural aside), archived ones included: a search finds them all, and says which are archived. A search without a word keeps them all.
 */
export function searchTags(tags: readonly Tag[], query: string): Tag[] {
  const searched = searchWords(query);
  return tags.filter((tag) => {
    const words = [tag.name, ...tag.keywords].flatMap(searchWords);
    return searched.every((word) => words.some((own) => own.startsWith(word)));
  });
}

/** How the expenses of the group use its tags: how many carry each, and where each was last used, 0 for the most recent expense. */
export interface TagUses {
  readonly expenses: ReadonlyMap<TagId, number>;
  readonly lastUsed: ReadonlyMap<TagId, number>;
}

const usesOf = new WeakMap<readonly ShownOperation[], TagUses>();

/**
 * The uses of each tag over the expenses of the group, newest first as the list holds them, those to complete and those waiting to be sent included; a reimbursement never
 * counts. Each expense names its tags as the group still has them (`OperationView.tags`), a tag or type unknown or deleted being left out. Computed
 * once per list of operations: some 2,700 expenses go through it.
 */
export function tagUses(operations: readonly ShownOperation[]): TagUses {
  const kept = usesOf.get(operations);
  if (kept !== undefined) {
    return kept;
  }
  const expenses = new Map<TagId, number>();
  const lastUsed = new Map<TagId, number>();
  for (const [index, operation] of operations.entries()) {
    if (operation.kind !== 'expense') {
      continue;
    }
    for (const tag of Object.values(operation.tags)) {
      expenses.set(tag, (expenses.get(tag) ?? 0) + 1);
      if (!lastUsed.has(tag)) {
        lastUsed.set(tag, index);
      }
    }
  }
  const uses = { expenses, lastUsed };
  usesOf.set(operations, uses);
  return uses;
}

/** How many expenses carry `tag`, 0 for one never used. */
export const expensesOf = (uses: TagUses, tag: TagId): number => uses.expenses.get(tag) ?? 0;

/** The expenses that carry `tag`, in the order of the list, counted as `tagUses` counts them: a reimbursement never. */
export const expensesCarrying = (operations: readonly ShownOperation[], tag: TagId): ShownOperation[] =>
  operations.filter((operation) => operation.kind === 'expense' && Object.values(operation.tags).includes(tag));

/** The tags with the last used first, then those never used in the order of their names (decision `docs/decisions/etiquettes.md`, point 12). */
export function byRecentUse(tags: readonly Tag[], uses: TagUses): Tag[] {
  const rank = (tag: Tag) => uses.lastUsed.get(tag.id) ?? Number.POSITIVE_INFINITY;
  // Sorted from the order of names, which a stable sort keeps among the tags never used.
  return byName(tags).toSorted((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)));
}

/**
 * The tag of `type`, archived ones included and other than `self`, that already has the name, compared as the server does (`memberNameKey`), or
 * `undefined`: a name is unique within its type only.
 */
export function nameTakenBy(tags: readonly Tag[], type: TagTypeId, name: string, self?: TagId): Tag | undefined {
  const key = memberNameKey(name);
  return key === '' ? undefined : tags.find((tag) => tag.type === type && tag.id !== self && memberNameKey(tag.name) === key);
}

/** A name as typed, ready to send: trimmed, and cut to the longest a name may be, by characters as the server counts them, never inside one. */
export const cleanTagName = (typed: string): string => Array.from(typed.trim()).slice(0, MAX_TAG_NAME_LENGTH).join('').trim();

/**
 * The name of a tag created from a search, ready to send: a first word typed all in lower case takes a capital (« lac » makes « Lac »), one with a
 * capital of its own staying as typed (« iPhone »).
 */
export const newTagName = (typed: string): string => {
  const trimmed = typed.trim();
  const first = trimmed.replace(/\s.*$/su, '');
  return cleanTagName(first === first.toLocaleLowerCase('fr-FR') ? trimmed.charAt(0).toLocaleUpperCase('fr-FR') + trimmed.slice(1) : trimmed);
};

/** The names of the types of the group in their order, as its line on the tab Le groupe says them: « Catégorie, Événement ». */
export const typeNames = (types: readonly TagType[]): string => types.map((type) => type.name).join(', ');

/** The types and tags of a group, as the view gives them. */
interface TaggedGroup {
  readonly tagTypes: readonly TagType[];
  readonly tags: readonly Tag[];
}

/** A tag of an expense as the screens show it, with the type that gives its colour. */
export interface TypedTag {
  readonly type: TagType;
  readonly tag: Tag;
}

/**
 * The tags of an expense in the order of the types of the group, as its detail shows them (decision `docs/decisions/etiquettes.md`, point 14);
 * `tags` already read against the group (`knownTags`), a tag the group does not have being left out all the same.
 */
export function typedTags(tags: RevisionTags, group: TaggedGroup): TypedTag[] {
  return group.tagTypes.flatMap((type) => {
    const tag = group.tags.find((candidate) => candidate.id === tags[type.id]);
    return tag === undefined ? [] : [{ type, tag }];
  });
}

/** The tag of one type that changed between two versions: added, removed, or replaced, a type holding one tag at most. */
export type TagShift = { readonly type: TagType } & (
  | { readonly kind: 'added'; readonly tag: Tag }
  | { readonly kind: 'removed'; readonly tag: Tag }
  | { readonly kind: 'replaced'; readonly before: Tag; readonly after: Tag }
);

/** What changed in the tags between two versions, a line per type in the order of the types of the group, as the history unfolds them. */
export function tagShifts(before: RevisionTags, after: RevisionTags, group: TaggedGroup): TagShift[] {
  const find = (id: TagId | undefined) => (id === undefined ? undefined : group.tags.find((tag) => tag.id === id));
  return group.tagTypes.flatMap((type): TagShift[] => {
    const was = find(before[type.id]);
    const is = find(after[type.id]);
    if (was !== undefined && is !== undefined) {
      return was.id === is.id ? [] : [{ type, kind: 'replaced', before: was, after: is }];
    }
    if (is !== undefined) {
      return [{ type, kind: 'added', tag: is }];
    }
    return was === undefined ? [] : [{ type, kind: 'removed', tag: was }];
  });
}

/**
 * A type's name inside a sentence, « Sans catégorie »: its first letter in lower case, unless its first word is an acronym (« SNCF », « A7 »), whose
 * letters are all capitals.
 */
export function lowerFirst(name: string): string {
  const word = name.replace(/\s.*$/su, '');
  return Array.from(word).length > 1 && word === word.toLocaleUpperCase('fr-FR') ? name : name.charAt(0).toLocaleLowerCase('fr-FR') + name.slice(1);
}

/** A tag chosen in the filters as the screens show it: under its type, `null` for « Sans <type> ». */
export interface TypedChoice {
  readonly type: TagType;
  readonly tag: Tag | null;
}

/** A choice of the screens as the filter holds it. */
export const choiceOf = ({ type, tag }: TypedChoice): TagChoice => ({ type: type.id, tag: tag?.id ?? null });

/**
 * The tags chosen in the filters in the order of the types of the group, then of their names, « Sans <type> » last of its type: as the sheet of the
 * filters and the summary of the list show them. A choice the group no longer has is left out.
 */
export function typedChoices(choices: readonly TagChoice[], group: TaggedGroup): TypedChoice[] {
  return group.tagTypes.flatMap((type) => {
    const chosen = choices.filter((choice) => choice.type === type.id);
    const tags = byName(group.tags.filter((tag) => tag.type === type.id && chosen.some((choice) => choice.tag === tag.id)));
    return [...tags.map((tag) => ({ type, tag })), ...(chosen.some((choice) => choice.tag === null) ? [{ type, tag: null }] : [])];
  });
}
