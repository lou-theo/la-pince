import type { MemberId } from '@la-pince/core';

import { type Period, periodBounds } from './dates.ts';
import type { OperationView } from './group.ts';
import { filterOperations, type ListFilter, withoutDeleted } from './listFilter.ts';

/** An element of a chart of the statistics, touched, whose expenses its link opens in the list: a month, `YYYY-MM`, or a member as a payer. */
export type LinkTarget = { readonly kind: 'month'; readonly month: string } | { readonly kind: 'payer'; readonly member: MemberId };

/**
 * The filter of the list a link of the statistics opens: the filter set, narrowed to the expenses of the element touched (docs/decisions/statistiques.md).
 * The statistics count the expenses alone, so the link sets the type to them; the deleted operations alone, which the statistics never count, go
 * back to hidden. A month keeps the days of the period it shares with it; a payer replaces the payers set, which narrows them when it was among
 * them and otherwise says exactly what the list shows, the filter having no way to ask for two payers at once.
 */
export function linkFilter(filter: ListFilter, target: LinkTarget, today: string): ListFilter {
  const base: ListFilter = { ...filter, kind: 'expense', deleted: filter.deleted === 'only' ? 'hidden' : filter.deleted };
  switch (target.kind) {
    case 'month':
      return { ...base, period: monthWithin(target.month, filter.period, today) };
    case 'payer':
      return { ...base, payers: [target.member] };
  }
}

/** How many expenses the list opened by `filter` counts: the number a link writes, equal to the list's by construction. */
export function linkCount(operations: readonly OperationView[], filter: ListFilter, me: MemberId, today: string): number {
  return filterOperations(operations, withoutDeleted(filter), me, today).filter((operation) => operation.effect.countsAsSpending).length;
}

/** The days of `month` within the bounds of `period`, as days from the calendar. */
function monthWithin(month: string, period: Period, today: string): Period {
  const first = `${month}-01`;
  // Day 0 of the next month is the last of this one.
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const { from, to } = periodBounds(period, today);
  // ISO days compare as strings.
  return { kind: 'days', from: from !== undefined && from > first ? from : first, to: to !== undefined && to < last ? to : last };
}
