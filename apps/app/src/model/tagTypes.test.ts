import { DEFAULT_TAG_TYPE, revisionTagsSchema, tagTypeIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { tagType } from '../testing/group.ts';
import type { OperationView } from './group.ts';
import { tagPalettes } from './tagColors.ts';
import { expensesOfType, hueGradient, markRows, startHue, typeNameTakenBy } from './tagTypes.ts';

describe('the hue a new type starts with', () => {
  it('is the hue of « Catégorie » for a group without a type, then one golden angle further per type', () => {
    expect(startHue([])).toBe(DEFAULT_TAG_TYPE.hue);
    expect(startHue([DEFAULT_TAG_TYPE])).toBe(353);
    expect(startHue([DEFAULT_TAG_TYPE, tagType('event', 'Événement', 353)])).toBe(130);
  });

  it('passes over a hue closer than 30° to a type, its hue moved by hand', () => {
    // One type left, which took the hue the first step would give.
    expect(startHue([tagType('event', 'Événement', 353)])).toBe(130);
    // Three types: the third step (268) is 8° from « Événement », the fourth (45) 30° from « Lieu ».
    expect(startHue([DEFAULT_TAG_TYPE, tagType('event', 'Événement', 276), tagType('place', 'Lieu', 15)])).toBe(45);
  });

  it('takes the step farthest from every type when none keeps 30° away', () => {
    // Ten types every 36°: no hue is more than 18° from one; of the twelve steps, 340 and 308 are 16° away, 340 coming first.
    expect(startHue(Array.from({ length: 10 }, (_type, index) => tagType(`t${String(index)}`, `Type ${String(index)}`, index * 36)))).toBe(340);
  });

  it('keeps the hues of ten types apart', () => {
    const types = [DEFAULT_TAG_TYPE];
    while (types.length < 10) {
      types.push(tagType(`t${String(types.length)}`, `Type ${String(types.length)}`, startHue(types)));
    }
    const hues = types.map((type) => type.hue).toSorted((a, b) => a - b);
    const gaps = hues.map((hue, index) => (hues[index + 1] ?? (hues[0] ?? 0) + 360) - hue);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(20);
  });
});

describe('a name taken by another type', () => {
  const types = [DEFAULT_TAG_TYPE, tagType('event', 'Événement')];

  it('finds it without case nor accents, the type itself aside', () => {
    expect(typeNameTakenBy(types, ' EVENEMENT ')?.id).toBe('event');
    expect(typeNameTakenBy(types, 'Événement', tagTypeIdSchema.parse('event'))).toBeUndefined();
    expect(typeNameTakenBy(types, 'Lieu')).toBeUndefined();
    expect(typeNameTakenBy(types, '  ')).toBeUndefined();
  });
});

describe('the expenses of a type', () => {
  const operation = (kind: string, labels: Record<string, string>) =>
    ({ kind, tags: revisionTagsSchema.parse(labels), pending: false }) as unknown as OperationView;

  it('counts the expenses that carry one of its tags, reimbursements aside', () => {
    const operations = [
      operation('expense', { category: 't-bar' }),
      operation('expense', { category: 't-groceries', place: 't-mountain' }),
      operation('expense', { place: 't-mountain' }),
      operation('reimbursement', { category: 't-bar' }),
      { kind: 'expense', tags: {}, pending: true } as unknown as OperationView,
    ];
    expect(expensesOfType(operations, tagTypeIdSchema.parse('category'))).toBe(2);
    expect(expensesOfType(operations, tagTypeIdSchema.parse('place'))).toBe(2);
    expect(expensesOfType(operations, tagTypeIdSchema.parse('event'))).toBe(0);
  });
});

describe('the background of the hue slider', () => {
  it('goes through the strong colors of the theme every 15°, kept once computed', () => {
    const light = hueGradient('light');
    expect(light.startsWith(`linear-gradient(90deg, ${tagPalettes(0).light.strong} calc(1rem + (100% - 2rem) * 0)`)).toBe(true);
    expect(light).toContain(`${tagPalettes(180).light.strong} calc(1rem + (100% - 2rem) * 0.501)`);
    expect(light.endsWith(`${tagPalettes(0).light.strong} calc(1rem + (100% - 2rem) * 1.003))`)).toBe(true);
    expect(light.match(/calc/g)).toHaveLength(25);
    expect(hueGradient('dark')).toContain(tagPalettes(180).dark.strong);
    expect(hueGradient('light')).toBe(light);
  });
});

describe('the rows of the marks above the slider', () => {
  it('keeps on the first row marks far apart', () => {
    expect(markRows([])).toStrictEqual([]);
    expect(
      markRows([
        { hue: 215, name: 'Catégorie' },
        { hue: 15, name: 'Lieu' },
      ]),
    ).toStrictEqual([0, 0]);
  });

  it('raises a mark that would overlap another, and comes back down once the room is free', () => {
    expect(
      markRows([
        { hue: 215, name: 'Catégorie' },
        { hue: 225, name: 'Sortie' },
        { hue: 230, name: 'Voyage' },
        { hue: 340, name: 'Lieu' },
      ]),
    ).toStrictEqual([0, 1, 2, 0]);
  });

  it('caps the width of a long name', () => {
    const long = 'Un nom de type qui tient sur cinquante caractères';
    // At the two ends, two marks of the widest fit side by side on the bar of a phone 360 px wide.
    expect(
      markRows([
        { hue: 0, name: long },
        { hue: 359, name: long },
      ]),
    ).toStrictEqual([0, 0]);
  });

  it('places the marks along a bar 264 px wide', () => {
    // Two marks of 100 px: at hue 200 the second starts at 91 px on a bar of 264 px, over the first; it would start past it on 300 px.
    expect(
      markRows([
        { hue: 0, name: 'Anniversaire' },
        { hue: 200, name: 'Anniversaire' },
      ]),
    ).toStrictEqual([0, 1]);
  });
});
