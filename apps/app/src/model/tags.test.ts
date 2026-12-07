import { MAX_TAG_NAME_LENGTH, revisionTagsSchema, tagIdSchema, tagTypeIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { tag, tagType } from '../testing/group.ts';
import type { OperationView } from './group.ts';
import {
  archivedTagsOf,
  byName,
  byRecentUse,
  cleanTagName,
  expensesCarrying,
  expensesOf,
  liveCount,
  liveTagsOf,
  nameTakenBy,
  searchTags,
  tagUses,
  typeNames,
} from './tags.ts';

const category = tagTypeIdSchema.parse('category');
const place = tagTypeIdSchema.parse('place');
const id = (value: string) => tagIdSchema.parse(value);
const tags = [
  tag('t-bar', 'category', 'bar'),
  tag('t-cinema', 'category', 'Cinéma', { archived: true }),
  tag('t-groceries', 'category', 'Courses', { keywords: ['supermarché', 'marché bio'] }),
  tag('t-eclair', 'category', 'Éclair'),
  tag('t-mountain', 'place', 'Montagne'),
  tag('t-old', 'place', 'Ancien gîte', { archived: true }),
];
const names = (list: readonly { name: string }[]) => list.map((item) => item.name);

describe('the order of the tags', () => {
  it('orders by name, accents and case aside', () => {
    expect(names(byName(tags))).toStrictEqual(['Ancien gîte', 'bar', 'Cinéma', 'Courses', 'Éclair', 'Montagne']);
  });

  it('keeps apart, in a type, the tags offered and the archived ones', () => {
    expect(names(liveTagsOf(tags, category))).toStrictEqual(['bar', 'Courses', 'Éclair']);
    expect(names(archivedTagsOf(tags, category))).toStrictEqual(['Cinéma']);
    expect(names(liveTagsOf(tags, place))).toStrictEqual(['Montagne']);
    expect(liveTagsOf(tags, tagTypeIdSchema.parse('unknown'))).toStrictEqual([]);
    expect(liveCount(tags)).toBe(4);
  });
});

describe('the search of the tags', () => {
  it('finds a name or a keyword by the start of each word, accents, case and archived ones included', () => {
    expect(names(searchTags(tags, 'cine'))).toStrictEqual(['Cinéma']);
    expect(names(searchTags(tags, 'super'))).toStrictEqual(['Courses']);
    expect(names(searchTags(tags, 'BIO mar'))).toStrictEqual(['Courses']);
    expect(names(searchTags(tags, 'ECL'))).toStrictEqual(['Éclair']);
    // Within a word: not found, as for the emoji of the group.
    expect(searchTags(tags, 'ontagne')).toStrictEqual([]);
  });

  it('keeps them all without a word', () => {
    expect(searchTags(tags, '  ')).toStrictEqual(tags);
  });
});

describe('the uses of the tags', () => {
  const expense = (labels: Record<string, string>, pending = false) =>
    ({ kind: 'expense', tags: revisionTagsSchema.parse(labels), pending }) as unknown as OperationView;
  const none = { kind: 'expense', tags: {}, pending: false } as unknown as OperationView;
  // Newest first, as the list of the group holds them.
  const operations = [
    none,
    expense({ category: 't-groceries' }, true),
    expense({ category: 't-bar', place: 't-mountain' }),
    // A reimbursement never carries a tag: one that would is not counted.
    { kind: 'reimbursement', tags: revisionTagsSchema.parse({ category: 't-eclair' }), pending: false } as unknown as OperationView,
    expense({ category: 't-groceries' }),
    expense({ category: 't-cinema' }),
  ];

  it('counts the expenses of each tag, those waiting included, reimbursements aside', () => {
    const uses = tagUses(operations);
    expect(expensesOf(uses, id('t-groceries'))).toBe(2);
    expect(expensesOf(uses, id('t-bar'))).toBe(1);
    expect(expensesOf(uses, id('t-mountain'))).toBe(1);
    expect(expensesOf(uses, id('t-cinema'))).toBe(1);
    expect(expensesOf(uses, id('t-eclair'))).toBe(0);
  });

  it('gives the expenses that carry a tag in the order of the list, as many as counted, reimbursements aside', () => {
    expect(expensesCarrying(operations, id('t-groceries'))).toStrictEqual([operations[1], operations[4]]);
    expect(expensesCarrying(operations, id('t-eclair'))).toStrictEqual([]);
    expect(expensesCarrying(operations, id('t-groceries'))).toHaveLength(expensesOf(tagUses(operations), id('t-groceries')));
  });

  it('keeps the uses of the same list, and counts again for another', () => {
    const first = tagUses(operations);
    expect(tagUses(operations)).toBe(first);
    expect(tagUses([...operations])).not.toBe(first);
  });

  it('orders the last used first, then those never used by name', () => {
    expect(names(byRecentUse(liveTagsOf(tags, category), tagUses(operations)))).toStrictEqual(['Courses', 'bar', 'Éclair']);
    expect(names(byRecentUse(tags, tagUses([])))).toStrictEqual(names(byName(tags)));
  });
});

describe('a name taken', () => {
  it('finds a tag of the same type with the name, archived ones included, accents, case and spaces aside', () => {
    expect(nameTakenBy(tags, category, '  cinema ')?.id).toBe('t-cinema');
    expect(nameTakenBy(tags, category, 'ECLAIR')?.id).toBe('t-eclair');
  });

  it('leaves the same name free in another type, an empty name, and the tag itself', () => {
    expect(nameTakenBy(tags, place, 'Cinéma')).toBeUndefined();
    expect(nameTakenBy(tags, category, '   ')).toBeUndefined();
    expect(nameTakenBy(tags, category, 'bar', id('t-bar'))).toBeUndefined();
  });
});

describe('a name typed', () => {
  it('is trimmed and cut to the longest a name may be, by characters', () => {
    expect(cleanTagName('  Courses  ')).toBe('Courses');
    const long = `${'é'.repeat(MAX_TAG_NAME_LENGTH - 1)}🍕🍕`;
    expect(Array.from(cleanTagName(long))).toHaveLength(MAX_TAG_NAME_LENGTH);
    expect(cleanTagName(`${'a'.repeat(MAX_TAG_NAME_LENGTH - 1)} b`)).toBe('a'.repeat(MAX_TAG_NAME_LENGTH - 1));
  });
});

describe('the names of the types', () => {
  it('says them in their order', () => {
    expect(typeNames([tagType('category', 'Catégorie'), tagType('event', 'Événement')])).toBe('Catégorie, Événement');
    expect(typeNames([])).toBe('');
  });
});
