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
  /** The only payer: Tricount has one an operation, its owner. */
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

/** Members in the group's order, and every operation of the corpus. */
export const reference = readCorpus();

const sum = (amounts: readonly number[]) => amounts.reduce((total, amount) => total + amount, 0);
const shareOf = (operation: ReferenceOperation, member: string) => operation.shares.get(member) ?? 0;
/** The first difference that is not zero, for an order on several keys. */
const firstOf = (...differences: readonly number[]) => differences.find((difference) => difference !== 0) ?? 0;

/** The criteria the scenarios set: the two pills, a search in the titles, days included at both ends. */
export interface ReferenceFilter {
  readonly involvesMe?: boolean;
  readonly paidByMe?: boolean;
  readonly search?: string;
  readonly from?: string;
  readonly to?: string;
}

/** Without accents, in lower case, trimmed: a title as the search compares it, any case and accents. */
const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .trim();

/**
 * Whether `filter`, set by `me`, keeps an operation: « Me concerne » when I have a share; « Payé par moi » when I paid; both pills together keep
 * either; the search a part of the title; the days, bounds included.
 */
export function keeps(operation: ReferenceOperation, filter: ReferenceFilter, me: string): boolean {
  const involved = shareOf(operation, me) > 0;
  const paid = operation.payer === me;
  const people =
    filter.involvesMe === true && filter.paidByMe === true
      ? involved || paid
      : (filter.involvesMe !== true || involved) && (filter.paidByMe !== true || paid);
  return (
    people &&
    (filter.search === undefined || folded(operation.title).includes(folded(filter.search))) &&
    (filter.from === undefined || operation.day >= filter.from) &&
    (filter.to === undefined || operation.day <= filter.to)
  );
}

/** A member's balance over every operation, reimbursements included: what they paid less their shares. */
export function balanceOf(member: string): number {
  return sum(reference.operations.map((operation) => (operation.payer === member ? operation.total : 0) - shareOf(operation, member)));
}

/** What the list says above its lines. */
export type ReferenceHeading =
  | { readonly kind: 'balance'; readonly balance: number }
  /** « Ma part », « J'ai payé » or « Total », the large amount, the count of expenses and the amount in small. */
  | { readonly label: string; readonly amount: number; readonly count: number; readonly detail: number };

/**
 * The heading of the list of `me` under `filter`, over the expenses alone: my balance without a filter; « J'ai payé » for « Payé par moi » alone,
 * with what I advanced beyond my share; « Ma part » for « Me concerne » alone, with the total; the total and my share otherwise, the search and the
 * days only narrowing what is counted.
 */
export function heading(filter: ReferenceFilter, me: string): ReferenceHeading {
  const active =
    filter.involvesMe === true || filter.paidByMe === true || filter.search !== undefined || filter.from !== undefined || filter.to !== undefined;
  if (!active) {
    return { kind: 'balance', balance: balanceOf(me) };
  }
  const kept = reference.operations.filter((operation) => operation.spending && keeps(operation, filter, me));
  if (kept.length === 0) {
    throw new Error('a scenario whose filter keeps no expense: the heading has no figure');
  }
  const total = sum(kept.map((operation) => operation.total));
  const share = sum(kept.map((operation) => shareOf(operation, me)));
  if (filter.paidByMe === true && filter.involvesMe !== true) {
    const paid = kept.filter((operation) => operation.payer === me);
    return {
      label: "J'ai payé",
      amount: sum(paid.map((operation) => operation.total)),
      count: paid.length,
      detail: sum(paid.map((operation) => operation.total - shareOf(operation, me))),
    };
  }
  if (filter.involvesMe === true && filter.paidByMe !== true) {
    return { label: 'Ma part', amount: share, count: kept.length, detail: total };
  }
  return { label: 'Total', amount: total, count: kept.length, detail: share };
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
 * The statistics of `person` over the expenses `filter` keeps, the filter being mine whoever is shown: the key figures; the months from the first
 * day of the period, or the first expense, to its last day, stopped on today, or the last expense for an open end; every member who paid or has a
 * share, and the person, by what they paid, then their share, then the group's order; the others the person shares expenses with or paid for, or
 * who paid for the person, by expenses in common (both have a share), then the sum of both amounts, then the group's order; one payer an operation
 * in the corpus, what the person paid for another is the other's share of what the person paid; the sizes, the middle expense and the mean, half a
 * cent up.
 */
export function stats(filter: ReferenceFilter, me: string, person: string, today: string): ReferenceStats {
  const kept = reference.operations.filter((operation) => operation.spending && keeps(operation, filter, me));
  const total = sum(kept.map((operation) => operation.total));
  const share = sum(kept.map((operation) => shareOf(operation, person)));
  const paid = kept.filter((operation) => operation.payer === person);

  const days = kept.map((operation) => operation.day).toSorted();
  const from = filter.from ?? days[0] ?? '';
  const last = days.at(-1) ?? '';
  const to = filter.to === undefined ? last : filter.to <= today ? filter.to : last > today ? last : today;
  const months: [string, number, number][] = [];
  for (let month = from.slice(0, 7); month <= to.slice(0, 7); month = nextMonth(month)) {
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
    .filter((row) => row.name === person || row.paid > 0 || row.share > 0)
    .toSorted((a, b) => firstOf(b.paid - a.paid, b.share - a.share, rank(a.name) - rank(b.name)));
  const partners = reference.members
    .filter((name) => name !== person)
    .map((name) => ({
      name,
      common: kept.filter((operation) => shareOf(operation, person) > 0 && shareOf(operation, name) > 0).length,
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
    months,
    members: members.map((row) => [label(row.name), row.paid, row.share]),
    partners: partners.map((row) => [label(row.name), row.common, row.paidFor, row.paidBy]),
    involved: kept.filter((operation) => shareOf(operation, person) > 0).length,
    sizes: counts.map((count, index) => [count, percents[index] ?? 0]),
    median,
    mean: Math.floor((2 * total + totals.length) / (2 * totals.length)),
  };
}
