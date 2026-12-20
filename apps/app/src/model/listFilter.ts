import { type Kind, type MemberId, type Tag, type TagId, type TagType, type TagTypeId, withoutAccents } from '@la-pince/core';

import { type Standing, standing } from './balances.ts';
import { DEFAULT_PERIOD, type Period, periodBounds } from './dates.ts';
import { apartFigures, spendingFigures, type Tally } from './figures.ts';
import {
  isPayer,
  isToComplete,
  isWaiting,
  listOrder,
  myShare,
  type OperationView,
  paidSide,
  type ShownOperation,
  type WaitingExpense,
  waitingRole,
} from './group.ts';
import type { DeletedOperation, ListLine } from './history.ts';
import { typedCents } from './operationForm.ts';

/**
 * Filters of the list of operations, as the screens hold them: the two pills (“Me concerne”, “À compléter”) and the criteria of the sheet,
 * amounts as typed, so that a field half typed keeps what the person wrote.
 */
export interface ListFilter {
  /** “Me concerne”: I have a share; of an expense to complete, I am one of its participants or payers. */
  readonly involvesMe: boolean;
  /** “À compléter”: the expenses that still miss something alone, never a deleted one nor the income that waits for one. */
  readonly toComplete: boolean;
  /** Part of the title, any case and accents. */
  readonly search: string;
  readonly kind: 'all' | Kind;
  /** Who paid: an operation is kept when one of them is among its payers, co-payers included; never an income, which nobody paid. */
  readonly payers: readonly MemberId[];
  /** Members who have a share, or take part in an expense to complete, all of them or at least one according to `involvedMode`. */
  readonly involved: readonly MemberId[];
  readonly involvedMode: 'all' | 'any';
  /** Bounds on the operation's total, included, as typed in euros. */
  readonly minAmount: string;
  readonly maxAmount: string;
  /** The days kept, bounds included: « 12 mois » unless another period was chosen. */
  readonly period: Period;
  /**
   * Operations a member deleted: hidden, shown among the others, or shown alone (decision `docs/decisions/detail-et-historique.md`, point 10); those
   * the import deleted stay hidden.
   */
  readonly deleted: 'hidden' | 'with' | 'only';
  /**
   * Tags chosen, each under its type, `null` for « Sans <type> » (decision `docs/decisions/etiquettes.md`, point 15): one or another within a type,
   * every type at once, expenses only.
   */
  readonly tags: readonly TagChoice[];
}

/** A tag chosen in the filters, or `null` for the expenses without a tag of the type. */
export interface TagChoice {
  readonly type: TagTypeId;
  readonly tag: TagId | null;
}

export const NO_FILTER: ListFilter = {
  involvesMe: false,
  toComplete: false,
  search: '',
  kind: 'all',
  payers: [],
  involved: [],
  involvedMode: 'all',
  minAmount: '',
  maxAmount: '',
  period: DEFAULT_PERIOD,
  deleted: 'hidden',
  tags: [],
};

/** The filter as the statistics read it: they never count a deleted operation, whatever the list shows. */
export function withoutDeleted(filter: ListFilter): ListFilter {
  return filter.deleted === 'hidden' ? filter : { ...filter, deleted: 'hidden' };
}

/** Cents of a bound typed in euros, a euro sign allowed; none when the field is empty or cannot be read. */
export function amountBound(typed: string): number | undefined {
  return typedCents(typed.replace('€', '').trim());
}

/**
 * Whether a criterion of the sheet is set, beyond the two pills: the list then shows the summary instead of the pills. « 12 mois », the period the
 * list starts from, is none: only another period is set.
 */
export function hasAdvanced(filter: ListFilter): boolean {
  return (
    normalized(filter.search) !== '' ||
    filter.kind !== 'all' ||
    filter.payers.length > 0 ||
    filter.involved.length > 0 ||
    amountBound(filter.minAmount) !== undefined ||
    amountBound(filter.maxAmount) !== undefined ||
    filter.period.kind !== DEFAULT_PERIOD.kind ||
    filter.deleted !== 'hidden' ||
    filter.tags.length > 0
  );
}

/** Whether `choice` is among the tags chosen. */
export const hasTag = (filter: ListFilter, { type, tag }: TagChoice): boolean =>
  filter.tags.some((chosen) => chosen.type === type && chosen.tag === tag);

/** Chooses a tag, or « Sans <type> » for `null`, or drops it when it is chosen. */
export function toggleTag(filter: ListFilter, choice: TagChoice): ListFilter {
  return {
    ...filter,
    tags: hasTag(filter, choice)
      ? filter.tags.filter((chosen) => chosen.type !== choice.type || chosen.tag !== choice.tag)
      : [...filter.tags, { type: choice.type, tag: choice.tag }],
  };
}

/**
 * The filter without the tags and types the group no longer has, deleted from another phone meanwhile: the list widens as much, instead of keeping
 * a tag it can no longer name. The same object when nothing goes, for the memos that depend on it.
 */
export function withKnownTags(filter: ListFilter, group: { readonly tagTypes: readonly TagType[]; readonly tags: readonly Tag[] }): ListFilter {
  const known = filter.tags.filter(
    ({ type, tag }) =>
      group.tagTypes.some((candidate) => candidate.id === type) &&
      (tag === null || group.tags.some((candidate) => candidate.id === tag && candidate.type === type)),
  );
  return known.length === filter.tags.length ? filter : { ...filter, tags: known };
}

/** Whether any filter narrows the list. */
export function isActive(filter: ListFilter): boolean {
  return filter.involvesMe || filter.toComplete || hasAdvanced(filter);
}

/** A title as the search compares it: without accents, in lower case, trimmed. */
export function normalized(text: string): string {
  return withoutAccents(text).toLocaleLowerCase('fr-FR').trim();
}

/** Operations, already in the order of the list, that every set criterion keeps; `today`, `YYYY-MM-DD`, is the day of the phone. */
export function filterOperations(operations: readonly OperationView[], filter: ListFilter, me: MemberId, today: string): OperationView[] {
  return operations.filter(keeps(filter, me, today));
}

/** Whether the criteria set keep an operation, a deleted one judged on its last version before the deletion; the setting of deletions aside. */
function keeps(filter: ListFilter, me: MemberId, today: string): (operation: ShownOperation) => boolean {
  const search = normalized(filter.search);
  const min = amountBound(filter.minAmount);
  const max = amountBound(filter.maxAmount);
  const { from, to } = periodBounds(effectivePeriod(filter), today);
  // Concerned: a share other than 0, below zero too when a discount outweighs it; an expense to complete has no shares yet, only participants.
  const involves = (operation: ShownOperation, member: MemberId) =>
    isToComplete(operation) ? operation.entry.participants.includes(member) : myShare(operation.effect, member) !== 0;
  // Of an income, whoever received it too: they owe the others their shares of it. And whoever paid an expense to complete, who waits for it to count.
  const concernsMe = (operation: ShownOperation) =>
    involves(operation, me) || ((isToComplete(operation) || operation.effect.direction === 'received') && isPayer(paidSide(operation), me));
  const tagsByType = new Map<TagTypeId, (TagId | null)[]>();
  for (const { type, tag } of filter.tags) {
    tagsByType.set(type, [...(tagsByType.get(type) ?? []), tag]);
  }
  // `operation.tags` holds only the tags the group still has, an unknown one counting as none. « Sans » reads own fields only: a type whose id is
  // `constructor` would find the prototype's.
  const tagged = (operation: ShownOperation) =>
    operation.kind === 'expense' &&
    [...tagsByType].every(([type, chosen]) =>
      chosen.some((tag) => (tag === null ? !Object.hasOwn(operation.tags, type) : operation.tags[type] === tag)),
    );
  return (operation) => {
    const paid = paidSide(operation);
    const paidBy = paid.direction === 'paid' && filter.payers.some((member) => isPayer(paid, member));
    if ((filter.toComplete && !isToComplete(operation)) || (filter.involvesMe && !concernsMe(operation)) || (filter.payers.length > 0 && !paidBy)) {
      return false;
    }
    if (tagsByType.size > 0 && !tagged(operation)) {
      return false;
    }
    if (filter.involved.length > 0) {
      const has = (member: MemberId) => involves(operation, member);
      if (filter.involvedMode === 'all' ? !filter.involved.every(has) : !filter.involved.some(has)) {
        return false;
      }
    }
    return (
      (filter.kind === 'all' || operation.kind === filter.kind) &&
      (search === '' || normalized(operation.title).includes(search)) &&
      (min === undefined || paid.total >= min) &&
      (max === undefined || paid.total <= max) &&
      // ISO days compare as strings.
      (from === undefined || operation.date >= from) &&
      (to === undefined || operation.date <= to)
    );
  };
}

/**
 * The period a filter keeps: its own, but every day for « À compléter » under « 12 mois », not chosen: an expense to complete waits for someone
 * however old, as the banner and the pill that count them say.
 */
function effectivePeriod(filter: ListFilter): Period {
  return filter.toComplete && filter.period.kind === DEFAULT_PERIOD.kind ? { kind: 'all' } : filter.period;
}

/** What the list shows: its lines, and among them the live operations that count, and apart from them the expenses to complete: never added together. */
export interface Listing {
  /** Live operations, those that do not count yet included, and deleted ones together, in the order of the list. */
  readonly lines: readonly ListLine[];
  readonly live: readonly OperationView[];
  readonly toComplete: readonly WaitingExpense[];
  /** Whether a deleted operation is among the lines. */
  readonly withDeleted: boolean;
  /**
   * Under « 12 mois », the lines the other filters keep before it, which the end of the list counts and offers to show: how many, of which kind, and
   * the first day of the 12 months, which they all come before; none when there is no such line.
   */
  readonly older: { readonly count: number; readonly kind: Kind | 'mixed'; readonly before: string } | undefined;
}

/** The kind the operations all have, to name them by it, « mixed » when they differ; none for no operation. */
export function commonKind(operations: readonly { readonly kind: Kind }[]): Kind | 'mixed' | undefined {
  const [first] = operations;
  if (first === undefined) {
    return undefined;
  }
  return operations.some((operation) => operation.kind !== first.kind) ? 'mixed' : first.kind;
}

/**
 * The lines the filter keeps, `alive` and `deleted` each in the order of the list: the live operations unless the filter shows the deleted ones
 * alone, and the deleted ones it shows, merged by day and then by order of entry; under « 12 mois », those before it counted apart.
 */
export function listing(
  alive: readonly ShownOperation[],
  deleted: readonly DeletedOperation[],
  filter: ListFilter,
  me: MemberId,
  today: string,
): Listing {
  const period = effectivePeriod(filter);
  if (period.kind !== DEFAULT_PERIOD.kind) {
    return described(keptLines(alive, deleted, filter, me, today), undefined);
  }
  // The list is in order of days, the latest first: the lines of the 12 months come before the others.
  const { from = '' } = periodBounds(period, today);
  const lines = keptLines(alive, deleted, { ...filter, period: { kind: 'all' } }, me, today);
  const recent = lines.filter((line) => line.operation.date >= from);
  const kind = commonKind(lines.slice(recent.length).map((line) => line.operation));
  return described(recent, kind === undefined ? undefined : { count: lines.length - recent.length, kind, before: from });
}

function described(lines: ListLine[], older: Listing['older']): Listing {
  const live = lines.filter((line) => line.deletion === undefined).map((line) => line.operation);
  return {
    lines,
    live: live.filter(counts),
    toComplete: live.filter(isToComplete),
    withDeleted: lines.some((line) => line.deletion !== undefined),
    older,
  };
}

function keptLines(
  alive: readonly ShownOperation[],
  deleted: readonly DeletedOperation[],
  filter: ListFilter,
  me: MemberId,
  today: string,
): ListLine[] {
  const keep = keeps(filter, me, today);
  const kept = filter.deleted === 'only' ? [] : alive.filter(keep);
  // A revision of the outbox already on the server keeps an operation alive while the server's history says another phone deleted it since.
  const ids = new Set(alive.map((operation) => operation.id));
  // A deleted expense is no longer to complete, whatever its last version missed.
  const gone = filter.deleted === 'hidden' || filter.toComplete ? [] : deleted.filter((line) => !ids.has(line.operation.id) && keep(line.operation));
  const lines: ListLine[] = [];
  let next = 0;
  for (const operation of kept) {
    let line = gone[next];
    while (line !== undefined && listOrder(line.operation, operation) < 0) {
      lines.push(line);
      next += 1;
      line = gone[next];
    }
    lines.push({ operation, deletion: undefined });
  }
  lines.push(...gone.slice(next));
  return lines;
}

const counts = (operation: ShownOperation): operation is OperationView => !isWaiting(operation);

/** The figure the heading of a filtered list puts first: chosen by the criteria on people alone, the others only narrowing what it counts. */
export type HeadlineFocus = 'share' | 'paid' | 'total';

/**
 * « J'ai payé » for the payers reduced to me without a criterion on who is involved; « Ma part » for « Me concerne », or the involved reduced to me
 * in either mode, without payers; the total otherwise, « Me concerne » with me as the payer included (docs/decisions/statistiques.md).
 */
export function headlineFocus(filter: ListFilter, me: MemberId): HeadlineFocus {
  const involvedIsMe = filter.involved.length === 1 && filter.involved[0] === me;
  const payerIsMe = filter.payers.length === 1 && filter.payers[0] === me;
  if (payerIsMe && !filter.involvesMe && filter.involved.length === 0) {
    return 'paid';
  }
  if (filter.payers.length === 0 && (involvedIsMe || (filter.involvesMe && filter.involved.length === 0))) {
    return 'share';
  }
  return 'total';
}

/**
 * What the list says above its lines, in whole cents: without a filter, my balance over the whole group; filtered, the figure the filter chooses,
 * or when nothing shown counts as spending, the reimbursements and the incomes, each on its own (`apart`), a count of 0 for none, or over expenses
 * to complete alone, what was paid of them (`waiting`), `mine` of them expecting me; said « hors supprimées » (`deletedAside`) when deleted operations
 * are shown too, which it never counts; nothing over an empty list, unless older lines follow it without a filter, nor over a filtered one of
 * deleted operations or waiting incomes alone.
 * `toComplete` counts the expenses to complete shown among operations that count, which its amounts leave out.
 */
export type ListHeading =
  | { readonly kind: 'none' }
  | { readonly kind: 'balance'; readonly balance: number; readonly standing: Standing }
  | { readonly kind: 'waiting'; readonly total: number; readonly count: number; readonly mine: number; readonly deletedAside: boolean }
  | ({ readonly deletedAside: boolean; readonly toComplete: number } & (
      | { readonly kind: 'share'; readonly share: number; readonly count: number; readonly total: number }
      | { readonly kind: 'paid'; readonly paid: number; readonly count: number; readonly forOthers: number }
      | { readonly kind: 'total'; readonly total: number; readonly count: number; readonly share: number }
      | { readonly kind: 'apart'; readonly reimbursements: Tally; readonly incomes: Tally }
    ));

/** The heading over what the filter keeps (`listing`), never counting a deleted operation; `balance` is mine. */
export function listHeading(filter: ListFilter, shown: Listing, me: MemberId, balance: number): ListHeading {
  const { lines, live, withDeleted: deletedAside } = shown;
  if (!isActive(filter) && (lines.length > 0 || shown.older !== undefined)) {
    return { kind: 'balance', balance, standing: standing(balance) };
  }
  if (lines.length === 0) {
    return { kind: 'none' };
  }
  const toComplete = shown.toComplete.length;
  if (live.length === 0) {
    return toComplete === 0
      ? { kind: 'none' }
      : {
          kind: 'waiting',
          total: shown.toComplete.reduce((sum, { paid }) => sum + paid.total, 0),
          count: toComplete,
          mine: shown.toComplete.filter((operation) => waitingRole(operation, me) === 'mine').length,
          deletedAside,
        };
  }
  const figures = spendingFigures(live, me);
  if (figures.count === 0) {
    return { kind: 'apart', ...apartFigures(live), deletedAside, toComplete };
  }
  switch (headlineFocus(filter, me)) {
    case 'paid':
      return { kind: 'paid', paid: figures.paid, count: figures.paidCount, forOthers: figures.paidForOthers, deletedAside, toComplete };
    case 'share':
      return { kind: 'share', share: figures.share, count: figures.count, total: figures.total, deletedAside, toComplete };
    case 'total':
      return { kind: 'total', total: figures.total, count: figures.count, share: figures.share, deletedAside, toComplete };
  }
}
