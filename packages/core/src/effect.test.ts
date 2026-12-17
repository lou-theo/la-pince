// Cases marked “Spliit” are adapted from Spliit (https://github.com/spliit-app/spliit, src/lib/shares.test.ts at commit f293974),
// MIT License, Copyright (c) 2023 Sebastien Castiel.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { MAX_CENTS } from './amount.ts';
import { computeBalances } from './balances.ts';
import { computeEffect, type Effect } from './effect.ts';
import { entryV1Schema, type EntryV2, type FullEntry, fullEntrySchema, MAX_WEIGHT_HUNDREDTHS } from './entry.ts';
import { compareIds, type MemberId, type OperationId, operationIdSchema } from './ids.ts';
import { suggestTransfers } from './transfers.ts';

type Line = { member: string; amount: number } | { member: string; weight: number };

const id = (value: string): OperationId => operationIdSchema.parse(value);
const entry = (lines: Line[], total?: number): FullEntry => entryV1Schema.parse({ version: 1, kind: 'expense', payer: 'alice', lines, total });
const evenly = (total: number, members: string[]): FullEntry =>
  entry(
    members.map((member) => ({ member, weight: 1 })),
    total,
  );
const sharesOf = (effect: Effect): Record<string, number> => Object.fromEntries(effect.shares.map((share) => [share.member, share.amount]));
const sorted = (effect: Effect): number[] => effect.shares.map((share) => share.amount).toSorted((a, b) => a - b);

const memberPool = ['alice', 'bob', 'carol', 'dave', 'eve', 'frank', 'grace', 'heidi', 'ivan', 'judy', 'mallory', 'oscar', 'peggy'];
// Amounts and weights up to the given caps; small caps make equal remainders, and so the rotation, frequent.
const entriesUpTo = (maxAmount: number, maxWeight: number) =>
  fc
    .tuple(
      fc.uniqueArray(
        fc.record({
          member: fc.constantFrom(...memberPool),
          share: fc.oneof(
            fc.record({ amount: fc.integer({ min: 1, max: maxAmount }) }),
            fc.record({ weight: fc.integer({ min: 1, max: maxWeight }) }),
          ),
        }),
        { minLength: 1, maxLength: memberPool.length, selector: (line) => line.member },
      ),
      fc.integer({ min: 1, max: 100 * maxAmount }),
    )
    .map(([drawn, extra]) => {
      const generated = drawn.map(({ member, share }): Line => ({ member, ...share }));
      const fixed = generated.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
      return { lines: generated, entry: entry(generated, generated.some((line) => 'weight' in line) ? fixed + extra : undefined) };
    });
const entries = entriesUpTo(1_000_000, 1_000);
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
      direction: 'paid',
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
      direction: 'paid',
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

const entryV2 = (payer: string, total: number, lines: LineV2[], items?: Item[], coPayers?: CoPayer[]): FullEntry =>
  fullEntrySchema.parse({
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
  it('gives the leftover cent to the largest remainder, ties broken by the rotation of the operation id (e1)', () => {
    // Exact shares 27,0833 for alice, bob and carol, 18,75 for dave: the cent left goes to one of the three, alice first as hash("e1") % 4 = 3.
    const effect = computeEffect(
      id('e1'),
      entryV2('dave', 10000, everyoneAt(100, ['alice', 'bob', 'carol', 'dave']), [
        { label: 'Bouteille', amount: 2500, members: ['alice', 'bob', 'carol'] },
      ]),
    );
    expect(effect).toStrictEqual({
      payments: [{ member: 'dave', amount: 10000 }],
      direction: 'paid',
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

  const wineAndDessert = (first: Item, second: Item): FullEntry =>
    entryV2('alice', 7000, everyoneAt(100, ['alice', 'bob', 'carol', 'dave']), [first, second]);
  const wine = { label: 'Vin', amount: 1000, members: ['alice', 'bob', 'carol'] };
  const dessert = { label: 'Dessert', amount: 500, members: ['alice', 'bob', 'carol'] };

  it('gives each member their exact share when it is whole cents, though no separate amount splits evenly (e3)', () => {
    const effect = computeEffect(id('e3'), wineAndDessert(wine, dessert));
    // Wine 3,3333 and dessert 1,6667 each for alice, bob and carol, rest 13,75 each: 18,75 for the three, 13,75 for dave, nothing to round.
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

  it('never gives a leftover cent to a member whose exact share is whole', () => {
    // Exact shares 0,015 for alice and bob, 1,01 for carol: the cent left goes to alice or bob, never to carol, whose remainder is zero, though she is in the rotation as a member of the separate amounts.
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
    expect(sharesOf(effect)).toStrictEqual({ alice: 2, bob: 1, carol: 101 });
  });

  it('gives the leftover cents to the largest remainders, ahead of a member placed first by the rotation', () => {
    const effect = computeEffect(
      id('e1-1'),
      entryV2('dave', 10001, everyoneAt(100, ['alice', 'bob', 'carol', 'dave']), [{ amount: 2500, members: ['alice', 'bob', 'carol'] }]),
    );
    // Exact shares 27,085833 for alice, bob and carol, 18,7525 for dave: the two cents left go to two of the three, bob and carol as
    // hash("e1-1") % 4 = 1, never to dave, who comes before alice in that rotation.
    expect(sharesOf(effect)).toStrictEqual({ alice: 2708, bob: 2709, carol: 2709, dave: 1875 });
  });

  it('gives the same shares whatever the order of separate amounts on different members', () => {
    const forBobCarolDave = { ...dessert, members: ['bob', 'carol', 'dave'] };
    // Exact shares 17,0833 / 18,75 / 18,75 / 15,4167: the cent left goes to dave, the largest remainder.
    const expected = { alice: 1708, bob: 1875, carol: 1875, dave: 1542 };
    expect(sharesOf(computeEffect(id('e3'), wineAndDessert(wine, forBobCarolDave)))).toStrictEqual(expected);
    expect(sharesOf(computeEffect(id('e3'), wineAndDessert(forBobCarolDave, wine)))).toStrictEqual(expected);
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
      direction: 'paid',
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
    // Exact shares 0,0067 for alice, bob and carol: the two cents go by the rotation, bob then carol as hash("e8") % 3 = 1.
    expect(sharesOf(effect)).toStrictEqual({ bob: 1, carol: 1, dave: 100 });
  });

  // 20,00 of pizzas for four, a promo code of 15,00, 5,00 paid by moi.
  const pizzas = (discountMembers: string[], coPayers?: CoPayer[]): FullEntry =>
    entryV2(
      'moi',
      2000,
      everyoneAt(100, ['moi', 'basile', 'firmin', 'isidore']),
      [{ label: 'Code promo', amount: -1500, members: discountMembers }],
      coPayers,
    );

  it('takes a discount for everyone off each share and off what the payer paid', () => {
    const effect = computeEffect(id('r8'), pizzas(['moi', 'basile', 'firmin', 'isidore']));
    expect(effect).toStrictEqual({
      payments: [{ member: 'moi', amount: 500 }],
      direction: 'paid',
      countsAsSpending: true,
      total: 500,
      shares: [
        { member: 'basile', amount: 125 },
        { member: 'firmin', amount: 125 },
        { member: 'isidore', amount: 125 },
        { member: 'moi', amount: 125 },
      ],
    });
    expect(balancesOf(effect)).toStrictEqual({ moi: 375, basile: -125, firmin: -125, isidore: -125 });
  });

  it('gives a member a share below zero when their discount outweighs their share, the expense owing them the difference', () => {
    const effect = computeEffect(id('r9'), pizzas(['isidore']));
    expect(effect).toStrictEqual({
      payments: [{ member: 'moi', amount: 500 }],
      direction: 'paid',
      countsAsSpending: true,
      total: 500,
      shares: [
        { member: 'basile', amount: 500 },
        { member: 'firmin', amount: 500 },
        { member: 'isidore', amount: -1000 },
        { member: 'moi', amount: 500 },
      ],
    });
    expect(balancesOf(effect)).toStrictEqual({ moi: 0, basile: -500, firmin: -500, isidore: 1000 });
  });

  it('leaves out a member whose discount brings their share to zero exactly', () => {
    const effect = computeEffect(
      id('r10'),
      entryV2('moi', 2000, everyoneAt(100, ['moi', 'basile', 'firmin', 'isidore']), [{ amount: -500, members: ['isidore'] }]),
    );
    expect(effect.shares).toStrictEqual([
      { member: 'basile', amount: 500 },
      { member: 'firmin', amount: 500 },
      { member: 'moi', amount: 500 },
    ]);
    expect(effect.payments).toStrictEqual([{ member: 'moi', amount: 1500 }]);
  });

  it('takes the discounts off what the payer pays, never off what the co-payers paid', () => {
    const effect = computeEffect(id('r11'), pizzas(['moi', 'basile', 'firmin', 'isidore'], [{ member: 'basile', amount: 300 }]));
    expect(effect.payments).toStrictEqual([
      { member: 'basile', amount: 300 },
      { member: 'moi', amount: 200 },
    ]);
    expect(effect.total).toBe(500);
    expect(balancesOf(effect)).toStrictEqual({ moi: 75, basile: 175, firmin: -125, isidore: -125 });
  });

  it('rounds a share below zero down, the cent left going to a remainder in [0, 1)', () => {
    // Exact shares 3,00 for moi, -0,6667 for the three others: each gets -0,67 rounded down with a remainder of a third, and the cent left goes to
    // one of them by the rotation, as their remainders are equal. Rounded towards zero, the three would get -0,66 and the shares 1,02.
    const effect = computeEffect(
      id('r12'),
      entryV2('moi', 300, [{ member: 'moi', weightHundredths: 100 }], [{ amount: -200, members: ['basile', 'firmin', 'isidore'] }]),
    );
    expect(sorted(effect)).toStrictEqual([-67, -67, -66, 300]);
    expect(effect.total).toBe(100);
  });

  it('shares a separate amount and a discount on the same members as their difference', () => {
    // A bottle of 25,00 and 10,00 off for alice, bob and carol: 5,00 each, as a bottle of 15,00 would give them, the rest of 75,00 shared by four.
    const effect = computeEffect(
      id('e1'),
      entryV2('dave', 10000, everyoneAt(100, ['alice', 'bob', 'carol', 'dave']), [
        { amount: 2500, members: ['alice', 'bob', 'carol'] },
        { amount: -1000, members: ['alice', 'bob', 'carol'] },
      ]),
    );
    expect(sharesOf(effect)).toStrictEqual({ alice: 2375, bob: 2375, carol: 2375, dave: 1875 });
    expect(effect.total).toBe(9000);
  });

  it('stays exact with a discount leaving a cent paid on a total at the cap', () => {
    // Exact shares in cents 0,33 for alice, 3 333 333 333,33 for bob and -3 333 333 332,67 for carol: equal remainders, the cent paid goes to bob by the rotation, alice's 0 leaving her out.
    const effect = computeEffect(
      id('b3'),
      entryV2(
        'alice',
        MAX_CENTS,
        [
          { member: 'alice', weightHundredths: 100 },
          { member: 'bob', weightHundredths: 200 },
        ],
        [{ amount: -(MAX_CENTS - 1), members: ['alice', 'bob', 'carol'] }],
      ),
    );
    expect(effect.total).toBe(1);
    expect(effect.shares).toStrictEqual([
      { member: 'bob', amount: 3_333_333_334 },
      { member: 'carol', amount: -3_333_333_333 },
    ]);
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

  // A payer and co-payers, each with a number of parts out of 1 000; a co-payer drawn as the payer is dropped.
  const payers = fc.tuple(
    fc.constantFrom(...memberPool),
    fc.uniqueArray(fc.tuple(fc.constantFrom(...memberPool), fc.integer({ min: 1, max: 1_000 })), { maxLength: 3, selector: ([member]) => member }),
  );
  const entriesV2UpTo = (maxAmount: number, maxWeightHundredths: number) =>
    fc
      .tuple(
        fc.uniqueArray(
          fc.record({
            member: fc.constantFrom(...memberPool),
            share: fc.oneof(
              fc.record({ amount: fc.integer({ min: 1, max: maxAmount }) }),
              fc.record({ weightHundredths: fc.integer({ min: 1, max: maxWeightHundredths }) }),
            ),
          }),
          { maxLength: memberPool.length, selector: (line) => line.member },
        ),
        fc.array(
          fc.record({ amount: fc.integer({ min: 1, max: maxAmount }), members: fc.uniqueArray(fc.constantFrom(...memberPool), { minLength: 1 }) }),
          { maxLength: 5 },
        ),
        fc.integer({ min: 1, max: 100 * maxAmount }),
        payers,
      )
      .filter(([lines, generatedItems]) => lines.length > 0 || generatedItems.length > 0)
      .map(([drawn, generatedItems, extra, [payer, drawnCoPayers]]) => {
        const lines = drawn.map(({ member, share }): LineV2 => ({ member, ...share }));
        const coPaying = drawnCoPayers.filter(([member]) => member !== payer);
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
          total,
          entry: entryV2(payer, total, lines, generatedItems.length > 0 ? generatedItems : undefined, coPayers.length > 0 ? coPayers : undefined),
        };
      });
  const entriesV2 = fc.oneof(entriesV2UpTo(1_000_000, MAX_WEIGHT_HUNDREDTHS), entriesV2UpTo(10, 300));
  // One to three discounts, each a part of the total out of 1 000 × their number so that something is always paid, often enough to bring a share
  // below zero; the co-payers scaled down to stay below what is paid.
  const withDiscounts = (generated: fc.Arbitrary<{ lines: LineV2[]; items: Item[]; coPayers: CoPayer[]; total: number; entry: FullEntry }>) =>
    fc
      .tuple(
        generated,
        fc.array(fc.record({ part: fc.integer({ min: 1, max: 1_000 }), members: fc.uniqueArray(fc.constantFrom(...memberPool), { minLength: 1 }) }), {
          minLength: 1,
          maxLength: 3,
        }),
      )
      .map(([{ lines, items: separate, coPayers: drawnCoPayers, total, entry: drawn }, parts]) => {
        const discounts = parts
          .map(({ part, members }) => ({ amount: -Math.floor(((total - 1) * part) / (1_000 * parts.length)), members }))
          .filter((discount) => discount.amount < 0);
        const paid = total + discounts.reduce((sum, discount) => sum + discount.amount, 0);
        const coPayers = drawnCoPayers
          .map((coPayer) => ({ ...coPayer, amount: Math.floor((coPayer.amount * (paid - 1)) / Math.max(total - 1, 1)) }))
          .filter((coPayer) => coPayer.amount > 0);
        const items = [...separate, ...discounts];
        return {
          lines,
          items,
          coPayers,
          total,
          paid,
          entry: entryV2(drawn.payer, total, lines, items.length > 0 ? items : undefined, coPayers.length > 0 ? coPayers : undefined),
        };
      });
  const entriesWithDiscounts = fc.oneof(withDiscounts(entriesV2UpTo(1_000_000, MAX_WEIGHT_HUNDREDTHS)), withDiscounts(entriesV2UpTo(10, 300)));
  const entriesV2AndDiscounts = fc.oneof(entriesV2, entriesWithDiscounts);
  const items = fc.array(
    fc.record({ amount: fc.integer({ min: 1, max: 1_000_000 }), members: fc.uniqueArray(fc.constantFrom(...memberPool), { minLength: 1 }) }),
    { maxLength: 5 },
  );

  it('keeps each share strictly within a cent of the exact share, in every case', () => {
    const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
    // Fractions kept reduced, their denominator above zero, added one by one: a computation apart from the code's single denominator.
    const plus = ([n1, d1]: [bigint, bigint], [n2, d2]: [bigint, bigint]): [bigint, bigint] => {
      const n = n1 * d2 + n2 * d1;
      const d = d1 * d2;
      const common = gcd(n, d);
      const divisor = common < 0n ? -common : common;
      return [n / divisor, d / divisor];
    };
    fc.assert(
      fc.property(operationIds, entriesV2AndDiscounts, (operationId, generated) => {
        const total = generated.total;
        const totalWeight = generated.lines.reduce((sum, line) => sum + ('weightHundredths' in line ? line.weightHundredths : 0), 0);
        // The weights share what the fixed and separate amounts leave of the total; a discount comes off its members' shares only.
        const rest =
          total - [...generated.items, ...generated.lines].reduce((sum, part) => sum + ('amount' in part ? Math.max(part.amount, 0) : 0), 0);
        const exact = new Map<string, [bigint, bigint]>();
        const add = (member: string, fraction: [bigint, bigint]) => exact.set(member, plus(exact.get(member) ?? [0n, 1n], fraction));
        for (const line of generated.lines) {
          add(line.member, 'amount' in line ? [BigInt(line.amount), 1n] : [BigInt(rest) * BigInt(line.weightHundredths), BigInt(totalWeight)]);
        }
        for (const item of generated.items) {
          for (const member of item.members) {
            add(member, [BigInt(item.amount), BigInt(item.members.length)]);
          }
        }
        const shares = sharesOf(computeEffect(operationId, generated.entry));
        expect(Object.keys(shares).every((member) => exact.has(member))).toBe(true);
        for (const [member, [numerator, denominator]] of exact) {
          const gap = BigInt(shares[member] ?? 0) * denominator - numerator;
          expect(gap < denominator && gap > -denominator).toBe(true);
        }
      }),
      { numRuns: 1_000 },
    );
  });

  it.each([
    // 1 to 100 members, all different: the largest denominator, lcm(1..100) × the sum of the weights.
    ['the largest denominator', (index: number) => index + 1],
    // 100 members each, all different: the most members (10 000) and additions.
    ['the most members', () => 100],
  ])('computes the worst case for %s, every other cap reached, well within a second', (_, size) => {
    const members = (offset: number, count: number) => Array.from({ length: count }, (__, index) => `m${String(offset + index)}`);
    const separate = Array.from({ length: 100 }, (__, index) => ({ amount: 1_000_003 + index, members: members(100 * index, size(index)) }));
    // 100 weighted lines on yet other members, with distinct weights summing to 9 995 047, prime to every number up to 100: the denominator then
    // reaches lcm(1..100) × that sum, about 7e47, in the first case.
    const lines = members(10_000, 100).map((member, index) => ({ member, weightHundredths: MAX_WEIGHT_HUNDREDTHS - index - (index === 99 ? 3 : 0) }));
    const worst = entryV2('m0', MAX_CENTS, lines, separate);
    const start = performance.now();
    const effect = computeEffect(id('w1'), worst);
    const elapsed = performance.now() - start;
    expect(effect.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(MAX_CENTS);
    expect(elapsed).toBeLessThan(1_000);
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
              entriesV2AndDiscounts.map((generated) => generated.entry),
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

  it('splits what was paid, the total less the discounts, into whole non-zero shares, each payer paying something', () => {
    fc.assert(
      fc.property(operationIds, entriesWithDiscounts, (operationId, generated) => {
        const effect = computeEffect(operationId, generated.entry);
        expect(effect.total).toBe(generated.paid);
        expect(effect.payments.reduce((sum, payment) => sum + payment.amount, 0)).toBe(generated.paid);
        expect(effect.payments.every((payment) => Number.isInteger(payment.amount) && payment.amount > 0)).toBe(true);
        const payerIds = effect.payments.map((payment) => payment.member);
        expect(payerIds).toStrictEqual([...new Set(payerIds)].toSorted(compareIds));
        expect(effect.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(generated.paid);
        expect(effect.shares.every((share) => Number.isInteger(share.amount) && share.amount !== 0)).toBe(true);
        const ids = effect.shares.map((share) => share.member);
        expect(ids).toStrictEqual([...new Set(ids)].toSorted(compareIds));
      }),
      { numRuns: 1_000 },
    );
  });

  it('gives an entry without discounts the same effect as the rule before discounts, to the cent', () => {
    fc.assert(
      fc.property(operationIds, entriesV2, (operationId, generated) => {
        expect(computeEffect(operationId, generated.entry)).toStrictEqual(frozenEffectV2(operationId, generated.entry as EntryV2));
      }),
      { numRuns: 1_000 },
    );
  });

  it('gives the same effect whatever the order of the lines, of the co-payers, of the separate amounts and of the members of each', () => {
    fc.assert(
      fc.property(
        operationIds,
        entriesV2AndDiscounts.chain((generated) =>
          fc.tuple(
            fc.constant(generated),
            fc.shuffledSubarray(generated.lines, { minLength: generated.lines.length }),
            fc.tuple(...generated.items.map((item) => fc.shuffledSubarray(item.members, { minLength: item.members.length }))),
            fc.shuffledSubarray(generated.coPayers, { minLength: generated.coPayers.length }),
            fc.shuffledSubarray([...generated.items.keys()], { minLength: generated.items.length }),
          ),
        ),
        (operationId, [generated, lines, itemMembers, coPayers, itemOrder]) => {
          const shuffledItems = generated.items.map((item, index) => ({ ...item, members: itemMembers[index] }));
          const reordered = fullEntrySchema.parse({
            ...generated.entry,
            lines,
            ...(coPayers.length > 0 ? { coPayers } : {}),
            ...(generated.items.length > 0 ? { items: itemOrder.map((index) => shuffledItems[index]) } : {}),
          });
          expect(computeEffect(operationId, reordered)).toStrictEqual(computeEffect(operationId, generated.entry));
        },
      ),
    );
  });

  it('gives a version 1 with weights w and its version 2 with weights 100 × w the same effect to the cent', () => {
    fc.assert(
      fc.property(operationIds, fc.oneof(entries, entriesUpTo(10, 3)), (operationId, generated) => {
        const v1 = computeEffect(operationId, generated.entry);
        const translated = fullEntrySchema.parse({
          version: 2,
          kind: 'expense',
          payer: generated.entry.payer,
          total: v1.total,
          lines: generated.lines.map((line) => ('weight' in line ? { member: line.member, weightHundredths: 100 * line.weight } : line)),
        });
        expect(computeEffect(operationId, translated)).toStrictEqual(v1);
      }),
      { numRuns: 1_000 },
    );
  });

  describe('an income', () => {
    const income = (fields: object): FullEntry => fullEntrySchema.parse({ version: 1, kind: 'income', payer: 'basile', ...fields });
    const four = ['agathe', 'basile', 'gaspard', 'isidore'];
    /**
     * The income that gives back all that was paid of an expense: each payer receives what they paid, and each member gets back their own share, in
     * fixed amounts, a share below zero being a discount of the version 2.
     */
    const allGivenBack = (effect: Effect, version: 1 | 2): FullEntry => {
      const [payer, ...coPayers] = effect.payments;
      const lines = effect.shares.filter((share) => share.amount > 0);
      if (version === 1) {
        return income({ payer: payer?.member, total: effect.total, lines });
      }
      const discounts = effect.shares.filter((share) => share.amount < 0).map(({ member, amount }) => ({ amount, members: [member] }));
      return income({
        version: 2,
        payer: payer?.member,
        ...(coPayers.length > 0 ? { coPayers } : {}),
        total: lines.reduce((sum, line) => sum + line.amount, 0),
        lines,
        ...(discounts.length > 0 ? { items: discounts } : {}),
      });
    };
    const nonZero = (effects: Effect[]) => [...computeBalances(effects)].filter(([, balance]) => balance !== 0);

    it('puts what was received on who received it and gives each member their share, outside the total spent', () => {
      const effect = computeEffect(id('i1'), income({ total: 4000, lines: four.map((member) => ({ member, weight: 1 })) }));
      expect(effect).toStrictEqual({
        direction: 'received',
        countsAsSpending: false,
        payments: [{ member: 'basile', amount: 4000 }],
        total: 4000,
        shares: four.map((member) => ({ member, amount: 1000 })),
      });
      expect(Object.fromEntries(computeBalances([effect]))).toStrictEqual({ agathe: 1000, basile: -3000, gaspard: 1000, isidore: 1000 });
    });

    it('lightens an expense of 120,00 paid by basile for four by the 40,00 he got back', () => {
      const chalet = computeEffect(id('e1'), entryV1Schema.parse({ ...evenly(12000, four), payer: 'basile' }));
      const refund = computeEffect(id('i1'), income({ total: 4000, lines: four.map((member) => ({ member, weight: 1 })) }));
      expect(Object.fromEntries(computeBalances([chalet, refund]))).toStrictEqual({ agathe: -2000, basile: 6000, gaspard: -2000, isidore: -2000 });
    });

    it('gives back a share below zero through a discount of the version 2: 5,00 paid for pizzas of 20,00, the code of 15,00 for agathe alone', () => {
      const pizzasOfAgathe = computeEffect(
        id('e1'),
        entryV2('basile', 2000, everyoneAt(100, ['agathe', 'basile', 'gaspard']), [{ amount: -1500, members: ['agathe'] }]),
      );
      const refund = computeEffect(id('i1'), allGivenBack(pizzasOfAgathe, 2));
      expect(refund.total).toBe(500);
      expect(refund.shares).toStrictEqual(pizzasOfAgathe.shares);
      expect(nonZero([pizzasOfAgathe, refund])).toStrictEqual([]);
    });

    it('brings the balances back to the cent once all that was paid is given back to who paid, in both versions', () => {
      fc.assert(
        fc.property(operationIds, operationIds, entries, (operationId, incomeId, generated) => {
          const effect = computeEffect(operationId, generated.entry);
          for (const version of [1, 2] as const) {
            expect(nonZero([effect, computeEffect(incomeId, allGivenBack(effect, version))])).toStrictEqual([]);
          }
        }),
      );
      fc.assert(
        fc.property(operationIds, operationIds, entriesV2AndDiscounts, (operationId, incomeId, generated) => {
          const effect = computeEffect(operationId, generated.entry);
          expect(nonZero([effect, computeEffect(incomeId, allGivenBack(effect, 2))])).toStrictEqual([]);
        }),
        { numRuns: 1_000 },
      );
    });

    it('splits like an expense entered alike, every balance being the opposite', () => {
      fc.assert(
        fc.property(operationIds, fc.oneof(entries, entriesV2AndDiscounts), (operationId, generated) => {
          const spent = computeEffect(operationId, generated.entry);
          const received = computeEffect(operationId, fullEntrySchema.parse({ ...generated.entry, kind: 'income' }));
          expect(received).toStrictEqual({ ...spent, direction: 'received', countsAsSpending: false });
          expect(nonZero([spent, received])).toStrictEqual([]);
        }),
      );
    });
  });
});

// The version 2 effect as it stood before discounts, copied as is and never to change: an entry without discount keeps this effect to the cent.
function frozenEffectV2(operationId: OperationId, frozen: EntryV2): Effect {
  const hash = (value: string): number => {
    let result = 0x811c9dc5;
    for (let index = 0; index < value.length; index++) {
      result ^= value.charCodeAt(index);
      result = Math.imul(result, 0x01000193);
    }
    return result >>> 0;
  };
  const rotation = (seed: string, count: number): ((index: number) => number) => {
    const offset = hash(seed) % count;
    return (index) => (index - offset + count) % count;
  };
  const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
  const byMember = (a: { member: MemberId }, b: { member: MemberId }): number => compareIds(a.member, b.member);
  const items = frozen.items ?? [];
  const weighted = frozen.lines.flatMap((line) => ('weightHundredths' in line ? [line] : []));
  const fixedTotal = frozen.lines.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);
  const rest = BigInt(frozen.total - items.reduce((sum, item) => sum + item.amount, 0) - fixedTotal);
  const totalWeight = BigInt(weighted.reduce((sum, line) => sum + line.weightHundredths, 0));
  const denominator = items.reduce(
    (lcm, item) => {
      const count = BigInt(item.members.length);
      return (lcm * count) / gcd(lcm, count);
    },
    weighted.length > 0 ? totalWeight : 1n,
  );
  const exact = new Map<MemberId, bigint>();
  const add = (member: MemberId, numerator: bigint): void => {
    exact.set(member, (exact.get(member) ?? 0n) + numerator);
  };
  for (const line of frozen.lines) {
    add(line.member, 'amount' in line ? BigInt(line.amount) * denominator : rest * BigInt(line.weightHundredths) * (denominator / totalWeight));
  }
  for (const item of items) {
    const part = BigInt(item.amount) * (denominator / BigInt(item.members.length));
    for (const member of item.members) {
      add(member, part);
    }
  }
  const inRotation = new Set([...weighted.map((line) => line.member), ...items.flatMap((item) => item.members)]);
  const candidates = [...exact].filter(([member]) => inRotation.has(member)).toSorted(([a], [b]) => compareIds(a, b));
  const place = rotation(operationId, Math.max(candidates.length, 1));
  const floors = new Map([...exact].map(([member, numerator]) => [member, numerator / denominator]));
  const left = BigInt(frozen.total) - [...floors.values()].reduce((sum, floor) => sum + floor, 0n);
  const extra = new Set(
    candidates
      .map(([member, numerator], index) => ({ member, remainder: numerator % denominator, rotated: place(index) }))
      .toSorted((a, b) => (a.remainder === b.remainder ? a.rotated - b.rotated : a.remainder < b.remainder ? 1 : -1))
      .slice(0, Number(left))
      .map((part) => part.member),
  );
  const coPayers = frozen.coPayers ?? [];
  const paidByPayer = frozen.total - coPayers.reduce((sum, coPayer) => sum + coPayer.amount, 0);
  const sums = new Map<MemberId, number>();
  for (const [member, floor] of floors) {
    sums.set(member, (sums.get(member) ?? 0) + Number(floor + (extra.has(member) ? 1n : 0n)));
  }
  return {
    payments: [{ member: frozen.payer, amount: paidByPayer }, ...coPayers].toSorted(byMember),
    direction: 'paid',
    countsAsSpending: true,
    total: frozen.total,
    shares: [...sums]
      .filter(([, amount]) => amount > 0)
      .map(([member, amount]) => ({ member, amount }))
      .toSorted(byMember),
  } as unknown as Effect;
}
