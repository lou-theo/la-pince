import { type Emoji, emojiKey, type GroupEmoji, INCOME_EMOJI, type Kind, REIMBURSEMENT_EMOJI, resolveEmoji } from '@la-pince/core';

import type { OperationView } from './group.ts';

// What each emoji resolves to, by list of the group's emoji: a list of 2,700 expenses resolves the same few emoji again and again.
const resolvedOf = new WeakMap<readonly GroupEmoji[], Map<string, Emoji | undefined>>();
// The group's emoji by identifier, by list, for the image of each.
const byIdOf = new WeakMap<readonly GroupEmoji[], ReadonlyMap<string, GroupEmoji>>();

/** `resolveEmoji`, each emoji resolved once per list of the group's emoji: the list of the group keeps its array until the group changes. */
export function resolvedEmoji(emoji: Emoji, groupEmoji: readonly GroupEmoji[]): Emoji | undefined {
  let resolved = resolvedOf.get(groupEmoji);
  if (resolved === undefined) {
    resolved = new Map();
    resolvedOf.set(groupEmoji, resolved);
  }
  const key = emojiKey(emoji);
  if (!resolved.has(key)) {
    resolved.set(key, resolveEmoji(emoji, groupEmoji));
  }
  return resolved.get(key);
}

/** An emoji of the group by its identifier, `undefined` for one the group does not know. */
export function groupEmojiById(id: string, groupEmoji: readonly GroupEmoji[]): GroupEmoji | undefined {
  let byId = byIdOf.get(groupEmoji);
  if (byId === undefined) {
    byId = new Map(groupEmoji.map((entry) => [entry.id, entry]));
    byIdOf.set(groupEmoji, byId);
  }
  return byId.get(id);
}

/**
 * The icon of the group as shown, its emoji of the group deleted giving its replacement; `undefined` for none, the mascot showing in its place
 * (decision `docs/decisions/emoji.md`, point 7).
 */
export function iconOf(icon: Emoji | undefined, groupEmoji: readonly GroupEmoji[]): Emoji | undefined {
  return icon === undefined ? undefined : resolvedEmoji(icon, groupEmoji);
}

/** The emoji of every operation of a kind, whatever the operation holds; none for an expense, which shows its own. */
const KIND_EMOJI: Readonly<Record<Kind, Emoji | undefined>> = { expense: undefined, reimbursement: REIMBURSEMENT_EMOJI, income: INCOME_EMOJI };

/**
 * The emoji an operation shows (decision `docs/decisions/emoji.md`, points 7, 9 and 15): 🤝 for a reimbursement and 💰 for an income, whatever it
 * holds; else its own, resolved; `undefined` without one, or for one deleted for none or unknown to the group, the default emoji showing in its place.
 */
export function shownEmoji(operation: Pick<OperationView, 'kind' | 'emoji'>, groupEmoji: readonly GroupEmoji[]): Emoji | undefined {
  const ofKind = KIND_EMOJI[operation.kind];
  if (ofKind !== undefined) {
    return ofKind;
  }
  return operation.emoji === undefined ? undefined : resolvedEmoji(operation.emoji, groupEmoji);
}
