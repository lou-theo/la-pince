import type { MemberId, TagId, TagTypeId } from '@la-pince/core';

import { type Period, periodBounds } from './dates.ts';
import type { OperationView } from './group.ts';
import { amountBound, filterOperations, type ListFilter, NO_FILTER, withoutDeleted } from './listFilter.ts';
import { centsToInput } from './money.ts';
import { SIZE_BOUNDS } from './stats.ts';

/**
 * An element of the statistics, touched, whose operations its link opens in the list: days, a month (`YYYY-MM`), a member as a payer, members who
 * all have a share, totals between two bounds in cents, both included, tags of a type (`null` for « Sans <type> »), or days of a card of the
 * balances, from `from` and until `to` when it has one.
 */
export type LinkTarget =
  | { readonly kind: 'days'; readonly from: string; readonly to: string }
  | { readonly kind: 'balanceDays'; readonly from: string; readonly to?: string }
  | { readonly kind: 'month'; readonly month: string }
  | { readonly kind: 'payer'; readonly member: MemberId }
  | { readonly kind: 'involved'; readonly members: readonly MemberId[] }
  | { readonly kind: 'amounts'; readonly min: number | undefined; readonly max: number | undefined }
  | { readonly kind: 'tags'; readonly type: TagTypeId; readonly tags: readonly (TagId | null)[] };

/** Which operations a link opens: the expenses, as the statistics count them, or those of the type set, for a chart that counts every kind. */
export type LinkKinds = 'expenses' | 'asSet';

/**
 * The filter of the list a link of the statistics opens: the filter set, narrowed to the operations of the element touched (docs/decisions/statistiques.md).
 * The statistics count the expenses alone, so the link sets the type to them, unless `kinds` keeps the type set (a chart that counts every kind);
 * the deleted operations alone, which the statistics never count, go back to hidden. Days and a month keep the days of the period they share with
 * it; a payer replaces the payers set, which narrows them when it was among them and otherwise says exactly what the list shows, the filter having
 * no way to ask for two payers at once. Members join those involved already set when these are asked for all at once or are one at most, and
 * otherwise replace them, for the same reason; bounds of amounts keep the higher minimum and the lower maximum; tags replace those chosen of their type, the other
 * types staying. Days of a card of the balances, which ignore every filter but the period, open every operation of those days alone, the other
 * filters replaced (count them `asSet`), so that the list shows what moved the balances.
 */
export function linkFilter(filter: ListFilter, target: LinkTarget, today: string, kinds: LinkKinds = 'expenses'): ListFilter {
  const base: ListFilter = {
    ...filter,
    kind: kinds === 'expenses' ? 'expense' : filter.kind,
    deleted: filter.deleted === 'only' ? 'hidden' : filter.deleted,
  };
  switch (target.kind) {
    case 'days':
      return { ...base, period: daysWithin(target.from, target.to, filter.period, today) };
    case 'month':
      return { ...base, period: daysWithin(`${target.month}-01`, lastDay(target.month), filter.period, today) };
    case 'payer':
      return { ...base, payers: [target.member] };
    case 'balanceDays':
      return {
        ...NO_FILTER,
        period: target.to === undefined ? { kind: 'days', from: target.from } : { kind: 'days', from: target.from, to: target.to },
      };
    case 'involved': {
      const joined = filter.involvedMode === 'all' || filter.involved.length <= 1 ? filter.involved : [];
      return { ...base, involved: [...new Set([...joined, ...target.members])], involvedMode: 'all' };
    }
    case 'amounts':
      return {
        ...base,
        minAmount: typedBound(target.min, filter.minAmount, Math.max),
        maxAmount: typedBound(target.max, filter.maxAmount, Math.min),
      };
    case 'tags':
      return {
        ...base,
        tags: [...filter.tags.filter((chosen) => chosen.type !== target.type), ...target.tags.map((tag) => ({ type: target.type, tag }))],
      };
  }
}

/** The totals of a size of the statistics (`SIZE_BOUNDS`), as bounds both included: « 25 à 50 € » from 25,00 to 49,99 €. */
export function sizeTarget(size: number): LinkTarget {
  const upper = SIZE_BOUNDS[size];
  return { kind: 'amounts', min: size === 0 ? undefined : SIZE_BOUNDS[size - 1], max: upper === undefined ? undefined : upper - 1 };
}

/** A bound of a link against the one typed: the field as typed when it bounds as much or more, otherwise the link's, typed as the sheet reads it. */
function typedBound(bound: number | undefined, typed: string, pick: (a: number, b: number) => number): string {
  const set = amountBound(typed);
  return bound === undefined || (set !== undefined && pick(bound, set) === set) ? typed : centsToInput(bound);
}

/**
 * How many expenses the list opened by `filter` counts, or every operation it shows that counts (`asSet`, deleted ones aside): the number a link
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
