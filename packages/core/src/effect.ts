import type { Cents } from './amount.ts';
import type { Entry, EntryV1, EntryV2 } from './entry.ts';
import { compareIds, type MemberId, type OperationId } from './ids.ts';

export interface Share {
  readonly member: MemberId;
  readonly amount: Cents;
}

/** What a member paid of an operation's total. */
export interface Payment {
  readonly member: MemberId;
  readonly amount: Cents;
}

/**
 * What an operation changes to the accounts: what each payer paid and the non-zero share of each involved member, each list ordered by member and
 * summing to the total.
 */
export interface Effect {
  /** One payment at least, each non-zero; a single one for a version 1. */
  readonly payments: readonly Payment[];
  /** Whether the operation counts in the total spent; each entry version decides, so that statistics never read the entry. */
  readonly countsAsSpending: boolean;
  readonly total: Cents;
  readonly shares: readonly Share[];
}

interface Weight {
  readonly member: MemberId;
  readonly weight: number;
}

// FNV-1a on 32 bits, as in Spliit (src/lib/shares.ts at f293974, MIT): seeding the leftover cent with the operation id keeps the effect a pure
// function of the operation while moving the extra cent from one member to another across operations.
function hash(value: string): number {
  let result = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 0x01000193);
  }
  return result >>> 0;
}

/**
 * Shares `amount` out by weight, by largest remainder (Hamilton apportionment, as in Spliit): every line gets the floor of its exact share,
 * then the cents left go to the largest remainders, ties broken by a rotation of the lines seeded by `seed`; each part says whether it got one.
 */
function apportion(seed: string, amount: number, lines: readonly Weight[]): (Share & { readonly leftover: boolean })[] {
  const totalWeight = lines.reduce((sum, line) => sum + line.weight, 0);
  const offset = hash(seed) % lines.length;
  const parts = lines.map((line, index) => {
    const exact = amount * line.weight;
    const floor = Math.floor(exact / totalWeight);
    return { member: line.member, floor, remainder: exact - floor * totalWeight, rotated: (index - offset + lines.length) % lines.length };
  });
  const left = amount - parts.reduce((sum, part) => sum + part.floor, 0);
  const extra = new Set(
    parts
      .toSorted((a, b) => (a.remainder === b.remainder ? a.rotated - b.rotated : b.remainder - a.remainder))
      .slice(0, left)
      .map((part) => part.member),
  );
  // Whole, non-negative and summing to `amount`, a validated sum of cents.
  return parts.map((part) => ({
    member: part.member,
    amount: (part.floor + (extra.has(part.member) ? 1 : 0)) as Cents,
    leftover: extra.has(part.member),
  }));
}

const byMember = (a: { member: MemberId }, b: { member: MemberId }): number => compareIds(a.member, b.member);

/**
 * Shares a separate amount equally between its members, ordered by `compareIds`: each gets the floor of the equal share; the cents left go first to
 * the members who received the fewest leftover cents so far in the entry (`received`, which it updates), then by the rotation seeded by `seed`, as
 * `apportion` breaks its ties. Without earlier leftover cents, the result is `apportion` with weights of 1.
 */
function shareEqually(seed: string, amount: number, members: readonly MemberId[], received: Map<MemberId, number>): Share[] {
  const floor = Math.floor(amount / members.length);
  const left = amount - floor * members.length;
  const offset = hash(seed) % members.length;
  const extra = new Set(
    members
      .map((member, index) => ({ member, count: received.get(member) ?? 0, rotated: (index - offset + members.length) % members.length }))
      .toSorted((a, b) => (a.count === b.count ? a.rotated - b.rotated : a.count - b.count))
      .slice(0, left)
      .map((part) => part.member),
  );
  for (const member of extra) {
    received.set(member, (received.get(member) ?? 0) + 1);
  }
  // Whole, non-negative and summing to `amount`, a validated sum of cents.
  return members.map((member) => ({ member, amount: (floor + (extra.has(member) ? 1 : 0)) as Cents }));
}

/** The non-zero shares, one per member (the sum of its parts), ordered by member: a zero share does not make a member involved. */
function sharesOf(parts: readonly Share[]): Share[] {
  const sums = new Map<MemberId, number>();
  for (const part of parts) {
    sums.set(part.member, (sums.get(part.member) ?? 0) + part.amount);
  }
  return [...sums]
    .filter(([, amount]) => amount > 0)
    .map(([member, amount]) => ({ member, amount: amount as Cents }))
    .toSorted(byMember);
}

function effectV1(operationId: OperationId, entry: EntryV1): Effect {
  const lines = entry.lines.toSorted(byMember);
  const fixed = lines.flatMap((line) => ('amount' in line ? [{ member: line.member, amount: line.amount }] : []));
  const weighted = lines.flatMap((line) => ('weight' in line ? [line] : []));
  const fixedTotal = fixed.reduce((sum, share) => sum + share.amount, 0);
  // Without weights the total, when absent, is the sum of the fixed amounts, which the entry schema caps.
  const total = entry.total ?? (fixedTotal as Cents);
  const apportioned = weighted.length > 0 ? apportion(operationId, total - fixedTotal, weighted) : [];
  return {
    payments: [{ member: entry.payer, amount: total }],
    countsAsSpending: entry.kind === 'expense',
    total,
    shares: sharesOf([...fixed, ...apportioned]),
  };
}

/**
 * Version 2: the fixed amounts as entered; what the separate amounts and the fixed amounts leave, shared by weight with the operation id as seed, as in
 * version 1, so that a weight `w` there and `100 × w` here give the same cents; then each separate amount, in the order of the entry, shared equally
 * between its members, its leftover cents going first to the members who received the fewest leftover cents so far, those of the sharing by weight
 * included, then by a rotation seeded by the operation id and the rank of the separate amount (docs/decisions/saisie-version-2.md). Each member's
 * share then stays within a cent of their exact share whenever the separate amounts all have the same members and, if there are weights, each of
 * these members has the same weight and no one else has any; not always otherwise.
 */
function effectV2(operationId: OperationId, entry: EntryV2): Effect {
  const lines = entry.lines.toSorted(byMember);
  const fixed = lines.flatMap((line) => ('amount' in line ? [{ member: line.member, amount: line.amount }] : []));
  const weighted = lines.flatMap((line) => ('weightHundredths' in line ? [{ member: line.member, weight: line.weightHundredths }] : []));
  const items = entry.items ?? [];
  const rest = entry.total - items.reduce((sum, item) => sum + item.amount, 0) - fixed.reduce((sum, share) => sum + share.amount, 0);
  const apportioned = weighted.length > 0 ? apportion(operationId, rest, weighted) : [];
  const received = new Map(apportioned.map((share) => [share.member, share.leftover ? 1 : 0]));
  // `:` is in no id: an item's seed never equals another operation's id.
  const itemParts = items.flatMap((item, rank) =>
    shareEqually(`${operationId}:${String(rank)}`, item.amount, item.members.toSorted(compareIds), received),
  );
  const coPayers = entry.coPayers ?? [];
  // The entry schema keeps what the co-payers leave above zero.
  const left = (entry.total - coPayers.reduce((sum, coPayer) => sum + coPayer.amount, 0)) as Cents;
  return {
    payments: [{ member: entry.payer, amount: left }, ...coPayers].toSorted(byMember),
    countsAsSpending: true,
    total: entry.total,
    shares: sharesOf([...fixed, ...apportioned, ...itemParts]),
  };
}

/** Computes the effect of an operation from its entry; the same function runs on the phone and on the server. */
export function computeEffect(operationId: OperationId, entry: Entry): Effect {
  return entry.version === 1 ? effectV1(operationId, entry) : effectV2(operationId, entry);
}
