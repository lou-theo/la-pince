// Cases marked “Spliit” are adapted from Spliit (https://github.com/spliit-app/spliit, src/lib/balances.test.ts at commit f293974),
// MIT License, Copyright (c) 2023 Sebastien Castiel.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import corpus from '../fixtures/tricount-demo.json' with { type: 'json' };
import { type Balance, computeBalances } from './balances.ts';
import { computeEffect, type Effect } from './effect.ts';
import { fullEntrySchema } from './entry.ts';
import { honouredReferents, type SettlingMember } from './guests.ts';
import { compareIds, type MemberId, memberIdSchema, operationIdSchema } from './ids.ts';
import { type SuggestedTransfer, suggestTransfers } from './transfers.ts';
import { convertTricount } from './tricount.ts';

const evenly = (operationId: string, payer: string, total: number, members: string[]): Effect =>
  computeEffect(
    operationIdSchema.parse(operationId),
    fullEntrySchema.parse({ version: 1, kind: 'expense', payer, total, lines: members.map((member) => ({ member, weight: 1 })) }),
  );
const reimbursement = (operationId: string, from: string, to: string, amount: number): Effect =>
  computeEffect(
    operationIdSchema.parse(operationId),
    fullEntrySchema.parse({ version: 1, kind: 'reimbursement', payer: from, lines: [{ member: to, amount }] }),
  );
const recorded = (transfers: SuggestedTransfer[]): Effect[] =>
  transfers.map(({ from, to, amount }, index) => reimbursement(`transfer-${String(index)}`, from, to, amount));
const balancesOf = (entries: [string, number][]): Map<MemberId, Balance> =>
  new Map(entries.map(([member, balance]) => [memberIdSchema.parse(member), balance]));
const apply = (balances: Map<MemberId, Balance>, transfers: SuggestedTransfer[]): Map<MemberId, Balance> => {
  const after = new Map(balances);
  for (const { from, to, amount } of transfers) {
    after.set(from, (after.get(from) ?? 0) + amount);
    after.set(to, (after.get(to) ?? 0) - amount);
  }
  return after;
};

const members = ['alice', 'bob', 'carol', 'dave', 'eve', 'frank', 'grace', 'heidi', 'ivan', 'judy', 'mallory', 'oscar', 'peggy'];
const anyBalances = fc
  .uniqueArray(fc.constantFrom(...members), { minLength: 1, maxLength: members.length })
  .chain((ids) =>
    fc.tuple(fc.constant(ids), fc.array(fc.integer({ min: -1_000_000, max: 1_000_000 }), { minLength: ids.length - 1, maxLength: ids.length - 1 })),
  )
  .map(([ids, values]) =>
    balancesOf(ids.map((member, index) => [member, index < values.length ? (values[index] ?? 0) : -values.reduce((sum, value) => sum + value, 0)])),
  );

describe('suggestTransfers', () => {
  it('brings every balance to zero once the suggestions are recorded (Spliit)', () => {
    const expenses = [
      evenly('e1', 'alice', 500000, ['alice', 'bob', 'carol']),
      evenly('e2', 'bob', 12345, ['alice', 'bob', 'carol']),
      evenly('e3', 'carol', 999, ['alice', 'bob']),
    ];
    const transfers = suggestTransfers(computeBalances(expenses));
    expect(transfers.length).toBeGreaterThan(0);
    expect([...computeBalances([...expenses, ...recorded(transfers)]).values()].every((balance) => balance === 0)).toBe(true);
  });

  it('leaves no further transfer to suggest once they are recorded (Spliit)', () => {
    const expenses = [evenly('e1', 'alice', 7777, ['alice', 'bob'])];
    const transfers = suggestTransfers(computeBalances(expenses));
    expect(suggestTransfers(computeBalances([...expenses, ...recorded(transfers)]))).toStrictEqual([]);
  });

  it('pairs the first creditor with the last debtor, by member id', () => {
    const balances = balancesOf([
      ['alice', 3000],
      ['bob', 1000],
      ['carol', -1000],
      ['dave', -3000],
    ]);
    expect(suggestTransfers(balances)).toStrictEqual([
      { from: 'dave', to: 'alice', amount: 3000 },
      { from: 'carol', to: 'bob', amount: 1000 },
    ]);
  });

  it('suggests nothing when everyone is settled', () => {
    expect(suggestTransfers(balancesOf([['alice', 0]]))).toStrictEqual([]);
  });

  it('refuses balances that do not sum to zero', () => {
    expect(() => suggestTransfers(balancesOf([['alice', 1]]))).toThrow('Balances must sum to zero.');
  });

  it('settles everyone in at most one transfer fewer than the members owed or owing', () => {
    fc.assert(
      fc.property(anyBalances, (generated) => {
        const transfers = suggestTransfers(generated);
        expect([...apply(generated, transfers).values()].every((balance) => balance === 0)).toBe(true);
        expect(transfers.every((transfer) => Number.isInteger(transfer.amount) && transfer.amount > 0)).toBe(true);
        const open = [...generated.values()].filter((balance) => balance !== 0).length;
        expect(transfers.length).toBeLessThanOrEqual(Math.max(open - 1, 0));
      }),
    );
  });

  it('keeps the other suggestions once any one of them is recorded', () => {
    fc.assert(
      fc.property(anyBalances, fc.nat(), (generated, pick) => {
        const transfers = suggestTransfers(generated);
        fc.pre(transfers.length > 0);
        const done = transfers[pick % transfers.length];
        if (done === undefined) {
          return;
        }
        expect(suggestTransfers(apply(generated, [done]))).toStrictEqual(transfers.filter((transfer) => transfer !== done));
      }),
    );
  });
});

const guestsOf = (pairs: [string, string][]): Map<MemberId, MemberId> =>
  new Map(pairs.map(([guest, member]) => [memberIdSchema.parse(guest), memberIdSchema.parse(member)]));
const isGreedy = (transfer: SuggestedTransfer) => !Object.hasOwn(transfer, 'guest');

describe('suggestTransfers with guests', () => {
  it('settles a guest with their member alone, who carries the guest in the transfers of the others', () => {
    const balances = balancesOf([
      ['alice', 3000],
      ['bob', -1000],
      ['carol', -1500],
      ['gail', -500],
    ]);
    expect(suggestTransfers(balances, guestsOf([['gail', 'bob']]))).toStrictEqual([
      { from: 'gail', to: 'bob', amount: 500, guest: 'gail' },
      { from: 'carol', to: 'alice', amount: 1500 },
      { from: 'bob', to: 'alice', amount: 1500 },
    ]);
  });

  it('has the member pay a guest who is owed, and receive from the group what the guest was owed', () => {
    const balances = balancesOf([
      ['alice', -3000],
      ['bob', 1000],
      ['gail', 2000],
    ]);
    expect(suggestTransfers(balances, guestsOf([['gail', 'bob']]))).toStrictEqual([
      { from: 'bob', to: 'gail', amount: 2000, guest: 'gail' },
      { from: 'alice', to: 'bob', amount: 3000 },
    ]);
  });

  it('leaves a member out of the greedy part once their guest brings them to zero', () => {
    const balances = balancesOf([
      ['alice', 1000],
      ['bob', 500],
      ['carol', -500],
      ['gail', -1000],
    ]);
    expect(suggestTransfers(balances, guestsOf([['gail', 'alice']]))).toStrictEqual([
      { from: 'gail', to: 'alice', amount: 1000, guest: 'gail' },
      { from: 'carol', to: 'bob', amount: 500 },
    ]);
  });

  it('suggests nothing for a settled guest, whose member settles alone', () => {
    const balances = balancesOf([
      ['alice', 700],
      ['bob', -700],
      ['gail', 0],
    ]);
    expect(suggestTransfers(balances, guestsOf([['gail', 'bob']]))).toStrictEqual(suggestTransfers(balances));
  });

  it('counts at zero a guest or a member missing from the balances, which leave out a member without operations', () => {
    expect(
      suggestTransfers(
        balancesOf([
          ['alice', 500],
          ['gail', -500],
        ]),
        guestsOf([['gail', 'bob']]),
      ),
    ).toStrictEqual([
      { from: 'gail', to: 'bob', amount: 500, guest: 'gail' },
      { from: 'bob', to: 'alice', amount: 500 },
    ]);
    const balances = balancesOf([
      ['alice', 500],
      ['bob', -500],
    ]);
    expect(suggestTransfers(balances, guestsOf([['hal', 'alice']]))).toStrictEqual(suggestTransfers(balances));
  });

  it('orders the transfers of guests first, by guest id, then the greedy ones', () => {
    const balances = balancesOf([
      ['alice', 1000],
      ['bob', -600],
      ['hal', -300],
      ['gail', -100],
    ]);
    expect(
      suggestTransfers(
        balances,
        guestsOf([
          ['hal', 'alice'],
          ['gail', 'bob'],
        ]),
      ),
    ).toStrictEqual([
      { from: 'gail', to: 'bob', amount: 100, guest: 'gail' },
      { from: 'hal', to: 'alice', amount: 300, guest: 'hal' },
      { from: 'bob', to: 'alice', amount: 700 },
    ]);
  });

  // `honouredReferents` already drops these; the map may still arrive raw.
  it('treats as an ordinary member a guest settling with itself, in a cycle, or with a guest, who keeps their own member', () => {
    const balances = balancesOf([
      ['a', -300],
      ['b', -200],
      ['c', 100],
      ['d', 400],
    ]);
    expect(suggestTransfers(balances, guestsOf([['a', 'a']]))).toStrictEqual(suggestTransfers(balances));
    expect(
      suggestTransfers(
        balances,
        guestsOf([
          ['a', 'b'],
          ['b', 'a'],
        ]),
      ),
    ).toStrictEqual(suggestTransfers(balances));
    const chain = guestsOf([
      ['a', 'b'],
      ['b', 'c'],
    ]);
    expect(suggestTransfers(balances, chain)).toStrictEqual([
      { from: 'b', to: 'c', amount: 200, guest: 'b' },
      { from: 'c', to: 'd', amount: 100 },
      { from: 'a', to: 'd', amount: 300 },
    ]);
    const settling = (member: string, settlesWith?: string): SettlingMember => ({
      id: memberIdSchema.parse(member),
      settlesWith: settlesWith === undefined ? undefined : memberIdSchema.parse(settlesWith),
    });
    expect(suggestTransfers(balances, honouredReferents([settling('a', 'b'), settling('b', 'c'), settling('c'), settling('d')]))).toStrictEqual(
      suggestTransfers(balances, chain),
    );
  });

  it('is the greedy settlement alone, object for object, without guests', () => {
    const balances = balancesOf([
      ['alice', 300],
      ['bob', -100],
      ['carol', -200],
    ]);
    expect(suggestTransfers(balances, new Map())).toStrictEqual(suggestTransfers(balances));
    expect(suggestTransfers(balances).every(isGreedy)).toBe(true);
  });

  it('refuses balances that do not sum to zero, guests or not', () => {
    expect(() => suggestTransfers(balancesOf([['alice', 1]]), guestsOf([['alice', 'bob']]))).toThrow('Balances must sum to zero.');
  });

  // Members with or without a member to settle with, as a phone reads them: some unknown ('zoe'), some missing from the balances, some in a chain.
  const withGuests = anyBalances.chain((generated) =>
    fc.tuple(...members.map(() => fc.option(fc.constantFrom(...members, 'zoe'), { freq: 3, nil: undefined }))).map((settlesWith) => ({
      generated,
      referents: honouredReferents(
        members.map((member, index) => {
          const target = settlesWith[index];
          return { id: memberIdSchema.parse(member), settlesWith: target === undefined ? undefined : memberIdSchema.parse(target) };
        }),
      ),
    })),
  );

  it('settles everyone in whole, positive amounts', () => {
    fc.assert(
      fc.property(withGuests, ({ generated, referents }) => {
        const transfers = suggestTransfers(generated, referents);
        expect([...apply(generated, transfers).values()].every((balance) => balance === 0)).toBe(true);
        expect(transfers.every((transfer) => Number.isInteger(transfer.amount) && transfer.amount > 0)).toBe(true);
      }),
    );
  });

  it('gives each guest owing or owed exactly one transfer, marked, with their member, of their whole balance, guests first', () => {
    fc.assert(
      fc.property(withGuests, ({ generated, referents }) => {
        const transfers = suggestTransfers(generated, referents);
        const expected = [...referents]
          .toSorted(([a], [b]) => compareIds(a, b))
          .flatMap(([guest, member]) => {
            const balance = generated.get(guest) ?? 0;
            if (balance === 0) {
              return [];
            }
            return [balance < 0 ? { from: guest, to: member, amount: -balance, guest } : { from: member, to: guest, amount: balance, guest }];
          });
        expect(transfers.filter((transfer) => !isGreedy(transfer))).toStrictEqual(expected);
        expect(transfers.slice(0, expected.length)).toStrictEqual(expected);
        for (const guest of referents.keys()) {
          expect(transfers.filter((transfer) => transfer.from === guest || transfer.to === guest)).toStrictEqual(
            expected.filter((transfer) => transfer.guest === guest),
          );
        }
      }),
    );
  });

  it('is the greedy settlement of the balances with each guest added to their member', () => {
    fc.assert(
      fc.property(withGuests, ({ generated, referents }) => {
        const merged = new Map(generated);
        for (const [guest, member] of referents) {
          merged.set(member, (merged.get(member) ?? 0) + (merged.get(guest) ?? 0));
          merged.delete(guest);
        }
        expect(suggestTransfers(generated, referents).filter(isGreedy)).toStrictEqual(suggestTransfers(merged));
        expect(suggestTransfers(generated, new Map())).toStrictEqual(suggestTransfers(generated));
      }),
    );
  });

  it('keeps the other suggestions once any one of them is recorded', () => {
    fc.assert(
      fc.property(withGuests, fc.nat(), ({ generated, referents }, pick) => {
        const transfers = suggestTransfers(generated, referents);
        fc.pre(transfers.length > 0);
        const done = transfers[pick % transfers.length];
        if (done === undefined) {
          return;
        }
        expect(suggestTransfers(apply(generated, [done]), referents)).toStrictEqual(transfers.filter((transfer) => transfer !== done));
      }),
    );
  });

  it('keeps the transfers of the group when a guest and their member pay each other any amount', () => {
    fc.assert(
      fc.property(withGuests, fc.nat(), fc.integer({ min: 1, max: 3_000_000 }), fc.boolean(), ({ generated, referents }, pick, amount, byGuest) => {
        const pairs = [...referents];
        fc.pre(pairs.length > 0);
        const pair = pairs[pick % pairs.length];
        if (pair === undefined) {
          return;
        }
        const [guest, member] = pair;
        const paid = apply(generated, [byGuest ? { from: guest, to: member, amount } : { from: member, to: guest, amount }]);
        const before = suggestTransfers(generated, referents);
        const after = suggestTransfers(paid, referents);
        expect(after.filter(isGreedy)).toStrictEqual(before.filter(isGreedy));
        const left = paid.get(guest) ?? 0;
        expect(
          after.filter((transfer) => transfer.guest === guest).map((transfer) => (transfer.from === guest ? -transfer.amount : transfer.amount)),
        ).toStrictEqual(left === 0 ? [] : [left]);
      }),
    );
  });
});

describe('suggestTransfers with guests, on the demo corpus', () => {
  const group = convertTricount(corpus);
  const effects = group.operations.map((operation) => computeEffect(operation.id, operation.entry));
  const ids = new Map(group.members.map(({ id, name }) => [name, id]));
  const names = new Map(group.members.map(({ id, name }) => [id, name]));
  const idOf = (name: string): MemberId => ids.get(name) ?? memberIdSchema.parse(name);
  const nameOf = (id: MemberId): string => names.get(id) ?? id;
  const settlesWith = (pairs: [string, string][]) => new Map(pairs.map(([guest, member]) => [idOf(guest), idOf(member)]));
  // Each transfer as [from, to, cents], with the guest's name last on a guest's transfer.
  const named = (transfers: SuggestedTransfer[]) =>
    transfers.map(({ from, to, amount, guest }) =>
      guest === undefined ? [nameOf(from), nameOf(to), amount] : [nameOf(from), nameOf(to), amount, nameOf(guest)],
    );

  // Balances of the corpus in cents, checked in tricount.test.ts: Agathe -9910, Basile 4576, Capucine -5541, Désiré -4690, Eulalie 6680,
  // Firmin -300, Gaspard 13923, Honorine -2499, Isidore -384, Joséphine 3548, Léandre -4092, Mélusine -1, Octave 0, Philibert -1310.
  // Member ids sort Basile, Honorine, Firmin, Eulalie, Gaspard, Joséphine, Capucine, Agathe, Léandre, Désiré, Octave, Isidore, Mélusine, Philibert:
  // creditors in that order, debtors in the reverse one.
  const greedy = [
    ['Philibert', 'Basile', 1310],
    ['Mélusine', 'Basile', 1],
    ['Isidore', 'Basile', 384],
    ['Désiré', 'Basile', 2881],
    ['Désiré', 'Eulalie', 1809],
    ['Léandre', 'Eulalie', 4092],
    ['Agathe', 'Eulalie', 779],
    ['Agathe', 'Gaspard', 9131],
    ['Capucine', 'Gaspard', 4792],
    ['Capucine', 'Joséphine', 749],
    ['Firmin', 'Joséphine', 300],
    ['Honorine', 'Joséphine', 2499],
  ];
  const cases: { label: string; pairs: [string, string][]; expected: (string | number)[][] }[] = [
    { label: 'no guest', pairs: [], expected: greedy },
    {
      // Agathe carries -9910 - 384 = -10294.
      label: 'Isidore with Agathe',
      pairs: [['Isidore', 'Agathe']],
      expected: [
        ['Isidore', 'Agathe', 384, 'Isidore'],
        ['Philibert', 'Basile', 1310],
        ['Mélusine', 'Basile', 1],
        ['Désiré', 'Basile', 3265],
        ['Désiré', 'Eulalie', 1425],
        ['Léandre', 'Eulalie', 4092],
        ['Agathe', 'Eulalie', 1163],
        ['Agathe', 'Gaspard', 9131],
        ['Capucine', 'Gaspard', 4792],
        ['Capucine', 'Joséphine', 749],
        ['Firmin', 'Joséphine', 300],
        ['Honorine', 'Joséphine', 2499],
      ],
    },
    {
      // Agathe carries -9910 - 1310 = -11220.
      label: 'Philibert with Agathe',
      pairs: [['Philibert', 'Agathe']],
      expected: [
        ['Philibert', 'Agathe', 1310, 'Philibert'],
        ['Mélusine', 'Basile', 1],
        ['Isidore', 'Basile', 384],
        ['Désiré', 'Basile', 4191],
        ['Désiré', 'Eulalie', 499],
        ['Léandre', 'Eulalie', 4092],
        ['Agathe', 'Eulalie', 2089],
        ['Agathe', 'Gaspard', 9131],
        ['Capucine', 'Gaspard', 4792],
        ['Capucine', 'Joséphine', 749],
        ['Firmin', 'Joséphine', 300],
        ['Honorine', 'Joséphine', 2499],
      ],
    },
    {
      // Agathe carries -9910 - 1310 - 1 = -11221; Mélusine's id sorts before Philibert's.
      label: 'Philibert and Mélusine with Agathe',
      pairs: [
        ['Philibert', 'Agathe'],
        ['Mélusine', 'Agathe'],
      ],
      expected: [
        ['Mélusine', 'Agathe', 1, 'Mélusine'],
        ['Philibert', 'Agathe', 1310, 'Philibert'],
        ['Isidore', 'Basile', 384],
        ['Désiré', 'Basile', 4192],
        ['Désiré', 'Eulalie', 498],
        ['Léandre', 'Eulalie', 4092],
        ['Agathe', 'Eulalie', 2090],
        ['Agathe', 'Gaspard', 9131],
        ['Capucine', 'Gaspard', 4792],
        ['Capucine', 'Joséphine', 749],
        ['Firmin', 'Joséphine', 300],
        ['Honorine', 'Joséphine', 2499],
      ],
    },
    {
      // Agathe carries -11220, Gaspard 13923 - 1 = 13922.
      label: 'Philibert with Agathe, Mélusine with Gaspard',
      pairs: [
        ['Philibert', 'Agathe'],
        ['Mélusine', 'Gaspard'],
      ],
      expected: [
        ['Mélusine', 'Gaspard', 1, 'Mélusine'],
        ['Philibert', 'Agathe', 1310, 'Philibert'],
        ['Isidore', 'Basile', 384],
        ['Désiré', 'Basile', 4192],
        ['Désiré', 'Eulalie', 498],
        ['Léandre', 'Eulalie', 4092],
        ['Agathe', 'Eulalie', 2090],
        ['Agathe', 'Gaspard', 9130],
        ['Capucine', 'Gaspard', 4792],
        ['Capucine', 'Joséphine', 749],
        ['Firmin', 'Joséphine', 300],
        ['Honorine', 'Joséphine', 2499],
      ],
    },
    { label: 'Octave, settled, with Agathe', pairs: [['Octave', 'Agathe']], expected: greedy },
    {
      // Agathe carries -9911.
      label: 'Mélusine, at one cent, with Agathe',
      pairs: [['Mélusine', 'Agathe']],
      expected: [
        ['Mélusine', 'Agathe', 1, 'Mélusine'],
        ['Philibert', 'Basile', 1310],
        ['Isidore', 'Basile', 384],
        ['Désiré', 'Basile', 2882],
        ['Désiré', 'Eulalie', 1808],
        ['Léandre', 'Eulalie', 4092],
        ['Agathe', 'Eulalie', 780],
        ['Agathe', 'Gaspard', 9131],
        ['Capucine', 'Gaspard', 4792],
        ['Capucine', 'Joséphine', 749],
        ['Firmin', 'Joséphine', 300],
        ['Honorine', 'Joséphine', 2499],
      ],
    },
    {
      // Gaspard carries 13923 + 3548 = 17471 and pays Joséphine.
      label: 'Joséphine, owed, with Gaspard',
      pairs: [['Joséphine', 'Gaspard']],
      expected: [
        ['Gaspard', 'Joséphine', 3548, 'Joséphine'],
        ['Philibert', 'Basile', 1310],
        ['Mélusine', 'Basile', 1],
        ['Isidore', 'Basile', 384],
        ['Désiré', 'Basile', 2881],
        ['Désiré', 'Eulalie', 1809],
        ['Léandre', 'Eulalie', 4092],
        ['Agathe', 'Eulalie', 779],
        ['Agathe', 'Gaspard', 9131],
        ['Capucine', 'Gaspard', 5541],
        ['Firmin', 'Gaspard', 300],
        ['Honorine', 'Gaspard', 2499],
      ],
    },
    {
      // Octave, settled, carries -1310.
      label: 'Philibert with Octave, settled',
      pairs: [['Philibert', 'Octave']],
      expected: [
        ['Philibert', 'Octave', 1310, 'Philibert'],
        ['Mélusine', 'Basile', 1],
        ['Isidore', 'Basile', 384],
        ['Octave', 'Basile', 1310],
        ['Désiré', 'Basile', 2881],
        ['Désiré', 'Eulalie', 1809],
        ['Léandre', 'Eulalie', 4092],
        ['Agathe', 'Eulalie', 779],
        ['Agathe', 'Gaspard', 9131],
        ['Capucine', 'Gaspard', 4792],
        ['Capucine', 'Joséphine', 749],
        ['Firmin', 'Joséphine', 300],
        ['Honorine', 'Joséphine', 2499],
      ],
    },
    {
      // Joséphine, owed 3548, carries 3548 - 4690 = -1142 and turns debtor.
      label: 'Désiré with Joséphine, who turns debtor',
      pairs: [['Désiré', 'Joséphine']],
      expected: [
        ['Désiré', 'Joséphine', 4690, 'Désiré'],
        ['Philibert', 'Basile', 1310],
        ['Mélusine', 'Basile', 1],
        ['Isidore', 'Basile', 384],
        ['Léandre', 'Basile', 2881],
        ['Léandre', 'Eulalie', 1211],
        ['Agathe', 'Eulalie', 5469],
        ['Agathe', 'Gaspard', 4441],
        ['Capucine', 'Gaspard', 5541],
        ['Joséphine', 'Gaspard', 1142],
        ['Firmin', 'Gaspard', 300],
        ['Honorine', 'Gaspard', 2499],
      ],
    },
  ];

  it.each(cases)('$label: suggests these transfers, to the cent', ({ pairs, expected }) => {
    expect(named(suggestTransfers(computeBalances(effects), settlesWith(pairs)))).toStrictEqual(expected);
  });

  const fromBothEnds = (transfers: SuggestedTransfer[]) =>
    transfers
      .map((_, index) => (index % 2 === 0 ? index / 2 : transfers.length - 1 - (index - 1) / 2))
      .flatMap((index) => transfers.slice(index, index + 1));
  // As rendered (guests first), reversed, guests last, from both ends.
  const orders: ((transfers: SuggestedTransfer[]) => SuggestedTransfer[])[] = [
    (transfers) => transfers,
    (transfers) => transfers.toReversed(),
    (transfers) => [...transfers.filter(isGreedy), ...transfers.filter((transfer) => !isGreedy(transfer))],
    fromBothEnds,
  ];

  it.each(cases)('$label: keeps the next suggestions as each one is recorded, in four orders', ({ pairs }) => {
    const guests = settlesWith(pairs);
    const transfers = suggestTransfers(computeBalances(effects), guests);
    for (const order of orders) {
      const history = [...effects];
      let left = transfers;
      for (const done of order(transfers)) {
        history.push(reimbursement(`settle-${String(history.length)}`, done.from, done.to, done.amount));
        left = left.filter((transfer) => transfer !== done);
        expect(suggestTransfers(computeBalances(history), guests)).toStrictEqual(left);
      }
      expect([...computeBalances(history).values()].every((balance) => balance === 0)).toBe(true);
    }
  });

  describe('Philibert with Agathe', () => {
    const guests = settlesWith([['Philibert', 'Agathe']]);
    const before = named(suggestTransfers(computeBalances(effects), guests));
    const withPayment = (from: string, to: string, amount: number) =>
      named(suggestTransfers(computeBalances([...effects, reimbursement('paid', idOf(from), idOf(to), amount)]), guests));

    it.each([
      { amount: 500, guest: [['Philibert', 'Agathe', 810, 'Philibert']] },
      { amount: 1310, guest: [] },
      { amount: 1400, guest: [['Agathe', 'Philibert', 90, 'Philibert']] },
    ])('Philibert pays Agathe $amount cents: the guest transfer is what is left, the others unchanged', ({ amount, guest }) => {
      expect(withPayment('Philibert', 'Agathe', amount)).toStrictEqual([...guest, ...before.slice(1)]);
    });

    it('Agathe pays Gaspard part of what she owes him: only that transfer shrinks', () => {
      expect(withPayment('Agathe', 'Gaspard', 5000)).toStrictEqual(
        before.map((transfer) => (transfer[0] === 'Agathe' && transfer[1] === 'Gaspard' ? ['Agathe', 'Gaspard', 4131] : transfer)),
      );
    });
  });
});
