import type { MemberId } from './ids.ts';

/** What the rule of “Règle avec” reads of a member: its id and the member it settles with, absent when it settles with the group. */
export interface SettlingMember {
  readonly id: MemberId;
  readonly settlesWith?: MemberId | undefined;
}

// A guest settles with one permanent member: a known member, other than the guest, who settles with the group itself. Shared by the write and the
// read, so that the server never stores what the phones would then ignore.
function settlesWithPermanent(members: readonly SettlingMember[], guest: MemberId, target: MemberId): boolean {
  const member = members.find(({ id }) => id === target);
  return target !== guest && member !== undefined && member.settlesWith === undefined;
}

/** Why a member may not settle with another: itself, a member unknown or a guest, or because another member already settles with it. */
export type SettlesWithRefusal = 'self' | 'refused';

/**
 * Judges a change of the member `id` settling with `settlesWith` (`null`: with the group) against the members as they are. Settling with the group
 * is always allowed, as is the value the member already has, so that a request sent again is answered the same. Returns `undefined` when allowed.
 */
export function settlesWithRefusal(members: readonly SettlingMember[], id: MemberId, settlesWith: MemberId | null): SettlesWithRefusal | undefined {
  if (settlesWith === null || members.find((member) => member.id === id)?.settlesWith === settlesWith) {
    return undefined;
  }
  if (settlesWith === id) {
    return 'self';
  }
  const isSettledWith = members.some((member) => member.settlesWith === id);
  return settlesWithPermanent(members, id, settlesWith) && !isSettledWith ? undefined : 'refused';
}

/**
 * Who each guest settles with, as the suggested transfers honour it. Read from what the server holds, which two concurrent edits may have left in a
 * chain: a guest who settles with a member unknown, itself or a guest settles with the group. In a chain A → B → C, A settles with the group and
 * B keeps C.
 */
export function honouredReferents(members: readonly SettlingMember[]): ReadonlyMap<MemberId, MemberId> {
  return new Map(
    members.flatMap(({ id, settlesWith }) =>
      settlesWith !== undefined && settlesWithPermanent(members, id, settlesWith) ? [[id, settlesWith] as const] : [],
    ),
  );
}
