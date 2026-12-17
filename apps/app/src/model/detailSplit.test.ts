import { changeSchema, entrySchema } from '@la-pince/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { detailSplit, waitingSplit } from './detailSplit.ts';
import { isToComplete, liveOperations, splitOperations } from './group.ts';

const operationOf = (entry: object, id = 'op-1') => {
  const [operation] = liveOperations([changeSchema.parse({ id, revisionId: 'r', title: 'Dîner', date: '2026-11-21', seq: 2, createdSeq: 1, entry })]);
  if (operation === undefined) {
    throw new Error('no operation');
  }
  return operation;
};
const v1 = (lines: object[], total?: number) =>
  operationOf({ version: 1, kind: 'expense', payer: 'basile', ...(total === undefined ? {} : { total }), lines });
const v2 = (fields: object) => operationOf({ version: 2, kind: 'expense', payer: 'basile', ...fields });
const sharesOf = (operation: ReturnType<typeof operationOf>) =>
  Object.fromEntries(operation.effect.shares.map((share) => [share.member, share.amount]));
const totalsOf = (split: ReturnType<typeof detailSplit>) => Object.fromEntries(split.lines.map((line) => [line.member, line.total]));

describe('the split of the detail', () => {
  it('says equal shares of an import, whole weights as fixed amounts that an equal split gives back, and the leftover cent', () => {
    const weights = detailSplit(
      v1(
        [
          { member: 'agathe', weight: 1 },
          { member: 'basile', weight: 1 },
          { member: 'capucine', weight: 1 },
        ],
        4_500,
      ),
    );
    expect(weights).toStrictEqual({
      items: [],
      heading: { kind: 'equal', low: 1_500, high: 1_500 },
      lines: [
        { member: 'agathe', hundredths: undefined, typed: undefined, total: 1_500, separate: 0, discount: 0, owed: 0 },
        { member: 'basile', hundredths: undefined, typed: undefined, total: 1_500, separate: 0, discount: 0, owed: 0 },
        { member: 'capucine', hundredths: undefined, typed: undefined, total: 1_500, separate: 0, discount: 0, owed: 0 },
      ],
    });
    const fixed = detailSplit(
      v1([
        { member: 'agathe', amount: 1_500 },
        { member: 'basile', amount: 1_500 },
        { member: 'capucine', amount: 1_500 },
      ]),
    );
    expect(fixed.heading).toStrictEqual({ kind: 'equal', low: 1_500, high: 1_500 });
    const odd = detailSplit(
      v1(
        [
          { member: 'agathe', weight: 1 },
          { member: 'basile', weight: 1 },
          { member: 'capucine', weight: 1 },
        ],
        1_000,
      ),
    );
    expect(odd.heading).toStrictEqual({ kind: 'equal', low: 333, high: 334 });
    // Under a cent each, the effect leaves a member out: their share says 0.
    const cents = detailSplit(
      v1(
        [
          { member: 'agathe', weight: 1 },
          { member: 'basile', weight: 1 },
          { member: 'capucine', weight: 1 },
        ],
        2,
      ),
    );
    expect(cents.heading).toStrictEqual({ kind: 'equal', low: 0, high: 1 });
    expect(cents.lines.reduce((sum, line) => sum + line.total, 0)).toBe(2);
  });

  it('says fixed amounts that make the total by their sum, without typed amounts that would repeat each total', () => {
    const split = detailSplit(
      v1([
        { member: 'agathe', amount: 1_270 },
        { member: 'basile', amount: 1_569 },
        { member: 'capucine', amount: 1_120 },
      ]),
    );
    expect(split.heading).toStrictEqual({ kind: 'amounts', amount: 3_959 });
    expect(split.lines.map((line) => [line.typed, line.total])).toStrictEqual([
      [undefined, 1_270],
      [undefined, 1_569],
      [undefined, 1_120],
    ]);
  });

  it('says the dinner of the mockup to the cent: separate amounts first, what is left in 3,5 shares, each total from the effect', () => {
    const operation = v2({
      coPayers: [{ member: 'agathe', amount: 3_000 }],
      total: 9_001,
      lines: [
        { member: 'agathe', weightHundredths: 150 },
        { member: 'basile', weightHundredths: 100 },
        { member: 'capucine', weightHundredths: 100 },
      ],
      items: [
        { label: 'Vin', description: 'Côtes du Rhône', amount: 2_400, members: ['capucine', 'agathe'] },
        { amount: 600, members: ['agathe', 'basile', 'capucine'] },
      ],
    });
    const split = detailSplit(operation);
    expect(split.items).toStrictEqual([
      { label: 'Vin', description: 'Côtes du Rhône', amount: 2_400, members: ['capucine', 'agathe'], each: 1_200, discount: false },
      { label: undefined, description: undefined, amount: 600, members: ['agathe', 'basile', 'capucine'], each: 200, discount: false },
    ]);
    expect(split.heading).toStrictEqual({ kind: 'weights', weights: '3,5', perShare: 1_715, rest: 6_001 });
    expect(split.lines.map((line) => [line.member, line.hundredths, line.typed, line.separate])).toStrictEqual([
      ['agathe', 150, undefined, 1_400],
      ['basile', 100, undefined, 200],
      ['capucine', 100, undefined, 1_400],
    ]);
    expect(totalsOf(split)).toStrictEqual(sharesOf(operation));
    expect(split.lines.find((line) => line.member === 'agathe')?.total).toBe(3_972);
  });

  it('says the number of shares and the amount of one without separate amounts', () => {
    const split = detailSplit(
      v1(
        [
          { member: 'agathe', weight: 2 },
          { member: 'basile', weight: 1 },
        ],
        3_000,
      ),
    );
    expect(split.heading).toStrictEqual({ kind: 'weights', weights: '3', perShare: 1_000, rest: undefined });
    expect(split.lines.map((line) => [line.hundredths, line.total])).toStrictEqual([
      [200, 2_000],
      [100, 1_000],
    ]);
  });

  it('says amounts typed beside a separate amount as the mockup does: their sum, each amount typed in grey, what each has apart', () => {
    const operation = v2({
      total: 3_850,
      lines: [
        { member: 'agathe', amount: 1_200 },
        { member: 'basile', amount: 1_150 },
        { member: 'capucine', amount: 900 },
      ],
      items: [{ label: 'Boissons', amount: 600, members: ['basile', 'capucine'] }],
    });
    const split = detailSplit(operation);
    expect(split.heading).toStrictEqual({ kind: 'amounts', amount: 3_250 });
    expect(split.lines.map((line) => [line.member, line.typed, line.total, line.separate])).toStrictEqual([
      ['agathe', 1_200, 1_200, 0],
      ['basile', 1_150, 1_450, 300],
      ['capucine', 900, 1_200, 300],
    ]);
  });

  it('says what amounts typed for some leave to the others, with each one’s part beside a separate amount', () => {
    const some = detailSplit(
      v1(
        [
          { member: 'agathe', amount: 2_000 },
          { member: 'basile', weight: 1 },
          { member: 'capucine', weight: 1 },
        ],
        4_500,
      ),
    );
    expect(some.heading).toStrictEqual({ kind: 'left', amount: 2_500, count: 2, each: undefined });
    expect(some.lines.map((line) => [line.typed, line.total])).toStrictEqual([
      [2_000, 2_000],
      [undefined, 1_250],
      [undefined, 1_250],
    ]);
    const withItem = detailSplit(
      v2({
        total: 4_500,
        lines: [
          { member: 'agathe', amount: 2_000 },
          { member: 'basile', weightHundredths: 100 },
          { member: 'capucine', weightHundredths: 100 },
        ],
        items: [{ amount: 500, members: ['basile'] }],
      }),
    );
    expect(withItem.heading).toStrictEqual({ kind: 'left', amount: 2_000, count: 2, each: 1_000 });
    expect(withItem.lines.map((line) => [line.member, line.total, line.separate])).toStrictEqual([
      ['agathe', 2_000, 0],
      ['basile', 1_500, 500],
      ['capucine', 1_000, 0],
    ]);
  });

  it('says what typed amounts make when separate amounts take the rest, never « Reste 0,00 € », and nothing when they make it all', () => {
    // Saved by the form: drinks for two who only drank, whose empty lines the form leaves out.
    const drinks = detailSplit(
      v2({
        total: 3_850,
        lines: [
          { member: 'agathe', amount: 1_200 },
          { member: 'dorian', amount: 2_050 },
        ],
        items: [{ label: 'Boissons', amount: 600, members: ['basile', 'capucine'] }],
      }),
    );
    expect(drinks.heading).toStrictEqual({ kind: 'amounts', amount: 3_250 });
    expect(drinks.lines.map((line) => [line.member, line.typed, line.total, line.separate])).toStrictEqual([
      ['agathe', 1_200, 1_200, 0],
      ['dorian', 2_050, 2_050, 0],
      ['basile', undefined, 300, 300],
      ['capucine', undefined, 300, 300],
    ]);
    const apart = detailSplit(v2({ total: 900, lines: [], items: [{ amount: 900, members: ['agathe', 'basile', 'capucine'] }] }));
    expect(apart.heading).toBeUndefined();
    expect(apart.lines.map((line) => [line.total, line.separate])).toStrictEqual([
      [300, 300],
      [300, 300],
      [300, 300],
    ]);
  });

  it('never says more apart than the share: the core spreads the leftover cents of separate amounts and lines together', () => {
    // Each part of the wine rounds to 6,67 €; the core gives Basile 6,66 €.
    const split = detailSplit(
      v2({
        total: 3_000,
        lines: [{ member: 'dorian', amount: 1_000 }],
        items: [{ label: 'Vin', amount: 2_000, members: ['agathe', 'basile', 'capucine'] }],
      }),
    );
    for (const line of split.lines) {
      expect(line.separate).toBeLessThanOrEqual(line.total);
    }
    expect(split.lines.find((line) => line.member === 'basile')).toMatchObject({ total: 666, separate: 666 });
  });

  it('keeps the separate amounts of an entry the form can only say by typing every share, beside those shares', () => {
    // Capucine shares the wine without a line while something is left: only every share typed gives the same cents back.
    const split = detailSplit(
      v2({
        total: 6_000,
        lines: [
          { member: 'agathe', weightHundredths: 100 },
          { member: 'basile', weightHundredths: 100 },
        ],
        items: [{ label: 'Vin', amount: 1_000, members: ['agathe', 'capucine'] }],
      }),
    );
    expect(split.items).toStrictEqual([
      { label: 'Vin', description: undefined, amount: 1_000, members: ['agathe', 'capucine'], each: 500, discount: false },
    ]);
    expect(split.heading).toStrictEqual({ kind: 'amounts', amount: 5_000 });
    expect(split.lines.map((line) => [line.member, line.typed, line.total, line.separate])).toStrictEqual([
      ['agathe', undefined, 3_000, 500],
      ['basile', undefined, 2_500, 0],
      ['capucine', undefined, 500, 500],
    ]);
  });

  it('names the one member a split is for', () => {
    expect(detailSplit(v2({ total: 2_000, lines: [{ member: 'capucine', amount: 2_000 }] })).heading).toStrictEqual({
      kind: 'for',
      member: 'capucine',
    });
    expect(detailSplit(v1([{ member: 'capucine', amount: 2_000 }])).heading).toStrictEqual({ kind: 'for', member: 'capucine' });
  });

  it('types every share of an entry only the API writes, fixed amounts beside unequal weights', () => {
    const operation = v1(
      [
        { member: 'agathe', amount: 1_000 },
        { member: 'basile', weight: 2 },
        { member: 'capucine', weight: 1 },
      ],
      4_000,
    );
    const split = detailSplit(operation);
    expect(split.heading).toStrictEqual({ kind: 'amounts', amount: 4_000 });
    expect(totalsOf(split)).toStrictEqual({ agathe: 1_000, basile: 2_000, capucine: 1_000 });
  });

  // 20,00 € of pizzas for four, a promo code of 15,00 €, 5,00 € paid by Basile (docs/decisions/import-de-ticket.md, points 13 and 14).
  const pizzas = (discountMembers: string[]) =>
    v2({
      total: 2_000,
      lines: ['agathe', 'basile', 'capucine', 'dorian'].map((member) => ({ member, weightHundredths: 100 })),
      items: [{ label: 'Code promo', amount: -1_500, members: discountMembers }],
    });

  it('says a discount for everyone above zero, with what was left before it and each one’s part of it', () => {
    const operation = pizzas(['agathe', 'basile', 'capucine', 'dorian']);
    const split = detailSplit(operation);
    expect(split.items).toStrictEqual([
      { label: 'Code promo', description: undefined, amount: 1_500, members: ['agathe', 'basile', 'capucine', 'dorian'], each: 375, discount: true },
    ]);
    expect(split.heading).toStrictEqual({ kind: 'left', amount: 2_000, count: 4, each: 500 });
    expect(split.lines.map((line) => [line.member, line.total, line.separate, line.discount])).toStrictEqual([
      ['agathe', 125, 0, 375],
      ['basile', 125, 0, 375],
      ['capucine', 125, 0, 375],
      ['dorian', 125, 0, 375],
    ]);
  });

  it('says a share below zero when a discount outweighs it, and a share brought to zero exactly on its line', () => {
    const owed = detailSplit(pizzas(['dorian']));
    expect(owed.lines.map((line) => [line.member, line.total, line.separate, line.discount])).toStrictEqual([
      ['agathe', 500, 0, 0],
      ['basile', 500, 0, 0],
      ['capucine', 500, 0, 0],
      ['dorian', -1_000, 0, 1_500],
    ]);
    // What the expense owes Dorian is his share below zero; to Basile, whose code it is, also the 5,00 € he paid: 15,00 €.
    expect(owed.lines.find((line) => line.member === 'dorian')?.owed).toBe(1_000);
    const payer = detailSplit(pizzas(['basile']));
    expect(payer.lines.find((line) => line.member === 'basile')).toMatchObject({ total: -1_000, owed: 1_500 });
    const zero = detailSplit(
      v2({
        total: 2_000,
        lines: ['agathe', 'basile', 'capucine', 'dorian'].map((member) => ({ member, weightHundredths: 100 })),
        items: [{ amount: -500, members: ['dorian'] }],
      }),
    );
    expect(zero.lines.find((line) => line.member === 'dorian')).toStrictEqual({
      member: 'dorian',
      hundredths: undefined,
      typed: undefined,
      total: 0,
      separate: 0,
      discount: 500,
      owed: 0,
    });
  });

  it('says the amounts typed in the entry, never the shares of the form that folds it, beside a discount the API wrote', () => {
    // A fixed amount and unequal weights, which no form of the split says: the form types each share, a share below zero a discount of its own.
    const split = detailSplit(
      v2({
        total: 3_000,
        lines: [
          { member: 'agathe', amount: 1_000 },
          { member: 'basile', weightHundredths: 100 },
          { member: 'capucine', weightHundredths: 200 },
        ],
        items: [{ amount: -1_500, members: ['agathe', 'basile'] }],
      }),
    );
    expect(split.lines.map((line) => [line.member, line.typed, line.total])).toStrictEqual([
      ['agathe', 1_000, 250],
      ['basile', undefined, -83],
      ['capucine', undefined, 1_333],
    ]);
  });

  it('says a bottle and a discount on the same members apart, the bottle never more than the share before the discount', () => {
    // A bottle of 25,00 € and 10,00 € off for three, 75,00 € left for four: 23,75 € each for the three.
    const split = detailSplit(
      v2({
        total: 10_000,
        lines: ['agathe', 'basile', 'capucine', 'dorian'].map((member) => ({ member, weightHundredths: 100 })),
        items: [
          { label: 'Vin', amount: 2_500, members: ['agathe', 'basile', 'capucine'] },
          { label: 'Code', amount: -1_000, members: ['agathe', 'basile', 'capucine'] },
        ],
      }),
    );
    expect(split.heading).toStrictEqual({ kind: 'left', amount: 7_500, count: 4, each: 1_875 });
    expect(split.lines.map((line) => [line.member, line.total, line.separate, line.discount])).toStrictEqual([
      ['agathe', 2_375, 833, 333],
      ['basile', 2_375, 833, 333],
      ['capucine', 2_375, 833, 333],
      ['dorian', 1_875, 0, 0],
    ]);
  });

  it('says what fixed amounts make beside a discount: the amount entered less the separate amounts to pay', () => {
    const split = detailSplit(
      v2({
        total: 3_000,
        lines: [
          { member: 'agathe', amount: 1_000 },
          { member: 'basile', amount: 1_500 },
        ],
        items: [
          { amount: 500, members: ['capucine'] },
          { amount: -400, members: ['agathe', 'basile'] },
        ],
      }),
    );
    expect(split.heading).toStrictEqual({ kind: 'amounts', amount: 2_500 });
    expect(totalsOf(split)).toStrictEqual({ agathe: 800, basile: 1_300, capucine: 500 });
  });

  it('leaves a reimbursement without heading, the members who received it on their lines', () => {
    const operation = operationOf({
      version: 1,
      kind: 'reimbursement',
      payer: 'basile',
      lines: [
        { member: 'agathe', amount: 500 },
        { member: 'capucine', amount: 700 },
      ],
    });
    expect(detailSplit(operation)).toStrictEqual({
      items: [],
      heading: undefined,
      lines: [
        { member: 'agathe', hundredths: undefined, typed: undefined, total: 500, separate: 0, discount: 0, owed: 0 },
        { member: 'capucine', hundredths: undefined, typed: undefined, total: 700, separate: 0, discount: 0, owed: 0 },
      ],
    });
  });
});

// Entries of an expense drawn at random, versions 1 and 2, kept when the schema accepts them; small amounts make leftover cents frequent.
const memberPool = ['agathe', 'basile', 'capucine', 'dorian', 'eloise'];
const lineOf = fc.oneof(fc.record({ amount: fc.integer({ min: 1, max: 3_000 }) }), fc.record({ weightHundredths: fc.integer({ min: 1, max: 600 }) }));
const randomEntry = fc
  .record({
    lines: fc.uniqueArray(fc.record({ member: fc.constantFrom(...memberPool), share: lineOf }), { maxLength: 5, selector: (line) => line.member }),
    items: fc.array(
      fc.record({
        amount: fc.integer({ min: 1, max: 3_000 }),
        members: fc.uniqueArray(fc.constantFrom(...memberPool), { minLength: 1, maxLength: 5 }),
      }),
      { maxLength: 3 },
    ),
    // Discounts, in thousandths of what the total leaves paid at least.
    discounts: fc.array(
      fc.record({
        part: fc.integer({ min: 1, max: 499 }),
        members: fc.uniqueArray(fc.constantFrom(...memberPool), { minLength: 1, maxLength: 5 }),
      }),
      { maxLength: 2 },
    ),
    extra: fc.integer({ min: 0, max: 5_000 }),
    version: fc.constantFrom(1, 2),
    id: fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g'),
  })
  .map(({ lines, items, discounts, extra, version, id }) => {
    const weighted = lines.some((line) => 'weightHundredths' in line.share);
    if (version === 1) {
      const written = lines.map(({ member, share }) =>
        'amount' in share ? { member, ...share } : { member, weight: Math.ceil(share.weightHundredths / 100) },
      );
      const fixed = written.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
      return { id, entry: { version: 1, kind: 'expense', payer: 'basile', ...(weighted ? { total: fixed + extra + 1 } : {}), lines: written } };
    }
    const written = lines.map(({ member, share }) => ({ member, ...share }));
    const taken = items.reduce((sum, drawn) => sum + drawn.amount, 0) + written.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
    const total = weighted ? taken + extra + 1 : taken;
    const all = [...items, ...discounts.map(({ part, members }) => ({ amount: -Math.floor((total * part) / 1_000), members }))].filter(
      (item) => item.amount !== 0,
    );
    return {
      id,
      entry: { version: 2, kind: 'expense', payer: 'basile', total, lines: written, ...(all.length === 0 ? {} : { items: all }) },
    };
  })
  .filter(({ entry }) => entrySchema.safeParse(entry).success);

describe('the totals of the detail', () => {
  it('are the shares of the effect to the cent, each member concerned on one line, and add up to what was paid', () => {
    fc.assert(
      fc.property(randomEntry, ({ id, entry }) => {
        const operation = operationOf(entry, id);
        const split = detailSplit(operation);
        const members = split.lines.map((line) => line.member);
        expect(new Set(members).size).toBe(members.length);
        for (const share of operation.effect.shares) {
          expect(split.lines.find((line) => line.member === share.member)?.total).toBe(share.amount);
        }
        // A line the effect leaves out (a weight left nothing to share) says 0.
        for (const line of split.lines) {
          expect(line.total).toBe(operation.effect.shares.find((share) => share.member === line.member)?.amount ?? 0);
        }
        expect(split.lines.reduce((sum, line) => sum + line.total, 0)).toBe(operation.effect.total);
        // What the header and the hints say never goes past what the lines show, before their discounts.
        for (const line of split.lines) {
          expect(line.separate).toBeLessThanOrEqual(Math.max(0, line.total + line.discount));
        }
        const said = split.heading?.kind === 'left' || split.heading?.kind === 'amounts' ? split.heading.amount : 1;
        expect(said).toBeGreaterThan(0);
      }),
      { numRuns: 2_000 },
    );
  });

  it('says the split of an income as that of an expense, and what a member owes whose share is below zero', () => {
    const members = ['agathe', 'basile', 'capucine'].map((member) => ({ member, weight: 1 }));
    const equal = detailSplit(operationOf({ version: 1, kind: 'income', payer: 'basile', total: 4_500, lines: members }));
    expect(equal.heading).toStrictEqual({ kind: 'equal', low: 1_500, high: 1_500 });
    expect(equal.lines.map(({ total, owed }) => [total, owed])).toStrictEqual([
      [1_500, 0],
      [1_500, 0],
      [1_500, 0],
    ]);
    // All given back of pizzas of 20,00 with a code of 15,00 for Agathe alone: she owes the 8,33 it had given her.
    const operation = operationOf({
      version: 2,
      kind: 'income',
      payer: 'basile',
      total: 1_333,
      lines: [
        { member: 'basile', amount: 667 },
        { member: 'capucine', amount: 666 },
      ],
      items: [{ amount: -833, members: ['agathe'] }],
    });
    const split = detailSplit(operation);
    expect(totalsOf(split)).toStrictEqual({ agathe: -833, basile: 667, capucine: 666 });
    expect(split.lines.find((line) => line.member === 'agathe')?.owed).toBe(833);
    // The discount that writes her share below zero is not a separate amount of the income, and 5,00 is all it says it is.
    expect(split.items).toStrictEqual([]);
    expect(split.heading).toStrictEqual({ kind: 'amounts', amount: 500 });
    expect(split.lines.map(({ typed, separate, discount }) => [typed, separate, discount])).toStrictEqual([
      [undefined, 0, 0],
      [undefined, 0, 0],
      [undefined, 0, 0],
    ]);
  });

  it('says in equal shares an income written in fixed amounts a cent apart at most, whoever has the leftover cents', () => {
    const headingOf = (kind: 'income' | 'expense', amounts: readonly number[]) =>
      detailSplit(
        operationOf({
          version: 1,
          kind,
          payer: 'basile',
          lines: amounts.map((amount, index) => ({ member: ['agathe', 'basile', 'capucine'][index], amount })),
        }),
      ).heading;
    for (const amounts of [
      [3_334, 3_333, 3_333],
      [3_333, 3_334, 3_333],
      [3_333, 3_333, 3_334],
    ]) {
      expect(headingOf('income', amounts)).toStrictEqual({ kind: 'equal', low: 3_333, high: 3_334 });
    }
    expect(headingOf('income', [1_000, 1_000, 1_000])).toStrictEqual({ kind: 'equal', low: 1_000, high: 1_000 });
    expect(headingOf('income', [1_000, 1_000, 1_002])).toStrictEqual({ kind: 'amounts', amount: 3_002 });
    // Whoever has the leftover cent, an expense keeps the words it was typed in.
    expect(
      [
        [3_334, 3_333, 3_333],
        [3_333, 3_334, 3_333],
        [3_333, 3_333, 3_334],
      ].filter((amounts) => headingOf('expense', amounts)?.kind === 'amounts'),
    ).toHaveLength(2);
  });
});

describe('the split of an expense to complete', () => {
  const pizzas = (fields: object) => {
    const entry = { version: 3, kind: 'expense', payer: 'basile', total: 6_100, participants: ['agathe', 'basile', 'firmin'], lines: [], ...fields };
    const { alive } = splitOperations([
      changeSchema.parse({ id: 'p', revisionId: 'r', title: 'Pizzas', date: '2026-11-21', seq: 1, createdSeq: 1, entry }),
    ]);
    const [operation] = alive.filter(isToComplete);
    if (operation === undefined) {
      throw new Error('an expense to complete');
    }
    return waitingSplit(operation);
  };

  it('lists the dishes, those nobody took included, then the participants no dish names: an amount of their own, or nothing yet', () => {
    const split = pizzas({
      lines: [{ member: 'basile', amount: 1_300 }],
      items: [
        { id: 'i1', label: 'Calzone', description: 'Sans olives', amount: 1_250, members: ['firmin'] },
        { id: 'i2', label: 'Margherita', amount: 1_100, members: [] },
        { id: 'i3', amount: -500, members: [] },
      ],
    });
    expect(split).toStrictEqual({
      items: [
        { id: 'i1', label: 'Calzone', description: 'Sans olives', amount: 1_250, members: ['firmin'], each: 1_250, discount: false },
        { id: 'i2', label: 'Margherita', description: undefined, amount: 1_100, members: [], each: undefined, discount: false },
        { id: 'i3', label: undefined, description: undefined, amount: 500, members: [], each: undefined, discount: true },
      ],
      lines: [
        { member: 'agathe', amount: undefined },
        { member: 'basile', amount: 1_300 },
      ],
    });
  });

  it('gives each one’s part only when it is exact, the cents being given once the expense is complete, and names who has only common costs', () => {
    const delivery = (amount: number) =>
      pizzas({ items: [{ id: 'i1', label: 'Livraison', amount, members: ['agathe', 'basile', 'firmin'], common: true }] });
    expect(delivery(300).items).toMatchObject([{ each: 100 }]);
    expect(delivery(400).items).toMatchObject([{ each: undefined }]);
    expect(delivery(400).lines.map((line) => line.member)).toStrictEqual(['agathe', 'basile', 'firmin']);
  });
});
