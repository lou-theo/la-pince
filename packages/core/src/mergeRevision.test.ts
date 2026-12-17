import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { completionOf } from './completion.ts';
import { type Conflict, conflictSchema } from './conflict.ts';
import { computeEffect } from './effect.ts';
import { operationIdSchema } from './ids.ts';
import { canonicalJson } from './json.ts';
import { mergeRevision } from './mergeRevision.ts';
import { isLive, type LiveRevision, type Operation, operationSchema } from './operation.ts';

const four = ['agathe', 'basile', 'firmin', 'isidore'];

interface Item {
  amount: number;
  members: string[];
  label?: string;
  description?: string;
  common?: true;
}
/** A revision written by member and by identifier, so that a test changes one thing of it and compares it whatever the order of its lists. */
interface Draft {
  title: string;
  date: string;
  emoji?: string;
  tags: Record<string, string>;
  captures: string[];
  payer: string;
  coPayers: Record<string, number>;
  total: number;
  participants: string[];
  fixed: Record<string, number>;
  items: Record<string, Item>;
}
type Change = (draft: Draft) => void;

const byMember = (amounts: Record<string, number>) => Object.entries(amounts).map(([member, amount]) => ({ member, amount }));

function live(draft: Draft, fields: { version?: 2; revisionId?: string; author?: string; recordedAt?: string } = {}): LiveRevision {
  const { version = 3, ...signature } = fields;
  const items = Object.entries(draft.items).map(([id, item]) => ({ id, ...item }));
  const operation = operationSchema.parse({
    id: 'bar',
    revisionId: 'r',
    ...signature,
    title: draft.title,
    date: draft.date,
    ...(draft.emoji !== undefined && { emoji: draft.emoji }),
    ...(Object.keys(draft.tags).length > 0 && { tags: draft.tags }),
    ...(draft.captures.length > 0 && { captures: draft.captures.map((version_) => ({ version: version_ })) }),
    entry: {
      version,
      kind: 'expense',
      payer: draft.payer,
      ...(Object.keys(draft.coPayers).length > 0 && { coPayers: byMember(draft.coPayers) }),
      total: draft.total,
      ...(version === 3 && { participants: draft.participants }),
      lines: byMember(draft.fixed),
      ...(items.length > 0 && { items }),
    },
  });
  if (!isLive(operation)) {
    throw new Error('a deletion');
  }
  return operation;
}

function read(operation: Operation): Draft {
  if (!isLive(operation) || operation.entry.version === 1) {
    throw new Error('not an expense to complete');
  }
  const { title, date, emoji, tags, captures, entry } = operation;
  const items = entry.items ?? [];
  const participants = entry.version === 3 ? entry.participants : [...entry.lines.map((line) => line.member), ...items.flatMap((one) => one.members)];
  return {
    title,
    date,
    ...(typeof emoji === 'string' && { emoji }),
    tags: { ...tags },
    captures: (captures ?? []).map((capture) => capture.version),
    payer: entry.payer,
    coPayers: Object.fromEntries((entry.coPayers ?? []).map((one) => [one.member, one.amount])),
    total: entry.total,
    participants: [...new Set(participants)].toSorted(),
    fixed: Object.fromEntries(entry.lines.map((line) => [line.member, 'amount' in line ? line.amount : Number.NaN])),
    items: Object.fromEntries(items.map(({ id, members, ...item }) => [String(id), { ...item, members: members.toSorted() } as Item])),
  };
}

/**
 * A bar of 80,00 € paid by Basile. He had the Margherita; the Calzone, the Reine, two identical burgers and the water are to take, the wine is shared by
 * Agathe and Basile, the delivery by all; 10,00 € are covered by no amount.
 */
const bar = (): Draft => ({
  title: 'Pizzas',
  date: '2026-12-10',
  emoji: '🍕',
  tags: { category: 'food' },
  captures: [],
  payer: 'basile',
  coPayers: {},
  total: 8_000,
  participants: [...four],
  fixed: {},
  items: {
    margherita: { label: 'Margherita', amount: 1_000, members: ['basile'] },
    calzone: { label: 'Calzone', amount: 1_200, members: [] },
    reine: { label: 'Reine', amount: 1_400, members: [] },
    burger1: { label: 'Burger', amount: 900, members: [] },
    burger2: { label: 'Burger', amount: 900, members: [] },
    wine: { label: 'Vin', amount: 1_100, members: ['agathe', 'basile'] },
    delivery: { label: 'Livraison', amount: 400, members: [...four], common: true },
    code: { label: 'Promo', amount: -500, members: [] },
    water: { label: 'Eau', amount: 100, members: [] },
  },
});

const changed = (...changes: Change[]): Draft => {
  const draft = bar();
  for (const change of changes) {
    change(draft);
  }
  return draft;
};
const itemOf = (draft: Draft, id: string): Item => {
  const item = draft.items[id];
  if (item === undefined) {
    throw new Error(`no ${id}`);
  }
  return item;
};
/** Adds fifty separate amounts of a cent, half of what an entry holds. */
const many =
  (prefix: string): Change =>
  (draft) => {
    for (let index = 0; index < 50; index += 1) {
      draft.items[`${prefix}${String(index)}`] = { amount: 1, members: [] };
    }
  };
/** Gives a separate amount to these members alone; none to leave it free. */
const give =
  (id: string, ...members: string[]): Change =>
  (draft) => {
    itemOf(draft, id).members = members;
  };
const fix =
  (member: string, amount: number): Change =>
  (draft) => {
    draft.fixed[member] = amount;
  };
const set =
  (fields: Partial<Draft>): Change =>
  (draft) => {
    Object.assign(draft, fields);
  };
const setItem =
  (id: string, fields: Partial<Item>): Change =>
  (draft) => {
    Object.assign(itemOf(draft, id), fields);
  };
const add =
  (id: string, item: Item): Change =>
  (draft) => {
    draft.items[id] = { ...item, members: [...item.members] };
  };
const remove =
  (id: string): Change =>
  (draft) => {
    draft.items = Object.fromEntries(Object.entries(draft.items).filter(([one]) => one !== id));
  };
/** Adds a participant, who shares the delivery as the app would have it. */
const join =
  (member: string): Change =>
  (draft) => {
    draft.participants.push(member);
    itemOf(draft, 'delivery').members.push(member);
  };
/** Unticks a participant, who leaves all they had. */
const untick =
  (member: string): Change =>
  (draft) => {
    draft.participants = draft.participants.filter((one) => one !== member);
    draft.fixed = Object.fromEntries(Object.entries(draft.fixed).filter(([one]) => one !== member));
    for (const item of Object.values(draft.items)) {
      item.members = item.members.filter((one) => one !== member);
    }
  };

// A change of its own on each side, answering nothing, so that a row never goes through the shortcut of a side that changed nothing.
const currentAside = setItem('water', { description: 'Plate' });
const sentAside = setItem('water', { label: 'Eau gazeuse' });

/** What comes of `sent`, entered from `base` and received once `current` was written. */
const merge = (current: Change[], sent: Change[], base: Change[] = []) =>
  mergeRevision(live(changed(...base)), live(changed(...base, ...current, currentAside)), live(changed(...base, ...sent, sentAside)));
/** What the answer gives: the revision to write, or the conflict, which its schema accepts. */
const outcome = (current: Change[], sent: Change[], base: Change[] = []): Draft | Conflict => {
  const result = merge(current, sent, base);
  return result.ok ? read(result.operation) : conflictSchema.parse(result.conflict);
};
/** The revision that says these changes, beside those each side made apart. */
const revision = (changes: Change[], base: Change[] = []): Draft => read(live(changed(...base, ...changes, currentAside, sentAside)));

const calzone = { id: 'calzone', label: 'Calzone', amount: 1_200 };
const margherita = { id: 'margherita', label: 'Margherita', amount: 1_000 };
const wine = { id: 'wine', label: 'Vin', amount: 1_100 };
const code = { id: 'code', label: 'Promo', amount: -500 };

interface Row {
  readonly name: string;
  readonly base?: Change[];
  readonly one: Change;
  /** A change of the same field that says something else, received after `one`. */
  readonly other: Change;
  /** What `other` after `one` gives: the changes of the result, or the conflict. */
  readonly both: Change[] | { readonly kind: Conflict['kind']; readonly [field: string]: unknown };
}

const capture = (letter: string) => letter.repeat(22);

const rows: Row[] = [
  { name: 'title', one: set({ title: 'Pizza' }), other: set({ title: 'Bar' }), both: [set({ title: 'Bar' })] },
  { name: 'date', one: set({ date: '2026-12-11' }), other: set({ date: '2026-12-12' }), both: [set({ date: '2026-12-12' })] },
  { name: 'emoji', one: set({ emoji: '🍔' }), other: set({ emoji: '🍺' }), both: [set({ emoji: '🍺' })] },
  {
    name: 'tag of a type',
    one: set({ tags: { category: 'party' } }),
    other: set({ tags: { category: 'drinks' } }),
    both: [set({ tags: { category: 'drinks' } })],
  },
  {
    name: 'tags of different types',
    one: set({ tags: {} }),
    other: set({ tags: { category: 'food', place: 'lyon' } }),
    both: [set({ tags: { place: 'lyon' } })],
  },
  { name: 'payer', one: set({ payer: 'firmin' }), other: set({ payer: 'isidore' }), both: { kind: 'both_changed', field: 'payers' } },
  {
    name: 'co-payers, in one block with the payer',
    one: set({ coPayers: { firmin: 2_000 } }),
    other: set({ coPayers: { isidore: 2_000 } }),
    both: { kind: 'both_changed', field: 'payers' },
  },
  { name: 'total', one: set({ total: 8_200 }), other: set({ total: 8_300 }), both: { kind: 'total_changed', before: 8_000, after: 8_200 } },
  { name: 'participant added', one: join('odilon'), other: join('capucine'), both: [join('odilon'), join('capucine')] },
  { name: 'participant taken out', one: untick('isidore'), other: untick('firmin'), both: [untick('isidore'), untick('firmin')] },
  { name: 'fixed amount', one: fix('firmin', 500), other: fix('firmin', 600), both: { kind: 'already_answered', member: 'firmin' } },
  {
    name: 'fixed amount taken back',
    base: [fix('firmin', 500)],
    one: set({ fixed: {} }),
    other: fix('firmin', 600),
    both: { kind: 'already_answered', member: 'firmin' },
  },
  {
    name: 'free dish taken, no identical one',
    one: give('calzone', 'firmin'),
    other: give('calzone', 'isidore'),
    both: { kind: 'item_taken', item: calzone, members: ['firmin'] },
  },
  {
    name: 'free dish taken, an identical one free',
    one: give('burger1', 'firmin'),
    other: give('burger1', 'isidore'),
    both: [give('burger1', 'firmin'), give('burger2', 'isidore')],
  },
  {
    name: 'dish joined',
    one: give('wine', 'agathe', 'basile', 'firmin'),
    other: give('wine', 'agathe', 'basile', 'isidore'),
    both: [give('wine', ...four)],
  },
  {
    name: 'dish left',
    one: give('wine', 'agathe'),
    other: give('wine', 'basile'),
    both: { kind: 'item_taken', item: wine, members: ['agathe'] },
  },
  {
    name: 'dish freed, or given to someone else',
    one: give('margherita'),
    other: give('margherita', 'firmin'),
    both: { kind: 'item_taken', item: margherita, members: [] },
  },
  {
    name: 'dish joined by one and left by the other',
    one: give('wine', 'agathe'),
    other: give('wine', 'agathe', 'basile', 'firmin'),
    both: { kind: 'item_taken', item: wine, members: ['agathe'] },
  },
  {
    name: 'line added',
    one: add('dessert', { label: 'Tiramisu', amount: 500, members: ['firmin'] }),
    other: add('coffee', { label: 'Café', amount: 200, members: ['isidore'] }),
    both: [
      add('dessert', { label: 'Tiramisu', amount: 500, members: ['firmin'] }),
      add('coffee', { label: 'Café', amount: 200, members: ['isidore'] }),
    ],
  },
  {
    name: 'line taken out, or taken by someone',
    one: give('calzone', 'firmin'),
    other: remove('calzone'),
    both: { kind: 'item_taken', item: calzone, members: ['firmin'] },
  },
  {
    name: 'line taken out, or renamed',
    one: setItem('calzone', { label: 'Calzone XL' }),
    other: remove('calzone'),
    both: { kind: 'both_changed', field: 'label', item: calzone },
  },
  {
    name: 'line taken out, or described',
    one: setItem('calzone', { description: 'Sans ail' }),
    other: remove('calzone'),
    both: { kind: 'both_changed', field: 'description', item: calzone },
  },
  {
    name: 'line taken out on the current side',
    one: remove('calzone'),
    other: give('calzone', 'firmin'),
    both: { kind: 'item_removed', item: calzone },
  },
  {
    name: 'price',
    one: setItem('calzone', { amount: 1_350 }),
    other: setItem('calzone', { amount: 1_300 }),
    both: { kind: 'item_price_changed', item: calzone, after: 1_350 },
  },
  {
    name: 'label',
    one: setItem('calzone', { label: 'Calzone XL' }),
    other: setItem('calzone', { label: 'Calzone bio' }),
    both: { kind: 'both_changed', field: 'label', item: calzone },
  },
  {
    name: 'description',
    one: setItem('calzone', { description: 'Sans ail' }),
    other: setItem('calzone', { description: 'Avec ail' }),
    both: { kind: 'both_changed', field: 'description', item: calzone },
  },
  // The mark is set or not: changed on both sides, it always is alike.
  {
    name: 'mark of common costs',
    one: setItem('wine', { common: true }),
    other: setItem('wine', { common: true }),
    both: [setItem('wine', { common: true })],
  },
  {
    name: 'members of common costs',
    one: give('delivery', 'agathe', 'basile', 'firmin'),
    other: give('delivery', 'agathe', 'basile', 'isidore'),
    both: { kind: 'item_taken', item: { id: 'delivery', label: 'Livraison', amount: 400 }, members: ['agathe', 'basile', 'firmin'] },
  },
  {
    name: 'discount taken',
    one: give('code', 'firmin'),
    other: give('code', 'isidore'),
    both: { kind: 'item_taken', item: code, members: ['firmin'] },
  },
  {
    name: 'amount of a discount',
    one: setItem('code', { amount: -400 }),
    other: setItem('code', { amount: -300 }),
    both: { kind: 'item_price_changed', item: code, after: -400 },
  },
  {
    name: 'discount added',
    one: add('gift', { amount: -100, members: ['firmin'] }),
    other: add('voucher', { amount: -200, members: ['firmin'] }),
    both: [add('gift', { amount: -100, members: ['firmin'] }), add('voucher', { amount: -200, members: ['firmin'] })],
  },
  {
    name: 'captures',
    base: [set({ captures: [capture('a'), capture('b')] })],
    one: set({ captures: [capture('a')] }),
    other: set({ captures: [capture('b'), capture('c')] }),
    both: [set({ captures: [capture('c')] })],
  },
];

describe('mergeRevision, field by field', () => {
  describe.each(rows)('$name', ({ base = [], one, other, both }) => {
    it('applies what the answer alone changed', () => {
      expect(outcome([], [one], base)).toStrictEqual(revision([one], base));
    });
    it('keeps what the current version alone changed', () => {
      expect(outcome([one], [], base)).toStrictEqual(revision([one], base));
    });
    it('takes once what both changed alike', () => {
      expect(outcome([one], [one], base)).toStrictEqual(revision([one], base));
    });
    it('adds or refuses what both changed differently', () => {
      expect(outcome([one], [other], base)).toStrictEqual('kind' in both ? both : revision(both, base));
    });
  });
});

const answered = { kind: 'answered_since', members: ['firmin'] };

describe('mergeRevision, the total', () => {
  it('refuses a total changed though someone answered since: a dish taken, left, an amount, the rest shared', () => {
    const total = set({ total: 8_200 });
    expect(outcome([give('calzone', 'firmin')], [total])).toStrictEqual(answered);
    expect(outcome([fix('firmin', 500)], [total])).toStrictEqual(answered);
    expect(outcome([give('margherita')], [total])).toStrictEqual({ kind: 'answered_since', members: ['basile'] });
    expect(outcome([add('rest', { amount: 1_000, members: [...four] })], [total])).toStrictEqual({ kind: 'answered_since', members: four });
    expect(outcome([add('bags', { amount: 100, members: [...four], common: true })], [total])).toStrictEqual({
      kind: 'answered_since',
      members: four,
    });
  });

  it('applies it when the others only took a discount or added a dish nobody has', () => {
    const dessert = add('dessert', { label: 'Tiramisu', amount: 500, members: [] });
    expect(outcome([give('code', 'firmin'), dessert], [set({ total: 8_200 })])).toStrictEqual(
      revision([give('code', 'firmin'), dessert, set({ total: 8_200 })]),
    );
  });

  it('refuses an amount entered on the former total, not a text, a participant nor who shares the common costs with them', () => {
    const total = set({ total: 8_200 });
    const conflict = { kind: 'total_changed', before: 8_000, after: 8_200 };
    for (const change of [
      give('calzone', 'firmin'),
      fix('firmin', 500),
      remove('calzone'),
      setItem('calzone', { amount: 1_300 }),
      add('dessert', { amount: 500, members: [] }),
      give('code', 'firmin'),
      set({ coPayers: { firmin: 2_000 } }),
    ]) {
      expect(outcome([total], [change])).toStrictEqual(conflict);
    }
    const harmless = [setItem('calzone', { label: 'Calzone XL' }), join('odilon'), set({ payer: 'firmin' })];
    expect(outcome([total], harmless)).toStrictEqual(revision([total, ...harmless]));
    expect(outcome([total, give('calzone', 'firmin')], [total])).toStrictEqual(revision([total, give('calzone', 'firmin')]));
  });

  it('says what is left when the answer asks for more', () => {
    const rest = (id: string, amount: number, ...members: string[]) => add(id, { amount, members });
    expect(outcome([fix('firmin', 600)], [fix('isidore', 500)])).toStrictEqual({ kind: 'not_enough_left', left: 400, asked: 500 });
    expect(outcome([rest('a', 1_000, 'firmin')], [rest('b', 1, 'isidore')])).toStrictEqual({ kind: 'not_enough_left', left: 0, asked: 1 });
    expect(outcome([fix('firmin', 600)], [fix('isidore', 400)])).toStrictEqual(revision([fix('firmin', 600), fix('isidore', 400)]));
  });

  it('speaks of the rest only on the current total', () => {
    expect(outcome([fix('firmin', 500)], [set({ total: 7_600 }), fix('isidore', 200)])).toStrictEqual(answered);
  });

  it('refuses a total lowered below the dishes added since', () => {
    expect(outcome([add('dessert', { amount: 900, members: [] })], [set({ total: 7_500 })])).toStrictEqual({ kind: 'other' });
  });
});

describe('mergeRevision, who paid', () => {
  it('refuses co-payers entered for another amount paid than the current one, in either order', () => {
    const coPayers = set({ coPayers: { firmin: 2_000 } });
    const discount = add('gift', { amount: -100, members: [] });
    const conflict = { kind: 'both_changed', field: 'payers' };
    expect(outcome([discount], [coPayers])).toStrictEqual(conflict);
    expect(outcome([coPayers], [discount])).toStrictEqual(conflict);
    expect(outcome([coPayers], [set({ total: 8_200 })])).toStrictEqual(conflict);
    // Each side saw the same amount paid, the result pays less than both.
    const voucher = add('voucher', { amount: -100, members: [] });
    expect(outcome([discount], [voucher, coPayers])).toStrictEqual(conflict);
    expect(outcome([discount, coPayers], [voucher])).toStrictEqual(conflict);
    expect(outcome([discount, coPayers], [set({ total: 8_200 }), coPayers])).toStrictEqual(conflict);
    // A single payer pays everything, whatever the amount.
    expect(outcome([discount], [set({ payer: 'firmin' })])).toStrictEqual(revision([discount, set({ payer: 'firmin' })]));
    expect(outcome([discount, coPayers], [coPayers])).toStrictEqual(revision([discount, coPayers]));
    expect(outcome([discount, coPayers], [discount])).toStrictEqual(revision([discount, coPayers]));
  });
});

describe('mergeRevision, the participants', () => {
  it('takes out someone who was given nothing since, what they had going back, though others answered', () => {
    expect(outcome([give('calzone', 'firmin')], [untick('isidore')])).toStrictEqual(revision([give('calzone', 'firmin'), untick('isidore')]));
    expect(outcome([give('calzone', 'firmin')], [untick('basile')])).toStrictEqual(revision([give('calzone', 'firmin'), untick('basile')]));
    expect(outcome([untick('isidore')], [give('calzone', 'firmin')])).toStrictEqual(revision([give('calzone', 'firmin'), untick('isidore')]));
  });

  it('refuses to take out someone who was given something since, and to give something to someone taken out since', () => {
    for (const gift of [
      fix('firmin', 500),
      give('calzone', 'firmin'),
      give('wine', 'agathe', 'basile', 'firmin'),
      give('code', 'firmin'),
      add('rest', { amount: 1_000, members: [...four] }),
      add('bags', { amount: 100, members: ['basile', 'firmin'], common: true }),
    ]) {
      expect(outcome([gift], [untick('firmin')])).toStrictEqual(answered);
      expect(outcome([untick('firmin')], [gift])).toStrictEqual({ kind: 'member_removed', member: 'firmin' });
    }
    expect(outcome([fix('firmin', 600)], [untick('firmin')], [fix('firmin', 500)])).toStrictEqual(answered);
    expect(outcome([untick('firmin')], [fix('isidore', 400)], [fix('firmin', 500)])).toStrictEqual(
      revision([untick('firmin'), fix('isidore', 400)], [fix('firmin', 500)]),
    );
  });

  it('gives nobody a part of common costs no side put them in, the others leaving as they may', () => {
    const bags = add('bags', { amount: 300, members: ['agathe', 'basile', 'firmin'], common: true });
    const changes = [join('odilon'), untick('isidore')];
    expect(outcome([join('odilon')], [untick('isidore')], [bags])).toStrictEqual(revision(changes, [bags]));
    expect(outcome([untick('isidore')], [join('odilon')], [bags])).toStrictEqual(revision(changes, [bags]));
    // Marked as common costs on one side, a dish of all who are left stays theirs.
    const marked = [untick('firmin'), untick('isidore'), setItem('wine', { common: true })];
    expect(outcome([join('odilon')], marked)).toStrictEqual(revision([join('odilon'), ...marked]));
  });

  it('adds up who joins common costs named one by one, and refuses a part larger than each side said', () => {
    const bags = (...members: string[]) => add('bags', { amount: 400, members, common: true });
    const taken = (...members: string[]) => ({ kind: 'item_taken', item: { id: 'bags', amount: 400 }, members });
    const after = (now: string[], asked: string[], base: string[]) => outcome([give('bags', ...now)], [give('bags', ...asked)], [bags(...base)]);
    expect(after(['agathe', 'firmin'], ['agathe', 'isidore'], ['agathe'])).toStrictEqual(
      revision([give('bags', 'agathe', 'firmin', 'isidore')], [bags('agathe')]),
    );
    expect(after(['agathe', 'basile'], ['agathe', 'firmin'], four)).toStrictEqual(taken('agathe', 'basile'));
    expect(after(['agathe', 'basile'], ['firmin', 'isidore'], four)).toStrictEqual(taken('agathe', 'basile'));
    expect(after(['agathe'], ['basile', 'firmin'], ['agathe', 'basile'])).toStrictEqual(taken('agathe'));
    expect(outcome([join('odilon')], [give('delivery', 'agathe', 'basile')])).toMatchObject({ kind: 'item_taken', members: [...four, 'odilon'] });
  });

  it('counts once the same common costs added for the same people, all of them on one side only', () => {
    const bags = (id: string) => add(id, { amount: 300, members: ['agathe', 'basile', 'firmin'], common: true });
    expect(outcome([bags('a')], [untick('isidore'), bags('b')])).toStrictEqual(revision([bags('a'), untick('isidore')]));
    expect(outcome([untick('isidore'), bags('a')], [bags('b')])).toStrictEqual(revision([bags('a'), untick('isidore')]));
    // A newcomer left out of them by the side that added them stays out, in either order.
    const [left, joined] = [untick('isidore'), join('odilon')];
    expect(outcome([left, bags('a')], [joined, bags('b')])).toStrictEqual(revision([bags('a'), joined, left]));
    expect(outcome([joined, bags('a')], [left, bags('b')])).toStrictEqual(revision([bags('a'), joined, left]));
    // So it goes when both sides gave them the same identifier.
    expect(outcome([left, bags('a')], [joined, bags('a')])).toStrictEqual(revision([bags('a'), joined, left]));
    expect(outcome([joined, bags('a')], [left, bags('a')])).toStrictEqual(revision([bags('a'), joined, left]));
  });

  it('takes out someone whose common costs only lost their mark, not who is left with more of them', () => {
    const unmark: Change = (draft) => {
      delete itemOf(draft, 'delivery').common;
    };
    expect(outcome([unmark], [untick('firmin')])).toStrictEqual(revision([unmark, untick('firmin')]));
    const [left, delivery] = [give('delivery', 'basile', 'firmin'), { id: 'delivery', label: 'Livraison', amount: 400 }];
    expect(outcome([left], [untick('firmin')])).toStrictEqual({ kind: 'item_taken', item: delivery, members: ['basile', 'firmin'] });
    expect(outcome([untick('firmin')], [left])).toStrictEqual({ kind: 'member_removed', member: 'firmin' });
    const bags = add('bags', { amount: 100, members: ['agathe'], common: true });
    expect(outcome([give('bags', 'agathe', 'firmin')], [untick('firmin')], [bags])).toStrictEqual(answered);
  });

  it('refuses a split nobody is left in', () => {
    const two = [untick('agathe'), untick('basile')];
    expect(outcome([untick('firmin')], [untick('isidore')], two)).toStrictEqual({ kind: 'other' });
  });

  it('keeps the common costs of all shared by all, participants added on one side and taken out on the other', () => {
    expect(outcome([join('odilon')], [untick('isidore')])).toStrictEqual(revision([join('odilon'), untick('isidore')]));
    const bags = (...members: string[]) => add('bags', { amount: 100, members, common: true });
    expect(outcome([join('odilon')], [bags(...four)])).toStrictEqual(revision([join('odilon'), bags(...four, 'odilon')]));
    expect(outcome([bags(...four)], [join('odilon')])).toStrictEqual(revision([join('odilon'), bags(...four, 'odilon')]));
    // Those named one by one stay as named.
    expect(outcome([bags('agathe', 'basile')], [join('odilon')])).toStrictEqual(revision([join('odilon'), bags('agathe', 'basile')]));
    expect(outcome([join('odilon')], [remove('delivery')])).toStrictEqual(revision([remove('delivery'), set({ participants: [...four, 'odilon'] })]));
    expect(outcome([remove('delivery')], [join('odilon')])).toStrictEqual(revision([remove('delivery'), set({ participants: [...four, 'odilon'] })]));
  });
});

describe('mergeRevision, the dishes', () => {
  it('finds no identical dish when the answer takes it too, takes it out, or it was taken', () => {
    const taken = { kind: 'item_taken', item: { id: 'burger1', label: 'Burger', amount: 900 }, members: ['firmin'] };
    const first = give('burger1', 'firmin');
    expect(outcome([first], [give('burger1', 'isidore'), give('burger2', 'agathe')])).toStrictEqual(taken);
    expect(outcome([first], [give('burger1', 'isidore'), remove('burger2')])).toStrictEqual(taken);
    expect(outcome([first, give('burger2', 'basile')], [give('burger1', 'isidore')])).toStrictEqual(taken);
    expect(outcome([first, setItem('burger2', { description: 'Bacon' })], [give('burger1', 'isidore')])).toStrictEqual(taken);
    expect(outcome([first], [give('burger1', 'isidore'), setItem('burger1', { description: 'Bacon' })])).toStrictEqual(taken);
  });

  it('never gives someone both of two identical dishes when each side gave them one', () => {
    const item = { id: 'burger1', label: 'Burger', amount: 900 };
    for (const [now, asked] of [
      [['firmin'], ['firmin', 'isidore']],
      [['firmin', 'isidore'], ['firmin']],
      [
        ['firmin', 'isidore'],
        ['firmin', 'agathe'],
      ],
    ] as const) {
      expect(outcome([give('burger1', ...now)], [give('burger1', ...asked)])).toStrictEqual({ kind: 'item_taken', item, members: [...now] });
    }
  });

  it('gives one dish only when both gave the same person one of two identical ones', () => {
    expect(outcome([give('burger2', 'firmin')], [give('burger1', 'firmin')])).toStrictEqual(revision([give('burger2', 'firmin')]));
    expect(outcome([give('burger1', 'firmin'), give('burger2', 'isidore')], [give('burger1', 'isidore'), give('burger2', 'firmin')])).toStrictEqual(
      revision([give('burger1', 'firmin'), give('burger2', 'isidore')]),
    );
    expect(outcome([give('burger1', 'firmin')], [give('burger1', 'firmin'), give('burger2', 'firmin')])).toStrictEqual({
      kind: 'already_answered',
      member: 'firmin',
    });
  });

  it('refuses a second answer for the same person, even on another dish or an amount', () => {
    const conflict = { kind: 'already_answered', member: 'firmin' };
    expect(outcome([give('calzone', 'firmin')], [give('reine', 'firmin')])).toStrictEqual(conflict);
    expect(outcome([give('calzone', 'firmin')], [fix('firmin', 500)])).toStrictEqual(conflict);
    expect(outcome([give('calzone', 'firmin')], [give('wine', 'agathe', 'basile', 'firmin')])).toStrictEqual(conflict);
    // What is for all, common costs and discounts answer for nobody.
    const aside = [add('rest', { amount: 1_000, members: [...four] }), give('delivery', 'agathe', 'basile', 'firmin'), give('code', 'firmin')];
    expect(outcome([give('calzone', 'firmin')], aside)).toStrictEqual(revision([give('calzone', 'firmin'), ...aside]));
  });

  it('keeps both of two identical lines added, and once what both gave to the same people', () => {
    const line = (id: string, ...members: string[]) => add(id, { label: 'Vin', amount: 300, members });
    expect(outcome([line('a')], [line('b')])).toStrictEqual(revision([line('a'), line('b')]));
    expect(outcome([line('a', 'basile')], [line('b', 'firmin')])).toStrictEqual(revision([line('a', 'basile'), line('b', 'firmin')]));
    expect(outcome([line('a', 'firmin')], [line('b', 'firmin')])).toStrictEqual(revision([line('a', 'firmin')]));
    const rest = (id: string) => add(id, { amount: 1_000, members: [...four] });
    expect(outcome([rest('a')], [rest('b')])).toStrictEqual(revision([rest('a')]));
  });

  it('refuses a line added on both sides under one identifier with different contents', () => {
    const line = (...members: string[]) => add('a', { amount: 300, members });
    expect(outcome([line('basile')], [line('firmin')])).toStrictEqual({ kind: 'item_taken', item: { id: 'a', amount: 300 }, members: ['basile'] });
  });

  it('refuses any change of a line taken out, and a line taken out whose price changed', () => {
    for (const change of [
      setItem('calzone', { amount: 1_300 }),
      setItem('calzone', { label: 'Calzone XL' }),
      setItem('calzone', { description: 'Sans ail' }),
      setItem('calzone', { members: ['firmin'], common: true }),
    ]) {
      expect(outcome([remove('calzone')], [change])).toStrictEqual({ kind: 'item_removed', item: calzone });
    }
    expect(outcome([setItem('calzone', { amount: 1_300 })], [remove('calzone')])).toStrictEqual({
      kind: 'item_price_changed',
      item: calzone,
      after: 1_300,
    });
  });

  it('refuses to lose the mark of common costs put on a line the other side took out', () => {
    const mark = setItem('wine', { common: true });
    expect(outcome([remove('wine')], [mark])).toStrictEqual({ kind: 'item_removed', item: wine });
    expect(outcome([mark], [remove('wine')])).toStrictEqual({ kind: 'both_changed', field: 'common', item: wine });
  });

  it('refuses a dish taken at its former price, and a price changed though someone answered since', () => {
    const price = setItem('calzone', { amount: 1_300 });
    expect(outcome([price], [give('calzone', 'firmin')])).toStrictEqual({ kind: 'item_price_changed', item: calzone, after: 1_300 });
    expect(outcome([give('reine', 'firmin')], [price])).toStrictEqual(answered);
    expect(outcome([price], [give('reine', 'firmin')])).toStrictEqual(revision([price, give('reine', 'firmin')]));
    expect(outcome([price, give('calzone', 'firmin')], [price])).toStrictEqual(revision([price, give('calzone', 'firmin')]));
    expect(outcome([price], [price, give('calzone', 'firmin')])).toStrictEqual(revision([price, give('calzone', 'firmin')]));
  });

  it('refuses a discount changed though someone took it at its former amount', () => {
    expect(outcome([give('code', 'firmin')], [setItem('code', { amount: -400 })])).toStrictEqual({
      kind: 'item_taken',
      item: code,
      members: ['firmin'],
    });
    expect(outcome([give('code', 'firmin')], [setItem('calzone', { amount: 1_300 })])).toStrictEqual(
      revision([give('code', 'firmin'), setItem('calzone', { amount: 1_300 })]),
    );
    expect(outcome([join('odilon')], [setItem('delivery', { amount: 500 })])).toStrictEqual(
      revision([join('odilon'), setItem('delivery', { amount: 500 })]),
    );
  });

  it('names a dish without label by its identifier and amount alone', () => {
    const unnamed = add('plain', { amount: 100, members: [] });
    expect(outcome([give('plain', 'firmin')], [give('plain', 'isidore')], [unnamed])).toStrictEqual({
      kind: 'item_taken',
      item: { id: 'plain', amount: 100 },
      members: ['firmin'],
    });
  });
});

describe('mergeRevision, the rest of the revision', () => {
  it('refuses more captures than a revision keeps', () => {
    const captures = (...letters: string[]) => set({ captures: letters.map(capture) });
    const [six, others] = [captures('a', 'b', 'c', 'd', 'e', 'f'), captures('g', 'h', 'i', 'j', 'k', 'l')];
    expect(outcome([six], [others])).toStrictEqual({ kind: 'both_changed', field: 'captures' });
  });

  it('removes the emoji, the last tag and the last capture', () => {
    const base = [set({ captures: [capture('a')] })];
    const without: Change = (draft) => {
      delete draft.emoji;
      draft.tags = {};
      draft.captures = [];
    };
    expect(outcome([give('calzone', 'firmin')], [without], base)).toStrictEqual(revision([give('calzone', 'firmin'), without], base));
  });

  it('is identified, signed and dated as the answer is, never as the current version', () => {
    const current = live(changed(give('calzone', 'firmin')), { revisionId: 'b', author: 'firmin', recordedAt: '2026-12-11T10:00:00.000Z' });
    const restored = operationSchema.parse({ ...current, restoredFrom: 'a' });
    const signed = mergeRevision(live(bar()), restored, live(changed(give('reine', 'isidore')), { revisionId: 'c', author: 'isidore' }));
    expect(signed).toMatchObject({ ok: true, operation: { id: 'bar', revisionId: 'c', author: 'isidore' } });
    expect(signed.ok && Object.keys(signed.operation)).not.toContain('recordedAt');
    expect(signed.ok && Object.keys(signed.operation)).not.toContain('restoredFrom');
  });

  it('refuses an answer to a deleted expense, saying who deleted it when known', () => {
    const deletion = { id: 'bar', revisionId: 'd', title: 'Pizzas', date: '2026-12-10', deleted: true };
    const answer = live(changed(give('calzone', 'firmin')));
    const refusal = (fields: object) => mergeRevision(live(bar()), operationSchema.parse({ ...deletion, ...fields }), answer);
    expect(refusal({ author: 'basile' })).toStrictEqual({ ok: false, conflict: { kind: 'deleted', author: 'basile' } });
    expect(refusal({})).toStrictEqual({ ok: false, conflict: { kind: 'deleted' } });
  });

  it('refuses a whole answer for one conflict, the first in order when it meets several', () => {
    const label = (text: string) => setItem('reine', { label: text });
    const price = setItem('reine', { amount: 1_500 });
    const [firmin, isidore] = [give('calzone', 'firmin'), give('calzone', 'isidore')];
    const kindOf = (current: Change[], sent: Change[]) => {
      const met = outcome(current, sent);
      return 'kind' in met ? met.kind : 'merged';
    };
    expect(kindOf([set({ total: 8_200 }), remove('calzone')], [firmin])).toBe('total_changed');
    expect(kindOf([remove('calzone'), price], [firmin, give('reine', 'agathe')])).toBe('item_removed');
    expect(kindOf([price, untick('isidore')], [give('reine', 'firmin'), fix('isidore', 100)])).toBe('item_price_changed');
    expect(kindOf([untick('isidore'), firmin], [give('calzone', 'agathe'), fix('isidore', 100)])).toBe('member_removed');
    expect(kindOf([firmin, fix('agathe', 100)], [isidore, fix('agathe', 200)])).toBe('item_taken');
    expect(kindOf([fix('firmin', 600)], [fix('firmin', 500), fix('isidore', 500)])).toBe('already_answered');
    expect(kindOf([fix('firmin', 600)], [price, fix('isidore', 500)])).toBe('not_enough_left');
    expect(kindOf([firmin, label('Reine XL')], [setItem('margherita', { amount: 900 }), label('Reine bio')])).toBe('answered_since');
    expect(kindOf([many('a'), label('Reine XL')], [many('b'), label('Reine bio')])).toBe('both_changed');
  });

  it('refuses a result another rule of the entry refuses', () => {
    expect(outcome([many('a')], [many('b')])).toStrictEqual({ kind: 'other' });
  });
});

describe('mergeRevision, complete expenses and other versions', () => {
  // 30,00 €: Basile and Firmin have theirs, Isidore takes the Reine and nothing is missing.
  const small = (): Draft => ({
    ...bar(),
    total: 3_000,
    participants: ['basile', 'firmin', 'isidore'],
    items: {
      margherita: { label: 'Margherita', amount: 1_000, members: ['basile'] },
      calzone: { label: 'Calzone', amount: 900, members: [] },
      reine: { label: 'Reine', amount: 1_100, members: [] },
    },
  });
  const of = (...changes: Change[]): Draft => {
    const draft = small();
    for (const change of changes) {
      change(draft);
    }
    return draft;
  };
  const base = live(small());
  const firminAnswered = live(of(give('calzone', 'firmin')));
  const complete = live(of(give('calzone', 'firmin'), give('reine', 'isidore')), { version: 2 });
  const untagged = live(of(give('calzone', 'firmin'), give('reine', 'isidore'), set({ tags: {} })), { version: 2 });

  it('writes a version 2 once nothing is missing, the shares being what each said', () => {
    const merged = mergeRevision(base, firminAnswered, live(of(give('reine', 'isidore'))));
    expect(merged).toStrictEqual({ ok: true, operation: complete });
    const effect = merged.ok ? computeEffect(merged.operation.id, merged.operation.entry) : undefined;
    expect(effect?.shares).toStrictEqual([
      { member: 'basile', amount: 1_000 },
      { member: 'firmin', amount: 900 },
      { member: 'isidore', amount: 1_100 },
    ]);
  });

  it('compares with a version completed since, an answer said alike changing nothing', () => {
    expect(mergeRevision(base, complete, live(of(give('reine', 'isidore'))))).toStrictEqual({ ok: true, operation: complete });
    expect(mergeRevision(base, complete, live(of(give('calzone', 'isidore'))))).toMatchObject({
      ok: false,
      conflict: { kind: 'item_taken', members: ['firmin'] },
    });
    const shared = live(of(give('calzone', 'firmin'), give('reine', 'isidore'), set({ coPayers: { firmin: 500 } })), { version: 2 });
    expect(mergeRevision(base, shared, live(of(give('reine', 'isidore'))))).toStrictEqual({ ok: true, operation: shared });
    const title = mergeRevision(base, complete, live(of(set({ title: 'Bar' }))));
    expect(title).toStrictEqual({ ok: true, operation: { ...complete, title: 'Bar' } });
  });

  it('refuses a late answer that would take a complete expense out of the balances, not who reopens the one they saw', () => {
    const late = live(of(set({ participants: ['basile', 'firmin', 'isidore', 'odilon'] })));
    expect(mergeRevision(base, complete, late)).toStrictEqual({ ok: false, conflict: { kind: 'completed_since' } });
    const reopened = live(of(give('calzone', 'firmin')));
    expect(mergeRevision(complete, { ...complete, title: 'Bar' }, reopened)).toStrictEqual({ ok: true, operation: { ...reopened, title: 'Bar' } });
  });

  it('reads exact amounts in version 1, with a total or not, as in version 2', () => {
    const lines = [
      { member: 'basile', amount: 1_000 },
      { member: 'firmin', amount: 2_000 },
    ];
    const entry = (fields: object) =>
      operationSchema.parse({ ...complete, entry: { version: 1, kind: 'expense', payer: 'basile', lines, ...fields } });
    const start = live({ ...small(), participants: ['basile', 'firmin'], items: {}, fixed: { basile: 1_000 } });
    const sent = live({ ...small(), participants: ['basile', 'firmin'], items: {}, fixed: { basile: 1_000, firmin: 1_500 } });
    for (const fields of [{}, { total: 3_000 }]) {
      expect(mergeRevision(start, entry(fields), sent)).toStrictEqual({ ok: false, conflict: { kind: 'already_answered', member: 'firmin' } });
    }
  });

  it('refuses a split changed against weights, lines without identifier or another kind, and still takes a title', () => {
    const { items, ...rest } = complete.entry.version === 2 ? complete.entry : { items: undefined };
    const unnamed = (items ?? []).map((item) => ({ label: item.label, amount: item.amount, members: item.members }));
    const weights = four.map((member) => ({ member, weight: 1 }));
    for (const entry of [
      { version: 1, kind: 'expense', payer: 'basile', total: 3_000, lines: weights },
      { ...rest, items: unnamed },
      { version: 1, kind: 'reimbursement', payer: 'basile', total: 3_000, lines: [{ member: 'firmin', amount: 3_000 }] },
    ]) {
      const current = operationSchema.parse({ ...untagged, entry });
      const plain = (draft: Draft) => live({ ...draft, tags: {} });
      const start = plain(small());
      expect(mergeRevision(start, current, plain(of(give('calzone', 'firmin'))))).toStrictEqual({ ok: false, conflict: { kind: 'split_changed' } });
      expect(mergeRevision(start, current, plain(of(set({ title: 'Bar' }))))).toStrictEqual({ ok: true, operation: { ...current, title: 'Bar' } });
      // A split sent alike, or sent when the current one did not move, needs no comparison.
      expect(mergeRevision(start, start, operationSchema.parse(current) as LiveRevision)).toStrictEqual({ ok: true, operation: current });
      expect(mergeRevision(start, current, current as LiveRevision)).toStrictEqual({ ok: true, operation: current });
    }
  });

  it('refuses a tag put on what is no longer an expense', () => {
    const refund = { version: 1, kind: 'income', payer: 'basile', total: 3_000, lines: [{ member: 'firmin', amount: 3_000 }] };
    const current = operationSchema.parse({ ...untagged, refundOf: 'other', entry: refund });
    const start = live({ ...small(), tags: {} });
    expect(mergeRevision(start, current, live(small()))).toStrictEqual({ ok: false, conflict: { kind: 'other' } });
    expect(mergeRevision(start, current, live({ ...small(), tags: {}, title: 'Bar' }))).toMatchObject({ ok: true, operation: { refundOf: 'other' } });
  });
});

describe('mergeRevision, properties', () => {
  const member = fc.constantFrom(...four);
  const dish = fc.constantFrom('margherita', 'calzone', 'reine', 'burger1', 'burger2', 'wine');
  /** What people do to say what they had: take a dish, join it, leave it, give an amount. */
  const answers = fc.array(
    fc.oneof(
      fc
        .record({ id: fc.constantFrom('burger1', 'burger2', 'calzone'), members: fc.uniqueArray(member, { minLength: 1, maxLength: 2 }) })
        .map(({ id, members }) => give(id, ...members)),
      fc.record({ dish, member }).map(({ dish: id, member: who }): Change => (draft) => {
        const { members } = itemOf(draft, id);
        itemOf(draft, id).members = members.includes(who) ? members.filter((one) => one !== who) : [...members, who];
      }),
      fc.record({ member, amount: fc.integer({ min: 1, max: 600 }) }).map(({ member: who, amount }) => fix(who, amount)),
      fc
        .record({ id: fc.constantFrom('x', 'y'), member, amount: fc.constantFrom(100, 200) })
        .map(({ id, member: who, amount }) => add(`${id}-${who}`, { amount, members: [who] })),
    ),
    { minLength: 1, maxLength: 3 },
  );
  /** Any other change, some of which an answer stands in the way of. */
  const edits = fc.array(
    fc.oneof(
      fc.constantFrom('Bar', 'Pizza').map((title) => set({ title })),
      fc.integer({ min: 7_800, max: 8_200 }).map((total) => set({ total })),
      member.map(untick),
      fc.constant(join('odilon')),
      fc.record({ dish, amount: fc.integer({ min: 800, max: 1_200 }) }).map(({ dish: id, amount }): Change => (draft) => {
        if (draft.items[id] !== undefined) {
          setItem(id, { amount })(draft);
        }
      }),
      dish.map(remove),
      fc.constant(set({ coPayers: { firmin: 2_000 } })),
      fc.constant(give('code', 'firmin')),
    ),
    { maxLength: 2 },
  );
  const tryLive = (draft: Draft): LiveRevision | undefined => {
    try {
      return live(draft);
    } catch {
      return undefined;
    }
  };
  /** Two sides, as each list of changes leaves them, when both are entries a phone could send. */
  const versions = fc
    .record({ a: answers, b: answers, editA: edits, editB: edits })
    .map(({ a, b, editA, editB }) => ({ current: tryLive(changed(bags, ...a, ...editA)), sent: tryLive(changed(bags, ...b, ...editB)) }))
    .filter((sides): sides is { current: LiveRevision; sent: LiveRevision } => sides.current !== undefined && sides.sent !== undefined);
  // Bags shared by three of the four, so that taking out the fourth makes them shared by all.
  const bags = add('bags', { amount: 100, members: ['agathe', 'basile', 'firmin'], common: true });
  const base = live(changed(bags));

  it('gives the current version back to an answer that changes nothing, and the answer when nothing changed since', () => {
    fc.assert(
      fc.property(versions, ({ current, sent }) => {
        expect(mergeRevision(base, current, base)).toStrictEqual({ ok: true, operation: current });
        expect(mergeRevision(base, base, sent)).toStrictEqual({ ok: true, operation: sent });
      }),
    );
  });

  /** The people each amount of a version is for; an identical dish counts as the same one. */
  const has = (operation: LiveRevision, who: string): string[] => {
    const { fixed, items } = read(operation);
    return [
      ...(fixed[who] === undefined ? [] : [`amount ${String(fixed[who])}`]),
      ...Object.entries(items)
        .filter(([, item]) => item.members.includes(who) && item.common !== true)
        .map(([id, item]) => `${id.replace(/\d$/, '')} ${String(item.amount)}`),
    ].toSorted();
  };

  const counts = (held: string[]): Record<string, number> =>
    Object.fromEntries(held.map((what) => [what, held.filter((one) => one === what).length]));

  it('gives each person what one of the two sides said, refusing otherwise, in a result the schema accepts', () => {
    let merged = 0;
    fc.assert(
      fc.property(versions, ({ current, sent }) => {
        const result = mergeRevision(base, current, sent);
        if (!result.ok) {
          return conflictSchema.safeParse(result.conflict).success;
        }
        merged += 1;
        const { operation } = result;
        return (
          operationSchema.safeParse(operation).success &&
          ['delivery', 'bags'].every((id) =>
            (read(operation).items[id]?.members ?? []).every((who) =>
              [current, sent].some((side) => {
                return read(side).items[id]?.members.includes(who) ?? false;
              }),
            ),
          ) &&
          [...four, 'odilon'].every((who) => {
            const [before, now, asked, after] = [has(base, who), has(current, who), has(sent, who), has(operation, who)].map((one) => one.join());
            if (now === before || asked === before) {
              return after === (now === before ? asked : now);
            }
            // Changed on both, at most what one of them says, and never twice: beside an answer stand a discount or a price.
            const [held, one, other] = [has(operation, who), has(current, who), has(sent, who)].map(counts);
            return Object.entries(held ?? {}).every(([what, count]) => count <= Math.max(one?.[what] ?? 0, other?.[what] ?? 0));
          })
        );
      }),
      { numRuns: 1_000 },
    );
    expect(merged).toBeGreaterThan(100);
  });

  // It only holds for answers: a total, a price or a participant corrected passes when it comes first and is refused after an answer.
  it('accepts two answers in one order when it accepts them in the other, with the same shares to the cent', () => {
    const pairs = fc
      .record({ a: answers, b: answers })
      .map(({ a, b }) => ({ a: tryLive(changed(bags, ...a)), b: tryLive(changed(bags, ...b)) }))
      .filter((sides): sides is { a: LiveRevision; b: LiveRevision } => sides.a !== undefined && sides.b !== undefined);
    const bill = operationIdSchema.parse('bar');
    /** The shares once what is left is given to Agathe, so that an expense to complete has some too. */
    const sharesOf = (operation: LiveRevision) => {
      const draft = read(operation);
      for (const item of Object.values(draft.items)) {
        item.members = item.members.length === 0 ? ['agathe'] : item.members;
      }
      const rest = completionOf(live(draft).entry as Parameters<typeof completionOf>[0]).looseRest;
      draft.items.rest = { amount: rest === 0 ? 1 : rest, members: [...four] };
      draft.total += rest === 0 ? 1 : 0;
      for (const who of four) {
        draft.total += draft.fixed[who] === undefined ? 100 : 0;
        draft.fixed[who] ??= 100;
      }
      return computeEffect(bill, live(draft).entry)?.shares;
    };
    let merged = 0;
    fc.assert(
      fc.property(pairs, ({ a, b }) => {
        const [first, second] = [mergeRevision(base, a, b), mergeRevision(base, b, a)];
        const shares = [first, second].map((one) => (one.ok ? canonicalJson(sharesOf(one.operation)) : 'refused'));
        merged += first.ok ? 1 : 0;
        expect(shares[0]).toBeDefined();
        expect(shares[0]).toBe(shares[1]);
      }),
      { numRuns: 1_000 },
    );
    expect(merged).toBeGreaterThan(100);
  });
});
