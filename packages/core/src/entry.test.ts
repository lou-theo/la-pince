import { describe, expect, it } from 'vitest';

import { MAX_CENTS } from './amount.ts';
import { entrySchema, entryV1Schema, entryV2Schema, entryV3Schema, MAX_ITEM_DESCRIPTION_LENGTH, MAX_WEIGHT_HUNDREDTHS } from './entry.ts';

const base = { version: 1, kind: 'expense', payer: 'alice' };

describe('entryV1Schema', () => {
  it.each([
    [
      'an equal split',
      {
        lines: [
          { member: 'alice', weight: 1 },
          { member: 'bob', weight: 1 },
        ],
        total: 3000,
      },
    ],
    [
      'exact amounts without a total',
      {
        lines: [
          { member: 'alice', amount: 1000 },
          { member: 'bob', amount: 500 },
        ],
      },
    ],
    [
      'exact amounts matching their total',
      {
        lines: [
          { member: 'alice', amount: 1000 },
          { member: 'bob', amount: 500 },
        ],
        total: 1500,
      },
    ],
    [
      'fixed amounts mixed with weights',
      {
        lines: [
          { member: 'alice', amount: 1000 },
          { member: 'bob', weight: 2 },
        ],
        total: 1500,
      },
    ],
    ['a payer who is not involved', { lines: [{ member: 'bob', amount: 1500 }] }],
    ['a total at the cap', { lines: [{ member: 'alice', amount: MAX_CENTS }] }],
  ])('accepts %s', (_, fields) => {
    expect(entryV1Schema.safeParse({ ...base, ...fields }).success).toBe(true);
  });

  it('accepts an income', () => {
    expect(entryV1Schema.safeParse({ ...base, kind: 'income', lines: [{ member: 'bob', amount: 1500 }] }).success).toBe(true);
  });

  it('accepts a reimbursement', () => {
    expect(entryV1Schema.safeParse({ ...base, kind: 'reimbursement', lines: [{ member: 'bob', amount: 1500 }] }).success).toBe(true);
  });

  it.each([
    [
      'duplicate_member',
      {
        lines: [
          { member: 'bob', amount: 100 },
          { member: 'bob', weight: 1 },
        ],
        total: 200,
      },
    ],
    ['total_required', { lines: [{ member: 'bob', weight: 1 }] }],
    [
      'total_too_large',
      {
        lines: [
          { member: 'alice', amount: MAX_CENTS },
          { member: 'bob', amount: 1 },
        ],
      },
    ],
    [
      'nothing_left_for_weights',
      {
        lines: [
          { member: 'alice', amount: 1000 },
          { member: 'bob', weight: 1 },
        ],
        total: 1000,
      },
    ],
    [
      'nothing_left_for_weights',
      {
        lines: [
          { member: 'alice', amount: 1000 },
          { member: 'bob', weight: 1 },
        ],
        total: 900,
      },
    ],
    ['total_mismatch', { lines: [{ member: 'alice', amount: 1000 }], total: 999 }],
    ['total_mismatch', { lines: [{ member: 'alice', amount: 1000 }], total: 1001 }],
    ['zero_amount', { lines: [{ member: 'alice', amount: 0 }] }],
  ])('rejects with %s', (message, fields) => {
    const result = entryV1Schema.safeParse({ ...base, ...fields });
    expect(result.error?.issues.map((issue) => issue.message)).toContain(message);
  });

  it.each([
    ['no line', { lines: [] }],
    ['more than 100 lines', { lines: Array.from({ length: 101 }, (_, index) => ({ member: `m${String(index)}`, amount: 1 })) }],
    ['a zero weight', { lines: [{ member: 'bob', weight: 0 }], total: 100 }],
    ['a weight above 1000', { lines: [{ member: 'bob', weight: 1001 }], total: 100 }],
    ['a fractional weight', { lines: [{ member: 'bob', weight: 1.5 }], total: 100 }],
    ['a line with both an amount and a weight', { lines: [{ member: 'bob', amount: 100, weight: 1 }] }],
    ['an amount in euros', { lines: [{ member: 'bob', amount: 12.5 }] }],
    ['an empty member id', { lines: [{ member: '', amount: 100 }] }],
    ['an unknown field', { lines: [{ member: 'bob', amount: 100 }], title: 'Pizza' }],
    // The Tricount conversion parses this schema: an import never writes a version 2.
    ['a version 2', { version: 2, total: 100, lines: [{ member: 'bob', amount: 100 }] }],
    ['an unknown kind', { kind: 'advance', lines: [{ member: 'bob', amount: 100 }] }],
  ])('rejects %s', (_, fields) => {
    expect(entryV1Schema.safeParse({ ...base, ...fields }).success).toBe(false);
  });
});

const v2 = { version: 2, kind: 'expense', payer: 'alice' };
const bottle = { label: 'Bouteille', amount: 2500, members: ['alice', 'bob', 'carol'] };
const everyone = ['alice', 'bob', 'carol'].map((member) => ({ member, weightHundredths: 100 }));
const discount = (amount: number) => ({ amount: -amount, members: ['alice', 'bob', 'carol'] });

describe('entryV2Schema', () => {
  it.each([
    [
      'weights in hundredths',
      {
        total: 1001,
        lines: [
          { member: 'alice', weightHundredths: 150 },
          { member: 'bob', weightHundredths: 100 },
        ],
      },
    ],
    ['a separate amount and an equal split of the rest', { total: 10000, lines: [{ member: 'alice', weightHundredths: 100 }], items: [bottle] }],
    ['a separate amount without a label', { total: 2500, lines: [], items: [{ amount: 2500, members: ['bob'] }] }],
    [
      'a separate amount with a description of 200',
      { total: 2500, lines: [], items: [{ label: 'Burger', description: 'a'.repeat(MAX_ITEM_DESCRIPTION_LENGTH), amount: 2500, members: ['bob'] }] },
    ],
    ['separate amounts covering the whole total, without lines', { total: 3000, lines: [], items: [bottle, { amount: 500, members: ['dave'] }] }],
    ['fixed amounts covering what the separate amounts leave', { total: 3000, lines: [{ member: 'dave', amount: 500 }], items: [bottle] }],
    [
      'a separate amount smaller than its number of members',
      { total: 102, lines: [{ member: 'dave', amount: 100 }], items: [{ amount: 2, members: ['alice', 'bob', 'carol'] }] },
    ],
    ['a member both in a separate amount and on a line', { total: 3000, lines: [{ member: 'alice', amount: 500 }], items: [bottle] }],
    ['a member in two separate amounts', { total: 5000, lines: [], items: [bottle, bottle] }],
    ['a weight at the cap', { total: 100, lines: [{ member: 'alice', weightHundredths: MAX_WEIGHT_HUNDREDTHS }] }],
    ['100 separate amounts', { total: 100, lines: [], items: Array.from({ length: 100 }, () => ({ amount: 1, members: ['bob'] })) }],
    // e4: alice pays what bob's 40,00 leave of 100,00.
    ['a co-payer', { total: 10000, coPayers: [{ member: 'bob', amount: 4000 }], lines: everyone }],
    [
      'co-payers who paid for none of it',
      {
        total: 300,
        coPayers: [
          { member: 'dave', amount: 1 },
          { member: 'carol', amount: 298 },
        ],
        lines: everyone,
      },
    ],
    [
      '100 co-payers',
      { total: 101, coPayers: Array.from({ length: 100 }, (_, index) => ({ member: `m${String(index)}`, amount: 1 })), lines: everyone },
    ],
    // 15,00 off 20,00 of pizzas for the three of them, 5,00 paid.
    [
      'a discount for everyone',
      { total: 2000, lines: everyone, items: [{ label: 'Code promo', amount: -1500, members: ['alice', 'bob', 'carol'] }] },
    ],
    ['a discount for a member who has no line', { total: 2000, lines: everyone, items: [{ amount: -1500, members: ['dave'] }] }],
    ['discounts leaving a cent paid', { total: 2000, lines: everyone, items: [discount(1000), discount(999)] }],
    // Fixed amounts and separate amounts cover the total, the discount coming off on top.
    ['a discount beside amounts covering the total', { total: 3000, lines: [{ member: 'dave', amount: 500 }], items: [bottle, discount(2999)] }],
    [
      'a co-payer below what the discounts leave paid',
      { total: 2000, coPayers: [{ member: 'bob', amount: 499 }], lines: everyone, items: [discount(1500)] },
    ],
    ['a discount at the cap', { total: MAX_CENTS, lines: everyone, items: [discount(MAX_CENTS - 1)] }],
  ])('accepts %s', (_, fields) => {
    expect(entryV2Schema.safeParse({ ...v2, ...fields }).success).toBe(true);
  });

  it.each([
    [
      'duplicate_member',
      {
        total: 200,
        lines: [
          { member: 'bob', amount: 100 },
          { member: 'bob', weightHundredths: 100 },
        ],
      },
    ],
    ['duplicate_item_member', { total: 2500, lines: [], items: [{ amount: 2500, members: ['bob', 'bob'] }] }],
    // e6: 20,00 apart and dave fixed at 30,00 leave nothing of 50,00 for carol's weight.
    [
      'nothing_left_for_weights',
      {
        total: 5000,
        lines: [
          { member: 'dave', amount: 3000 },
          { member: 'carol', weightHundredths: 100 },
        ],
        items: [{ amount: 2000, members: ['alice'] }],
      },
    ],
    // e6: alice and bob fixed at 20,00 each leave 10,00 of 50,00 to nobody.
    [
      'unassigned_rest',
      {
        total: 5000,
        lines: [
          { member: 'alice', amount: 2000 },
          { member: 'bob', amount: 2000 },
        ],
      },
    ],
    ['unassigned_rest', { total: 3000, lines: [], items: [bottle] }],
    ['unassigned_rest', { total: 100, lines: [] }],
    // e6: 30,00 apart and 25,00 fixed exceed 50,00.
    [
      'amounts_exceed_total',
      {
        total: 5000,
        lines: [
          { member: 'dave', amount: 2500 },
          { member: 'carol', weightHundredths: 100 },
        ],
        items: [{ amount: 3000, members: ['alice'] }],
      },
    ],
    ['amounts_exceed_total', { total: 5000, lines: [{ member: 'dave', amount: 2500 }], items: [{ amount: 3000, members: ['alice'] }] }],
    ['zero_amount', { total: 0, lines: [{ member: 'alice', weightHundredths: 100 }] }],
    ['zero_amount', { total: 100, lines: [], items: [{ amount: 0, members: ['bob'] }] }],
    ['zero_amount', { total: 100, coPayers: [{ member: 'bob', amount: 0 }], lines: everyone }],
    ['duplicate_payer', { total: 100, coPayers: [{ member: 'alice', amount: 50 }], lines: everyone }],
    [
      'duplicate_payer',
      {
        total: 100,
        coPayers: [
          { member: 'bob', amount: 10 },
          { member: 'bob', amount: 20 },
        ],
        lines: everyone,
      },
    ],
    // e6: a co-payer of 50,00 on a total of 50,00 leaves the payer nothing to pay.
    ['copayers_reach_total', { total: 5000, coPayers: [{ member: 'bob', amount: 5000 }], lines: everyone }],
    [
      'copayers_reach_total',
      {
        total: 5000,
        coPayers: [
          { member: 'bob', amount: 2000 },
          { member: 'carol', amount: 3001 },
        ],
        lines: everyone,
      },
    ],
    // A discount as large as the amount, or larger, leaves nothing paid.
    ['discounts_reach_total', { total: 2000, lines: everyone, items: [discount(2000)] }],
    ['discounts_reach_total', { total: 2000, lines: everyone, items: [discount(2500)] }],
    ['discounts_reach_total', { total: 2000, lines: everyone, items: [discount(1000), discount(1000)] }],
    // 15,00 off 20,00 leave 5,00 paid, all of which bob paid.
    ['copayers_reach_total', { total: 2000, coPayers: [{ member: 'bob', amount: 500 }], lines: everyone, items: [discount(1500)] }],
    // A discount is no amount to share: 20,00 apart still exceed 15,00.
    ['amounts_exceed_total', { total: 1500, lines: [], items: [{ amount: 2000, members: ['alice'] }, discount(500)] }],
    // Without weights, the discount covers none of what nobody's share covers.
    ['unassigned_rest', { total: 2000, lines: [], items: [{ amount: 1500, members: ['alice'] }, discount(500)] }],
    ['nothing_left_for_weights', { total: 2000, lines: everyone, items: [{ amount: 2000, members: ['alice'] }, discount(500)] }],
  ])('rejects with %s', (message, fields) => {
    const result = entryV2Schema.safeParse({ ...v2, ...fields });
    expect(result.error?.issues.map((issue) => issue.message)).toContain(message);
  });

  it('accepts an income, several members having received it and one getting a discount back, and refuses a reimbursement', () => {
    const fields = { ...v2, total: 2000, coPayers: [{ member: 'bob', amount: 499 }], lines: everyone, items: [discount(1500)] };
    expect(entryV2Schema.safeParse({ ...fields, kind: 'income' }).success).toBe(true);
    expect(entryV2Schema.safeParse({ ...fields, kind: 'reimbursement' }).success).toBe(false);
  });

  it('reports discounts that reach the amount alone, not as co-payers reaching what was paid', () => {
    const result = entryV2Schema.safeParse({
      ...v2,
      total: 2000,
      coPayers: [{ member: 'bob', amount: 100 }],
      lines: everyone,
      items: [discount(2000)],
    });
    expect(result.error?.issues).toStrictEqual([expect.objectContaining({ message: 'discounts_reach_total', path: ['items'] })]);
  });

  it('does not report a zero total without discounts as discounts reaching it', () => {
    const result = entryV2Schema.safeParse({ ...v2, total: 0, lines: [] });
    expect(result.error?.issues.map((issue) => issue.message)).toContain('zero_amount');
    expect(result.error?.issues.map((issue) => issue.message)).not.toContain('discounts_reach_total');
  });

  it('reports a duplicate member under its separate amount', () => {
    const result = entryV2Schema.safeParse({ ...v2, total: 3000, lines: [], items: [bottle, { amount: 500, members: ['bob', 'bob'] }] });
    expect(result.error?.issues).toContainEqual(expect.objectContaining({ message: 'duplicate_item_member', path: ['items', 1, 'members'] }));
  });

  it.each([
    ['a reimbursement', { kind: 'reimbursement', total: 100, lines: [{ member: 'bob', amount: 100 }] }],
    ['no total', { lines: [{ member: 'bob', amount: 100 }] }],
    ['a weight in whole shares', { total: 100, lines: [{ member: 'bob', weight: 1 }] }],
    ['a weight above the cap', { total: 100, lines: [{ member: 'bob', weightHundredths: MAX_WEIGHT_HUNDREDTHS + 1 }] }],
    ['a fractional weight in hundredths', { total: 100, lines: [{ member: 'bob', weightHundredths: 150.5 }] }],
    ['an empty list of separate amounts', { total: 100, lines: [{ member: 'bob', amount: 100 }], items: [] }],
    ['more than 100 separate amounts', { total: 101, lines: [], items: Array.from({ length: 101 }, () => ({ amount: 1, members: ['bob'] })) }],
    ['a separate amount without members', { total: 100, lines: [], items: [{ amount: 100, members: [] }] }],
    ['an empty label', { total: 100, lines: [], items: [{ label: '', amount: 100, members: ['bob'] }] }],
    ['a label longer than 100', { total: 100, lines: [], items: [{ label: 'a'.repeat(101), amount: 100, members: ['bob'] }] }],
    ['an empty description', { total: 100, lines: [], items: [{ description: '', amount: 100, members: ['bob'] }] }],
    ['a description longer than 200', { total: 100, lines: [], items: [{ description: 'a'.repeat(201), amount: 100, members: ['bob'] }] }],
    ['a discount below the cap', { total: MAX_CENTS, lines: everyone, items: [discount(MAX_CENTS + 1)] }],
    ['a discount in euros', { total: 2000, lines: everyone, items: [discount(12.5)] }],
    ['an unknown field in a separate amount', { total: 100, lines: [], items: [{ amount: 100, members: ['bob'], weight: 1 }] }],
    ['an empty list of co-payers', { total: 100, coPayers: [], lines: everyone }],
    [
      'more than 100 co-payers',
      { total: 102, coPayers: Array.from({ length: 101 }, (_, index) => ({ member: `m${String(index)}`, amount: 1 })), lines: everyone },
    ],
    ['a co-payer without an amount', { total: 100, coPayers: [{ member: 'bob' }], lines: everyone }],
    ['an unknown field in a co-payer', { total: 100, coPayers: [{ member: 'bob', amount: 10, weight: 1 }], lines: everyone }],
    ['more than 100 lines', { total: 101, lines: Array.from({ length: 101 }, (_, index) => ({ member: `m${String(index)}`, amount: 1 })) }],
  ])('rejects %s', (_, fields) => {
    expect(entryV2Schema.safeParse({ ...v2, ...fields }).success).toBe(false);
  });
});

describe('entrySchema', () => {
  it.each([
    ['a version 1', { version: 1, kind: 'reimbursement', payer: 'alice', lines: [{ member: 'bob', amount: 100 }] }],
    ['a version 2', { ...v2, total: 3000, lines: [], items: [bottle, { amount: 500, members: ['dave'] }] }],
  ])('reads %s as it is', (_, input) => {
    expect(entrySchema.parse(input)).toStrictEqual(input);
  });

  it.each([
    ['a version 1 line in a version 2', { ...v2, total: 100, lines: [{ member: 'bob', weight: 1 }] }],
    [
      'a version 2 line in a version 1',
      { version: 1, kind: 'expense', payer: 'alice', total: 100, lines: [{ member: 'bob', weightHundredths: 100 }] },
    ],
    [
      'separate amounts in a version 1',
      { version: 1, kind: 'expense', payer: 'alice', total: 100, lines: [{ member: 'bob', amount: 100 }], items: [bottle] },
    ],
    ['an unknown version', { version: 3, kind: 'expense', payer: 'alice', total: 100, lines: [{ member: 'bob', amount: 100 }] }],
    ['no version', { kind: 'expense', payer: 'alice', total: 100, lines: [{ member: 'bob', amount: 100 }] }],
  ])('rejects %s', (_, input) => {
    expect(entrySchema.safeParse(input).success).toBe(false);
  });

  it('runs the checks of the version it reads', () => {
    const result = entrySchema.safeParse({ ...v2, total: 3000, lines: [], items: [bottle] });
    expect(result.error?.issues.map((issue) => issue.message)).toStrictEqual(['unassigned_rest']);
  });
});

describe('the identifier and the mark of common costs of a separate amount', () => {
  const withItems = (...items: object[]) =>
    entryV2Schema.safeParse({ version: 2, kind: 'expense', payer: 'alice', total: 5_000, lines: [{ member: 'bob', weightHundredths: 100 }], items });

  it('are read on a version 2 that has them, and left out of one that has none', () => {
    const marked = { id: 'line-1', label: 'Livraison', amount: 400, members: ['bob'], common: true };
    const bare = { amount: 300, members: ['bob'] };
    expect(withItems(marked, bare).data?.items).toStrictEqual([marked, bare]);
  });

  it.each([
    [
      'the same identifier twice',
      [
        { id: 'a', amount: 100, members: ['bob'] },
        { id: 'a', amount: 200, members: ['bob'] },
      ],
      'duplicate_item',
    ],
    ['a common discount', [{ amount: -100, members: ['bob'], common: true }], 'common_discount'],
  ])('refuse %s', (_, items, message) => {
    expect(withItems(...items).error?.issues.map((issue) => issue.message)).toStrictEqual([message]);
  });

  it('refuse a mark set to false and a malformed identifier', () => {
    expect(withItems({ amount: 100, members: ['bob'], common: false }).success).toBe(false);
    expect(withItems({ id: 'not an id', amount: 100, members: ['bob'] }).success).toBe(false);
  });
});

describe('entryV3Schema', () => {
  const bare = {
    version: 3,
    kind: 'expense',
    payer: 'alice',
    total: 6_000,
    participants: ['bob', 'carol'],
    lines: [{ member: 'bob', amount: 1_000 }],
  };
  const valid = {
    ...bare,
    coPayers: [{ member: 'dave', amount: 1_000 }],
    items: [
      { id: 'calzone', label: 'Calzone', description: 'Sans olives', amount: 1_250, members: [] },
      { id: 'delivery', amount: 400, members: ['bob', 'carol'], common: true },
      { id: 'code', amount: -500, members: [] },
    ],
  };
  const item = { id: 'a', amount: 100, members: ['bob'] };

  it('reads every field back as entered, what is still missing included', () => {
    expect(entryV3Schema.parse(valid)).toStrictEqual(valid);
    expect(entrySchema.parse(valid)).toStrictEqual(valid);
    expect(entryV3Schema.parse({ ...bare, lines: [] })).toStrictEqual({ ...bare, lines: [] });
  });

  it('accepts an expense that misses nothing', () => {
    expect(entryV3Schema.safeParse({ ...bare, total: 1_000, participants: ['bob'] }).success).toBe(true);
  });

  it.each([
    ['a member with two amounts', { lines: [bare.lines[0], bare.lines[0]] }, 'duplicate_member'],
    ['a payer given twice', { coPayers: [{ member: 'alice', amount: 100 }] }, 'duplicate_payer'],
    ['co-payers who leave the payer nothing', { coPayers: [{ member: 'dave', amount: 6_000 }] }, 'copayers_reach_total'],
    ['a participant given twice', { participants: ['bob', 'carol', 'bob'] }, 'duplicate_participant'],
    ['an amount for someone who does not take part', { participants: ['carol'] }, 'unknown_participant'],
    ['a separate amount for someone who does not take part', { items: [{ ...item, members: ['dave'] }] }, 'unknown_participant'],
    ['a member twice in a separate amount', { items: [{ ...item, members: ['bob', 'bob'] }] }, 'duplicate_item_member'],
    ['the same identifier twice', { items: [item, item] }, 'duplicate_item'],
    ['a common discount', { items: [{ ...item, amount: -100, common: true }] }, 'common_discount'],
    ['common costs without members', { items: [{ ...item, members: [], common: true }] }, 'common_without_members'],
    ['discounts that leave nothing to pay', { items: [{ ...item, amount: -6_000 }] }, 'discounts_reach_total'],
    ['amounts above the total, one nobody took included', { items: [{ ...item, amount: 5_001, members: [] }] }, 'amounts_exceed_total'],
    ['a total at 0', { total: 0, lines: [] }, 'zero_amount'],
    ['a fixed amount at 0', { lines: [{ member: 'bob', amount: 0 }] }, 'zero_amount'],
    ['a separate amount at 0', { items: [{ ...item, amount: 0 }] }, 'zero_amount'],
  ])('refuses %s', (_, fields, message) => {
    expect(entryV3Schema.safeParse({ ...bare, ...fields }).error?.issues.map((issue) => issue.message)).toContain(message);
  });

  it.each([
    ['another kind', { kind: 'income' }],
    ['no participant', { participants: [], lines: [] }],
    ['a weight', { lines: [{ member: 'bob', weightHundredths: 100 }] }],
    ['a separate amount without identifier', { items: [{ amount: 100, members: [] }] }],
    ['an empty list of separate amounts', { items: [] }],
    ['an unknown field', { complete: false }],
  ])('refuses %s', (_, fields) => {
    expect(entryV3Schema.safeParse({ ...bare, ...fields }).success).toBe(false);
  });
});
