import type { MemberId } from '@la-pince/core';

import type { BalanceAxis } from './balanceDays.ts';
import { addDays } from './dates.ts';
import type { OperationView } from './group.ts';

/** A week of the card « Les soldes, semaine par semaine », Monday to Sunday, cut to the days of the axis. */
export interface BalanceWeek {
  /** Its Monday, `YYYY-MM-DD`, whether the axis shows it or not: the key of its column. */
  readonly monday: string;
  /** Its first and last days within the axis: its cell reads the balances at the end of `to`. */
  readonly from: string;
  readonly to: string;
  /** Whether it holds today, which reads the operations dated ahead: its link opens from its first day without an end. */
  readonly current: boolean;
}

const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

/** The weeks with at least a day in `axis`, oldest first, computed in UTC like every day of the app. */
export function balanceWeeks({ from, to }: BalanceAxis, today: string): BalanceWeek[] {
  const weeks: BalanceWeek[] = [];
  for (let monday = mondayOf(from); monday <= to; monday = addDays(monday, 7)) {
    const sunday = addDays(monday, 6);
    const last = sunday < to ? sunday : to;
    weeks.push({ monday, from: monday > from ? monday : from, to: last, current: last === today });
  }
  return weeks;
}

/**
 * The rows of the card: the person shown, then the others by the biggest total of the expenses they have a share of (other than zero) among the
 * `operations`, ties in the order of `members`. The caller keeps the operations of the period alone, the card ignoring the other filters.
 */
export function weekRows(operations: readonly Pick<OperationView, 'effect'>[], members: readonly MemberId[], person: MemberId): MemberId[] {
  const weights = new Map<MemberId, number>();
  for (const { effect } of operations) {
    if (!effect.countsAsSpending) {
      continue;
    }
    // A share a member at most, as `myShare` reads it.
    for (const { member, amount } of effect.shares) {
      if (amount !== 0) {
        weights.set(member, (weights.get(member) ?? 0) + effect.total);
      }
    }
  }
  const weight = (member: MemberId) => weights.get(member) ?? 0;
  const others = members
    .filter((member) => member !== person)
    .map((member, position) => ({ member, position }))
    .sort((a, b) => (weight(a.member) === weight(b.member) ? a.position - b.position : weight(b.member) - weight(a.member)))
    .map(({ member }) => member);
  return [person, ...others];
}

// The color of a cell, from the nearest to zero: red when the member owes, blue when the group owes them.
const OWES = ['owes1', 'owes2', 'owes3', 'owes4', 'owes5'] as const;
const AHEAD = ['ahead1', 'ahead2', 'ahead3', 'ahead4', 'ahead5'] as const;

/** The color of a cell: grey near zero, otherwise red (owes) or blue (ahead), darker from 5, 50, 100, 150 and 200 €. */
export type HeatLevel = 'zero' | (typeof OWES)[number] | (typeof AHEAD)[number];

// Fixed steps in cents, the same from a period or a group to another, so that a color means the same amount everywhere.
const ZERO_UNDER = 500;
const STEP = 5_000;

export function heatLevel(balance: number): HeatLevel {
  const distance = Math.abs(balance);
  if (distance < ZERO_UNDER) {
    return 'zero';
  }
  const step = Math.min(Math.floor(distance / STEP), 4) as 0 | 1 | 2 | 3 | 4;
  return (balance < 0 ? OWES : AHEAD)[step];
}
