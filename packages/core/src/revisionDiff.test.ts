import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import corpus from '../fixtures/tricount-demo.json' with { type: 'json' };
import { computeEffect } from './effect.ts';
import { entryV1Schema } from './entry.ts';
import { type MemberId, memberIdSchema } from './ids.ts';
import { canonicalJson } from './json.ts';
import { type Operation, operationSchema } from './operation.ts';
import { compareRevisions, type FieldChange, revisionHistory, sameContent, SUMMARY_ORDER } from './revisionDiff.ts';
import { convertTricount } from './tricount.ts';

// Members named from the demo corpus's list of invented first names; Agathe is “who I am”.
const agathe = memberIdSchema.parse('agathe');
const basile = memberIdSchema.parse('basile');
const capucine = memberIdSchema.parse('capucine');

interface RevisionFields {
  readonly id?: string;
  readonly title?: string;
  readonly date?: string;
  readonly emoji?: unknown;
  readonly author?: string;
  readonly recordedAt?: string;
  readonly restoredFrom?: string;
  readonly refundOf?: string;
  readonly captures?: readonly object[];
  readonly tags?: Readonly<Record<string, string>>;
  readonly entry?: unknown;
  readonly deleted?: true;
}

let revisions = 0;
const revision = ({ id = 'dinner', title = 'Dîner', date = '2026-11-21', entry, deleted, ...rest }: RevisionFields): Operation => {
  revisions += 1;
  return operationSchema.parse({ id, revisionId: `rev${String(revisions)}`, title, date, ...rest, ...(deleted === true ? { deleted } : { entry }) });
};
const deletion = (id = 'dinner'): Operation => revision({ id, deleted: true });

const evenly = (total: number, members: readonly string[], payer = 'basile') => ({
  version: 1,
  kind: 'expense',
  payer,
  total,
  lines: members.map((member) => ({ member, weight: 1 })),
});
const inAmounts = (amounts: Record<string, number>, payer = 'basile') => ({
  version: 1,
  kind: 'expense',
  payer,
  lines: Object.entries(amounts).map(([member, amount]) => ({ member, amount })),
});
const reimbursement = (from: string, to: string, amount: number) => ({
  version: 1,
  kind: 'reimbursement',
  payer: from,
  lines: [{ member: to, amount }],
});

const fields = (before: Operation | undefined, after: Operation, member: MemberId = agathe) =>
  compareRevisions(before, after, member).changes.map((change) => change.field);
const changeOf = <F extends FieldChange['field']>(before: Operation, after: Operation, field: F) =>
  compareRevisions(before, after, agathe).changes.find((change): change is Extract<FieldChange, { field: F }> => change.field === field);

// The “Dîner” of the mockups: 84,01 € paid by Basile, the wine (24 €) for Agathe and Capucine, the rest in 3,5 shares; the id gives the leftover
// cent to Basile, as the mockup does (17,15 €).
const wine = { label: 'Vin', amount: 2400, members: ['agathe', 'capucine'] };
const unnamed = { amount: 600, members: ['agathe', 'basile', 'capucine'] };
const dinner = (total: number, items: readonly object[]) => ({
  version: 2,
  kind: 'expense',
  payer: 'basile',
  total,
  items,
  lines: [
    { member: 'agathe', weightHundredths: 150 },
    { member: 'basile', weightHundredths: 100 },
    { member: 'capucine', weightHundredths: 100 },
  ],
});
const dinnerV1 = revision({ entry: dinner(8401, [wine]), author: 'basile' });
const dinnerV2 = revision({ entry: dinner(9001, [wine, unnamed]), author: 'capucine' });
const dinnerV3 = revision({ title: 'Dîner du samedi', entry: dinner(9001, [wine, unnamed]), author: 'agathe' });

// Captures of the receipt, named by their version alone: the diff never reads their bytes.
const capture = (letter: string) => ({ version: letter.repeat(22) });
const withCaptures = (...letters: string[]) => revision({ entry: dinner(8401, [wine]), captures: letters.map(capture) });

// Tags of a revision, by type then tag, invented.
const withTags = (tags: Readonly<Record<string, string>>) => revision({ entry: dinner(8401, [wine]), tags });

describe('compareRevisions', () => {
  it('finds nothing between versions that differ only by author, revision, time or restoration', () => {
    const before = revision({ entry: evenly(3000, ['agathe', 'basile']), author: 'basile' });
    const after = revision({
      entry: evenly(3000, ['agathe', 'basile']),
      author: 'agathe',
      recordedAt: '2026-11-22T09:05:00.000Z',
      restoredFrom: 'rev1',
    });
    expect(compareRevisions(before, after, agathe)).toStrictEqual({
      kind: 'changed',
      changes: [],
      myShare: { before: 1500, after: 1500 },
      myPayment: { before: 0, after: 0 },
    });
  });

  it('tells the title and the date with what they were and became', () => {
    const before = revision({ entry: evenly(3000, ['agathe', 'basile']) });
    expect(compareRevisions(before, revision({ title: 'Dîner du samedi', entry: evenly(3000, ['agathe', 'basile']) }), agathe).changes).toStrictEqual(
      [{ field: 'title', before: 'Dîner', after: 'Dîner du samedi' }],
    );
    expect(compareRevisions(before, revision({ date: '2026-11-22', entry: evenly(3000, ['agathe', 'basile']) }), agathe).changes).toStrictEqual([
      { field: 'date', before: '2026-11-21', after: '2026-11-22' },
    ]);
  });

  it.each([
    ['none to Unicode', undefined, '🍕'],
    ['Unicode to an emoji of the group', '🍕', { group: 'pizza' }],
    ['an emoji of the group to another', { group: 'pizza' }, { group: 'pasta' }],
    ['an emoji of the group to none', { group: 'pizza' }, undefined],
  ])('tells an emoji changed from %s', (_, before, after) => {
    const entry = evenly(3000, ['agathe', 'basile']);
    expect(compareRevisions(revision({ emoji: before, entry }), revision({ emoji: after, entry }), agathe).changes).toStrictEqual([
      { field: 'emoji', before, after },
    ]);
  });

  it('tells an emoji the import set on its second version, both without author', () => {
    const entry = inAmounts({ agathe: 1200, basile: 1300 });
    expect(fields(revision({ entry }), revision({ emoji: '🍕', entry }))).toStrictEqual(['emoji']);
  });

  describe('the split, compared on the computed shares and not on the way they were entered', () => {
    it('finds nothing when an equal split becomes the amounts it gave, leftover cent included', () => {
      // 10,00 € in three: the rotation gives the leftover cent to Agathe for this id.
      const equal = revision({ id: 'courses', entry: evenly(1000, ['agathe', 'basile', 'capucine']) });
      expect(
        computeEffect(equal.id, entryV1Schema.parse(evenly(1000, ['agathe', 'basile', 'capucine']))).shares.map((share) => share.amount),
      ).toStrictEqual([334, 333, 333]);
      expect(fields(equal, revision({ id: 'courses', entry: inAmounts({ agathe: 334, basile: 333, capucine: 333 }) }))).toStrictEqual([]);
    });

    it('finds nothing between weights in whole shares and in hundredths, nor between weights multiplied alike', () => {
      const v2 = {
        version: 2,
        kind: 'expense',
        payer: 'basile',
        total: 1000,
        lines: ['agathe', 'basile', 'capucine'].map((member) => ({ member, weightHundredths: 100 })),
      };
      expect(fields(revision({ entry: evenly(1000, ['agathe', 'basile', 'capucine']) }), revision({ entry: v2 }))).toStrictEqual([]);
      const doubled = {
        ...evenly(1001, ['agathe', 'basile']),
        lines: [
          { member: 'agathe', weight: 2 },
          { member: 'basile', weight: 2 },
        ],
      };
      expect(fields(revision({ entry: evenly(1001, ['agathe', 'basile']) }), revision({ entry: doubled }))).toStrictEqual([]);
    });

    it('rewrites an imported expense in equal shares giving the same shares: the title alone', () => {
      const imported = revision({ id: 'courses', entry: inAmounts({ agathe: 334, basile: 333, capucine: 333 }) });
      const rewritten = revision({ id: 'courses', title: 'Courses', entry: evenly(1000, ['agathe', 'basile', 'capucine']), author: 'agathe' });
      expect(fields(imported, rewritten)).toStrictEqual(['title']);
    });

    it('tells a leftover cent that moves to another member, the balances moving with it', () => {
      const imported = revision({ id: 'courses', entry: inAmounts({ agathe: 333, basile: 334, capucine: 333 }) });
      const equal = revision({ id: 'courses', entry: evenly(1000, ['agathe', 'basile', 'capucine']) });
      expect(changeOf(imported, equal, 'split')).toStrictEqual({
        field: 'split',
        members: [
          { member: agathe, before: 333, after: 334 },
          { member: basile, before: 334, after: 333 },
        ],
        addedItems: [],
        removedItems: [],
      });
      expect(fields(imported, equal)).toStrictEqual(['split']);
    });

    it('tells the amount alone when the amount changes and the way of splitting does not', () => {
      expect(
        fields(
          revision({ entry: evenly(1000, ['agathe', 'basile', 'capucine']) }),
          revision({ entry: evenly(1001, ['agathe', 'basile', 'capucine']) }),
        ),
      ).toStrictEqual(['amount']);
      const diff = compareRevisions(
        revision({ entry: evenly(8400, ['agathe', 'basile', 'capucine']) }),
        revision({ entry: evenly(9000, ['agathe', 'basile', 'capucine']) }),
        agathe,
      );
      expect(diff.changes).toStrictEqual([{ field: 'amount', before: 8400, after: 9000 }]);
      expect(diff.myShare).toStrictEqual({ before: 2800, after: 3000 });
    });

    it('tells the split with the amount when amounts alone no longer add up to the new amount', () => {
      const before = revision({ entry: inAmounts({ agathe: 1000, basile: 2000 }) });
      expect(fields(before, revision({ entry: inAmounts({ agathe: 1500, basile: 2000 }) }))).toStrictEqual(['amount', 'split']);
    });

    it('tells the separate amount added to the dinner, each share 2,00 € higher (mockup r2)', () => {
      expect(compareRevisions(dinnerV1, dinnerV2, agathe)).toStrictEqual({
        kind: 'changed',
        changes: [
          { field: 'amount', before: 8401, after: 9001 },
          {
            field: 'split',
            members: [
              { member: agathe, before: 3772, after: 3972 },
              { member: basile, before: 1715, after: 1915 },
              { member: capucine, before: 2914, after: 3114 },
            ],
            addedItems: [unnamed],
            removedItems: [],
          },
        ],
        myShare: { before: 3772, after: 3972 },
        myPayment: { before: 0, after: 0 },
      });
    });

    it('tells the title, the amount and the removed separate amount when the dinner goes back to its first version (mockup r4)', () => {
      const diff = compareRevisions(dinnerV3, dinnerV1, agathe);
      expect(diff.changes.map((change) => change.field)).toStrictEqual(['title', 'amount', 'split']);
      expect(changeOf(dinnerV3, dinnerV1, 'split')).toStrictEqual({
        field: 'split',
        members: [
          { member: agathe, before: 3972, after: 3772 },
          { member: basile, before: 1915, after: 1715 },
          { member: capucine, before: 3114, after: 2914 },
        ],
        addedItems: [],
        removedItems: [unnamed],
      });
      expect(diff.myShare).toStrictEqual({ before: 3972, after: 3772 });
    });

    it('tells a separate amount renamed or given other members, even with every share unchanged', () => {
      const renamed = revision({ entry: dinner(8401, [{ ...wine, label: 'Rouge' }]) });
      expect(changeOf(dinnerV1, renamed, 'split')).toStrictEqual({
        field: 'split',
        members: [],
        addedItems: [{ ...wine, label: 'Rouge' }],
        removedItems: [wine],
      });
      const described = revision({ entry: dinner(8401, [{ ...wine, description: 'Côtes du Rhône' }]) });
      expect(changeOf(dinnerV1, described, 'split')).toStrictEqual({
        field: 'split',
        members: [],
        addedItems: [{ ...wine, description: 'Côtes du Rhône' }],
        removedItems: [wine],
      });
      const withMembers = (members: string[], amounts: Record<string, number>) =>
        revision({
          entry: {
            version: 2,
            kind: 'expense',
            payer: 'basile',
            total: 1200,
            items: [{ amount: 600, members }],
            lines: Object.entries(amounts).map(([member, amount]) => ({ member, amount })),
          },
        });
      expect(
        compareRevisions(
          withMembers(['agathe', 'basile'], { agathe: 100, basile: 100, capucine: 400 }),
          withMembers(['agathe', 'capucine'], { agathe: 100, basile: 400, capucine: 100 }),
          agathe,
        ).changes,
      ).toStrictEqual([
        {
          field: 'split',
          members: [],
          addedItems: [{ amount: 600, members: ['agathe', 'capucine'] }],
          removedItems: [{ amount: 600, members: ['agathe', 'basile'] }],
        },
      ]);
    });

    it('matches separate amounts whatever the order of their members and of the amounts, each one once', () => {
      const before = revision({ entry: dinner(9001, [wine, unnamed, unnamed]) });
      const after = revision({
        entry: dinner(9001, [{ ...unnamed, members: ['capucine', 'basile', 'agathe'] }, { ...wine, members: ['capucine', 'agathe'] }, unnamed]),
      });
      expect(fields(before, after)).toStrictEqual([]);
      const once = revision({ entry: dinner(9001, [wine, unnamed]) });
      // One « Sans nom » less: 6,00 € more for the 3,5 shares of the rest.
      expect(changeOf(before, once, 'split')).toStrictEqual({
        field: 'split',
        members: [
          { member: agathe, before: 3915, after: 3972 },
          { member: basile, before: 1943, after: 1915 },
          { member: capucine, before: 3143, after: 3114 },
        ],
        addedItems: [],
        removedItems: [unnamed],
      });
    });

    it('tells a member left out of the split, and one added to it', () => {
      const three = revision({ entry: evenly(3000, ['agathe', 'basile', 'capucine']) });
      const two = revision({ entry: evenly(3000, ['agathe', 'basile']) });
      expect(changeOf(three, two, 'split')?.members).toStrictEqual([
        { member: agathe, before: 1000, after: 1500 },
        { member: basile, before: 1000, after: 1500 },
        { member: capucine, before: 1000, after: 0 },
      ]);
      expect(changeOf(two, three, 'split')?.members).toStrictEqual([
        { member: agathe, before: 1500, after: 1000 },
        { member: basile, before: 1500, after: 1000 },
        { member: capucine, before: 0, after: 1000 },
      ]);
    });

    it('keeps amounts that an equal split gives back an equal split at the new amount, as the entry form reopens them', () => {
      // Imported 10,00 € in three, the leftover cent where the rotation puts it for this id: the form reopens it in equal shares.
      const imported = revision({ id: 'courses', entry: inAmounts({ agathe: 334, basile: 333, capucine: 333 }) });
      expect(fields(imported, revision({ id: 'courses', entry: evenly(1200, ['agathe', 'basile', 'capucine']) }))).toStrictEqual(['amount']);
      // The cent elsewhere than the rotation, or uneven amounts: not an equal split, the form reopens them in amounts.
      const elsewhere = revision({ id: 'courses', entry: inAmounts({ agathe: 333, basile: 334, capucine: 333 }) });
      expect(fields(elsewhere, revision({ id: 'courses', entry: evenly(1200, ['agathe', 'basile', 'capucine']) }))).toStrictEqual([
        'amount',
        'split',
      ]);
      const uneven = revision({ entry: inAmounts({ agathe: 600, basile: 400 }) });
      expect(fields(uneven, revision({ entry: evenly(1200, ['agathe', 'basile']) }))).toStrictEqual(['amount', 'split']);
    });

    it('lets the single line of an expense follow its amount, unless a separate amount sits beside it', () => {
      const forCapucine = (total: number, items?: readonly object[]) =>
        revision({
          entry: {
            version: 2,
            kind: 'expense',
            payer: 'basile',
            coPayers: [{ member: 'agathe', amount: 300 }],
            total,
            ...(items === undefined ? {} : { items }),
            lines: [{ member: 'capucine', amount: total - 400 * (items?.length ?? 0) }],
          },
        });
      expect(fields(forCapucine(1000), forCapucine(1200))).toStrictEqual(['amount']);
      const item = { amount: 400, members: ['agathe', 'basile'] };
      expect(changeOf(forCapucine(1000, [item]), forCapucine(1200, [item]), 'split')?.members).toStrictEqual([
        { member: capucine, before: 600, after: 800 },
      ]);
    });

    it('tells separate amounts that covered the whole amount, rewritten in equal shares giving the same shares', () => {
      const onlyItem = revision({
        entry: { version: 2, kind: 'expense', payer: 'basile', total: 600, items: [{ amount: 600, members: ['agathe', 'basile'] }], lines: [] },
      });
      expect(changeOf(onlyItem, revision({ entry: evenly(600, ['agathe', 'basile']) }), 'split')).toStrictEqual({
        field: 'split',
        members: [],
        addedItems: [],
        removedItems: [{ amount: 600, members: ['agathe', 'basile'] }],
      });
    });

    it('finds nothing when a line added with a weight gets no share and leaves the others theirs', () => {
      // One cent between two: the rotation gives it to Basile for this id, with or without Capucine.
      const two = revision({ id: 'coffee', entry: evenly(1, ['agathe', 'basile']) });
      expect(fields(two, revision({ id: 'coffee', entry: evenly(1, ['agathe', 'basile', 'capucine']) }))).toStrictEqual([]);
    });
  });

  describe('discounts', () => {
    // 20,00 € shared by Agathe and Basile, paid by Basile, with a promo code taken off for its members.
    const pizzas = (total: number, discounts: readonly object[]) => ({
      version: 2,
      kind: 'expense',
      payer: 'basile',
      total,
      ...(discounts.length > 0 ? { items: discounts } : {}),
      lines: [
        { member: 'agathe', weightHundredths: 100 },
        { member: 'basile', weightHundredths: 100 },
      ],
    });
    const promo = { label: 'Code promo', amount: -1500, members: ['agathe', 'basile'] };

    it('tells a discount added as a split change alone, neither the amount entered nor the payer following what is paid', () => {
      const diff = compareRevisions(revision({ entry: pizzas(2000, []) }), revision({ entry: pizzas(2000, [promo]) }), agathe);
      expect(diff.changes).toStrictEqual([
        {
          field: 'split',
          members: [
            { member: agathe, before: 1000, after: 250 },
            { member: basile, before: 1000, after: 250 },
          ],
          addedItems: [promo],
          removedItems: [],
        },
      ]);
      expect(diff.myShare).toStrictEqual({ before: 1000, after: 250 });
    });

    it('tells a discount added beside a co-payer as a split change alone', () => {
      const withAgathe = (discounts: readonly object[]) => ({ ...pizzas(2000, discounts), coPayers: [{ member: 'agathe', amount: 300 }] });
      expect(fields(revision({ entry: withAgathe([]) }), revision({ entry: withAgathe([promo]) }))).toStrictEqual(['split']);
    });

    it('tells the amount entered, before the discounts, as the amount alone when the discounts stay', () => {
      const diff = compareRevisions(revision({ entry: pizzas(2000, [promo]) }), revision({ entry: pizzas(2400, [promo]) }), agathe);
      expect(diff.changes).toStrictEqual([{ field: 'amount', before: 2000, after: 2400 }]);
    });

    it('tells my share brought below zero by a discount for me alone', () => {
      const forAgathe = { amount: -1500, members: ['agathe'] };
      const diff = compareRevisions(revision({ entry: pizzas(2000, []) }), revision({ entry: pizzas(2000, [forAgathe]) }), agathe);
      expect(diff.myShare).toStrictEqual({ before: 1000, after: -500 });
      // Basile keeps his 10,00, paying 5,00 now: only Agathe's share moves.
      expect(diff.changes).toStrictEqual([
        { field: 'split', members: [{ member: agathe, before: 1000, after: -500 }], addedItems: [forAgathe], removedItems: [] },
      ]);
    });

    it('compares the raw shares when the discounts would reach the new amount', () => {
      expect(fields(revision({ entry: pizzas(2000, [promo]) }), revision({ entry: pizzas(1000, []) }))).toStrictEqual(['amount', 'split']);
    });
  });

  describe('who paid', () => {
    it('tells a new payer of the same amount, the share of each unchanged', () => {
      const diff = compareRevisions(
        revision({ entry: evenly(3000, ['agathe', 'basile']) }),
        revision({ entry: evenly(3000, ['agathe', 'basile'], 'agathe') }),
        agathe,
      );
      expect(diff.changes).toStrictEqual([
        {
          field: 'payers',
          members: [
            { member: agathe, before: 0, after: 3000 },
            { member: basile, before: 3000, after: 0 },
          ],
        },
      ]);
      expect(diff.myShare).toStrictEqual({ before: 1500, after: 1500 });
      expect(diff.myPayment).toStrictEqual({ before: 0, after: 3000 });
    });

    it('does not tell the payer alone whose payment follows the amount', () => {
      expect(fields(revision({ entry: evenly(3000, ['agathe', 'basile']) }), revision({ entry: evenly(3600, ['agathe', 'basile']) }))).toStrictEqual([
        'amount',
      ]);
    });

    const shared = (total: number, coPayers: readonly object[], payer = 'basile') => ({
      version: 2,
      kind: 'expense',
      payer,
      total,
      ...(coPayers.length > 0 ? { coPayers } : {}),
      lines: [
        { member: 'agathe', weightHundredths: 100 },
        { member: 'basile', weightHundredths: 100 },
      ],
    });

    it('tells a co-payer added', () => {
      expect(
        changeOf(revision({ entry: shared(3000, []) }), revision({ entry: shared(3000, [{ member: 'agathe', amount: 1000 }]) }), 'payers'),
      ).toStrictEqual({
        field: 'payers',
        members: [
          { member: agathe, before: 0, after: 1000 },
          { member: basile, before: 3000, after: 2000 },
        ],
      });
    });

    it('does not tell the payer absorbing a new amount with the co-payers unchanged', () => {
      const coPayers = [{ member: 'agathe', amount: 1000 }];
      expect(fields(revision({ entry: shared(3000, coPayers) }), revision({ entry: shared(3600, coPayers) }))).toStrictEqual(['amount']);
    });

    it('finds nothing when payer and co-payer swap with the same payments', () => {
      const before = revision({ entry: shared(3000, [{ member: 'agathe', amount: 1000 }]) });
      const after = revision({ entry: shared(3000, [{ member: 'basile', amount: 2000 }], 'agathe') });
      expect(fields(before, after)).toStrictEqual([]);
    });

    it('compares the raw payments, and the shares at the new amount, when the co-payers would reach the new amount', () => {
      const before = revision({ entry: shared(3000, [{ member: 'agathe', amount: 2000 }]) });
      const after = revision({ entry: shared(1500, [{ member: 'agathe', amount: 500 }]) });
      expect(fields(before, after)).toStrictEqual(['amount', 'payers']);
    });
  });

  describe('a reimbursement', () => {
    it('tells the amount alone when it changes, its single line following it', () => {
      const diff = compareRevisions(
        revision({ entry: reimbursement('basile', 'agathe', 5000) }),
        revision({ entry: reimbursement('basile', 'agathe', 6000) }),
        agathe,
      );
      expect(diff.changes).toStrictEqual([{ field: 'amount', before: 5000, after: 6000 }]);
      expect(diff.myShare).toStrictEqual({ before: 5000, after: 6000 });
      expect(
        compareRevisions(
          revision({ entry: reimbursement('agathe', 'basile', 5000) }),
          revision({ entry: reimbursement('agathe', 'basile', 6000) }),
          agathe,
        ).myPayment,
      ).toStrictEqual({
        before: 5000,
        after: 6000,
      });
    });

    it('tells the split for a new recipient and who paid for a new sender', () => {
      const before = revision({ entry: reimbursement('basile', 'capucine', 5000) });
      expect(fields(before, revision({ entry: reimbursement('basile', 'agathe', 5000) }))).toStrictEqual(['split']);
      expect(fields(before, revision({ entry: reimbursement('agathe', 'capucine', 5000) }))).toStrictEqual(['payers']);
    });

    it('gives no field of its own to a change of kind, which only an import makes', () => {
      expect(
        fields(revision({ entry: inAmounts({ capucine: 5000 }) }), revision({ entry: reimbursement('basile', 'capucine', 5000) })),
      ).toStrictEqual([]);
    });
  });

  describe('an income', () => {
    const received = (total: number, payer = 'basile') => ({ ...evenly(total, ['agathe', 'basile'], payer), kind: 'income' });

    it('tells the amount, who received it and the split as on an expense', () => {
      const before = revision({ entry: received(4000) });
      expect(fields(before, revision({ entry: received(5000) }))).toStrictEqual(['amount']);
      expect(fields(before, revision({ entry: received(4000, 'agathe') }))).toStrictEqual(['payers']);
      const diff = compareRevisions(undefined, before, basile);
      expect([diff.myShare.after, diff.myPayment.after]).toStrictEqual([2000, 4000]);
    });

    it('tells the expense it gives money back on, named, changed or taken off', () => {
      const alone = revision({ entry: received(4000) });
      const ofChalet = revision({ entry: received(4000), refundOf: 'chalet' });
      const ofTrain = revision({ entry: received(4000), refundOf: 'train' });
      expect(changeOf(alone, ofChalet, 'refundOf')).toStrictEqual({ field: 'refundOf', before: undefined, after: 'chalet' });
      expect(changeOf(ofChalet, ofTrain, 'refundOf')).toStrictEqual({ field: 'refundOf', before: 'chalet', after: 'train' });
      expect(fields(ofChalet, alone)).toStrictEqual(['refundOf']);
      expect(fields(ofChalet, revision({ entry: received(4000), refundOf: 'chalet' }))).toStrictEqual([]);
      expect(sameContent(alone, ofChalet)).toBe(false);
      expect(sameContent(ofChalet, revision({ entry: received(4000), refundOf: 'chalet' }))).toBe(true);
    });

    it('tells what was received and the shares, never the discount that writes a share below zero', () => {
      // 5,00 received of 20,00 of pizzas with a code of 15,00 for Agathe, then 4,00, the share of Agathe alone moving.
      const refunded = (agatheShare: number, total = 1333) => ({
        version: 2,
        kind: 'income',
        payer: 'basile',
        total,
        lines: [{ member: 'basile', amount: total }],
        items: [{ amount: agatheShare, members: ['agathe'] }],
      });
      const before = revision({ entry: refunded(-833) });
      const after = revision({ entry: refunded(-933) });
      expect(changeOf(before, after, 'amount')).toStrictEqual({ field: 'amount', before: 500, after: 400 });
      expect(changeOf(before, after, 'split')).toStrictEqual({
        field: 'split',
        members: [{ member: 'agathe', before: -833, after: -933 }],
        addedItems: [],
        removedItems: [],
      });
      // The same 5,00 received, split another way: no change of the amount.
      const same = revision({ entry: refunded(-733, 1233) });
      expect(fields(before, same)).toStrictEqual(['split']);
      expect(fields(before, revision({ entry: refunded(-833) }))).toStrictEqual([]);
    });

    it('tells the amount alone when fixed amounts keep their proportions, to the rounding of a cent', () => {
      const thirds = (amounts: Record<string, number>) => revision({ entry: { ...inAmounts(amounts), kind: 'income' }, refundOf: 'chalet' });
      const before = thirds({ agathe: 3333, basile: 3334, capucine: 3333 });
      expect(fields(before, thirds({ agathe: 1667, basile: 1666, capucine: 1667 }))).toStrictEqual(['amount']);
      expect(fields(before, thirds({ agathe: 2000, basile: 1500, capucine: 1500 }))).toStrictEqual(['amount', 'split']);
      expect(fields(before, thirds({ agathe: 2500, basile: 2500 }))).toStrictEqual(['amount', 'split']);
      expect(fields(before, thirds({ agathe: 3334, basile: 3333, capucine: 3333 }))).toStrictEqual(['split']);
      // An expense in fixed amounts says it was split again: its amounts were typed.
      const typed = revision({ entry: inAmounts({ agathe: 1000, basile: 3000 }) });
      expect(fields(typed, revision({ entry: inAmounts({ agathe: 2000, basile: 6000 }) }))).toStrictEqual(['amount', 'split']);
    });

    it('gives the expense after the day, where the summary says it', () => {
      const before = revision({ entry: received(4000) });
      const after = revision({ title: 'Remboursé', date: '2026-11-22', entry: received(5000), refundOf: 'chalet' });
      expect(fields(before, after)).toStrictEqual(SUMMARY_ORDER.filter((field) => ['title', 'date', 'refundOf', 'amount'].includes(field)));
    });
  });

  describe('the captures', () => {
    it('tells the captures added and removed, each in the order of its version, by their version alone', () => {
      expect(compareRevisions(withCaptures('a'), withCaptures('c', 'a', 'b'), agathe).changes).toStrictEqual([
        { field: 'captures', added: [capture('c'), capture('b')], removed: [] },
      ]);
      expect(changeOf(withCaptures('a', 'b', 'c'), withCaptures('b'), 'captures')).toStrictEqual({
        field: 'captures',
        added: [],
        removed: [capture('a'), capture('c')],
      });
      expect(changeOf(withCaptures('a', 'b'), withCaptures('b', 'c'), 'captures')).toStrictEqual({
        field: 'captures',
        added: [capture('c')],
        removed: [capture('a')],
      });
    });

    it('tells the first captures of an expense and the last ones taken off', () => {
      expect(changeOf(dinnerV1, withCaptures('a'), 'captures')).toStrictEqual({ field: 'captures', added: [capture('a')], removed: [] });
      expect(changeOf(withCaptures('a'), dinnerV1, 'captures')).toStrictEqual({ field: 'captures', added: [], removed: [capture('a')] });
    });

    it('finds nothing between the same captures, in any order', () => {
      expect(fields(withCaptures('a', 'b'), withCaptures('b', 'a'))).toStrictEqual([]);
    });
  });

  describe('the tags', () => {
    it('tells the tags of both versions, a tag added, removed or replaced in its type', () => {
      expect(compareRevisions(dinnerV1, withTags({ category: 'resto' }), agathe).changes).toStrictEqual([
        { field: 'tags', before: {}, after: { category: 'resto' } },
      ]);
      expect(changeOf(withTags({ category: 'resto', event: 'rally' }), withTags({ category: 'resto' }), 'tags')).toStrictEqual({
        field: 'tags',
        before: { category: 'resto', event: 'rally' },
        after: { category: 'resto' },
      });
      expect(changeOf(withTags({ category: 'resto' }), withTags({ category: 'bar' }), 'tags')).toStrictEqual({
        field: 'tags',
        before: { category: 'resto' },
        after: { category: 'bar' },
      });
    });

    it('finds nothing between the same tags in another order of types', () => {
      expect(fields(withTags({ category: 'resto', event: 'rally' }), withTags({ event: 'rally', category: 'resto' }))).toStrictEqual([]);
    });

    it('tells the tags and the captures of one version apart', () => {
      expect(fields(dinnerV1, revision({ entry: dinner(8401, [wine]), tags: { category: 'resto' }, captures: [capture('a')] }))).toStrictEqual([
        'tags',
        'captures',
      ]);
    });
  });

  it('gives the fields in the order of the summary', () => {
    const before = revision({ entry: evenly(3000, ['agathe', 'basile']) });
    const after = revision({
      title: 'Souper',
      emoji: '🍲',
      date: '2026-11-22',
      tags: { category: 'resto' },
      captures: [capture('a')],
      entry: evenly(4000, ['agathe', 'capucine'], 'agathe'),
    });
    // Only an income names the expense it gives money back on, and it carries neither tags nor captures.
    expect(fields(before, after)).toStrictEqual(SUMMARY_ORDER.filter((field) => field !== 'refundOf'));
  });

  it('gives the share of a member from nothing on the first version, to nothing on a deletion', () => {
    expect(compareRevisions(undefined, dinnerV1, agathe)).toStrictEqual({
      kind: 'added',
      changes: [],
      myShare: { before: 0, after: 3772 },
      myPayment: { before: 0, after: 0 },
    });
    expect(compareRevisions(dinnerV1, deletion(), basile)).toStrictEqual({
      kind: 'deleted',
      changes: [],
      myShare: { before: 1715, after: 0 },
      myPayment: { before: 8401, after: 0 },
    });
    expect(compareRevisions(revision({ entry: evenly(3000, ['basile', 'capucine']) }), deletion(), agathe).myShare).toStrictEqual({
      before: 0,
      after: 0,
    });
  });

  it('tells a deletion after a deletion, or as a first version, as a deletion', () => {
    expect(compareRevisions(deletion(), deletion(), agathe).kind).toBe('deleted');
    expect(compareRevisions(undefined, deletion(), agathe).kind).toBe('deleted');
  });

  it('compares nothing between a deletion and the live version after it', () => {
    expect(compareRevisions(deletion(), dinnerV2, agathe)).toStrictEqual({
      kind: 'undeleted',
      changes: [],
      myShare: { before: 0, after: 3972 },
      myPayment: { before: 0, after: 0 },
    });
  });
});

// A bar of 60,00 € paid by Basile, what each took told as the entry goes.
describe('an expense to complete', () => {
  const calzone = { id: 'calzone', label: 'Calzone', amount: 1250 };
  const bar = (entry: object) =>
    revision({
      id: 'bar',
      entry: { version: 3, kind: 'expense', payer: 'basile', total: 6000, participants: ['agathe', 'basile', 'capucine'], ...entry },
    });
  const line = (member: string, amount: number) => ({ member, amount });
  const opened = bar({ lines: [line('basile', 1490)], items: [{ ...calzone, members: [] }] });
  const taken = bar({ lines: [line('basile', 1490)], items: [{ ...calzone, members: ['capucine'] }] });
  const complete = bar({ lines: [line('basile', 1490), line('agathe', 3260)], items: [{ ...calzone, members: ['capucine'] }] });

  it('tells a dish taken by its members, my share staying at nothing', () => {
    expect(compareRevisions(opened, taken, agathe)).toStrictEqual({
      kind: 'changed',
      changes: [{ field: 'split', members: [], addedItems: [{ ...calzone, members: ['capucine'] }], removedItems: [{ ...calzone, members: [] }] }],
      myShare: { before: 0, after: 0 },
      myPayment: { before: 0, after: 0 },
    });
  });

  it('tells the amounts fixed and that it counts from then on, my share starting from nothing', () => {
    expect(compareRevisions(taken, complete, agathe)).toStrictEqual({
      kind: 'changed',
      changes: [{ field: 'split', members: [{ member: 'agathe', before: 0, after: 3260 }], addedItems: [], removedItems: [] }],
      completion: 'completed',
      myShare: { before: 0, after: 3260 },
      myPayment: { before: 0, after: 0 },
    });
    expect(compareRevisions(complete, taken, agathe)).toMatchObject({ completion: 'reopened', myShare: { before: 3260, after: 0 } });
    expect(compareRevisions(taken, complete, basile).myPayment).toStrictEqual({ before: 0, after: 6000 });
  });

  it('tells who was added to the split and taken out of it', () => {
    const without = bar({ lines: [line('basile', 1490)], participants: ['odilon', 'basile', 'capucine'], items: [{ ...calzone, members: [] }] });
    expect(changeOf(opened, without, 'split')).toStrictEqual({
      field: 'split',
      members: [],
      addedItems: [],
      removedItems: [],
      participants: { added: ['odilon'], removed: ['agathe'] },
    });
  });

  it('tells the title, the amount and who paid without any share to compare', () => {
    const more = bar({ lines: [line('basile', 1490)], items: [{ ...calzone, members: [] }], total: 6100 });
    expect(fields(opened, more)).toStrictEqual(['amount']);
    const coPaid = bar({ lines: [line('basile', 1490)], items: [{ ...calzone, members: [] }], coPayers: [line('agathe', 1000)] });
    expect(changeOf(opened, coPaid, 'payers')).toStrictEqual({
      field: 'payers',
      members: [
        { member: 'agathe', before: 0, after: 1000 },
        { member: 'basile', before: 6000, after: 5000 },
      ],
    });
  });

  it('tells the split of an expense in equal shares whose shares are asked again', () => {
    const evenSplit = revision({ id: 'bar', entry: evenly(6000, ['agathe', 'basile', 'capucine']) });
    const asked = bar({ lines: [] });
    expect(compareRevisions(evenSplit, asked, agathe)).toMatchObject({
      changes: [{ field: 'split', members: [], addedItems: [], removedItems: [] }],
      completion: 'reopened',
      myShare: { before: 2000, after: 0 },
    });
  });

  it('tells who takes part in a version that counts by its lines and its separate amounts', () => {
    const entered = { version: 2, kind: 'expense', payer: 'basile', total: 6000, lines: [line('basile', 4750)] };
    const before = revision({ id: 'bar', entry: { ...entered, items: [{ ...calzone, members: ['agathe'] }] } });
    expect(changeOf(before, opened, 'split')).toStrictEqual({
      field: 'split',
      members: [{ member: 'basile', before: 4750, after: 1490 }],
      addedItems: [{ ...calzone, members: [] }],
      removedItems: [{ ...calzone, members: ['agathe'] }],
      participants: { added: ['capucine'], removed: [] },
    });
  });

  it('compares a version restored after a deletion to the last live version, what it misses included', () => {
    const [, , , restored] = revisionHistory([complete, taken, deletion('bar'), complete], agathe);
    expect(restored).toMatchObject({ kind: 'undeleted', completion: 'completed', myShare: { before: 0, after: 3260 } });
    expect(restored?.changes.map((change) => change.field)).toStrictEqual(['split']);
  });

  it('finds nothing between one that misses nothing and the version 2 that says the same, which have the same content', () => {
    const asV2 = revision({
      id: 'bar',
      entry: {
        version: 2,
        kind: 'expense',
        payer: 'basile',
        total: 6000,
        lines: [line('basile', 1490), line('agathe', 3260)],
        items: [{ label: 'Calzone', amount: 1250, members: ['capucine'] }],
      },
    });
    expect(compareRevisions(complete, asV2, agathe)).toMatchObject({ changes: [], myShare: { before: 3260, after: 3260 } });
    expect(compareRevisions(complete, asV2, agathe)).not.toHaveProperty('completion');
    expect(sameContent(complete, asV2)).toBe(true);
    expect(sameContent(taken, asV2)).toBe(false);
    expect(sameContent(opened, taken)).toBe(false);
  });
});

describe('the identifier and the mark of common costs of a separate amount', () => {
  const marked = revision({ entry: dinner(8401, [{ ...wine, id: 'line-1', common: true }]) });

  it('change nothing when they are all that differs', () => {
    expect(compareRevisions(dinnerV1, marked, agathe).changes).toStrictEqual([]);
    expect(sameContent(dinnerV1, marked)).toBe(true);
  });

  it('are another content by the mark alone while something is missing, since it decides who is waited for', () => {
    const waiting = (said: object) =>
      revision({
        entry: {
          version: 3,
          kind: 'expense',
          payer: 'basile',
          total: 1000,
          participants: ['agathe', 'basile'],
          lines: [],
          items: [{ id: 'line-1', amount: 400, members: ['agathe', 'basile'], ...said }],
        },
      });
    expect(sameContent(waiting({}), waiting({ common: true }))).toBe(false);
    expect(sameContent(waiting({}), waiting({ id: 'line-9' }))).toBe(true);
  });

  it('match two separate amounts alike one to one, whatever their identifiers', () => {
    const twins = revision({
      entry: dinner(8401, [
        { ...wine, id: 'a' },
        { ...wine, id: 'b' },
      ]),
    });
    const one = revision({ entry: dinner(8401, [{ ...wine, id: 'c' }]) });
    expect(changeOf(twins, one, 'split')).toMatchObject({ addedItems: [], removedItems: [{ ...wine, id: 'b' }] });
  });
});

describe('revisionHistory', () => {
  it('compares each version to the one before, oldest first', () => {
    expect(
      revisionHistory([dinnerV1, dinnerV2, dinnerV3], agathe).map((diff) => [diff.kind, diff.changes.map((change) => change.field)]),
    ).toStrictEqual([
      ['added', []],
      ['changed', ['amount', 'split']],
      ['changed', ['title']],
    ]);
  });

  it('compares a version restored after a deletion to the last live version, its share starting from nothing', () => {
    const history = revisionHistory([dinnerV1, dinnerV2, deletion(), deletion(), dinnerV1], agathe);
    expect(history.map((diff) => diff.kind)).toStrictEqual(['added', 'changed', 'deleted', 'deleted', 'undeleted']);
    expect(history[3]?.myShare).toStrictEqual({ before: 0, after: 0 });
    expect(history[4]).toStrictEqual({ ...compareRevisions(dinnerV2, dinnerV1, agathe), kind: 'undeleted', myShare: { before: 0, after: 3772 } });
    expect(revisionHistory([dinnerV2, deletion(), dinnerV2], agathe)[2]?.changes).toStrictEqual([]);
  });

  it('compares a live version after a deletion with nothing live before it to nothing', () => {
    expect(revisionHistory([deletion(), dinnerV1], agathe)[1]).toStrictEqual(compareRevisions(deletion(), dinnerV1, agathe));
  });

  it('compares a version to restore to the current one as the last diff of the history followed by it', () => {
    expect(revisionHistory([dinnerV1, dinnerV2, dinnerV3, dinnerV1], agathe).at(-1)).toStrictEqual(compareRevisions(dinnerV3, dinnerV1, agathe));
  });
});

describe('sameContent', () => {
  it('holds whoever entered the versions and whenever, and for a restoration', () => {
    const restored = revision({
      entry: dinner(8401, [wine]),
      author: 'agathe',
      recordedAt: '2026-11-23T10:00:00.000Z',
      restoredFrom: dinnerV1.revisionId,
    });
    expect(sameContent(dinnerV1, restored)).toBe(true);
    expect(sameContent(deletion(), revision({ deleted: true, author: 'basile' }))).toBe(true);
  });

  it('fails on another title, day, emoji or entry, even one giving the same shares, and between a deletion and a live version', () => {
    expect(sameContent(dinnerV2, dinnerV3)).toBe(false);
    expect(sameContent(dinnerV1, revision({ date: '2026-11-22', entry: dinner(8401, [wine]) }))).toBe(false);
    expect(sameContent(dinnerV1, revision({ emoji: '🍽️', entry: dinner(8401, [wine]) }))).toBe(false);
    expect(
      sameContent(
        revision({ id: 'courses', entry: evenly(1000, ['agathe', 'basile', 'capucine']) }),
        revision({ id: 'courses', entry: inAmounts({ agathe: 334, basile: 333, capucine: 333 }) }),
      ),
    ).toBe(false);
    expect(sameContent(dinnerV1, revision({ deleted: true }))).toBe(false);
  });

  it('holds on the same members in another order, wherever they are listed', () => {
    const bar = (turn: (names: string[]) => string[], missing: boolean) =>
      revision({
        entry: {
          version: 3,
          kind: 'expense',
          payer: 'agathe',
          coPayers: turn(['basile', 'capucine']).map((member) => ({ member, amount: 500 })),
          total: 3000,
          participants: turn(['agathe', 'basile', 'capucine']),
          lines: turn(['agathe', 'basile', 'capucine']).map((member) => ({ member, amount: 500 })),
          items: [{ id: 'burger', label: 'Burger', amount: missing ? 1000 : 1500, members: turn(['agathe', 'basile']) }],
        },
      });
    for (const missing of [true, false]) {
      expect(
        sameContent(
          bar((names) => names, missing),
          bar((names) => names.toReversed(), missing),
        ),
      ).toBe(true);
    }
  });

  it('fails on other captures, and holds on the same captures in another order', () => {
    expect(sameContent(dinnerV1, withCaptures('a'))).toBe(false);
    expect(sameContent(withCaptures('a'), withCaptures('a', 'b'))).toBe(false);
    expect(sameContent(withCaptures('a', 'b'), withCaptures('b', 'a'))).toBe(true);
  });

  it('fails on other tags, and holds on the same tags in another order', () => {
    expect(sameContent(dinnerV1, withTags({ category: 'resto' }))).toBe(false);
    expect(sameContent(withTags({ category: 'resto' }), withTags({ category: 'bar' }))).toBe(false);
    expect(sameContent(withTags({ category: 'resto', event: 'rally' }), withTags({ event: 'rally', category: 'resto' }))).toBe(true);
  });
});

// Anonymised export of the group's tricount (see tricount.test.ts): every operation in exact amounts, as the import writes it.
describe('demo corpus', () => {
  const imported = convertTricount(corpus).operations;

  it('finds nothing between an operation and itself', () => {
    for (const operation of imported) {
      const same = revision(operation);
      expect(compareRevisions(same, same, agathe).changes).toStrictEqual([]);
    }
  });

  it('finds nothing when an operation rewritten in equal shares gives back its shares, the split otherwise; the amount alone at another total', () => {
    const outcomes = imported.map(({ id, title, date, entry }) => {
      const effect = computeEffect(id, entry);
      const equalAt = (total: number) => ({ ...entry, total, lines: entry.lines.map(({ member }) => ({ member, weight: 1 })) });
      const same = canonicalJson(computeEffect(id, entryV1Schema.parse(equalAt(effect.total))).shares) === canonicalJson(effect.shares);
      const before = revision({ id, title, date, entry });
      expect(fields(before, revision({ id, title, date, entry: equalAt(effect.total) }))).toStrictEqual(same ? [] : ['split']);
      expect(fields(before, revision({ id, title, date, entry: equalAt(effect.total + 100) }))).toStrictEqual(
        same ? ['amount'] : ['amount', 'split'],
      );
      return same;
    });
    // Both outcomes occur in the corpus, so that the test reads each.
    expect(new Set(outcomes)).toStrictEqual(new Set([true, false]));
  });
});

describe('properties', () => {
  const members = ['agathe', 'basile', 'capucine', 'desire', 'eulalie'];
  const entries = fc
    .tuple(
      fc.uniqueArray(fc.record({ member: fc.constantFrom(...members), weight: fc.integer({ min: 1, max: 5 }) }), {
        minLength: 1,
        selector: (line) => line.member,
      }),
      fc.integer({ min: 1, max: 100_000 }),
      fc.constantFrom(...members),
    )
    .map(([lines, total, payer]) => ({ version: 1, kind: 'expense', payer, total, lines }));
  const ids = fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/);

  it('finds nothing between a version and itself, the title alone when only the title changes, and the share computeEffect gives', () => {
    fc.assert(
      fc.property(ids, entries, fc.constantFrom(...members), (id, entry, member) => {
        const before = revision({ id, entry });
        const after = revision({ id, title: 'Autre titre', entry });
        const memberId = memberIdSchema.parse(member);
        expect(fields(before, before, memberId)).toStrictEqual([]);
        expect(fields(before, after, memberId)).toStrictEqual(['title']);
        const share = computeEffect(after.id, entryV1Schema.parse(entry)).shares.find((s) => s.member === memberId)?.amount ?? 0;
        expect(compareRevisions(before, after, memberId).myShare.after).toBe(share);
      }),
    );
  });

  it('tells the amount alone when only the amount changes', () => {
    fc.assert(
      fc.property(ids, entries, fc.integer({ min: 1, max: 100_000 }), (id, entry, total) => {
        fc.pre(total !== entry.total);
        expect(fields(revision({ id, entry }), revision({ id, entry: { ...entry, total } }))).toStrictEqual(['amount']);
      }),
    );
  });
});
