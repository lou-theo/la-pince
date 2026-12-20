import { describe, expect, it } from 'vitest';

import { computeBalances } from './balances.ts';
import { balanceStandings, countedEffects, type CurrentVersion } from './counted.ts';
import { computeEffect } from './effect.ts';
import { entrySchema } from './entry.ts';
import { operationIdSchema } from './ids.ts';

const id = (value: string) => operationIdSchema.parse(value);
// An expense of 30.00 € paid by Agathe, shared with Basile.
const expense = (operation: string): CurrentVersion => ({
  id: id(operation),
  entry: entrySchema.parse({
    version: 1,
    kind: 'expense',
    payer: 'agathe',
    total: 3000,
    lines: [
      { member: 'agathe', weight: 1 },
      { member: 'basile', weight: 1 },
    ],
  }),
});
// An expense of 40.00 € where Basile has nothing yet.
const toComplete = (operation: string): CurrentVersion => ({
  id: id(operation),
  entry: entrySchema.parse({ version: 3, kind: 'expense', payer: 'agathe', total: 4000, participants: ['agathe', 'basile'], lines: [] }),
});
// The same, complete: a version 3 that misses nothing counts.
const completed = (operation: string): CurrentVersion => ({
  id: id(operation),
  entry: entrySchema.parse({
    version: 3,
    kind: 'expense',
    payer: 'agathe',
    total: 4000,
    participants: ['agathe', 'basile'],
    lines: [
      { member: 'agathe', amount: 2000 },
      { member: 'basile', amount: 2000 },
    ],
  }),
});
const deleted = (operation: string): CurrentVersion => ({ id: id(operation) });
// 10.00 € Agathe receives back on an expense, all hers.
const income = (operation: string, refundOf?: string): CurrentVersion => ({
  id: id(operation),
  entry: entrySchema.parse({ version: 1, kind: 'income', payer: 'agathe', total: 1000, lines: [{ member: 'agathe', weight: 1 }] }),
  ...(refundOf === undefined ? {} : { refundOf: id(refundOf) }),
});

const effectOf = ({ id: operation, entry }: CurrentVersion) => (entry === undefined ? undefined : computeEffect(operation, entry));

describe('balanceStandings', () => {
  const current = [
    expense('pizza'),
    toComplete('cinema'),
    completed('train'),
    deleted('hotel'),
    income('back-pizza', 'pizza'),
    income('back-cinema', 'cinema'),
    income('back-hotel', 'hotel'),
    income('back-unknown', 'unknown'),
    income('gift'),
  ];
  const standingOf = balanceStandings(current);

  it('counts an entry in full, a version 3 that misses nothing and an income on an expense that counts, unknown or none, and nothing else', () => {
    expect(current.map((version) => [version.id, standingOf(version)])).toStrictEqual([
      ['pizza', 'counted'],
      ['cinema', 'to_complete'],
      ['train', 'counted'],
      ['hotel', 'deleted'],
      ['back-pizza', 'counted'],
      ['back-cinema', 'awaiting'],
      ['back-hotel', 'deleted'],
      ['back-unknown', 'counted'],
      ['gift', 'counted'],
    ]);
  });
});

describe('countedEffects', () => {
  it('gives the effects of the operations that count alone, in their order', () => {
    const [pizza, back] = [expense('pizza'), income('back-pizza', 'pizza')];
    const effects = countedEffects([
      pizza,
      toComplete('cinema'),
      deleted('hotel'),
      income('back-cinema', 'cinema'),
      income('back-hotel', 'hotel'),
      back,
    ]);
    expect(effects).toStrictEqual([pizza, back].map(effectOf));
    // Agathe paid 30.00 €, her share 15.00 €, then received 10.00 € back, all hers: 15.00 - 10.00 + 10.00.
    expect(computeBalances(effects)).toStrictEqual(
      new Map([
        ['agathe', 1500],
        ['basile', -1500],
      ]),
    );
  });

  it('counts an income once its expense is complete', () => {
    const counted = [completed('cinema'), income('back-cinema', 'cinema')];
    expect(countedEffects(counted)).toStrictEqual(counted.map(effectOf));
  });
});
