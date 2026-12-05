import { MAX_GROUP_MEMBERS, type MemberId, memberNameKey, type NewGroup, newGroupSchema, type StandardEmoji } from '@la-pince/core';

/** A first name of the screen « Nouveau groupe », with the id drawn for it once, sent again with each try. */
export interface DraftPerson {
  readonly id: MemberId;
  readonly name: string;
}

/** What « Nouveau groupe » holds: the field « Avec qui ? » (`typed`) counts as one more person once something is typed in it, « + » pressed or not. */
export interface NewGroupDraft {
  readonly title: string;
  readonly icon: StandardEmoji | undefined;
  readonly creator: DraftPerson;
  readonly others: readonly DraftPerson[];
  readonly typed: DraftPerson;
}

/**
 * Why the group cannot be sent: `incomplete`, no name of the group or no first name of mine, the button staying grey; `name_taken`, two people with
 * the same first name (`memberNameKey`), mine included; `too_many_members`, more than a group holds; `invalid`, a text the server would refuse.
 */
export type DraftProblem = 'incomplete' | 'name_taken' | 'too_many_members' | 'invalid';

const people = ({ creator, others, typed }: NewGroupDraft): DraftPerson[] => [creator, ...others, ...(typed.name.trim() === '' ? [] : [typed])];

const nameTaken = (names: readonly string[]) => new Set(names.map(memberNameKey)).size < names.length;

/** The group to send, checked as the server checks it, or why it cannot go. */
export function newGroupOf(
  draft: NewGroupDraft,
): { readonly ok: true; readonly group: NewGroup } | { readonly ok: false; readonly problem: DraftProblem } {
  if (draft.title.trim() === '' || draft.creator.name.trim() === '') {
    return { ok: false, problem: 'incomplete' };
  }
  const members = people(draft);
  if (nameTaken(members.map(({ name }) => name))) {
    return { ok: false, problem: 'name_taken' };
  }
  if (members.length > MAX_GROUP_MEMBERS) {
    return { ok: false, problem: 'too_many_members' };
  }
  const group = newGroupSchema.safeParse({ title: draft.title, ...(draft.icon === undefined ? {} : { icon: draft.icon }), members });
  return group.success ? { ok: true, group: group.data } : { ok: false, problem: 'invalid' };
}

/**
 * Whether the first name typed in « Avec qui ? » may become a tag: refused when it is already someone's, mine included, or when the group would
 * hold more than it may; `empty` when nothing is typed, « + » then doing nothing.
 */
export function canAddPerson(draft: NewGroupDraft): 'ok' | 'empty' | 'name_taken' | 'too_many_members' {
  if (draft.typed.name.trim() === '') {
    return 'empty';
  }
  const known = [draft.creator, ...draft.others].map(({ name }) => name).filter((name) => name.trim() !== '');
  if (nameTaken([...known, draft.typed.name])) {
    return 'name_taken';
  }
  return draft.others.length + 2 > MAX_GROUP_MEMBERS ? 'too_many_members' : 'ok';
}
