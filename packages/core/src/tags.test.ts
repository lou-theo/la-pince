import { describe, expect, it } from 'vitest';

import { tagIdSchema, tagTypeIdSchema } from './ids.ts';
import {
  DEFAULT_TAG_TYPE,
  knownTags,
  newTagSchema,
  newTagTypeSchema,
  readTagsSchema,
  readTagTypesSchema,
  revisionTagsSchema,
  type Tag,
  type TagType,
  tagTypeUpdateSchema,
  tagUpdateSchema,
} from './tags.ts';

const type = (id: string, hue = 215): TagType => ({ id: tagTypeIdSchema.parse(id), name: id, hue });
const tag = (id: string, typeId: string, archived = false): Tag => ({
  id: tagIdSchema.parse(id),
  type: tagTypeIdSchema.parse(typeId),
  name: id,
  keywords: [],
  archived,
});
const tags = (entries: Record<string, string>) => revisionTagsSchema.parse(entries);

describe('DEFAULT_TAG_TYPE', () => {
  it('is the type “Catégorie”, under a fixed id, in blue', () => {
    expect(DEFAULT_TAG_TYPE).toStrictEqual({ id: 'category', name: 'Catégorie', hue: 215 });
  });
});

describe('readTagTypesSchema and readTagsSchema', () => {
  it('keep each element they can read, in their order', () => {
    const types = [type('category'), type('event', 0), type('place', 359)];
    expect(readTagTypesSchema.parse(types)).toStrictEqual(types);
    const read = [tag('groceries', 'category'), { ...tag('brittany', 'event', true), keywords: ['sea', 'crêpes'] }];
    expect(readTagsSchema.parse(read)).toStrictEqual(read);
  });

  it('leave out an element they cannot read rather than refusing the list, and drop unknown fields', () => {
    expect(
      readTagTypesSchema.parse([
        { id: 'event', name: 'Event', hue: 360 },
        { id: 'place', name: 'Place', hue: 1.5 },
        { id: 'trip', name: '', hue: 10 },
        { id: 'a type', name: 'Spaces', hue: 10 },
        'not an object',
        { ...type('category'), colour: 'blue' },
      ]),
    ).toStrictEqual([type('category')]);
    expect(
      readTagsSchema.parse([
        { ...tag('groceries', 'category'), archived: undefined },
        { ...tag('market', 'category'), keywords: undefined },
        { ...tag('long', 'category'), name: 'a'.repeat(51) },
        { ...tag('many', 'category'), keywords: Array.from({ length: 21 }, () => 'k') },
        { ...tag('bakery', 'category'), position: 3 },
      ]),
    ).toStrictEqual([tag('bakery', 'category')]);
  });

  it('refuse an element listed twice', () => {
    expect(readTagTypesSchema.safeParse([type('category'), type('category')]).success).toBe(false);
    expect(readTagsSchema.safeParse([tag('groceries', 'category'), tag('groceries', 'event')]).success).toBe(false);
  });
});

describe('newTagTypeSchema and tagTypeUpdateSchema', () => {
  it('take a trimmed name and a hue from 0 to 359', () => {
    expect(newTagTypeSchema.parse({ id: 'event', name: '  Event ', hue: 0 })).toStrictEqual({ id: 'event', name: 'Event', hue: 0 });
    expect(tagTypeUpdateSchema.parse({ hue: 359 })).toStrictEqual({ hue: 359 });
    expect(tagTypeUpdateSchema.parse({ name: 'Place' })).toStrictEqual({ name: 'Place' });
  });

  it.each([
    ['a hue of 360', { id: 'event', name: 'Event', hue: 360 }],
    ['a negative hue', { id: 'event', name: 'Event', hue: -1 }],
    ['a hue with decimals', { id: 'event', name: 'Event', hue: 12.5 }],
    ['a name of 51 characters', { id: 'event', name: 'a'.repeat(51), hue: 10 }],
    ['a name of spaces', { id: 'event', name: '   ', hue: 10 }],
    ['a name on two lines', { id: 'event', name: 'Event\nTrip', hue: 10 }],
    ['an id `__proto__`', { id: '__proto__', name: 'Event', hue: 10 }],
    ['an unknown field', { id: 'event', name: 'Event', hue: 10, tags: [] }],
  ])('refuse %s', (_, body) => {
    expect(newTagTypeSchema.safeParse(body).success).toBe(false);
  });

  it('refuse an update that changes nothing, or a field it does not know', () => {
    expect(tagTypeUpdateSchema.safeParse({}).success).toBe(false);
    expect(tagTypeUpdateSchema.safeParse({ id: 'other' }).success).toBe(false);
  });
});

describe('newTagSchema and tagUpdateSchema', () => {
  it('take a tag with or without keywords, trimmed', () => {
    expect(newTagSchema.parse({ id: 'groceries', type: 'category', name: ' Courses ' })).toStrictEqual({
      id: 'groceries',
      type: 'category',
      name: 'Courses',
    });
    const keywords = Array.from({ length: 20 }, () => 'k'.repeat(30));
    expect(newTagSchema.parse({ id: 'groceries', type: 'category', name: 'Courses', keywords })).toStrictEqual({
      id: 'groceries',
      type: 'category',
      name: 'Courses',
      keywords,
    });
  });

  it('refuse 21 keywords, a keyword of 31 characters, no type, or an id `__proto__`', () => {
    expect(newTagSchema.safeParse({ id: 'g', type: 'category', name: 'C', keywords: Array.from({ length: 21 }, () => 'k') }).success).toBe(false);
    expect(newTagSchema.safeParse({ id: 'g', type: 'category', name: 'C', keywords: ['k'.repeat(31)] }).success).toBe(false);
    expect(newTagSchema.safeParse({ id: 'g', name: 'C' }).success).toBe(false);
    expect(newTagSchema.safeParse({ id: '__proto__', type: 'category', name: 'C' }).success).toBe(false);
  });

  it('change the name, the keywords or the archive, never the type', () => {
    expect(tagUpdateSchema.parse({ archived: false })).toStrictEqual({ archived: false });
    expect(tagUpdateSchema.parse({ name: 'Market', keywords: [] })).toStrictEqual({ name: 'Market', keywords: [] });
    expect(tagUpdateSchema.safeParse({}).success).toBe(false);
    expect(tagUpdateSchema.safeParse({ type: 'event' }).success).toBe(false);
    expect(tagUpdateSchema.safeParse({ name: 'Market', type: 'event' }).success).toBe(false);
  });
});

describe('knownTags', () => {
  const group = {
    tagTypes: [type('category'), type('event')],
    tags: [tag('groceries', 'category'), tag('brittany', 'event', true), tag('restaurant', 'category')],
  };

  it('keeps each tag the group has under its type, an archived one included', () => {
    expect(knownTags(tags({ category: 'groceries', event: 'brittany' }), group)).toStrictEqual({ category: 'groceries', event: 'brittany' });
  });

  it.each([
    ['an unknown or deleted tag', { category: 'gone' }],
    ['a tag filed under another type', { event: 'groceries' }],
    ['a type unknown or deleted, its tag gone with it', { trip: 'brittany' }],
  ])('leaves out %s', (_, entries) => {
    expect(knownTags(tags({ ...entries, category: 'restaurant' }), group)).toStrictEqual({ category: 'restaurant' });
  });

  it('gives no tag for a revision without any, or for a group read before the tags existed', () => {
    expect(knownTags(undefined, group)).toStrictEqual({});
    expect(knownTags(tags({ category: 'groceries' }), {})).toStrictEqual({});
  });

  it('reads own fields only, whatever their name', () => {
    const named = { tagTypes: [type('constructor')], tags: [tag('toString', 'constructor')] };
    expect(knownTags(tags({ constructor: 'toString' }), named)).toStrictEqual({ constructor: 'toString' });
    expect(knownTags(tags({ category: 'valueOf' }), group)).toStrictEqual({});
  });
});
