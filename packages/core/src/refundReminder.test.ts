import { describe, expect, it } from 'vitest';

import corpus from '../fixtures/tricount-demo.json' with { type: 'json' };
import type { CurrentVersion } from './counted.ts';
import { entrySchema } from './entry.ts';
import type { SettlingMember } from './guests.ts';
import { type MemberId, memberIdSchema, operationIdSchema } from './ids.ts';
import { type Debt, debtsOf, DEFAULT_REFUND_THRESHOLD, REFUND_REMINDER_DAYS, refundReminderStep, refundThresholdSchema } from './refundReminder.ts';
import { requestedRefunds } from './refundRequest.ts';
import { convertTricount } from './tricount.ts';

const member = (id: string): MemberId => memberIdSchema.parse(id);
// An expense paid by `payer`, shared evenly by `members`.
const shared = (operation: string, payer: string, total: number, members: readonly string[]): CurrentVersion => ({
  id: operationIdSchema.parse(operation),
  entry: entrySchema.parse({ version: 1, kind: 'expense', payer, total, lines: members.map((id) => ({ member: id, weight: 1 })) }),
});
const debtsAs = (debts: ReadonlyMap<MemberId, Debt>) => Object.fromEntries(debts);

describe('debtsOf', () => {
  // Charles pays 100.00 € shared by Charles, Rose, Gilles and Daphné, Gilles a guest settling with Rose: each owes 25.00 €, Rose carrying Gilles's.
  const members: SettlingMember[] = [
    { id: member('charles') },
    { id: member('rose') },
    { id: member('gilles'), settlesWith: member('rose') },
    { id: member('daphne') },
  ];
  const operations = [shared('dinner', 'charles', 10000, ['charles', 'rose', 'gilles', 'daphne'])];

  it('owes each debtor the sum of their suggested transfers, a guest to their member alone, who carries their share; a creditor owes nothing', () => {
    expect(debtsAs(debtsOf({ members, operations }))).toStrictEqual({
      gilles: { amount: 2500, creditors: ['rose'] },
      rose: { amount: 5000, creditors: ['charles'] },
      daphne: { amount: 2500, creditors: ['charles'] },
    });
    expect(debtsOf({ members, operations: [] }).size).toBe(0);
  });

  it('names the creditors the largest first, then in the order of the members, whatever the order of their ids', () => {
    // Zoé owes 30.00 € to Bob and to Ada each, and 40.00 € to Yann: Yann first, then Bob, the member added before Ada.
    const group = {
      members: ['zoe', 'bob', 'yann', 'ada'].map((id) => ({ id: member(id) })),
      operations: [shared('a', 'ada', 3000, ['zoe']), shared('b', 'bob', 3000, ['zoe']), shared('y', 'yann', 4000, ['zoe'])],
    };
    expect(debtsAs(debtsOf(group))).toStrictEqual({ zoe: { amount: 10000, creditors: ['yann', 'bob', 'ada'] } });
    // A creditor the members no longer name, which the server never lets happen, comes after those it names.
    const unnamed = { ...group, members: group.members.filter(({ id }) => id !== 'bob') };
    expect(debtsOf(unnamed).get(member('zoe'))?.creditors).toStrictEqual(['yann', 'ada', 'bob']);
  });

  it('counts what the balances count, as the refund requests do', () => {
    const waiting: CurrentVersion = {
      id: operationIdSchema.parse('waiting'),
      entry: entrySchema.parse({ version: 3, kind: 'expense', payer: 'charles', total: 900_000, participants: ['charles', 'daphne'], lines: [] }),
    };
    expect(debtsOf({ members, operations: [...operations, waiting, { id: operationIdSchema.parse('gone') }] })).toStrictEqual(
      debtsOf({ members, operations }),
    );
  });

  it('owes on the demo corpus what the refund requests ask, debtor by debtor, to the cent', () => {
    const group = convertTricount(corpus);
    const debts = debtsOf(group);
    const asked = new Map<MemberId, number>();
    for (const { id } of group.members) {
      for (const [debtor, amount] of requestedRefunds(group, id)) {
        asked.set(debtor, (asked.get(debtor) ?? 0) + amount);
      }
    }
    expect(new Map([...debts].map(([debtor, { amount }]) => [debtor, amount]))).toStrictEqual(asked);
    const name = (id: MemberId) => group.members.find((one) => one.id === id)?.name;
    // Agathe owes 91.31 € to Gaspard and 7.79 € to Eulalie (refundRequest.test.ts): 99.10 €.
    const agathe = [...debts].find(([id]) => name(id) === 'Agathe')?.[1];
    expect([agathe?.amount, agathe?.creditors.map(name)]).toStrictEqual([9910, ['Gaspard', 'Eulalie']]);
  });
});

describe('refundReminderStep', () => {
  const threshold = DEFAULT_REFUND_THRESHOLD;
  const today = 20_000;
  const since = { since: today, last: today };

  it('crosses strictly above the threshold: 50.00 € owed is not more than 50.00 €, 50.01 € is', () => {
    expect(threshold).toBe(5000);
    expect(refundReminderStep(5000, threshold, undefined, today)).toBeUndefined();
    expect(refundReminderStep(5001, threshold, undefined, today)).toBe('crossed');
    expect(refundReminderStep(0, threshold, undefined, today)).toBeUndefined();
  });

  it('reminds seven days after the last notice, nothing the six days before, and catches up a missed pass the day after', () => {
    expect(REFUND_REMINDER_DAYS).toBe(7);
    for (const days of [0, 1, 2, 3, 4, 5, 6]) {
      expect(refundReminderStep(9910, threshold, since, today + days)).toBeUndefined();
    }
    expect(refundReminderStep(9910, threshold, since, today + 7)).toBe('weekly');
    expect(refundReminderStep(9910, threshold, since, today + 8)).toBe('weekly');
    expect(refundReminderStep(9910, threshold, { since: today, last: today + 8 }, today + 14)).toBeUndefined();
    expect(refundReminderStep(9910, threshold, { since: today, last: today + 8 }, today + 15)).toBe('weekly');
  });

  it('forgets the relaunch once the member no longer owes more, so that owing more again is a new crossing', () => {
    expect(refundReminderStep(5000, threshold, since, today + 3)).toBe('cleared');
    expect(refundReminderStep(0, threshold, since, today + 3)).toBe('cleared');
    expect(refundReminderStep(5001, threshold, undefined, today + 4)).toBe('crossed');
  });

  it('follows the threshold of the day: raised above what is owed clears, lowered under it crosses', () => {
    expect(refundReminderStep(9910, 10000, since, today + 1)).toBe('cleared');
    expect(refundReminderStep(9910, 9910, since, today + 1)).toBe('cleared');
    expect(refundReminderStep(4000, 3999, undefined, today + 1)).toBe('crossed');
    expect(refundReminderStep(4000, 3999, since, today + 1)).toBeUndefined();
  });

  it('reads a threshold of one cent to the cap of an amount', () => {
    expect([1, 5000, 9_999_999_999].map((value) => refundThresholdSchema.safeParse(value).success)).toStrictEqual([true, true, true]);
    expect([0, -1, 0.5, 10_000_000_000].map((value) => refundThresholdSchema.safeParse(value).success)).toStrictEqual([false, false, false, false]);
  });
});
