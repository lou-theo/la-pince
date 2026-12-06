import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { emojiSchema } from './emoji.ts';
import { tagIdSchema, tagTypeIdSchema } from './ids.ts';
import { revisionTagsSchema, type Tag, type TagType } from './tags.ts';
import { type ExpenseDraft, type PastExpense, tagSuggester, type TagSuggestion } from './tagSuggestion.ts';
import { holdsEveryTypedWord, titleWords, wordsOf } from './titleMatch.ts';

// Cases built for the rule, none taken from a real group. The draft is dated on a Monday; past expenses default to a Wednesday a year and a half
// before, so that neither the date nor the weekday weighs unless a case asks for it.
const DRAFT_DATE = '2026-06-15';
const FAR_DATE = '2025-01-01';
const NEARBY_DATE = '2026-06-17';
const SAME_WEEKDAY_DATE = '2026-06-08';

const type = (id: string): TagType => ({ id: tagTypeIdSchema.parse(id), name: id, hue: 215 });
const tag = (id: string, fields: Partial<Omit<Tag, 'id'>> = {}): Tag => ({
  id: tagIdSchema.parse(id),
  type: tagTypeIdSchema.parse('category'),
  name: id,
  keywords: [],
  archived: false,
  ...fields,
});
const past = (title: string, tags?: Record<string, string>, fields: Partial<PastExpense> = {}): PastExpense => ({
  title,
  date: FAR_DATE,
  fromReceipt: false,
  tags: tags === undefined ? undefined : revisionTagsSchema.parse(tags),
  ...fields,
});
const draft = (title: string, fields: Partial<ExpenseDraft> = {}): ExpenseDraft => ({ title, date: DRAFT_DATE, fromReceipt: false, ...fields });
const times = (count: number, expense: PastExpense) => Array.from({ length: count }, () => expense);

const category = type('category');
const event = type('event');
const baseTags = [tag('tolls'), tag('car'), tag('food'), tag('rally', { type: event.id })];

const suggest = (history: readonly PastExpense[], typed: ExpenseDraft | string, tags: readonly Tag[] = baseTags, tagTypes = [category, event]) =>
  tagSuggester({ history, tagTypes, tags })(typeof typed === 'string' ? draft(typed) : typed);
const preselected = (tagId: string, typeId = 'category'): TagSuggestion => ({
  type: tagTypeIdSchema.parse(typeId),
  tag: tagIdSchema.parse(tagId),
  preselected: true,
});
const suggested = (tagId: string, typeId = 'category'): TagSuggestion => ({
  type: tagTypeIdSchema.parse(typeId),
  tag: tagIdSchema.parse(tagId),
  preselected: false,
});

describe('tagSuggester, threshold', () => {
  it('preselects a tag carried by both past expenses of the title', () => {
    expect(suggest(times(2, past('Péage A7', { category: 'tolls' })), 'Péage')).toStrictEqual([preselected('tolls')]);
  });

  it('only suggests a tag carried by a single past expense of the title', () => {
    expect(suggest([past('Péage A7', { category: 'tolls' })], 'Péage')).toStrictEqual([suggested('tolls')]);
  });

  it('preselects a tag carried by 3 of the 4 past expenses of the title that carry a tag of the type', () => {
    const history = [...times(3, past('Péage', { category: 'tolls' })), past('Péage', { category: 'car' }), past('Péage')];
    expect(suggest(history, 'Péage')).toStrictEqual([preselected('tolls')]);
  });

  it('only suggests a tag carried by 2 of 3, under the share', () => {
    const history = [...times(2, past('Péage', { category: 'tolls' })), past('Péage', { category: 'car' })];
    expect(suggest(history, 'Péage')).toStrictEqual([suggested('tolls')]);
  });

  it('counts the expenses of an archived tag, which is never offered', () => {
    const tags = [...baseTags, tag('old-tolls', { archived: true })];
    const sevenTolls = [...times(4, past('Péage', { category: 'old-tolls' })), ...times(3, past('Péage', { category: 'tolls' }))];
    expect(suggest(sevenTolls, 'Péage', tags)).toStrictEqual([suggested('tolls')]);
    expect(suggest([past('Péage', { category: 'old-tolls' }), ...times(3, past('Péage', { category: 'tolls' }))], 'Péage', tags)).toStrictEqual([
      preselected('tolls'),
    ]);
    expect(suggest(times(4, past('Péage', { category: 'old-tolls' })), 'Péage', tags)).toStrictEqual([]);
  });

  it('ignores a tag or a type the group no longer has, in the count as in the offer', () => {
    const tags = [...baseTags, tag('lost', { type: tagTypeIdSchema.parse('gone') })];
    const history = [...times(3, past('Péage', { category: 'ghost' })), past('Péage', { category: 'tolls', gone: 'lost' })];
    expect(suggest(history, 'Péage', tags)).toStrictEqual([suggested('tolls')]);
    expect(suggest(times(2, past('Péage', { category: 'rally' })), 'Péage')).toStrictEqual([]);
  });
});

describe('tagSuggester, inherited names', () => {
  it('counts only the expenses that carry a tag of a type named after an inherited field', () => {
    const named = type('constructor');
    const tags = [tag('a', { type: named.id })];
    const history = [...times(2, past('Péage', { constructor: 'a' })), past('Péage')];
    expect(suggest(history, 'Péage', tags, [named])).toStrictEqual([preselected('a', 'constructor')]);
  });
});

describe('tagSuggester, score', () => {
  it('suggests a tag whose keyword is in the title, without preselecting it', () => {
    const tags = [...baseTags, tag('transport', { keywords: ['péage', 'essence'] })];
    expect(suggest([], 'Péages du retour', tags)).toStrictEqual([suggested('transport')]);
  });

  it('suggests a tag whose name is in the title, without preselecting it', () => {
    const tags = [tag('t1', { name: 'Péages' })];
    expect(suggest([], 'Un péage', tags)).toStrictEqual([suggested('t1')]);
  });

  it('meets a keyword by the start of the word being typed only', () => {
    const tags = [tag('transport', { keywords: ['essence'] })];
    expect(suggest([], 'Plein ess', tags)).toStrictEqual([suggested('transport')]);
    expect(suggest([], 'Plein ess ', tags)).toStrictEqual([]);
  });

  it('adds a keyword met in the title to the votes of the past expenses', () => {
    const tags = [tag('tolls', { keywords: ['péage'] }), tag('car')];
    const history = [past('Péage', { category: 'tolls' }), past('Péage', { category: 'car' })];
    expect(suggest(history, 'Péage', tags)).toStrictEqual([suggested('tolls')]);
  });

  it('weighs a keyword met as much as a past expense of the title sharing the emoji and a nearby date', () => {
    const tags = [tag('tolls', { keywords: ['péage'] }), tag('car')];
    const tolls = past('Péage', { category: 'tolls' });
    const car = past('Péage', { category: 'car' }, { emoji: emojiSchema.parse('🚗'), date: NEARBY_DATE });
    const entered = draft('Péage', { emoji: emojiSchema.parse('🚗') });
    // Equal scores: the most recent use decides, either way.
    expect(suggest([tolls, car], entered, tags)).toStrictEqual([suggested('car')]);
    expect(suggest([car, tolls], entered, tags)).toStrictEqual([suggested('tolls')]);
  });

  it('never offers an archived tag by its keyword or its name', () => {
    expect(suggest([], 'Péage', [tag('old', { name: 'Péage', keywords: ['péage'], archived: true })])).toStrictEqual([]);
  });

  it.each([
    ['a nearby date', { date: NEARBY_DATE }, {}],
    ['a date 3 days after', { date: '2026-06-18' }, {}],
    ['a date 3 days before', { date: '2026-06-12' }, {}],
    ['the same emoji', { emoji: emojiSchema.parse('🛒') }, { emoji: emojiSchema.parse('🛒') }],
    ['the same emoji of the group', { emoji: emojiSchema.parse({ group: 'shop' }) }, { emoji: emojiSchema.parse({ group: 'shop' }) }],
    ['the same weekday', { date: SAME_WEEKDAY_DATE }, {}],
    ['a receipt on both', { fromReceipt: true }, { fromReceipt: true }],
  ] satisfies [string, Partial<PastExpense>, Partial<ExpenseDraft>][])(
    'breaks a tie of the title by %s, before the most recent use',
    (_, signal, entered) => {
      const history = [past('Courses', { category: 'food' }, signal), past('Courses', { category: 'car' })];
      expect(suggest(history, draft('Courses', entered))).toStrictEqual([suggested('food')]);
    },
  );

  it('gives no weight to a signal the draft does not share', () => {
    const history = [
      past('Courses', { category: 'food' }, { emoji: emojiSchema.parse('🛒'), fromReceipt: true }),
      past('Courses', { category: 'car' }),
    ];
    expect(suggest(history, draft('Courses', { emoji: emojiSchema.parse('🍕') }))).toStrictEqual([suggested('car')]);
    expect(suggest(history, draft('Courses'))).toStrictEqual([suggested('car')]);
    // 4 days apart, on a Friday: past the nearby days.
    const later = [past('Courses', { category: 'food' }, { date: '2026-06-19' }), past('Courses', { category: 'car' })];
    expect(suggest(later, draft('Courses'))).toStrictEqual([suggested('car')]);
  });

  it('never offers a tag by the emoji, the date, the weekday or a receipt alone', () => {
    const shared = { date: DRAFT_DATE, emoji: emojiSchema.parse('🥙'), fromReceipt: true };
    const history = times(3, past('Kebab', { category: 'food', event: 'rally' }, shared));
    expect(suggest(history, draft('Pizza', shared))).toStrictEqual([]);
  });

  it('breaks a tie by the most recent use, in the whole history, then by the name', () => {
    const tags = [tag('b', { name: 'Bretagne', keywords: ['vacances'] }), tag('a', { name: 'Alpes', keywords: ['vacances'] })];
    expect(suggest([], 'Vacances', tags)).toStrictEqual([suggested('a')]);
    expect(suggest([past('Gîte', { category: 'b' })], 'Vacances', tags)).toStrictEqual([suggested('b')]);
    const history = [past('Courses', { category: 'food' }), past('Courses', { category: 'car' })];
    expect(suggest(history, 'Courses')).toStrictEqual([suggested('car')]);
  });
});

describe('tagSuggester, title', () => {
  it('gives nothing for a title with no word', () => {
    const history = times(2, past('Péage', { category: 'tolls' }));
    expect(suggest(history, '')).toStrictEqual([]);
    expect(suggest(history, ' - ! ')).toStrictEqual([]);
  });

  it('reads past titles holding every word typed, without case, accents nor plural', () => {
    const history = times(2, past('PÉAGES autoroute', { category: 'tolls' }));
    expect(suggest(history, 'peage ')).toStrictEqual([preselected('tolls')]);
    expect(suggest(history, 'péage essence ')).toStrictEqual([]);
  });

  it('reads the last word as the start of a word while it is typed', () => {
    const history = times(2, past('Péage A7', { category: 'tolls' }));
    expect(suggest(history, 'Pé')).toStrictEqual([preselected('tolls')]);
    expect(suggest(history, 'Pé ')).toStrictEqual([]);
  });

  it('leaves linking words out', () => {
    expect(suggest(times(2, past('Péage A7', { category: 'tolls' })), 'Péage de la A7')).toStrictEqual([preselected('tolls')]);
  });
});

describe('tagSuggester, types', () => {
  it('gives at most one tag per type, in the order of the types', () => {
    const history = times(2, past('Péage rallye', { category: 'tolls', event: 'rally' }));
    expect(suggest(history, 'Péage')).toStrictEqual([preselected('tolls'), preselected('rally', 'event')]);
    expect(suggest(history, 'Péage', baseTags, [event, category])).toStrictEqual([preselected('rally', 'event'), preselected('tolls')]);
  });

  it('never gives two tags of a type, and preselects only from two past expenses of the title at least', () => {
    const vocabulary = ['péage', 'courses', 'resto', 'gîte'];
    const tagIds = ['tolls', 'car', 'food', 'rally'];
    const anyPast = fc.record({
      title: fc.subarray(vocabulary, { minLength: 1 }).map((picked) => picked.join(' ')),
      date: fc.constantFrom(FAR_DATE, NEARBY_DATE, SAME_WEEKDAY_DATE, DRAFT_DATE),
      fromReceipt: fc.boolean(),
      category: fc.option(fc.constantFrom(...tagIds)),
      event: fc.option(fc.constantFrom(...tagIds)),
    });
    const anyTags = fc.tuple(
      ...tagIds.map((id) =>
        fc
          .record({ archived: fc.boolean(), event: fc.boolean() })
          .map((f) => tag(id, { archived: f.archived, type: f.event ? event.id : category.id })),
      ),
    );
    fc.assert(
      fc.property(fc.array(anyPast, { maxLength: 12 }), anyTags, fc.subarray(vocabulary, { minLength: 1 }), (generated, tags, typed) => {
        const history = generated.map(({ category: c, event: e, ...expense }) => {
          const entries = { ...(c === null ? {} : { category: c }), ...(e === null ? {} : { event: e }) };
          return past(expense.title, Object.keys(entries).length === 0 ? undefined : entries, expense);
        });
        const title = typed.join(' ');
        const suggestions = suggest(history, title, tags);
        expect(new Set(suggestions.map((suggestion) => suggestion.type)).size).toBe(suggestions.length);
        const offered = suggestions.map((suggestion) => tags.find((candidate) => candidate.id === suggestion.tag));
        expect(offered.map((candidate) => candidate?.archived)).toStrictEqual(suggestions.map(() => false));
        expect(offered.map((candidate) => candidate?.type)).toStrictEqual(suggestions.map((suggestion) => suggestion.type));
        const words = titleWords(title, false);
        const carrying = suggestions
          .filter((suggestion) => suggestion.preselected)
          .map(
            (suggestion) =>
              history.filter((expense) => holdsEveryTypedWord(words, wordsOf([expense.title])) && expense.tags?.[suggestion.type] === suggestion.tag)
                .length,
          );
        expect(carrying.every((count) => count >= 2)).toBe(true);
      }),
    );
  });
});
