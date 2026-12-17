import {
  emojiSchema,
  type GroupEmoji,
  groupEmojiSchema,
  type OperationId,
  operationIdSchema,
  type Tag,
  type TagId,
  tagIdSchema,
  type TagSuggestion,
  type TagTypeId,
  tagTypeIdSchema,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { tag, tagType } from '../testing/group.ts';
import { liveOperations, type OperationView } from './group.ts';
import {
  keptOrder,
  revisionTagsOf,
  savedTags,
  sheetOrder,
  sheetSearch,
  type TagChoices,
  tagHistory,
  tagPlaceholder,
  tagSlots,
  type TagSlotSources,
  tagSuggestions,
  touchSlot,
  touchTag,
} from './tagForm.ts';
import { tagUses } from './tags.ts';

const typeId = (id: string): TagTypeId => tagTypeIdSchema.parse(id);
const tagId = (id: string): TagId => tagIdSchema.parse(id);
const opId = (id: string): OperationId => operationIdSchema.parse(id);

const category = tagType('category', 'Catégorie', 215);
const event = tagType('event', 'Événement', 280);
const tagTypes = [category, event];
const transport = tag('transport', 'category', 'Transport');
const food = tag('food', 'category', 'Resto');
const bars = tag('bars', 'category', 'Bar');
const old = tag('old', 'category', 'Ancienne', { archived: true });
const rally = tag('rally', 'event', 'Rallye');
const chalet = tag('chalet', 'event', 'Noël au chalet');
const tags: Tag[] = [bars, chalet, food, old, rally, transport];
const group = { tagTypes, tags };

const preselected = (type: string, id: string): TagSuggestion => ({ type: typeId(type), tag: tagId(id), preselected: true });
const suggested = (type: string, id: string): TagSuggestion => ({ type: typeId(type), tag: tagId(id), preselected: false });
const sources = (suggestions: readonly TagSuggestion[], editing = false): TagSlotSources => ({ ...group, suggestions, editing });
const choices = (record: Record<string, string | null>): TagChoices => record as TagChoices;

const groupEmoji: GroupEmoji[] = [
  groupEmojiSchema.parse({ id: 'e1', name: 'Logo', keywords: [], image: 'AAAAAAAAAAAAAAAAAAAAAA' }),
  groupEmojiSchema.parse({ id: 'e2', name: 'Ancien logo', keywords: [], deleted: true, replacement: { group: 'e1' } }),
];

/** The operations of a group as the screens get them, the latest day first. */
function operations(): readonly OperationView[] {
  return liveOperations(
    [
      change({ id: 'toll-1', date: '2026-11-01', title: 'Péage A7', tags: { category: 'transport' }, emoji: { group: 'e2' } }),
      change({
        id: 'toll-2',
        date: '2026-11-02',
        title: 'Péage A6',
        tags: { category: 'transport', event: 'rally' },
        captures: [{ version: 'a'.repeat(22) }],
      }),
      change({ id: 'refund', date: '2026-11-03', title: 'Péage remboursé', kind: 'reimbursement', lines: [['m2', 500]] }),
      change({ id: 'pizza', date: '2026-11-04', title: 'Pizza', tags: { category: 'food' } }),
    ],
    new Set(),
    group,
  );
}

describe('tagHistory', () => {
  it('gives the expenses the oldest first, without reimbursements nor the expense being changed, emoji resolved, receipts and tags read', () => {
    expect(tagHistory(operations(), groupEmoji, opId('pizza'))).toStrictEqual([
      { title: 'Péage A7', date: '2026-11-01', emoji: { group: 'e1' }, fromReceipt: false, tags: { category: 'transport' } },
      { title: 'Péage A6', date: '2026-11-02', emoji: undefined, fromReceipt: true, tags: { category: 'transport', event: 'rally' } },
    ]);
  });
});

describe('tagSuggestions', () => {
  const draft = { title: 'Péage', date: '2026-11-10', emoji: undefined, fromReceipt: false };

  it('suggests from the history of the group, and keeps the last result while the draft does not change', () => {
    const suggest = tagSuggestions({ operations: operations(), groupEmoji, ...group }, opId('new'));
    const first = suggest(draft);
    expect(first).toStrictEqual([preselected('category', 'transport'), suggested('event', 'rally')]);
    expect(suggest({ ...draft })).toBe(first);
    expect(suggest({ ...draft, emoji: emojiSchema.parse({ group: 'e1' }) })).not.toBe(first);
    expect(suggest({ ...draft, title: 'Pizza' })).toStrictEqual([suggested('category', 'food')]);
  });

  it('learns nothing from the expense being changed', () => {
    const suggest = tagSuggestions({ operations: operations(), groupEmoji, ...group }, opId('toll-2'));
    expect(suggest(draft)).toStrictEqual([suggested('category', 'transport')]);
  });

  it('suggests nothing in a group without a type', () => {
    expect(tagSuggestions({ operations: operations(), groupEmoji, tagTypes: [], tags }, opId('new'))(draft)).toStrictEqual([]);
  });

  it('reads the tags to save on the title as it ends: first letters that preselect, then a title of nothing', () => {
    const suggest = tagSuggestions({ operations: operations(), groupEmoji, ...group }, opId('new'));
    const at = (title: string) => ({ ...group, suggestions: suggest({ ...draft, title }), editing: false });
    expect(savedTags(undefined, undefined, at('Pé'))).toStrictEqual({ category: 'transport' });
    expect(savedTags(undefined, undefined, at('Péz'))).toStrictEqual({});
  });
});

describe('tagSlots', () => {
  it('shows each type in its order: the tag chosen, else the suggestion, preselected or offered', () => {
    expect(tagSlots(undefined, sources([preselected('category', 'transport'), suggested('event', 'rally')]))).toStrictEqual([
      { type: category, tag: transport, state: 'preselected' },
      { type: event, tag: rally, state: 'suggested' },
    ]);
    expect(tagSlots(choices({ event: 'chalet' }), sources([preselected('category', 'transport'), suggested('event', 'rally')]))).toStrictEqual([
      { type: category, tag: transport, state: 'preselected' },
      { type: event, tag: chalet, state: 'chosen' },
    ]);
  });

  it('only offers the suggestion of a type whose tag was taken out, and every suggestion on a change', () => {
    expect(tagSlots(choices({ category: null }), sources([preselected('category', 'transport')]))).toStrictEqual([
      { type: category, tag: transport, state: 'suggested' },
    ]);
    expect(tagSlots(undefined, sources([preselected('category', 'transport')], true))).toStrictEqual([
      { type: category, tag: transport, state: 'suggested' },
    ]);
  });

  it('shows an archived tag chosen, and only offers the suggestion of a type whose tag chosen was deleted', () => {
    expect(tagSlots(choices({ category: 'old' }), sources([]))).toStrictEqual([{ type: category, tag: old, state: 'chosen' }]);
    expect(tagSlots(choices({ category: 'gone' }), sources([preselected('category', 'food')]))).toStrictEqual([
      { type: category, tag: food, state: 'suggested' },
    ]);
  });

  it('shows nothing for a type without a tag to show, nor a tag filed under another type, nor a type the group no longer has', () => {
    expect(tagSlots(choices({ category: 'rally', place: 'lake' }), sources([suggested('event', 'transport')]))).toStrictEqual([]);
    // A type named after a field every object inherits.
    expect(tagSlots(choices({}), { ...sources([]), tagTypes: [tagType('constructor', 'Constructeur')] })).toStrictEqual([]);
  });
});

describe('touching a tag', () => {
  const slots = tagSlots(choices({ event: 'rally' }), sources([preselected('category', 'transport'), suggested('event', 'chalet')]));

  it('takes out a tag chosen by the app or by me, the type keeping its suggestion offered, and chooses a tag offered', () => {
    const [preselectedSlot, chosenSlot] = slots;
    expect(preselectedSlot === undefined || chosenSlot === undefined).toBe(false);
    if (preselectedSlot === undefined || chosenSlot === undefined) {
      return;
    }
    expect(touchSlot(choices({ event: 'rally' }), preselectedSlot)).toStrictEqual({ event: 'rally', category: null });
    expect(touchSlot(choices({ event: 'rally' }), chosenSlot)).toStrictEqual({ event: null });
    expect(touchSlot(undefined, { type: event, tag: chalet, state: 'suggested' })).toStrictEqual({ event: 'chalet' });
  });

  it('in the sheet, acts on the tag a type shows as on the form, and chooses any other in its place', () => {
    expect(touchTag(choices({ event: 'rally' }), slots, transport)).toStrictEqual({ event: 'rally', category: null });
    expect(touchTag(choices({ event: 'rally' }), slots, chalet)).toStrictEqual({ event: 'chalet' });
    expect(touchTag(choices({ event: 'rally' }), slots, food)).toStrictEqual({ event: 'rally', category: 'food' });
  });
});

describe('savedTags', () => {
  it('saves the tags chosen and, on a new expense, the preselections of the other types', () => {
    expect(
      savedTags(choices({ event: 'chalet' }), undefined, sources([preselected('category', 'transport'), preselected('event', 'rally')])),
    ).toStrictEqual({
      event: 'chalet',
      category: 'transport',
    });
  });

  it('saves nothing for a type whose tag was taken out, whatever the title', () => {
    expect(savedTags(choices({ category: null }), undefined, sources([preselected('category', 'transport')]))).toStrictEqual({});
  });

  it('preselects nothing on a change', () => {
    expect(savedTags(undefined, undefined, sources([preselected('category', 'transport')], true))).toStrictEqual({});
  });

  it('leaves out a tag chosen and deleted since, but saves again those the expense held when opened, known or not', () => {
    const opened = choices({ category: 'gone', place: 'lake' });
    expect(savedTags(choices({ category: 'gone', place: 'lake', event: 'deleted' }), opened, sources([]))).toStrictEqual({
      category: 'gone',
      place: 'lake',
    });
    expect(savedTags(choices({ category: 'old' }), undefined, sources([]))).toStrictEqual({ category: 'old' });
    // Nothing takes the place of a tag chosen and deleted without a touch.
    expect(savedTags(choices({ category: 'gone' }), undefined, sources([preselected('category', 'food')]))).toStrictEqual({});
  });
});

describe('revisionTagsOf', () => {
  it('writes the tags chosen, and no field without one', () => {
    expect(revisionTagsOf(choices({ category: 'transport', event: null }))).toStrictEqual({ category: 'transport' });
    expect(revisionTagsOf(choices({ event: null }))).toBeUndefined();
    expect(revisionTagsOf(undefined)).toBeUndefined();
  });
});

describe('tagPlaceholder', () => {
  it('names the types, the first as named and the others from a small letter', () => {
    expect(tagPlaceholder([category, event, tagType('place', 'Lieu')])).toBe('Catégorie, événement, lieu');
    expect(tagPlaceholder([event])).toBe('Événement');
    // An acronym keeps its capitals.
    expect(tagPlaceholder([category, tagType('train', 'SNCF')])).toBe('Catégorie, SNCF');
  });
});

describe('the order of the sheet', () => {
  const uses = tagUses(operations());

  it('puts first the tag the type shows, then its suggestion, then the others not archived, the last used first and the others by name', () => {
    const slot = { type: category, tag: old, state: 'chosen' as const };
    expect(sheetOrder(typeId('category'), tags, slot, tagId('transport'), uses).map((shown) => shown.name)).toStrictEqual([
      'Ancienne',
      'Transport',
      'Resto',
      'Bar',
    ]);
    expect(
      sheetOrder(typeId('event'), tags, { type: event, tag: rally, state: 'suggested' }, tagId('rally'), uses).map((shown) => shown.name),
    ).toStrictEqual(['Rallye', 'Noël au chalet']);
    expect(sheetOrder(typeId('event'), tags, undefined, undefined, uses).map((shown) => shown.name)).toStrictEqual(['Rallye', 'Noël au chalet']);
  });

  it('keeps the order it opened with, an archived tag taken out included, a tag gone left out and a tag new put after', () => {
    const fresh = tag('fresh', 'category', 'Ajoutée');
    const opened = [tagId('old'), tagId('transport'), tagId('gone'), tagId('food')];
    expect(keptOrder(opened, [food, fresh, transport], [...tags, fresh])).toStrictEqual([old, transport, food, fresh]);
  });
});

describe('the search of the sheet', () => {
  const uses = tagUses(operations());
  const names = (search: ReturnType<typeof sheetSearch>) =>
    search.found.map((section) => [section.type.name, section.tags.map((shown) => shown.name)]);

  it('shows the tags found under their type, the archived after the others, and creates the name in every type without it', () => {
    const plane = tag('plane', 'category', 'Avion');
    const search = sheetSearch({ tagTypes, tags: [...tags, plane] }, 'a', uses);
    expect(names(search)).toStrictEqual([
      ['Catégorie', ['Avion', 'Ancienne']],
      ['Événement', ['Noël au chalet']],
    ]);
    expect(search.name).toBe('A');
    expect(search.creatable).toStrictEqual([category, event]);
  });

  it('creates a name in no type that has it, an archived tag holding its name, case and accents aside', () => {
    expect(sheetSearch(group, 'BAR', uses).creatable).toStrictEqual([event]);
    expect(sheetSearch(group, 'ancienne', uses).creatable).toStrictEqual([event]);
    expect(sheetSearch(group, 'noel au chalet', uses).creatable).toStrictEqual([category]);
  });

  it('gives a name with a capital first, and nothing to create without one', () => {
    const search = sheetSearch(group, '  lac ', uses);
    expect(search.found).toStrictEqual([]);
    expect(search.name).toBe('Lac');
    expect(sheetSearch(group, '   ', uses).creatable).toStrictEqual([]);
  });
});
