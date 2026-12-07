import { MAX_TAG_NAME_LENGTH, memberNameKey, searchWords, type Tag, type TagId, type TagType, type TagTypeId } from '@la-pince/core';

import type { OperationView } from './group.ts';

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

const usesOf = new WeakMap<readonly OperationView[], TagUses>();

/**
 * The uses of each tag over the expenses of the group, newest first as the list holds them, those waiting to be sent included; a reimbursement never
 * counts. Each expense names its tags as the group still has them (`OperationView.tags`), a tag or type unknown or deleted being left out. Computed
 * once per list of operations: some 2,700 expenses go through it.
 */
export function tagUses(operations: readonly OperationView[]): TagUses {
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
export const expensesCarrying = (operations: readonly OperationView[], tag: TagId): OperationView[] =>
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

/** The names of the types of the group in their order, as its line on the tab Le groupe says them: « Catégorie, Événement ». */
export const typeNames = (types: readonly TagType[]): string => types.map((type) => type.name).join(', ');
