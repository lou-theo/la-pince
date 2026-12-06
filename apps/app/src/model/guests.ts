import { honouredReferents, type Member, type MemberId, settlesWithRefusal } from '@la-pince/core';

/** Who a member settles with, as the suggested transfers honour it: the member they chose, or none for the group. */
export function referentOf(members: readonly Member[], id: MemberId): MemberId | undefined {
  return honouredReferents(members).get(id);
}

/** The guests who settle with a member, as the suggested transfers honour it, in the order of `members`. */
export function guestsOf(members: readonly Member[], id: MemberId): MemberId[] {
  const referents = honouredReferents(members);
  return members.filter((member) => referents.get(member.id) === id).map((member) => member.id);
}

/** A member offered by the grid « Isidore règle avec »: a guest is shown greyed, and none may be chosen that the server would refuse. */
export interface SettlesWithChoice {
  readonly member: Member;
  readonly guest: boolean;
  readonly allowed: boolean;
}

/** The members the member `id` may settle with, `id` left out, in the order of `members`, judged as the server judges them (`settlesWithRefusal`). */
export function settlesWithChoices(members: readonly Member[], id: MemberId): SettlesWithChoice[] {
  return members
    .filter((member) => member.id !== id)
    .map((member) => ({ member, guest: member.settlesWith !== undefined, allowed: settlesWithRefusal(members, id, member.id) === undefined }));
}

/** Why a member may not settle with the one chosen: other members settle with them, or the one chosen settles with another member. */
export type SettlesWithConflict =
  | { readonly kind: 'settledWith'; readonly guests: readonly MemberId[] }
  | { readonly kind: 'guest'; readonly chosen: MemberId; readonly referent: MemberId };

/**
 * Why the server refused that `id` settle with `chosen`, read on the members as they are once read again, as the server reads them (a choice
 * the transfers would not honour still counts); none when the members no longer say why.
 */
export function settlesWithConflict(members: readonly Member[], id: MemberId, chosen: MemberId): SettlesWithConflict | undefined {
  const guests = members.filter((member) => member.settlesWith === id).map((member) => member.id);
  if (guests.length > 0) {
    return { kind: 'settledWith', guests };
  }
  const referent = members.find((member) => member.id === chosen)?.settlesWith;
  return referent === undefined ? undefined : { kind: 'guest', chosen, referent };
}
