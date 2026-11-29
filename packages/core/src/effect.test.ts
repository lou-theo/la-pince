// Cases marked “Spliit” are adapted from Spliit (https://github.com/spliit-app/spliit, src/lib/shares.test.ts at commit f293974),
// MIT License, Copyright (c) 2023 Sebastien Castiel.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { MAX_CENTS } from './amount.ts';
import { computeBalances } from './balances.ts';
import { computeEffect, type Effect } from './effect.ts';
import { type Entry, entrySchema, entryV1Schema, MAX_WEIGHT_HUNDREDTHS } from './entry.ts';
import { type OperationId, operationIdSchema } from './ids.ts';
import { suggestTransfers } from './transfers.ts';

type Line = { member: string; amount: number } | { member: string; weight: number };

const id = (value: string): OperationId => operationIdSchema.parse(value);
const entry = (lines: Line[], total?: number): Entry => entryV1Schema.parse({ version: 1, kind: 'expense', payer: 'alice', lines, total });
const evenly = (total: number, members: string[]): Entry =>
  entry(
    members.map((member) => ({ member, weight: 1 })),
    total,
  );
const sharesOf = (effect: Effect): Record<string, number> => Object.fromEntries(effect.shares.map((share) => [share.member, share.amount]));
const sorted = (effect: Effect): number[] => effect.shares.map((share) => share.amount).toSorted((a, b) => a - b);

const memberPool = ['alice', 'bob', 'carol', 'dave', 'eve', 'frank', 'grace', 'heidi', 'ivan', 'judy', 'mallory', 'oscar', 'peggy'];
const linesV1 = fc.uniqueArray(
  fc.record({
    member: fc.constantFrom(...memberPool),
    share: fc.oneof(fc.record({ amount: fc.integer({ min: 1, max: 1_000_000 }) }), fc.record({ weight: fc.integer({ min: 1, max: 1_000 }) })),
  }),
  { minLength: 1, maxLength: memberPool.length, selector: (line) => line.member },
);
const entries = fc
  .tuple(
    linesV1.map((generated) => generated.map(({ member, share }): Line => ({ member, ...share }))),
    fc.integer({ min: 1, max: 100_000_000 }),
  )
  .map(([generated, extra]) => {
    const fixed = generated.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
    return { lines: generated, entry: entry(generated, generated.some((line) => 'weight' in line) ? fixed + extra : undefined) };
  });
const operationIds = fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/).map(id);

describe('computeEffect', () => {
  it('splits an uneven amount without leaving a cent behind (Spliit)', () => {
    expect(sorted(computeEffect(id('e1'), evenly(9500, ['alice', 'bob', 'carol'])))).toStrictEqual([3166, 3167, 3167]);
  });

  it('splits by weight proportionally (Spliit)', () => {
    const effect = computeEffect(
      id('e1'),
      entry(
        [
          { member: 'alice', weight: 1 },
          { member: 'bob', weight: 2 },
        ],
        100,
      ),
    );
    expect(sharesOf(effect)).toStrictEqual({ alice: 33, bob: 67 });
  });

  it('leaves exact amounts untouched (Spliit)', () => {
    const effect = computeEffect(
      id('e1'),
      entry([
        { member: 'alice', amount: 333 },
        { member: 'bob', amount: 333 },
        { member: 'carol', amount: 334 },
      ]),
    );
    expect(effect).toStrictEqual({
      payments: [{ member: 'alice', amount: 1000 }],
      countsAsSpending: true,
      total: 1000,
      shares: [
        { member: 'alice', amount: 333 },
        { member: 'bob', amount: 333 },
        { member: 'carol', amount: 334 },
      ],
    });
  });

  it('does not depend on the order of the lines (Spliit)', () => {
    expect(computeEffect(id('e1'), evenly(100, ['carol', 'bob', 'alice']))).toStrictEqual(
      computeEffect(id('e1'), evenly(100, ['alice', 'bob', 'carol'])),
    );
  });

  // Expected shares computed by Spliit's own hashString and apportion (src/lib/shares.ts at f293974): they pin the hash, the rotation and the tie-break.
  it.each([
    ['e1', 100, [1, 1, 1], { alice: 33, bob: 33, carol: 34 }],
    ['e2', 100, [1, 1, 1], { alice: 33, bob: 34, carol: 33 }],
    ['e3', 100, [1, 1, 1], { alice: 34, bob: 33, carol: 33 }],
    ['expense-7', 100, [1, 1, 1], { alice: 33, bob: 33, carol: 34 }],
    ['e1', 101, [1, 2, 2], { alice: 20, bob: 40, carol: 41 }],
    ['e2', 101, [1, 2, 2], { alice: 20, bob: 41, carol: 40 }],
  ])('gives the leftover cent of operation %s to the same member as Spliit', (operationId, total, [a = 0, b = 0, c = 0], expected) => {
    const lines = [
      { member: 'alice', weight: a },
      { member: 'bob', weight: b },
      { member: 'carol', weight: c },
    ];
    expect(sharesOf(computeEffect(id(operationId), entry(lines, total)))).toStrictEqual(expected);
  });

  it('does not always give the leftover cent to the same member (Spliit)', () => {
    const receivers = new Set<string>();
    for (let index = 0; index < 50; index++) {
      const effect = computeEffect(id(`expense-${String(index)}`), evenly(100, ['alice', 'bob', 'carol']));
      for (const share of effect.shares) {
        if (share.amount === 34) {
          receivers.add(share.member);
        }
      }
    }
    expect(receivers).toStrictEqual(new Set(['alice', 'bob', 'carol']));
  });

  it('shares what the fixed amounts leave between the weighted lines', () => {
    const effect = computeEffect(
      id('e1'),
      entry(
        [
          { member: 'alice', amount: 1000 },
          { member: 'bob', weight: 1 },
          { member: 'carol', weight: 3 },
        ],
        3000,
      ),
    );
    expect(sharesOf(effect)).toStrictEqual({ alice: 1000, bob: 500, carol: 1500 });
  });

  it('leaves out a member whose weighted share rounds down to zero', () => {
    const effect = computeEffect(
      id('e1'),
      entry(
        [
          { member: 'alice', amount: 100 },
          { member: 'bob', weight: 1 },
          { member: 'carol', weight: 1 },
        ],
        101,
      ),
    );
    expect(effect.shares).toHaveLength(2);
    expect(effect.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(101);
  });

  it('gives a reimbursement its whole amount to the member reimbursed, outside the total spent', () => {
    const reimbursement = entryV1Schema.parse({ version: 1, kind: 'reimbursement', payer: 'bob', lines: [{ member: 'alice', amount: 1500 }] });
    expect(computeEffect(id('r1'), reimbursement)).toStrictEqual({
      payments: [{ member: 'bob', amount: 1500 }],
      countsAsSpending: false,
      total: 1500,
      shares: [{ member: 'alice', amount: 1500 }],
    });
  });

  it('always splits the whole total into positive whole cents, one share per member at most', () => {
    fc.assert(
      fc.property(operationIds, entries, (operationId, generated) => {
        const effect = computeEffect(operationId, generated.entry);
        expect(effect.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(effect.total);
        expect(effect.shares.every((share) => Number.isInteger(share.amount) && share.amount > 0)).toBe(true);
        const ids = effect.shares.map((share) => share.member);
        expect(ids).toStrictEqual([...new Set(ids)].toSorted());
      }),
    );
  });

  it('keeps every fixed amount and gives every weighted line its exact share rounded down or up', () => {
    fc.assert(
      fc.property(operationIds, entries, (operationId, generated) => {
        const effect = computeEffect(operationId, generated.entry);
        const shares = sharesOf(effect);
        const fixed = generated.lines.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
        const totalWeight = generated.lines.reduce((sum, line) => sum + ('weight' in line ? line.weight : 0), 0);
        for (const line of generated.lines) {
          const exact = 'amount' in line ? line.amount : ((effect.total - fixed) * line.weight) / totalWeight;
          expect(shares[line.member] ?? 0).toBeOneOf([Math.floor(exact), Math.ceil(exact)]);
        }
      }),
    );
  });

  it('gives the same effect whatever the order of the lines', () => {
    fc.assert(
      fc.property(
        operationIds,
        entries.chain((generated) => fc.tuple(fc.constant(generated), fc.shuffledSubarray(generated.lines, { minLength: generated.lines.length }))),
        (operationId, [generated, shuffled]) => {
          const reordered = entryV1Schema.parse({ ...generated.entry, lines: shuffled });
          expect(computeEffect(operationId, reordered)).toStrictEqual(computeEffect(operationId, generated.entry));
        },
      ),
    );
  });
});

type LineV2 = { member: string; amount: number } | { member: string; weightHundredths: number };
interface Item {
  label?: string;
  amount: number;
  members: string[];
}

interface CoPayer {
  member: string;
  amount: number;
}

const entryV2 = (payer: string, total: number, lines: LineV2[], items?: Item[], coPayers?: CoPayer[]): Entry =>
  entrySchema.parse({
    version: 2,
    kind: 'expense',
    payer,
    total,
    lines,
    ...(items === undefined ? {} : { items }),
    ...(coPayers === undefined ? {} : { coPayers }),
  });
const everyoneAt = (weightHundredths: number, members: string[]): LineV2[] => members.map((member) => ({ member, weightHundredths }));
const balancesOf = (effect: Effect): Record<string, number> => Object.fromEntries(computeBalances([effect]));

// Examples of the version 2 contract (docs/decisions/saisie-version-2.md), each cent recomputed apart from this code.
describe('computeEffect of a version 2', () => {
  it('gives the leftover cent of a separate amount by its seed when nobody received one before (e1)', () => {
    const effect = computeEffect(
      id('e1'),
      entryV2('dave', 10000, everyoneAt(100, ['alice', 'bob', 'carol', 'dave']), [
        { label: 'Bouteille', amount: 2500, members: ['alice', 'bob', 'carol'] },
      ]),
    );
    expect(effect).toStrictEqual({
      payments: [{ member: 'dave', amount: 10000 }],
      countsAsSpending: true,
      total: 10000,
      shares: [
        { member: 'alice', amount: 2709 },
        { member: 'bob', amount: 2708 },
        { member: 'carol', amount: 2708 },
        { member: 'dave', amount: 1875 },
      ],
    });
    expect(balancesOf(effect)).toStrictEqual({ dave: 8125, alice: -2709, bob: -2708, carol: -2708 });
  });

  it('shares by weights in hundredths as version 1 does by whole weights (e2)', () => {
    const effect = computeEffect(
      id('e2'),
      entryV2('carol', 1001, [
        { member: 'alice', weightHundredths: 150 },
        { member: 'bob', weightHundredths: 150 },
        { member: 'carol', weightHundredths: 100 },
      ]),
    );
    expect(sharesOf(effect)).toStrictEqual({ alice: 375, bob: 376, carol: 250 });
    expect(balancesOf(effect)).toStrictEqual({ carol: 751, alice: -375, bob: -376 });
    const wholeWeights = entry(
      [
        { member: 'alice', weight: 3 },
        { member: 'bob', weight: 3 },
        { member: 'carol', weight: 2 },
      ],
      1001,
    );
    expect(effect.shares).toStrictEqual(computeEffect(id('e2'), wholeWeights).shares);
  });

  const wineAndDessert = (first: Item, second: Item): Entry =>
    entryV2('alice', 7000, everyoneAt(100, ['alice', 'bob', 'carol', 'dave']), [first, second]);
  const wine = { label: 'Vin', amount: 1000, members: ['alice', 'bob', 'carol'] };
  const dessert = { label: 'Dessert', amount: 500, members: ['alice', 'bob', 'carol'] };

  it('gives the leftover cents of a separate amount first to those who received fewer of them before (e3)', () => {
    const effect = computeEffect(id('e3'), wineAndDessert(wine, dessert));
    // Wine 3,33 / 3,33 / 3,34, carol drawn by the seed; dessert 1,67 / 1,67 / 1,66, its two cents to alice and bob, who had none; rest 13,75 each.
    expect(sharesOf(effect)).toStrictEqual({ alice: 1875, bob: 1875, carol: 1875, dave: 1375 });
    expect(balancesOf(effect)).toStrictEqual({ alice: 5125, bob: -1875, carol: -1875, dave: -1375 });
  });

  it('gives each of e3 its exact share, whatever the operation id and the order of the separate amounts', () => {
    fc.assert(
      fc.property(operationIds, fc.boolean(), (operationId, wineFirst) => {
        const effect = computeEffect(operationId, wineFirst ? wineAndDessert(wine, dessert) : wineAndDessert(dessert, wine));
        expect(sharesOf(effect)).toStrictEqual({ alice: 1875, bob: 1875, carol: 1875, dave: 1375 });
      }),
    );
  });

  it('can put a member a whole cent off when the weights are on only some members of the separate amounts', () => {
    // Rest 0,01 to alice, drawn by the seed; the first separate amount's cent to carol, ahead of bob in its rotation; the second's two cents to bob,
    // who had none, then to carol, ahead of alice in its rotation: carol 1,02 for an exact 1,01, outside what the rule guarantees.
    const effect = computeEffect(
      id('e6'),
      entryV2(
        'alice',
        104,
        [{ member: 'carol', amount: 100 }, ...everyoneAt(100, ['alice', 'bob'])],
        [
          { amount: 1, members: ['alice', 'bob', 'carol'] },
          { amount: 2, members: ['alice', 'bob', 'carol'] },
        ],
      ),
    );
    expect(sharesOf(effect)).toStrictEqual({ alice: 1, bob: 1, carol: 102 });
  });

  it('counts the leftover cent of the sharing by weight before those of the separate amounts', () => {
    const effect = computeEffect(
      id('e1-1'),
      entryV2('dave', 10001, everyoneAt(100, ['alice', 'bob', 'carol', 'dave']), [{ amount: 2500, members: ['alice', 'bob', 'carol'] }]),
    );
    // Rest 75,01: 18,75 each and its cent to bob, drawn by the seed; the bottle's cent would go to bob too by its own seed, it goes to carol, next
    // in the rotation among those without one. Bob 27,10 would be 1,42 cent above his exact 27,0858.
    expect(sharesOf(effect)).toStrictEqual({ alice: 2708, bob: 2709, carol: 2709, dave: 1875 });
  });

  it('depends on the order of separate amounts on different members, the rank being part of the seed', () => {
    const forBobCarolDave = { ...dessert, members: ['bob', 'carol', 'dave'] };
    // Exact shares 17,0833 / 18,75 / 18,75 / 15,4167: the first order keeps each within a cent, the second puts carol a whole cent below.
    expect(sharesOf(computeEffect(id('e3'), wineAndDessert(wine, forBobCarolDave)))).toStrictEqual({
      alice: 1708,
      bob: 1875,
      carol: 1875,
      dave: 1542,
    });
    expect(sharesOf(computeEffect(id('e3'), wineAndDessert(forBobCarolDave, wine)))).toStrictEqual({
      alice: 1709,
      bob: 1875,
      carol: 1874,
      dave: 1542,
    });
  });

  it('mixes a fixed amount, weights and a separate amount (e5)', () => {
    const effect = computeEffect(
      id('e5'),
      entryV2(
        'bob',
        8000,
        [{ member: 'dave', amount: 1200 }, ...everyoneAt(100, ['alice', 'bob', 'carol'])],
        [{ label: 'Livraison', amount: 500, members: ['alice', 'bob', 'carol', 'dave'] }],
      ),
    );
    expect(sharesOf(effect)).toStrictEqual({ alice: 2225, bob: 2225, carol: 2225, dave: 1325 });
    expect(balancesOf(effect)).toStrictEqual({ bob: 5775, alice: -2225, carol: -2225, dave: -1325 });
  });

  it('has each payer pay their amount, the payer what the co-payers leave (e4)', () => {
    const effect = computeEffect(
      id('e4'),
      entryV2('alice', 10000, everyoneAt(100, ['alice', 'bob', 'carol']), undefined, [{ member: 'bob', amount: 4000 }]),
    );
    expect(effect).toStrictEqual({
      payments: [
        { member: 'alice', amount: 6000 },
        { member: 'bob', amount: 4000 },
      ],
      countsAsSpending: true,
      total: 10000,
      shares: [
        { member: 'alice', amount: 3333 },
        { member: 'bob', amount: 3333 },
        { member: 'carol', amount: 3334 },
      ],
    });
    const balances = computeBalances([effect]);
    expect(Object.fromEntries(balances)).toStrictEqual({ alice: 2667, bob: 667, carol: -3334 });
    expect(suggestTransfers(balances)).toStrictEqual([
      { from: 'carol', to: 'alice', amount: 2667 },
      { from: 'carol', to: 'bob', amount: 667 },
    ]);
  });

  it('orders the payments by member, whatever the order of the co-payers', () => {
    const effect = computeEffect(
      id('e9'),
      entryV2('carol', 600, everyoneAt(100, ['dave']), undefined, [
        { member: 'dave', amount: 100 },
        { member: 'alice', amount: 200 },
      ]),
    );
    expect(effect.payments).toStrictEqual([
      { member: 'alice', amount: 200 },
      { member: 'carol', amount: 300 },
      { member: 'dave', amount: 100 },
    ]);
  });

  it('shares separate amounts alone, without lines', () => {
    const effect = computeEffect(id('e7'), entryV2('alice', 1000, [], [{ amount: 1000, members: ['carol', 'bob'] }]));
    expect(sharesOf(effect)).toStrictEqual({ bob: 500, carol: 500 });
  });

  it('leaves out a member whose share of a separate amount rounds down to zero', () => {
    const effect = computeEffect(
      id('e8'),
      entryV2('alice', 102, [{ member: 'dave', amount: 100 }], [{ amount: 2, members: ['alice', 'bob', 'carol'] }]),
    );
    expect(sharesOf(effect)).toStrictEqual({ alice: 1, bob: 1, dave: 100 });
  });

  it('stays exact at the caps of the total and of the weights', () => {
    const effect = computeEffect(id('b1'), entryV2('alice', MAX_CENTS, everyoneAt(MAX_WEIGHT_HUNDREDTHS, ['alice', 'bob', 'carol'])));
    expect(sharesOf(effect)).toStrictEqual({ alice: 3_333_333_333, bob: 3_333_333_333, carol: 3_333_333_333 });
    // Uneven weights at the cap, on ids whose code-unit order is not the alphabetical one: the leftover cents go by largest remainder.
    const uneven = computeEffect(
      id('b2'),
      entryV2('Zed', MAX_CENTS, [...everyoneAt(MAX_WEIGHT_HUNDREDTHS, ['Zed']), ...everyoneAt(1, ['_x', '0a', 'alice'])]),
    );
    expect(uneven.shares).toStrictEqual([
      { member: '0a', amount: 99_997 },
      { member: 'Zed', amount: 9_999_700_008 },
      { member: '_x', amount: 99_997 },
      { member: 'alice', amount: 99_997 },
    ]);
  });

  const lineShares = fc.uniqueArray(
    fc.record({
      member: fc.constantFrom(...memberPool),
      share: fc.oneof(
        fc.record({ amount: fc.integer({ min: 1, max: 1_000_000 }) }),
        fc.record({ weightHundredths: fc.integer({ min: 1, max: MAX_WEIGHT_HUNDREDTHS }) }),
      ),
    }),
    { maxLength: memberPool.length, selector: (line) => line.member },
  );
  const items = fc.array(
    fc.record({ amount: fc.integer({ min: 1, max: 1_000_000 }), members: fc.uniqueArray(fc.constantFrom(...memberPool), { minLength: 1 }) }),
    { maxLength: 5 },
  );
  // A payer and co-payers, each with a number of parts out of 1 000; a co-payer drawn as the payer is dropped.
  const payers = fc.tuple(
    fc.constantFrom(...memberPool),
    fc.uniqueArray(fc.tuple(fc.constantFrom(...memberPool), fc.integer({ min: 1, max: 1_000 })), { maxLength: 3, selector: ([member]) => member }),
  );
  const entriesV2 = fc
    .tuple(
      lineShares.map((generated) => generated.map(({ member, share }): LineV2 => ({ member, ...share }))),
      items,
      fc.integer({ min: 1, max: 100_000_000 }),
      payers,
    )
    .filter(([lines, generatedItems]) => lines.length > 0 || generatedItems.length > 0)
    .map(([lines, generatedItems, extra, [payer, drawn]]) => {
      const coPaying = drawn.filter(([member]) => member !== payer);
      const taken =
        lines.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0) + generatedItems.reduce((sum, item) => sum + item.amount, 0);
      const total = taken + (lines.some((line) => 'weightHundredths' in line) ? extra : 0);
      // At most 1 000 parts out of 1 000 × their number each keeps the co-payers below the total; one whose amount rounds to zero is left out.
      const coPayers = coPaying
        .map(([member, part]) => ({ member, amount: Math.floor(((total - 1) * part) / (1_000 * coPaying.length)) }))
        .filter((coPayer) => coPayer.amount > 0);
      return {
        lines,
        items: generatedItems,
        coPayers,
        entry: entryV2(payer, total, lines, generatedItems.length > 0 ? generatedItems : undefined, coPayers.length > 0 ? coPayers : undefined),
      };
    });

  // Separate amounts all on the same members, equal weights on these members alone or none, fixed amounts on the others.
  const sameMembers = fc
    .tuple(
      fc.uniqueArray(fc.constantFrom(...memberPool), { minLength: 1, maxLength: 8 }),
      fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 1, maxLength: 8 }),
      fc.option(fc.tuple(fc.integer({ min: 1, max: MAX_WEIGHT_HUNDREDTHS }), fc.integer({ min: 1, max: 100_000_000 }))),
      fc.array(fc.integer({ min: 1, max: 1_000_000 }), { maxLength: 3 }),
    )
    .map(([members, amounts, weights, fixedAmounts]) => {
      const others = memberPool.filter((member) => !members.includes(member));
      const lines: LineV2[] = [
        ...(weights === null ? [] : everyoneAt(weights[0], members)),
        ...others.slice(0, fixedAmounts.length).map((member, index) => ({ member, amount: fixedAmounts[index] ?? 1 })),
      ];
      const sameItems = amounts.map((amount) => ({ amount, members }));
      const taken = [...sameItems, ...lines].reduce((sum, part) => sum + ('amount' in part ? part.amount : 0), 0);
      return { lines, items: sameItems, total: taken + (weights === null ? 0 : weights[1]) };
    });

  it('keeps each share within a cent of the exact share when the separate amounts have the same members and the weights are equal on them alone or absent', () => {
    const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
    fc.assert(
      fc.property(operationIds, sameMembers, (operationId, generated) => {
        const effect = computeEffect(operationId, entryV2('alice', generated.total, generated.lines, generated.items));
        const totalWeight = generated.lines.reduce((sum, line) => sum + ('weightHundredths' in line ? line.weightHundredths : 0), 0);
        const rest = generated.total - [...generated.items, ...generated.lines].reduce((sum, part) => sum + ('amount' in part ? part.amount : 0), 0);
        // Exact shares as fractions over one denominator, in BigInt: no float rounds them.
        const denominator = generated.items.reduce(
          (d, item) => (d * BigInt(item.members.length)) / gcd(d, BigInt(item.members.length)),
          BigInt(Math.max(totalWeight, 1)),
        );
        const exact = new Map<string, bigint>();
        const add = (member: string, numerator: bigint) => exact.set(member, (exact.get(member) ?? 0n) + numerator);
        for (const line of generated.lines) {
          add(
            line.member,
            'amount' in line ? BigInt(line.amount) * denominator : (BigInt(rest * line.weightHundredths) * denominator) / BigInt(totalWeight),
          );
        }
        for (const item of generated.items) {
          for (const member of item.members) {
            add(member, (BigInt(item.amount) * denominator) / BigInt(item.members.length));
          }
        }
        const shares = sharesOf(effect);
        for (const [member, numerator] of exact) {
          const gap = BigInt(shares[member] ?? 0) * denominator - numerator;
          expect(gap < denominator && gap > -denominator).toBe(true);
        }
      }),
    );
  });

  it('gives each member of a separate amount its equal share rounded down or up', () => {
    fc.assert(
      fc.property(
        operationIds,
        items.filter((generated) => generated.length > 0),
        (operationId, [item]) => {
          if (item === undefined) {
            return;
          }
          const shares = sharesOf(computeEffect(operationId, entryV2('alice', item.amount, [], [item])));
          const exact = item.amount / item.members.length;
          for (const member of item.members) {
            expect(shares[member] ?? 0).toBeOneOf([Math.floor(exact), Math.ceil(exact)]);
          }
        },
      ),
    );
  });

  it('keeps the balances of versions 1 and 2 mixed summing to zero', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            operationIds,
            fc.oneof(
              entries.map((generated) => generated.entry),
              entriesV2.map((generated) => generated.entry),
            ),
          ),
          {
            minLength: 1,
            maxLength: 5,
          },
        ),
        (operations) => {
          const balances = computeBalances(operations.map(([operationId, generated]) => computeEffect(operationId, generated)));
          expect([...balances.values()].reduce((sum, balance) => sum + balance, 0)).toBe(0);
        },
      ),
    );
  });

  it('always splits the whole total into positive whole cents, one share per member at most', () => {
    fc.assert(
      fc.property(operationIds, entriesV2, (operationId, generated) => {
        const effect = computeEffect(operationId, generated.entry);
        expect(effect.total).toBe(generated.entry.total);
        expect(effect.payments.reduce((sum, payment) => sum + payment.amount, 0)).toBe(effect.total);
        expect(effect.payments.every((payment) => Number.isInteger(payment.amount) && payment.amount > 0)).toBe(true);
        const payerIds = effect.payments.map((payment) => payment.member);
        expect(payerIds).toStrictEqual([...new Set(payerIds)].toSorted());
        expect(effect.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(effect.total);
        expect(effect.shares.every((share) => Number.isInteger(share.amount) && share.amount > 0)).toBe(true);
        const ids = effect.shares.map((share) => share.member);
        expect(ids).toStrictEqual([...new Set(ids)].toSorted());
      }),
    );
  });

  it('gives the same effect whatever the order of the lines, of the co-payers and of the members of each separate amount', () => {
    fc.assert(
      fc.property(
        operationIds,
        entriesV2.chain((generated) =>
          fc.tuple(
            fc.constant(generated),
            fc.shuffledSubarray(generated.lines, { minLength: generated.lines.length }),
            fc.tuple(...generated.items.map((item) => fc.shuffledSubarray(item.members, { minLength: item.members.length }))),
            fc.shuffledSubarray(generated.coPayers, { minLength: generated.coPayers.length }),
          ),
        ),
        (operationId, [generated, lines, itemMembers, coPayers]) => {
          const reordered = entrySchema.parse({
            ...generated.entry,
            lines,
            ...(coPayers.length > 0 ? { coPayers } : {}),
            ...(generated.items.length > 0 ? { items: generated.items.map((item, index) => ({ ...item, members: itemMembers[index] })) } : {}),
          });
          expect(computeEffect(operationId, reordered)).toStrictEqual(computeEffect(operationId, generated.entry));
        },
      ),
    );
  });

  it('gives a version 1 with weights w and its version 2 with weights 100 × w the same effect to the cent', () => {
    fc.assert(
      fc.property(operationIds, entries, (operationId, generated) => {
        const v1 = computeEffect(operationId, generated.entry);
        const translated = entrySchema.parse({
          version: 2,
          kind: 'expense',
          payer: generated.entry.payer,
          total: v1.total,
          lines: generated.lines.map((line) => ('weight' in line ? { member: line.member, weightHundredths: 100 * line.weight } : line)),
        });
        expect(computeEffect(operationId, translated)).toStrictEqual(v1);
      }),
    );
  });
});
