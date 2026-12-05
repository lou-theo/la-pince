import { MAX_GROUP_MEMBERS, MAX_GROUP_TITLE_LENGTH, memberIdSchema, standardEmojiSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { canAddPerson, type DraftPerson, type NewGroupDraft, newGroupOf } from './newGroup.ts';

const person = (id: string, name: string): DraftPerson => ({ id: memberIdSchema.parse(id), name });
const draft: NewGroupDraft = {
  title: ' Ski à Morzine ',
  icon: undefined,
  creator: person('c1', 'Agathe'),
  others: [person('c2', 'Basile'), person('c3', 'Capucine')],
  typed: person('c4', ''),
};
const many = Array.from({ length: MAX_GROUP_MEMBERS - 1 }, (_, index) => person(`o${String(index)}`, `Personne ${String(index)}`));

describe('newGroupOf', () => {
  it('sends the title, the icon chosen and the members, mine first, trimmed', () => {
    expect(newGroupOf({ ...draft, icon: standardEmojiSchema.parse('🎿') })).toStrictEqual({
      ok: true,
      group: {
        title: 'Ski à Morzine',
        icon: '🎿',
        members: [
          { id: 'c1', name: 'Agathe' },
          { id: 'c2', name: 'Basile' },
          { id: 'c3', name: 'Capucine' },
        ],
      },
    });
    expect(newGroupOf({ ...draft, others: [] })).toStrictEqual({
      ok: true,
      group: { title: 'Ski à Morzine', members: [{ id: 'c1', name: 'Agathe' }] },
    });
  });

  it('counts a first name typed in « Avec qui ? » without « + »', () => {
    const result = newGroupOf({ ...draft, typed: person('c4', ' Gaspard ') });
    expect(result.ok && result.group.members.map(({ name }) => name)).toStrictEqual(['Agathe', 'Basile', 'Capucine', 'Gaspard']);
  });

  it('waits for the name of the group and my first name', () => {
    expect(newGroupOf({ ...draft, title: ' ' })).toStrictEqual({ ok: false, problem: 'incomplete' });
    expect(newGroupOf({ ...draft, creator: person('c1', '') })).toStrictEqual({ ok: false, problem: 'incomplete' });
  });

  it('refuses two people under the same first name, accents and case aside, mine and the one typed included', () => {
    expect(newGroupOf({ ...draft, others: [person('c2', 'agathe')] })).toStrictEqual({ ok: false, problem: 'name_taken' });
    expect(newGroupOf({ ...draft, typed: person('c4', 'CAPUCINE') })).toStrictEqual({ ok: false, problem: 'name_taken' });
    expect(newGroupOf({ ...draft, others: [person('c2', 'Élodie'), person('c3', 'Elodie')] })).toStrictEqual({ ok: false, problem: 'name_taken' });
  });

  it('refuses more members than a group holds, and a text the server would refuse', () => {
    expect(newGroupOf({ ...draft, others: many }).ok).toBe(true);
    expect(newGroupOf({ ...draft, others: many, typed: person('c4', 'Zoé') })).toStrictEqual({ ok: false, problem: 'too_many_members' });
    expect(newGroupOf({ ...draft, title: 'x'.repeat(MAX_GROUP_TITLE_LENGTH + 1) })).toStrictEqual({ ok: false, problem: 'invalid' });
    expect(newGroupOf({ ...draft, typed: person('c4', 'Zo\u0007é') })).toStrictEqual({ ok: false, problem: 'invalid' });
  });
});

describe('canAddPerson', () => {
  it('adds a first name typed, nothing when the field is blank', () => {
    expect(canAddPerson({ ...draft, typed: person('c4', 'Gaspard') })).toBe('ok');
    expect(canAddPerson({ ...draft, typed: person('c4', '  ') })).toBe('empty');
    // My first name not typed yet takes no name.
    expect(canAddPerson({ ...draft, creator: person('c1', ''), others: [], typed: person('c4', 'Gaspard') })).toBe('ok');
  });

  it('refuses a first name already there, mine included, and one past the most members', () => {
    expect(canAddPerson({ ...draft, typed: person('c4', 'basile') })).toBe('name_taken');
    expect(canAddPerson({ ...draft, typed: person('c4', 'Agathe') })).toBe('name_taken');
    expect(canAddPerson({ ...draft, others: many.slice(1), typed: person('c4', 'Zoé') })).toBe('ok');
    expect(canAddPerson({ ...draft, others: many, typed: person('c4', 'Zoé') })).toBe('too_many_members');
  });
});
