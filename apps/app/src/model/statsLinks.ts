import type { MemberId } from '@la-pince/core';

import { type Period, periodBounds } from './dates.ts';
import type { OperationView } from './group.ts';
import { filterOperations, type ListFilter, NO_FILTER, withoutDeleted } from './listFilter.ts';

/** An element of a chart of the statistics, touched, whose operations its link opens in the list: days, a month (`YYYY-MM`), or a member as a payer. */
export type LinkTarget =
  | { readonly kind: 'days'; readonly from: string; readonly to: string }
  | { readonly kind: 'month'; readonly month: string }
  | { readonly kind: 'payer'; readonly member: MemberId };

/**
 * Which operations a link opens: the expenses, as the statistics count them, or every operation of the element whatever the other filters, for a
 * chart that counts every kind and reads the period alone (the balances).
 */
export type LinkKinds = 'expenses' | 'all';

/**
 * The filter of the list a link of the statistics opens: the filter set, narrowed to the operations of the element touched (docs/decisions/statistiques.md).
 * The statistics count the expenses alone, so the link sets the type to them; the deleted operations alone, which the statistics never count, go
 * back to hidden. Days and a month keep the days of the period they share with it; a payer replaces the payers set, which narrows them when it was
 * among them and otherwise says exactly what the list shows, the filter having no way to ask for two payers at once.
 * Every operation (`kinds`) replaces the filter set by the element alone, days that reach today opened without an end so that the operations dated
 * ahead, which today's balance counts, show too.
 */
export function linkFilter(filter: ListFilter, target: LinkTarget, today: string, kinds: LinkKinds = 'expenses'): ListFilter {
  const base: ListFilter =
    kinds === 'all' ? NO_FILTER : { ...filter, kind: 'expense', deleted: filter.deleted === 'only' ? 'hidden' : filter.deleted };
  switch (target.kind) {
    case 'days':
      return {
        ...base,
        period:
          kinds === 'all'
            ? { kind: 'days', from: target.from, ...(target.to < today ? { to: target.to } : {}) }
            : daysWithin(target.from, target.to, filter.period, today),
      };
    case 'month':
      return linkFilter(filter, { kind: 'days', from: `${target.month}-01`, to: lastDay(target.month) }, today, kinds);
    case 'payer':
      return { ...base, payers: [target.member] };
  }
}

/**
 * How many expenses the list opened by `filter` counts, or every operation it shows that counts (`all`, deleted ones aside): the number a link
 * writes, equal to the list's by construction.
 */
export function linkCount(
  operations: readonly OperationView[],
  filter: ListFilter,
  me: MemberId,
  today: string,
  kinds: LinkKinds = 'expenses',
): number {
  const kept = filterOperations(operations, withoutDeleted(filter), me, today);
  return kinds === 'expenses' ? kept.filter((operation) => operation.effect.countsAsSpending).length : kept.length;
}

/** The last day of `month`, `YYYY-MM`: day 0 of the next month. */
function lastDay(month: string): string {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
}

/** The days from `first` to `last` within the bounds of `period`, as days from the calendar. */
function daysWithin(first: string, last: string, period: Period, today: string): Period {
  const { from, to } = periodBounds(period, today);
  // ISO days compare as strings.
  return { kind: 'days', from: from !== undefined && from > first ? from : first, to: to !== undefined && to < last ? to : last };
}
