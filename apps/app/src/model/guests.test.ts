import { type Member, memberIdSchema, memberSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { guestsOf, referentOf, settlesWithChoices, settlesWithConflict } from './guests.ts';

const id = (value: string) => memberIdSchema.parse(value);
// Agathe, Basile, Capucine, Isidore and Joséphine; Isidore and Joséphine settle with Agathe, Basile with a member who left the group.
const members: Member[] = [
  memberSchema.parse({ id: 'a', name: 'Agathe' }),
  memberSchema.parse({ id: 'b', name: 'Basile', settlesWith: 'gone' }),
  memberSchema.parse({ id: 'c', name: 'Capucine' }),
  memberSchema.parse({ id: 'i', name: 'Isidore', settlesWith: 'a' }),
  memberSchema.parse({ id: 'j', name: 'Joséphine', settlesWith: 'a' }),
];

describe('referentOf and guestsOf', () => {
  it('read who settles with whom as the transfers honour it, a choice of a member unknown ignored', () => {
    expect(referentOf(members, id('i'))).toBe('a');
    expect(referentOf(members, id('b'))).toBeUndefined();
    expect(referentOf(members, id('a'))).toBeUndefined();
    expect(guestsOf(members, id('a'))).toStrictEqual(['i', 'j']);
    expect(guestsOf(members, id('c'))).toStrictEqual([]);
  });
});

describe('settlesWithChoices', () => {
  it('offers every other member, a guest greyed, and only those the server accepts', () => {
    expect(settlesWithChoices(members, id('c')).map(({ member, guest, allowed }) => [member.name, guest, allowed])).toStrictEqual([
      ['Agathe', false, true],
      ['Basile', true, false],
      ['Isidore', true, false],
      ['Joséphine', true, false],
    ]);
    // Agathe has guests: she may choose nobody, and stays with the group.
    expect(settlesWithChoices(members, id('a')).filter((choice) => choice.allowed)).toStrictEqual([]);
  });
});

describe('settlesWithConflict', () => {
  it('says that others settle with the member edited, before what the one chosen does', () => {
    expect(settlesWithConflict(members, id('a'), id('i'))).toStrictEqual({ kind: 'settledWith', guests: ['i', 'j'] });
  });

  it('says whom the one chosen settles with, a choice the transfers ignore included, and nothing when the members no longer say why', () => {
    expect(settlesWithConflict(members, id('c'), id('j'))).toStrictEqual({ kind: 'guest', chosen: 'j', referent: 'a' });
    expect(settlesWithConflict(members, id('c'), id('b'))).toStrictEqual({ kind: 'guest', chosen: 'b', referent: 'gone' });
    expect(settlesWithConflict(members, id('c'), id('a'))).toBeUndefined();
  });
});
