import type { Member, MemberId, RevisionTags, TagTypeId } from '@la-pince/core';

import type { OperationView } from './group.ts';

const WINDOW_DAYS = 90;
const DAY_MS = 86_400_000;

/**
 * Order of the members to choose from in a form (docs/decisions/ordre-des-membres.md): who I am first, then the members named by the most operations (as a payer or with a
 * share) over the 90 days before the group's last operation, ties in the order members were added.
 */
export function selectionOrder(members: readonly Member[], me: MemberId, operations: readonly OperationView[]): Member[] {
  // Days are ISO strings, compared as such; the window is anchored on the last operation so that an idle group keeps a useful order.
  const last = operations.reduce<string | undefined>(
    (latest, operation) => (latest === undefined || operation.date > latest ? operation.date : latest),
    undefined,
  );
  const counts = new Map<MemberId, number>();
  if (last !== undefined) {
    const from = new Date(Date.parse(`${last}T00:00:00Z`) - WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
    for (const operation of operations) {
      if (operation.date > from) {
        const named = new Set([...operation.effect.payments, ...operation.effect.shares].map((part) => part.member));
        for (const member of named) {
          counts.set(member, (counts.get(member) ?? 0) + 1);
        }
      }
    }
  }
  const rank = (member: Member) => (member.id === me ? Number.POSITIVE_INFINITY : (counts.get(member.id) ?? 0));
  return members
    .map((member, position) => ({ member, position }))
    .sort((a, b) => (rank(a.member) === rank(b.member) ? a.position - b.position : rank(b.member) - rank(a.member)))
    .map(({ member }) => member);
}

/** Most members shown as probable besides who I am: two rows of five avatars on a phone (docs/decisions/ordre-des-membres.md). */
export const PROBABLE_MEMBERS = 9;
const SAME_DAY_WEIGHT = 4;
const COMMON_TAG_WEIGHT = 2;

/** The two sections of « Pour qui », each in its order. */
export interface ProbableMembers {
  readonly probable: readonly Member[];
  readonly others: readonly Member[];
}

/**
 * Who probably shares the expense being entered (docs/decisions/ordre-des-membres.md): who I am, then the members with whom I shared the most
 * expenses (as a payer or with a share) over the 90 days up to its day, an expense of the same day or with a tag in common weighing more; at most `PROBABLE_MEMBERS`, none
 * who shared nothing. The others follow in `selectionOrder`. None for a group of `PROBABLE_MEMBERS` + 1 members or fewer, all of them in the section.
 */
export function probableMembers(
  members: readonly Member[],
  me: MemberId,
  operations: readonly OperationView[],
  expense: { readonly day: string; readonly tags: RevisionTags },
): ProbableMembers | undefined {
  if (members.length <= PROBABLE_MEMBERS + 1) {
    return undefined;
  }
  const from = new Date(Date.parse(`${expense.day}T00:00:00Z`) - WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  const scores = new Map<MemberId, number>();
  for (const operation of operations) {
    const named = new Set([...operation.effect.payments, ...operation.effect.shares].map((part) => part.member));
    if (operation.kind !== 'expense' || !named.has(me) || operation.date <= from || operation.date > expense.day) {
      continue;
    }
    const commonTag = Object.entries(expense.tags).some(([type, tag]) => operation.tags[type as TagTypeId] === tag);
    const weight = 1 + (operation.date === expense.day ? SAME_DAY_WEIGHT : 0) + (commonTag ? COMMON_TAG_WEIGHT : 0);
    for (const member of named) {
      scores.set(member, (scores.get(member) ?? 0) + weight);
    }
  }
  const order = selectionOrder(members, me, operations);
  const score = (member: Member) => scores.get(member.id) ?? 0;
  const probable = order
    .filter((member) => member.id !== me && score(member) > 0)
    .map((member, position) => ({ member, position }))
    .sort((a, b) => (score(a.member) === score(b.member) ? a.position - b.position : score(b.member) - score(a.member)))
    .slice(0, PROBABLE_MEMBERS)
    .map(({ member }) => member);
  const chosen = new Set([me, ...probable.map((member) => member.id)]);
  return {
    probable: [...order.filter((member) => member.id === me), ...probable],
    others: order.filter((member) => !chosen.has(member.id)),
  };
}

/**
 * Whether a member's profile is blank, neither a photo nor a means of reimbursement: who chooses that member at their arrival is offered to fill it
 * (decision `docs/decisions/plusieurs-groupes.md`, point l).
 */
export function isBlankProfile(member: Member): boolean {
  return member.photo === undefined && (member.paymentMethods ?? []).length === 0;
}

/**
 * The sections kept as they were at the first touch of the grid, so that nobody moves under the finger: the probable members in their order then,
 * among those the group still has; a member added since goes with the others, in `order`.
 */
export function keptSections(order: readonly Member[], probable: readonly MemberId[]): ProbableMembers {
  const kept = new Set(probable);
  return {
    probable: probable.flatMap((id) => order.filter((member) => member.id === id)),
    others: order.filter((member) => !kept.has(member.id)),
  };
}

/**
 * What the one button of a group of members does: « Tous » checks them all; as soon as someone else than me is checked there, « Effacer » unchecks
 * them, never me, whom only my own avatar unchecks.
 */
export function groupChoice(
  members: readonly MemberId[],
  checked: readonly MemberId[],
  me: MemberId,
): { readonly type: 'checkAll' | 'uncheckAll'; readonly members: readonly MemberId[] } {
  const others = members.filter((member) => member !== me);
  return others.some((member) => checked.includes(member)) ? { type: 'uncheckAll', members: others } : { type: 'checkAll', members };
}
