import { describe, expect, it } from 'vitest';

import { honouredReferents, settlesWithRefusal, type SettlingMember } from './guests.ts';
import { type MemberId, memberIdSchema } from './ids.ts';

const id = (value: string): MemberId => memberIdSchema.parse(value);
const members = (settling: Record<string, string | undefined>): SettlingMember[] =>
  Object.entries(settling).map(([member, settlesWith]) => ({
    id: id(member),
    ...(settlesWith === undefined ? {} : { settlesWith: id(settlesWith) }),
  }));

describe('settlesWithRefusal', () => {
  const group = members({ alice: undefined, bob: undefined, gus: 'alice', hal: undefined });

  it('lets a member settle with a permanent member, and anyone settle with the group', () => {
    expect(settlesWithRefusal(group, id('hal'), id('bob'))).toBeUndefined();
    expect(settlesWithRefusal(group, id('hal'), id('alice'))).toBeUndefined();
    expect(settlesWithRefusal(group, id('alice'), null)).toBeUndefined();
    expect(settlesWithRefusal(group, id('gus'), null)).toBeUndefined();
  });

  it('answers the value a member already has the same, a request sent again', () => {
    expect(settlesWithRefusal(group, id('gus'), id('alice'))).toBeUndefined();
  });

  it.each([
    ['itself', 'hal', 'hal', 'self'],
    ['a member unknown', 'hal', 'zoe', 'refused'],
    ['a guest', 'hal', 'gus', 'refused'],
    ['anyone, for a member another one settles with', 'alice', 'bob', 'refused'],
    ['another permanent member, for a guest', 'gus', 'bob', undefined],
  ])('judges settling with %s', (_, member, target, refusal) => {
    expect(settlesWithRefusal(group, id(member), id(target))).toBe(refusal);
  });
});

describe('honouredReferents', () => {
  it('keeps each guest with a permanent member', () => {
    expect(honouredReferents(members({ alice: undefined, gus: 'alice', hal: 'alice', bob: undefined }))).toStrictEqual(
      new Map([
        [id('gus'), id('alice')],
        [id('hal'), id('alice')],
      ]),
    );
  });

  // What two concurrent edits or a damaged column may leave: each such guest settles with the group.
  it('ignores a member unknown or itself, and in a chain keeps only the last link', () => {
    expect(honouredReferents(members({ a: 'b', b: 'c', c: undefined, d: 'zoe', e: 'e', f: 'g', g: 'f' }))).toStrictEqual(
      new Map([[id('b'), id('c')]]),
    );
  });
});
