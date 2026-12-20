import corpus from '@la-pince/core/fixtures/tricount-demo.json' with { type: 'json' };

/**
 * What the list heading and the statistics tab should show of the demo corpus, computed from the export itself, without the core nor the app's
 * model, by the rules of docs/decisions/statistiques.md, filtres-de-la-liste.md and nature-et-statistiques.md: the reference the scenarios check the
 * screens against to the cent. Members are named by their names, unique in the corpus.
 */

/** An operation of the corpus as Tricount wrote it: its day as the import keeps it, its total, payer and non-zero shares in cents. */
export interface ReferenceOperation {
  readonly title: string;
  /** `YYYY-MM-DD`, the first ten characters of Tricount's date, as the import takes it. */
  readonly day: string;
  /** NORMAL is an expense, which counts as spending; BALANCE a reimbursement, which does not. */
  readonly spending: boolean;
  readonly total: number;
  /** The only payer: Tricount has one payer per operation, its owner, so that co-payers never occur in the corpus. */
  readonly payer: string;
  readonly shares: ReadonlyMap<string, number>;
}

/** `-32.10` in cents, from its digits, without a floating point number. */
export function centsOf(value: string): number {
  const match = /^-?(\d+)\.(\d{2})$/.exec(value);
  if (match === null) {
    throw new Error(`not an amount of the corpus: ${value}`);
  }
  return Number(match[1]) * 100 + Number(match[2]);
}

type Membership = Readonly<Record<string, { readonly uuid: string }>>;
const uuidOf = (membership: Membership): string => {
  const [inner] = Object.values(membership);
  if (inner === undefined) {
    throw new Error('a membership without its member');
  }
  return inner.uuid;
};

function readCorpus() {
  const registry = corpus.Response[0]?.Registry;
  if (registry === undefined) {
    throw new Error('The demo corpus has no registry');
  }
  const names = new Map(
    registry.memberships.map((membership) => [membership.RegistryMembershipNonUser.uuid, membership.RegistryMembershipNonUser.alias.display_name]),
  );
  const nameOf = (membership: Membership) => {
    const name = names.get(uuidOf(membership));
    if (name === undefined) {
      throw new Error('an operation names a member out of the group');
    }
    return name;
  };
  const operations = registry.all_registry_entry.map(({ RegistryEntry: entry }): ReferenceOperation => {
    const shares = new Map<string, number>();
    for (const allocation of entry.allocations) {
      const amount = centsOf(allocation.amount.value);
      if (amount !== 0) {
        shares.set(nameOf(allocation.membership), amount);
      }
    }
    return {
      title: entry.description,
      day: entry.date.slice(0, 10),
      spending: entry.type_transaction === 'NORMAL',
      total: centsOf(entry.amount.value),
      payer: nameOf(entry.membership_owned),
      shares,
    };
  });
  return { members: [...names.values()], operations };
}

export const reference = readCorpus();

const sum = (amounts: readonly number[]) => amounts.reduce((total, amount) => total + amount, 0);
const shareOf = (operation: ReferenceOperation, member: string) => operation.shares.get(member) ?? 0;
/** The first difference that is not zero, for an order on several keys. */
const firstOf = (...differences: readonly number[]) => differences.find((difference) => difference !== 0) ?? 0;

/** The criteria the scenarios set: « Me concerne », me or another member as the payer, a search in the titles, days included at both ends. */
export interface ReferenceFilter {
  readonly involvesMe?: boolean;
  readonly paidByMe?: boolean;
  /** Another member as the payer alone, as a link of the statistics sets it. */
  readonly payer?: string;
  /** Members who all have a share, as a link of the statistics sets them. */
  readonly involved?: readonly string[];
  /** Bounds of the total, in cents, both included. */
  readonly minTotal?: number;
  readonly maxTotal?: number;
  readonly search?: string;
  readonly from?: string;
  readonly to?: string;
  /**
   * The first day of « 12 mois », where the list and the statistics start without another period: it narrows what is kept like `from`, but is no
   * filter set, the heading staying my balance, and the statistics say « sur les 12 derniers mois ».
   */
  readonly since?: string;
  /**
   * A deleted operation shown among those the filter keeps, which the scenario adds to the demo group, the corpus having none a member deleted: the
   * heading counts none of them and says so.
   */
  readonly deletedShown?: boolean;
}

/** Without accents, in lower case, trimmed: a title as the search compares it, any case and accents. */
const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .trim();

/**
 * Whether `filter`, set by `me`, keeps an operation: « Me concerne » when I have a share; me as the payer when I paid; both together, what meets
 * both; the search a part of the title; the days, bounds included, from the first day of « 12 mois » without others.
 */
export function keeps(operation: ReferenceOperation, filter: ReferenceFilter, me: string): boolean {
  // Concerned: a share other than 0, below zero when a discount outweighs it.
  const involved = shareOf(operation, me) !== 0;
  const paid = operation.payer === me;
  return (
    (filter.involvesMe !== true || involved) &&
    (filter.paidByMe !== true || paid) &&
    (filter.payer === undefined || operation.payer === filter.payer) &&
    (filter.involved ?? []).every((member) => shareOf(operation, member) !== 0) &&
    (filter.minTotal === undefined || operation.total >= filter.minTotal) &&
    (filter.maxTotal === undefined || operation.total <= filter.maxTotal) &&
    (filter.search === undefined || folded(operation.title).includes(folded(filter.search))) &&
    (filter.from === undefined || operation.day >= filter.from) &&
    (filter.since === undefined || operation.day >= filter.since) &&
    (filter.to === undefined || operation.day <= filter.to)
  );
}

/** What an operation moves a member's balance by: what they paid less their share. */
const balanceChange = (operation: ReferenceOperation, member: string) =>
  (operation.payer === member ? operation.total : 0) - shareOf(operation, member);

/** A member's balance over every operation, reimbursements included, and the operations a scenario `added`: what they paid less their shares. */
export function balanceOf(member: string, added: readonly ReferenceOperation[] = []): number {
  return sum([...reference.operations, ...added].map((operation) => balanceChange(operation, member)));
}

/**
 * A member's balance at the end of `day` (`YYYY-MM-DD`): the operations dated on it or before, those a scenario `added` included, from the beginning
 * of the group, whatever the days a chart shows.
 */
export function balanceOn(member: string, day: string, added: readonly ReferenceOperation[] = []): number {
  return sum([...reference.operations, ...added].filter((operation) => operation.day <= day).map((operation) => balanceChange(operation, member)));
}

/** What the list says above its lines. */
export type ReferenceHeading =
  | { readonly kind: 'balance'; readonly balance: number }
  /** « Ma part », « J'ai payé » or « Total », the large amount, the count of expenses and the amount in small. */
  | { readonly label: string; readonly amount: number; readonly count: number; readonly detail: number };

/**
 * The heading of the list of `me` under `filter`, over the expenses alone: my balance without a filter; « J'ai payé » for me as the payer alone,
 * with what I advanced beyond my share; « Ma part » for « Me concerne » or me alone among the involved, without a payer, with the total; the total
 * and my share otherwise, the other criteria only narrowing what is counted; « , hors supprimées » after the label while deleted operations show,
 * which it never counts.
 */
export function heading(filter: ReferenceFilter, me: string): ReferenceHeading {
  const active =
    filter.involvesMe === true ||
    filter.paidByMe === true ||
    filter.payer !== undefined ||
    (filter.involved ?? []).length > 0 ||
    filter.minTotal !== undefined ||
    filter.maxTotal !== undefined ||
    filter.search !== undefined ||
    filter.from !== undefined ||
    filter.to !== undefined ||
    filter.deletedShown === true;
  if (!active) {
    return { kind: 'balance', balance: balanceOf(me) };
  }
  const aside = (label: string) => (filter.deletedShown === true ? `${label}, hors supprimées` : label);
  const kept = reference.operations.filter((operation) => operation.spending && keeps(operation, filter, me));
  if (kept.length === 0) {
    throw new Error('a scenario whose filter keeps no expense: the heading has no figure');
  }
  const total = sum(kept.map((operation) => operation.total));
  const share = sum(kept.map((operation) => shareOf(operation, me)));
  const involved = filter.involved ?? [];
  if (filter.paidByMe === true && filter.involvesMe !== true && involved.length === 0) {
    const paid = kept.filter((operation) => operation.payer === me);
    return {
      label: aside("J'ai payé"),
      amount: sum(paid.map((operation) => operation.total)),
      count: paid.length,
      detail: sum(paid.map((operation) => operation.total - shareOf(operation, me))),
    };
  }
  const involvedIsMe = involved.length === 1 && involved[0] === me;
  if (filter.paidByMe !== true && filter.payer === undefined && (involvedIsMe || (filter.involvesMe === true && involved.length === 0))) {
    return { label: aside('Ma part'), amount: share, count: kept.length, detail: total };
  }
  return { label: aside('Total'), amount: total, count: kept.length, detail: share };
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5, 7));
  return number === 12 ? `${String(year + 1)}-01` : `${String(year)}-${String(number + 1).padStart(2, '0')}`;
}

/** A whole percent of a total, half a percent up; « moins de 1 % » for a part above zero that would round to none. */
function percentOf(part: number, total: number): number | 'under1' {
  const percent = Math.floor((part * 200 + total) / (total * 2));
  return percent === 0 && part > 0 ? 'under1' : percent;
}

/** Whole percents of counts that add up to 100: each rounded down, the points left to the largest remainders, the earlier first on a tie. */
function percentsOf(counts: readonly number[]): (number | 'under1')[] {
  const whole = sum(counts);
  const floors = counts.map((count) => Math.floor((count * 100) / whole));
  const order = counts
    .map((count, index) => ({ index, remainder: (count * 100) % whole }))
    .toSorted((a, b) => firstOf(b.remainder - a.remainder, a.index - b.index));
  for (const { index } of order.slice(0, 100 - sum(floors))) {
    floors[index] = (floors[index] ?? 0) + 1;
  }
  return floors.map((percent, index) => (percent === 0 && (counts[index] ?? 0) > 0 ? 'under1' : percent));
}

/** Lower bounds of the sizes of an expense, in cents, a bound in the size it starts. */
const SIZES = [0, 1_000, 2_500, 5_000, 10_000];

/** What the statistics tab shows of `person` while `me` has set `filter`, `today` being the day of the phone. */
export interface ReferenceStats {
  readonly figures: {
    readonly total: number;
    readonly count: number;
    readonly share: number;
    readonly percent: number | 'under1';
    readonly paid: number;
    readonly paidCount: number;
  };
  /** The days the figures say they cover: the last one left out for an open end. */
  readonly span: { readonly from: string; readonly to?: string };
  /** Every month of the span, `août 2026`, with what the group spent and the person's share. */
  readonly months: readonly (readonly [string, number, number])[];
  /** Who paid, for what share: name (« Moi » for me), paid, share. */
  readonly members: readonly (readonly [string, number, number])[];
  /** Expenses in common with the person, what the person paid for each, what each paid for the person. */
  readonly partners: readonly (readonly [string, number, number, number])[];
  /** Expenses the person has a share of, which the line under the title of the partners counts. */
  readonly involved: number;
  readonly sizes: readonly (readonly [number, number | 'under1'])[];
  readonly median: number;
  readonly mean: number;
}

/**
 * The statistics of `person` over the expenses `filter` keeps, the filter being mine whoever is shown, by the rules of docs/decisions/statistiques.md
 * (points 8 and 10 to 15). One payer an operation in the corpus: what the person paid for another is the other's share of what the person paid.
 */
export function stats(filter: ReferenceFilter, me: string, person: string, today: string): ReferenceStats {
  const kept = reference.operations.filter((operation) => operation.spending && keeps(operation, filter, me));
  const total = sum(kept.map((operation) => operation.total));
  const share = sum(kept.map((operation) => shareOf(operation, person)));
  const paid = kept.filter((operation) => operation.payer === person);

  const days = kept.map((operation) => operation.day).toSorted();
  const from = filter.from ?? days[0] ?? '';
  const last = days.at(-1) ?? '';
  // A last day after today stops on today, or on an expense kept past it.
  const end = filter.to === undefined ? undefined : filter.to <= today ? filter.to : last > today ? last : today;
  const months: [string, number, number][] = [];
  for (let month = from.slice(0, 7); month <= (end ?? last).slice(0, 7); month = nextMonth(month)) {
    const inMonth = kept.filter((operation) => operation.day.startsWith(month));
    months.push([
      `${MONTHS[Number(month.slice(5, 7)) - 1] ?? ''} ${month.slice(0, 4)}`,
      sum(inMonth.map((operation) => operation.total)),
      sum(inMonth.map((operation) => shareOf(operation, person))),
    ]);
  }

  const label = (name: string) => (name === me ? 'Moi' : name);
  const rank = (name: string) => reference.members.indexOf(name);
  const members = reference.members
    .map((name) => ({
      name,
      paid: sum(kept.filter((operation) => operation.payer === name).map((operation) => operation.total)),
      share: sum(kept.map((operation) => shareOf(operation, name))),
    }))
    .filter((row) => row.name === person || row.paid > 0 || row.share !== 0)
    .toSorted((a, b) => firstOf(b.paid - a.paid, b.share - a.share, rank(a.name) - rank(b.name)));
  const partners = reference.members
    .filter((name) => name !== person)
    .map((name) => ({
      name,
      common: kept.filter((operation) => shareOf(operation, person) !== 0 && shareOf(operation, name) !== 0).length,
      paidFor: sum(kept.filter((operation) => operation.payer === person).map((operation) => shareOf(operation, name))),
      paidBy: sum(kept.filter((operation) => operation.payer === name).map((operation) => shareOf(operation, person))),
    }))
    .filter((row) => row.common > 0 || row.paidFor > 0 || row.paidBy > 0)
    .toSorted((a, b) => firstOf(b.common - a.common, b.paidFor + b.paidBy - (a.paidFor + a.paidBy), rank(a.name) - rank(b.name)));

  const totals = kept.map((operation) => operation.total).toSorted((a, b) => a - b);
  const counts = SIZES.map((low, index) => totals.filter((amount) => amount >= low && amount < (SIZES[index + 1] ?? Infinity)).length);
  const percents = percentsOf(counts);
  const middle = Math.floor(totals.length / 2);
  const median = totals.length % 2 === 1 ? (totals[middle] ?? 0) : Math.floor(((totals[middle - 1] ?? 0) + (totals[middle] ?? 0) + 1) / 2);

  return {
    figures: {
      total,
      count: kept.length,
      share,
      percent: percentOf(share, total),
      paid: sum(paid.map((operation) => operation.total)),
      paidCount: paid.length,
    },
    span: end === undefined ? { from } : { from, to: end },
    months,
    members: members.map((row) => [label(row.name), row.paid, row.share]),
    partners: partners.map((row) => [label(row.name), row.common, row.paidFor, row.paidBy]),
    involved: kept.filter((operation) => shareOf(operation, person) !== 0).length,
    sizes: counts.map((count, index) => [count, percents[index] ?? 0]),
    median,
    mean: Math.floor((2 * total + totals.length) / (2 * totals.length)),
  };
}

/** Tags set on the corpus by its titles, per type: the first rule whose word is in a title, compared as the search does, gives its tag. */
export type TagRules = readonly (readonly [word: string, tag: string])[];

/** The tag `rules` give a title, if any. */
export const tagOfTitle = (title: string, rules: TagRules): string | undefined => rules.find(([word]) => folded(title).includes(folded(word)))?.[1];

const byNames = new Intl.Collator('fr-FR', { sensitivity: 'base', numeric: true });

/**
 * The block « Par étiquette » of a type under `filter`, set by `me` (docs/decisions/etiquettes.md, point 16): the expenses kept, the corpus's and those
 * a scenario `added`, by the tag `rules` give their titles, in amounts of the group, by amount, then count, then name, and `without` last when it
 * counts any; each row its name, its number of expenses, its amount and its whole percent of the total, the percents adding up to 100.
 */
export function tagStats(
  filter: ReferenceFilter,
  me: string,
  rules: TagRules,
  without: string,
  added: readonly ReferenceOperation[] = [],
): (readonly [string, number, number, number | 'under1'])[] {
  const kept = [...reference.operations, ...added].filter((operation) => operation.spending && keeps(operation, filter, me));
  const rows = new Map<string, { count: number; total: number }>();
  let rest = { count: 0, total: 0 };
  for (const operation of kept) {
    const tag = tagOfTitle(operation.title, rules);
    const row = tag === undefined ? rest : (rows.get(tag) ?? { count: 0, total: 0 });
    const counted = { count: row.count + 1, total: row.total + operation.total };
    if (tag === undefined) {
      rest = counted;
    } else {
      rows.set(tag, counted);
    }
  }
  const sorted = [...rows]
    .toSorted(([a, first], [b, second]) => firstOf(second.total - first.total, second.count - first.count, byNames.compare(a, b)))
    .concat(rest.count === 0 ? [] : [[without, rest]]);
  const percents = percentsOf(sorted.map(([, row]) => row.total));
  return sorted.map(([name, row], index) => [name, row.count, row.total, percents[index] ?? 0]);
}
