import type { Cents } from './amount.ts';
import { fullEntry } from './completion.ts';
import type { Conflict } from './conflict.ts';
import { amountPaid, byMember } from './effect.ts';
import { type CoPayer, coPayersOf, type Entry, type EntryItemV3, type EntryV3, entryV3Schema, itemsOf, paidOf } from './entry.ts';
import { compareIds, type ItemId, type MemberId, type TagTypeId } from './ids.ts';
import { canonicalJson } from './json.ts';
import { isLive, type LiveRevision, type Operation, operationSchema } from './operation.ts';
import { type CaptureReference, MAX_RECEIPT_CAPTURES } from './storedCapture.ts';
import type { RevisionTags } from './tags.ts';

/** The revision to write, the answer added to the current version, or why it could not be. */
export type Merge = { readonly ok: true; readonly operation: LiveRevision } | { readonly ok: false; readonly conflict: Conflict };

/** The conflicts a comparison may meet together; the others are told before it, or once it met none. */
type Met = Exclude<Conflict, { kind: 'unknown_base' | 'deleted' | 'completed_since' }>;
type Report = (conflict: Met) => void;

/** Of several conflicts, the lowest is said: what explains the others first. */
const RANK: Readonly<Record<Met['kind'], number>> = {
  total_changed: 0,
  item_removed: 1,
  item_price_changed: 2,
  member_removed: 3,
  item_taken: 4,
  already_answered: 5,
  not_enough_left: 6,
  answered_since: 7,
  split_changed: 8,
  both_changed: 9,
  other: 10,
};

const same = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

/** Changed on one side, that side's value; changed alike on both, once; changed differently, a clash, which keeps the current value. */
function threeWay<T>(base: T, current: T, sent: T): { readonly value: T; readonly clash: boolean } {
  if (same(sent, base) || same(sent, current)) {
    return { value: current, clash: false };
  }
  return same(current, base) ? { value: sent, clash: false } : { value: current, clash: true };
}

/** For what may change on both sides without a clash: the last value received wins, unless the answer left it as it was. */
const latest = <T>(base: T, current: T, sent: T): T => (same(sent, base) ? current : sent);

/** A set changed on both sides: the current one, less what the answer took out, plus what it added. */
const fuse = <T>(base: readonly T[], current: readonly T[], sent: readonly T[]): T[] => [
  ...current.filter((one) => sent.includes(one) || !base.includes(one)),
  ...sent.filter((one) => !base.includes(one) && !current.includes(one)),
];

/** An object without its undefined fields, as the strict types and the stored revisions want it. */
const defined = (fields: object): object => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

/**
 * An entry as a version 3, to compare it member by member and amount by amount; `undefined` when it shares by weights, has a separate amount without
 * identifier, or is no expense. Nothing is lost: a complete expense has no participant left without anything.
 */
function asV3(entry: Entry): EntryV3 | undefined {
  if (entry.version === 3) {
    return entry;
  }
  const items = itemsOf(entry);
  const coPayers = coPayersOf(entry);
  return entryV3Schema.safeParse({
    version: 3,
    kind: entry.kind,
    payer: entry.payer,
    ...(coPayers.length > 0 && { coPayers }),
    total: entry.version === 1 ? amountPaid(entry) : entry.total,
    participants: [...new Set([...entry.lines.map((line) => line.member), ...items.flatMap((item) => item.members)])],
    lines: entry.lines,
    ...(items.length > 0 && { items }),
  }).data;
}

const sorted = (members: readonly MemberId[]): MemberId[] => members.toSorted(compareIds);

const payersOf = ({ payer, coPayers = [] }: EntryV3): { readonly payer: MemberId; readonly coPayers: readonly CoPayer[] } => ({
  payer,
  coPayers: coPayers.toSorted(byMember),
});

/** What an entry says, whatever the order of its lists and, when it names what it shares out, its version. */
function contentOf(entry: Entry): unknown {
  const split = asV3(entry);
  if (split === undefined) {
    return entry;
  }
  const { total, participants, lines, items = [] } = split;
  return {
    ...payersOf(split),
    total,
    participants: sorted(participants),
    lines: lines.toSorted(byMember),
    items: items.map((item) => ({ ...item, members: sorted(item.members) })).toSorted((a, b) => compareIds(a.id, b.id)),
  };
}

const sameEntry = (a: Entry, b: Entry): boolean => same(contentOf(a), contentOf(b));

/** One of the three entries compared, its amounts found by member and by identifier. */
interface Side {
  readonly entry: EntryV3;
  readonly participants: readonly MemberId[];
  readonly fixed: ReadonlyMap<MemberId, Cents>;
  readonly items: ReadonlyMap<ItemId, EntryItemV3>;
}

const sideOf = (entry: EntryV3, items: readonly EntryItemV3[] = entry.items ?? []): Side => ({
  entry,
  participants: entry.participants,
  fixed: new Map(entry.lines.map((line) => [line.member, line.amount])),
  items: new Map(items.map((item) => [item.id, item])),
});

/** The version the answer starts from, the current one and the answer, this one without what it gives twice (`givenTwice`). */
interface Sides {
  readonly base: Side;
  readonly current: Side;
  readonly sent: Side;
  /** What the answer gives to people it names one by one, under the current version's identifier when both give it: it stays theirs alone. */
  readonly namedTwice: ReadonlySet<ItemId>;
}

/** What the fixed amounts and the separate amounts, taken or not, take of the total. */
const takenBy = (fixed: ReadonlyMap<MemberId, Cents>, items: ReadonlyMap<ItemId, EntryItemV3>): number =>
  [...fixed.values(), ...[...items.values()].map((item) => Math.max(item.amount, 0))].reduce((sum, amount) => sum + amount, 0);

const sharedByAll = (side: Side, item: EntryItemV3): boolean => item.members.length === side.participants.length;

/** Common costs shared by all the participants of their version, which stay so when these change. */
const isForAll = (side: Side, item: EntryItemV3): boolean => item.common === true && sharedByAll(side, item);

/** What makes two separate amounts interchangeable, whoever has them (two « Burger 12,00 € »). */
const dishOf = ({ label, description, amount, common }: EntryItemV3): object => ({ label, description, amount, common });

const named = ({ id, label, amount }: EntryItemV3) => ({ id, amount, ...(label !== undefined && { label }) });

/**
 * The separate amounts the answer gives exactly as the current version already does under another identifier, each with that identifier: two people who
 * each gave Firmin one of two identical burgers gave him one burger, and two people who both shared the rest between all shared it once.
 */
function givenTwice(base: Side, current: Side, sent: Side): ReadonlyMap<ItemId, ItemId> {
  const alike = (item: EntryItemV3, side: Side, one: EntryItemV3, other: Side) =>
    same(dishOf(item), dishOf(one)) &&
    base.items.has(item.id) === base.items.has(one.id) &&
    ((isForAll(side, item) && isForAll(other, one)) || same(sorted(item.members), sorted(one.members)));
  // What one side gave since the base, left out what the other side gave alike under the same identifier.
  const givenOn = (side: Side, other: Side) =>
    [...side.items.values()].filter((item) => {
      const before = base.items.get(item.id);
      const counterpart = other.items.get(item.id);
      return (
        item.members.length > 0 &&
        (before === undefined || (before.members.length === 0 && same(dishOf(item), dishOf(before)))) &&
        (counterpart === undefined || !alike(item, side, counterpart, other))
      );
    });
  const already = givenOn(current, sent);
  const twice = new Map<ItemId, ItemId>();
  for (const item of givenOn(sent, current)) {
    const place = already.findIndex((one) => alike(item, sent, one, current));
    for (const { id } of place === -1 ? [] : already.splice(place, 1)) {
      twice.set(item.id, id);
    }
  }
  return twice;
}

/**
 * What a member has of their own on one side, to tell whether it changed: neither common costs nor discounts, as the base marks them; nor an amount added
 * for all the participants, which answers for nobody in particular. `renamed` gives the identifiers to compare some separate amounts under.
 */
function ownOf(base: Side, side: Side, member: MemberId, renamed: ReadonlyMap<ItemId, ItemId> = new Map()): unknown {
  const items = [...side.items.values()].filter((item) => {
    const before = base.items.get(item.id);
    const { amount, common } = before ?? item;
    const forAll = before === undefined && item.members.length > 1 && sharedByAll(side, item);
    return amount > 0 && common !== true && !forAll && item.members.includes(member);
  });
  return [side.fixed.get(member), items.map((item) => renamed.get(item.id) ?? item.id).toSorted(compareIds)];
}

/** Whether a side gave the member something since the base: an amount, a separate amount, a discount, or more of common costs than all have. */
function wasGiven(base: Side, side: Side, member: MemberId): boolean {
  const fixed = side.fixed.get(member);
  return (
    (fixed !== undefined && fixed !== base.fixed.get(member)) ||
    [...side.items.values()].some((item) => {
      const before = base.items.get(item.id);
      if (!item.members.includes(member)) {
        return false;
      }
      if (before === undefined) {
        return !isForAll(side, item);
      }
      const leftToFewer = before.members.some((one) => side.participants.includes(one) && !item.members.includes(one));
      return isForAll(base, before) ? leftToFewer : !before.members.includes(member);
    })
  );
}

/** Who answered since the base: whose own amounts changed, or who shares an amount added since, for all and as common costs included. */
function answeredSince({ base, current }: Sides): MemberId[] {
  const added = [...current.items.values()].filter((item) => item.amount > 0 && !base.items.has(item.id)).flatMap((item) => item.members);
  return [...new Set([...current.participants, ...base.participants])].filter(
    (member) => added.includes(member) || !same(ownOf(base, base, member), ownOf(base, current, member)),
  );
}

/** Whether a side changed who has a separate amount of the base. */
const heldOtherwise = (base: Side, before: EntryItemV3, side: Side, item: EntryItemV3): boolean =>
  !(isForAll(base, before) && sharedByAll(side, item)) && !same(sorted(item.members), sorted(before.members));

/** Whether the answer changes an amount, or who has it, which only makes sense on the total it was entered with. */
function changesAmounts(base: Side, sent: Side): boolean {
  const amounts = (side: Side) => side.entry.lines.toSorted(byMember);
  return (
    !same(amounts(sent), amounts(base)) ||
    [...base.items.keys()].some((id) => !sent.items.has(id)) ||
    [...sent.items.values()].some((item) => {
      const before = base.items.get(item.id);
      return item.amount !== before?.amount || heldOtherwise(base, before, sent, item);
    })
  );
}

/**
 * Adds the participants: those added on both sides, less those taken out on either, unless the other side gave them something, which would be lost or
 * charged to someone who was taken out.
 */
function mergeParticipants({ base, current, sent }: Sides, report: Report): MemberId[] {
  const takenOut = (side: Side, other: Side) =>
    base.participants.filter((member) => !side.participants.includes(member) && other.participants.includes(member) && wasGiven(base, other, member));
  for (const member of takenOut(current, sent)) {
    report({ kind: 'member_removed', member });
  }
  const members = takenOut(sent, current);
  if (members.length > 0) {
    report({ kind: 'answered_since', members });
  }
  return fuse(base.participants, current.participants, sent.participants);
}

/** The amounts fixed for each member, whose clashes `checkAnswers` and `mergeParticipants` tell. */
function mergeFixed({ base, current, sent }: Sides): Map<MemberId, Cents> {
  const fixed = new Map<MemberId, Cents>();
  for (const member of new Set([...current.fixed.keys(), ...sent.fixed.keys()])) {
    const { value } = threeWay(base.fixed.get(member), current.fixed.get(member), sent.fixed.get(member));
    if (value !== undefined) {
      fixed.set(member, value);
    }
  }
  return fixed;
}

/** One person, one answer, whether on their amount or on two different dishes: compared on the whole answer, what it gives twice included. */
function checkAnswers(base: Side, current: Side, received: Side, twice: ReadonlyMap<ItemId, ItemId>, report: Report): void {
  for (const member of current.participants.filter((one) => received.participants.includes(one))) {
    if (threeWay(ownOf(base, base, member), ownOf(base, current, member), ownOf(base, received, member, twice)).clash) {
      report({ kind: 'already_answered', member });
    }
  }
}

/** A separate amount the three sides have; `members` is `undefined` when who has it changed on both sides in ways that do not add up. */
function mergeItem(
  sides: Sides,
  [before, now, asked]: readonly [EntryItemV3, EntryItemV3, EntryItemV3],
  participants: readonly MemberId[],
  report: Report,
): Omit<EntryItemV3, 'members'> & { readonly members: readonly MemberId[] | undefined } {
  const { base, current, sent } = sides;
  const item = named(before);
  const amount = threeWay(before.amount, now.amount, asked.amount);
  if (amount.clash || (now.amount !== before.amount && now.amount !== asked.amount && heldOtherwise(base, before, sent, asked))) {
    report({ kind: 'item_price_changed', item, after: now.amount });
  }
  if (asked.amount !== before.amount && asked.amount !== now.amount) {
    const members = answeredSince(sides);
    if (members.length > 0) {
      report({ kind: 'answered_since', members });
    } else if (now.common !== true && heldOtherwise(base, before, current, now)) {
      // A discount: whoever took it does not count as having answered, but took it at its former amount.
      report({ kind: 'item_taken', item, members: now.members });
    }
  }
  const label = threeWay(before.label, now.label, asked.label);
  const description = threeWay(before.description, now.description, asked.description);
  if (label.clash) {
    report({ kind: 'both_changed', field: 'label', item });
  }
  if (description.clash) {
    report({ kind: 'both_changed', field: 'description', item });
  }
  const common = threeWay(before.common, now.common, asked.common).value;

  const membersOf = (): readonly MemberId[] | undefined => {
    if (before.common === true && now.common === true && asked.common === true) {
      if (isForAll(base, before) && isForAll(current, now) && isForAll(sent, asked)) {
        return participants;
      }
      const members = fuse(before.members, now.members, asked.members).filter((member) => participants.includes(member));
      // Nobody is left with a larger part than a side that put them in gave them, as when each side took someone else out.
      const fair = members.every((member) => [now, asked].some((one) => one.members.includes(member) && one.members.length <= members.length));
      return fair && members.length > 0 ? members : undefined;
    }
    const holders = threeWay(sorted(before.members), sorted(now.members), sorted(asked.members));
    if (!holders.clash) {
      return holders.value;
    }
    // Two people who both joined a dish someone has both had some of it; one joining while another leaves would pay for more than they saw.
    const joined = (one: EntryItemV3) => before.members.every((member) => one.members.includes(member));
    return before.members.length > 0 && joined(now) && joined(asked) ? fuse(before.members, now.members, asked.members) : undefined;
  };
  return {
    id: now.id,
    amount: amount.value,
    ...(label.value !== undefined && { label: label.value }),
    ...(description.value !== undefined && { description: description.value }),
    ...(common !== undefined && { common }),
    members: membersOf(),
  };
}

/** A separate amount only one side still has, or that neither the base had: `undefined` once taken out. */
function mergeAddedOrRemoved(
  { base, current, sent, namedTwice }: Sides,
  { before, now, asked }: Readonly<Record<'before' | 'now' | 'asked', EntryItemV3 | undefined>>,
  participants: readonly MemberId[],
  report: Report,
): EntryItemV3 | undefined {
  const added = (side: Side, item: EntryItemV3) =>
    isForAll(side, item) && !namedTwice.has(item.id) ? { ...item, members: [...participants] } : item;
  if (before === undefined) {
    if (now !== undefined && asked !== undefined && !same([dishOf(now), sorted(now.members)], [dishOf(asked), sorted(asked.members)])) {
      report({ kind: 'item_taken', item: named(asked), members: now.members });
    }
    return now !== undefined ? added(current, now) : asked && added(sent, asked);
  }
  const item = named(before);
  if (asked !== undefined) {
    if (heldOtherwise(base, before, sent, asked) || !same(dishOf(asked), dishOf(before))) {
      report({ kind: 'item_removed', item });
    }
  }
  if (now !== undefined) {
    if (now.amount !== before.amount) {
      report({ kind: 'item_price_changed', item, after: now.amount });
    }
    if (heldOtherwise(base, before, current, now)) {
      report({ kind: 'item_taken', item, members: now.members });
    }
    for (const field of ['label', 'description', 'common'] as const) {
      if (now[field] !== before[field]) {
        report({ kind: 'both_changed', field, item });
      }
    }
  }
  return undefined;
}

/** The separate amounts, those of the current version first. */
function mergeItems(sides: Sides, participants: readonly MemberId[], report: Report): Map<ItemId, EntryItemV3> {
  const { base, current, sent } = sides;
  const items = new Map<ItemId, EntryItemV3>();
  const displaced: (readonly [EntryItemV3, EntryItemV3, EntryItemV3])[] = [];
  for (const id of new Set([...current.items.keys(), ...sent.items.keys()])) {
    const [before, now, asked] = [base.items.get(id), current.items.get(id), sent.items.get(id)];
    if (before !== undefined && now !== undefined && asked !== undefined) {
      const { members, ...item } = mergeItem(sides, [before, now, asked], participants, report);
      items.set(id, { ...item, members: [...(members ?? now.members)] });
      if (members === undefined) {
        displaced.push([before, now, asked]);
      }
    } else {
      const item = mergeAddedOrRemoved(sides, { before, now, asked }, participants, report);
      if (item !== undefined) {
        items.set(id, item);
      }
    }
  }
  // Only once the others are known: an identical dish left free by both sides stands for the one someone else took first. Who has it on both sides
  // answered for one dish, shared differently: giving them the second one too would charge them for both.
  for (const [before, now, asked] of displaced) {
    const twin =
      before.members.length === 0 && same(dishOf(asked), dishOf(before)) && !asked.members.some((member) => now.members.includes(member))
        ? [...items.values()].find((one) => one.members.length === 0 && same(dishOf(one), dishOf(before)))
        : undefined;
    if (twin === undefined) {
      report({ kind: 'item_taken', item: named(before), members: now.members });
    } else {
      items.set(twin.id, { ...twin, members: asked.members });
    }
  }
  return items;
}

/**
 * Who paid, in one block. The payer pays what the co-payers leave of `paid`, what the result says was paid: co-payers entered since only hold when one
 * of the sides that has them saw that sum.
 */
function mergePayers({ base, current, sent }: Sides, paid: number, report: Report): ReturnType<typeof payersOf> {
  const before = payersOf(base.entry);
  const { value, clash } = threeWay(before, payersOf(current.entry), payersOf(sent.entry));
  const seen = [current, sent].some((side) => same(payersOf(side.entry), value) && paidOf(side.entry) === paid);
  if (clash || (value.coPayers.length > 0 && !same(value, before) && !seen)) {
    report({ kind: 'both_changed', field: 'payers' });
  }
  return value;
}

/** The total, which holds the amounts entered with it: changed on one side, it stands only if the other entered none. */
function mergeTotal(sides: Sides, report: Report): Cents {
  const { base, current, sent } = sides;
  const [before, now, asked] = [base.entry.total, current.entry.total, sent.entry.total];
  if (now !== before && now !== asked) {
    const changesPaid = sent.entry.coPayers !== undefined && !same(payersOf(sent.entry), payersOf(base.entry));
    if (asked !== before || changesPaid || changesAmounts(base, sent)) {
      report({ kind: 'total_changed', before, after: now });
    }
  } else if (asked !== before && asked !== now) {
    const members = answeredSince(sides);
    if (members.length > 0) {
      report({ kind: 'answered_since', members });
    }
  }
  return latest(before, now, asked);
}

/** The split of the answer added to the current one, worth nothing once a conflict is reported; not checked against the schema. */
function mergeSplit(base: Side, current: Side, received: Side, report: Report): unknown {
  const twice = givenTwice(base, current, received);
  checkAnswers(base, current, received, twice, report);
  // What is given twice goes back to what it was, and is taken once from the current version.
  const once = [...received.items.values()].map((item) => (twice.has(item.id) ? base.items.get(item.id) : item));
  const sides = {
    base,
    current,
    sent: sideOf(
      received.entry,
      once.filter((item) => item !== undefined),
    ),
    namedTwice: new Set([...received.items.values()].flatMap((item) => (isForAll(received, item) ? [] : [twice.get(item.id) ?? item.id]))),
  };
  const participants = mergeParticipants(sides, report);
  const fixed = mergeFixed(sides);
  const items = mergeItems(sides, participants, report);
  const total = mergeTotal(sides, report);
  const { payer, coPayers } = mergePayers(sides, paidOf({ total, items: [...items.values()] }), report);
  const [taken, takenNow] = [takenBy(fixed, items), takenBy(current.fixed, current.items)];
  if (taken > total && total === current.entry.total) {
    report({ kind: 'not_enough_left', left: (total - takenNow) as Cents, asked: (taken - takenNow) as Cents });
  }
  return {
    version: 3,
    kind: 'expense',
    payer,
    ...(coPayers.length > 0 && { coPayers }),
    total,
    participants,
    lines: [...fixed].map(([member, amount]) => ({ member, amount })),
    ...(items.size > 0 && { items: [...items.values()] }),
  };
}

/** The entry of the result, worth nothing once a conflict is reported. */
function mergeEntry(base: Entry, current: Entry, sent: Entry, report: Report): Entry {
  if (sameEntry(sent, base) || sameEntry(sent, current)) {
    return current;
  }
  if (sameEntry(current, base)) {
    return sent;
  }
  const [before, now, asked] = [asV3(base), asV3(current), asV3(sent)];
  if (before === undefined || now === undefined || asked === undefined) {
    report({ kind: 'split_changed' });
    return current;
  }
  const merged = entryV3Schema.safeParse(mergeSplit(sideOf(before), sideOf(now), sideOf(asked), report));
  if (!merged.success) {
    report({ kind: 'other' });
    return current;
  }
  return merged.data;
}

/** The tag of each type, the last received winning; absent rather than empty. */
function mergeTags(base: RevisionTags = {}, current: RevisionTags = {}, sent: RevisionTags = {}): object | undefined {
  const types = Object.keys({ ...current, ...sent }) as TagTypeId[];
  const tags = defined(Object.fromEntries(types.map((type) => [type, latest(base[type], current[type], sent[type])])));
  return Object.keys(tags).length > 0 ? tags : undefined;
}

/** The captures added and taken out on both sides, absent rather than empty. */
function mergeCaptures(
  base: readonly CaptureReference[] = [],
  current: readonly CaptureReference[] = [],
  sent: readonly CaptureReference[] = [],
  report: Report,
): object[] | undefined {
  const versions = (captures: readonly CaptureReference[]) => captures.map((capture) => capture.version);
  const { value, clash } = threeWay(versions(base), versions(current), versions(sent));
  const merged = clash ? fuse(versions(base), versions(current), versions(sent)) : value;
  if (merged.length > MAX_RECEIPT_CAPTURES) {
    report({ kind: 'both_changed', field: 'captures' });
  }
  return merged.length > 0 ? merged.map((version) => ({ version })) : undefined;
}

/**
 * Adds an answer to an expense to complete to those received since: compares the version it starts from, the current one and the answer, keeps what each
 * side changed alone, and refuses the whole answer when one of its changes meets another (docs/decisions/depense-a-completer.md, points 11, 12 and 25
 * to 33). Nothing is guessed: no participant is given anything that neither side gave them, and no answer disappears without a conflict. The result is
 * identified, signed and dated as the answer is, and written in version 2 once nothing is missing. Never throws.
 */
export function mergeRevision(base: LiveRevision, current: Operation, sent: LiveRevision): Merge {
  if (!isLive(current)) {
    return { ok: false, conflict: { kind: 'deleted', ...(current.author !== undefined && { author: current.author }) } };
  }
  const conflicts: Met[] = [];
  const report: Report = (conflict) => {
    conflicts.push(conflict);
  };
  const entry = mergeEntry(base.entry, current.entry, sent.entry, report);
  const captures = mergeCaptures(base.captures, current.captures, sent.captures, report);
  const [conflict] = conflicts.toSorted((a, b) => RANK[a.kind] - RANK[b.kind]);
  if (conflict !== undefined) {
    return { ok: false, conflict };
  }
  const full = fullEntry(entry);
  // Reopening a complete expense is only for who saw it as it is now.
  if (full === undefined && fullEntry(current.entry) !== undefined && !sameEntry(current.entry, base.entry)) {
    return { ok: false, conflict: { kind: 'completed_since' } };
  }
  const operation = operationSchema.safeParse(
    defined({
      id: sent.id,
      revisionId: sent.revisionId,
      author: sent.author,
      recordedAt: sent.recordedAt,
      title: latest(base.title, current.title, sent.title),
      date: latest(base.date, current.date, sent.date),
      emoji: latest(base.emoji, current.emoji, sent.emoji),
      tags: mergeTags(base.tags, current.tags, sent.tags),
      captures,
      refundOf: latest(base.refundOf, current.refundOf, sent.refundOf),
      entry: full ?? entry,
    }),
  );
  return operation.success && isLive(operation.data) ? { ok: true, operation: operation.data } : { ok: false, conflict: { kind: 'other' } };
}
