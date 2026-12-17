import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { completedEntry, completionOf, fullEntry } from './completion.ts';
import { computeEffect, paymentsOf } from './effect.ts';
import { entryV2Schema, type EntryV3, entryV3Schema, paidOf } from './entry.ts';
import { operationIdSchema } from './ids.ts';

const bar = operationIdSchema.parse('bar');
const four = ['agathe', 'basile', 'firmin', 'isidore'];

interface Item {
  readonly id: string;
  readonly amount: number;
  readonly members: readonly string[];
  readonly common?: true;
}
/** An expense paid by Basile, for the four unless said otherwise, the amounts fixed by member. */
const expense = (fields: { total: number; fixed?: Record<string, number>; items?: Item[]; participants?: string[]; payer?: string }): EntryV3 =>
  entryV3Schema.parse({
    version: 3,
    kind: 'expense',
    payer: fields.payer ?? 'basile',
    total: fields.total,
    participants: fields.participants ?? four,
    lines: Object.entries(fields.fixed ?? {}).map(([member, amount]) => ({ member, amount })),
    ...(fields.items && { items: fields.items }),
  });
const item = (id: string, amount: number, ...members: string[]): Item => ({ id, amount, members });
const common = (id: string, amount: number, ...members: string[]): Item => ({ ...item(id, amount, ...members), common: true });
const sharesOf = (entry: EntryV3) => {
  const effect = computeEffect(bar, entry);
  return effect && Object.fromEntries(effect.shares.map((share) => [share.member, share.amount]));
};

describe('completionOf', () => {
  it('is complete once everything is given and each participant has something of their own', () => {
    const entry = expense({ total: 6_000, fixed: { basile: 1_490, firmin: 1_790, agathe: 1_250, isidore: 1_470 } });
    expect(completionOf(entry)).toStrictEqual({ complete: true, toAssign: [], looseRest: 0, left: 0, missing: [], waitingFor: [] });
    expect(sharesOf(entry)).toStrictEqual({ basile: 1_490, firmin: 1_790, agathe: 1_250, isidore: 1_470 });
  });

  it('waits for those without an amount, the payer who shares nothing left out', () => {
    const entry = expense({ total: 6_000, fixed: { firmin: 1_790 }, participants: ['agathe', 'firmin', 'isidore'] });
    expect(completionOf(entry)).toStrictEqual({
      complete: false,
      toAssign: [],
      looseRest: 4_210,
      left: 4_210,
      missing: ['agathe', 'isidore'],
      waitingFor: ['agathe', 'isidore'],
    });
    expect(sharesOf(entry)).toBeUndefined();
  });

  it('waits for every participant and payer when something is left though nobody misses anything', () => {
    const entry = entryV3Schema.parse({
      ...expense({ total: 6_000, fixed: { firmin: 1_790, agathe: 3_740 }, participants: ['agathe', 'firmin'] }),
      coPayers: [{ member: 'isidore', amount: 1_000 }],
    });
    expect(completionOf(entry)).toMatchObject({ complete: false, left: 470, missing: [], waitingFor: ['agathe', 'firmin', 'basile', 'isidore'] });
  });

  it('waits for a participant who has nothing, though nothing is left, until they are taken out', () => {
    const fixed = { basile: 2_000, firmin: 2_000, agathe: 2_000 };
    expect(completionOf(expense({ total: 6_000, fixed }))).toMatchObject({ complete: false, left: 0, missing: ['isidore'], waitingFor: ['isidore'] });
    expect(completionOf(expense({ total: 6_000, fixed, participants: Object.keys(fixed) })).complete).toBe(true);
  });

  it('counts a separate amount nobody took in what is left, apart from what no amount covers', () => {
    const calzone = item('calzone', 1_250);
    expect(completionOf(expense({ total: 3_000, items: [calzone, item('wine', 1_500, ...four)] }))).toStrictEqual({
      complete: false,
      toAssign: [calzone],
      looseRest: 250,
      left: 1_500,
      missing: [],
      waitingFor: four,
    });
  });

  it('takes a separate amount shared with others as something of their own', () => {
    expect(completionOf(expense({ total: 3_000, items: [item('wine', 3_000, ...four)] })).complete).toBe(true);
  });

  it('misses whoever has common costs or a discount alone', () => {
    const items = [item('calzone', 1_250, 'firmin'), common('delivery', 400, 'firmin', 'isidore'), item('code', -100, 'isidore')];
    expect(completionOf(expense({ total: 1_650, items, participants: ['firmin', 'isidore'] }))).toMatchObject({
      complete: false,
      left: 0,
      missing: ['isidore'],
    });
  });

  it('completes an expense made of common costs alone once they are given out, a discount beside them or not', () => {
    const delivery = expense({ total: 400, items: [common('delivery', 400, ...four)] });
    expect(completionOf(delivery)).toMatchObject({ complete: true, left: 0, missing: [], waitingFor: [] });
    expect(sharesOf(delivery)).toStrictEqual({ agathe: 100, basile: 100, firmin: 100, isidore: 100 });
    const code = (...members: string[]) => expense({ total: 400, items: [common('delivery', 400, ...four), item('code', -100, ...members)] });
    expect(completionOf(code('agathe')).complete).toBe(true);
    expect(completionOf(code())).toMatchObject({ complete: false, missing: four });
    expect(completionOf(expense({ total: 500, items: [common('delivery', 400, ...four)] }))).toMatchObject({ complete: false, missing: four });
  });

  it('waits for the participants left out of common costs alone, each covered by one of them being enough', () => {
    const delivery = expense({ total: 400, items: [common('delivery', 400, 'agathe', 'basile')] });
    expect(completionOf(delivery)).toMatchObject({ complete: false, left: 0, missing: ['firmin', 'isidore'], waitingFor: ['firmin', 'isidore'] });
    expect(sharesOf(delivery)).toBeUndefined();
    const items = [common('delivery', 400, 'agathe', 'basile'), common('bags', 100, 'basile', 'firmin', 'isidore')];
    expect(completionOf(expense({ total: 500, items })).complete).toBe(true);
    // A discount covers nobody.
    const code = item('code', -100, 'firmin', 'isidore');
    expect(completionOf(expense({ total: 400, items: [common('delivery', 400, 'agathe', 'basile'), code] })).missing).toStrictEqual([
      'firmin',
      'isidore',
    ]);
  });

  it('waits for who has the same common costs alone once others have a dish or an amount', () => {
    const delivery = common('delivery', 400, ...four);
    const dishes = [item('calzone', 1_250, 'agathe'), item('pasta', 1_000, 'basile'), item('pizza', 1_100, 'firmin')];
    expect(completionOf(expense({ total: 3_750, items: [delivery, ...dishes] }))).toMatchObject({
      complete: false,
      left: 0,
      waitingFor: ['isidore'],
    });
    const fixed = { agathe: 1_250, basile: 1_000, firmin: 1_100 };
    expect(completionOf(expense({ total: 3_750, fixed, items: [delivery] }))).toMatchObject({ complete: false, left: 0, waitingFor: ['isidore'] });
  });

  it('waits while a discount has no member, though nothing is left to pay', () => {
    const code = item('code', -500);
    const entry = expense({ total: 2_000, items: [item('pizza', 2_000, ...four), code] });
    expect(completionOf(entry)).toMatchObject({ complete: false, toAssign: [code], left: 0, missing: [], waitingFor: four });
  });

  it('completes a dish its own discount pays entirely, its member keeping no share', () => {
    const items = [item('calzone', 1_250, 'firmin'), item('gift', -1_250, 'firmin'), item('pasta', 1_000, 'agathe')];
    const entry = expense({ total: 2_250, items, participants: ['agathe', 'firmin'] });
    expect(completionOf(entry).complete).toBe(true);
    expect(sharesOf(entry)).toStrictEqual({ agathe: 1_000 });
  });

  it('completes 0,02 € shared by three, one of them paying nothing', () => {
    const entry = expense({ total: 2, items: [item('bread', 2, 'agathe', 'firmin', 'isidore')], participants: ['agathe', 'firmin', 'isidore'] });
    expect(completionOf(entry).complete).toBe(true);
    expect(Object.values(sharesOf(entry) ?? {})).toStrictEqual([1, 1]);
  });

  it('waits for a single participant who was given nothing', () => {
    expect(completionOf(expense({ total: 2_000, participants: ['agathe'] }))).toMatchObject({ complete: false, left: 2_000, missing: ['agathe'] });
  });
});

describe('completedEntry', () => {
  const entry = expense({
    total: 2_900,
    fixed: { agathe: 1_000 },
    items: [item('calzone', 1_500, 'firmin'), common('delivery', 400, 'agathe', 'firmin')],
    participants: ['agathe', 'firmin'],
  });

  it('is the version 2 that says the same, the identifiers and the mark of common costs kept', () => {
    expect(completedEntry(entry)).toStrictEqual({
      version: 2,
      kind: 'expense',
      payer: 'basile',
      total: 2_900,
      lines: [{ member: 'agathe', amount: 1_000 }],
      items: [
        { id: 'calzone', amount: 1_500, members: ['firmin'] },
        { id: 'delivery', amount: 400, members: ['agathe', 'firmin'], common: true },
      ],
    });
    expect(fullEntry(entry)).toStrictEqual(completedEntry(entry));
  });

  it('is none while something is missing', () => {
    const missing = expense({ total: 2_900 });
    expect(completedEntry(missing)).toBeUndefined();
    expect(fullEntry(missing)).toBeUndefined();
  });

  it('leaves an entry of another version as it is', () => {
    const full = entryV2Schema.parse({ version: 2, kind: 'expense', payer: 'basile', total: 100, lines: [{ member: 'agathe', amount: 100 }] });
    expect(fullEntry(full)).toBe(full);
  });
});

describe('properties', () => {
  // An expense that misses nothing: a fixed amount or a dish of their own for each participant, then shared amounts, discounts and a co-payer.
  const completes = fc
    .record({
      own: fc.uniqueArray(fc.record({ member: fc.constantFrom(...four), amount: fc.integer({ min: 1, max: 5_000 }), dish: fc.boolean() }), {
        minLength: 1,
        selector: (part) => part.member,
      }),
      shared: fc.array(fc.record({ amount: fc.integer({ min: 1, max: 5_000 }), common: fc.boolean(), drop: fc.nat(3) }), { maxLength: 4 }),
      discount: fc.integer({ min: 0, max: 99 }),
      coPaid: fc.integer({ min: 0, max: 99 }),
    })
    .map(({ own, shared, discount, coPaid }) => {
      const participants = own.map((part) => part.member);
      const total = [...own, ...shared].reduce((sum, part) => sum + part.amount, 0);
      const off = Math.floor((total * discount) / 100);
      const coPayer = Math.floor(((total - off) * coPaid) / 100);
      return entryV3Schema.parse({
        version: 3,
        kind: 'expense',
        payer: 'basile',
        ...(coPayer > 0 && { coPayers: [{ member: 'capucine', amount: coPayer }] }),
        total,
        participants,
        lines: own.flatMap(({ member, amount, dish }) => (dish ? [] : [{ member, amount }])),
        ...((shared.length > 0 || off > 0 || own.some((part) => part.dish)) && {
          items: [
            ...own.flatMap(({ member, amount, dish }) => (dish ? [item(`dish-${member}`, amount, member)] : [])),
            ...shared.map((part, index) => {
              const members = participants.length > 1 ? participants.filter((_, place) => place !== part.drop) : participants;
              return { ...item(`shared-${String(index)}`, part.amount, ...members), ...(part.common && { common: true }) };
            }),
            ...(off > 0 ? [item('code', -off, ...participants)] : []),
          ],
        }),
      });
    });

  it('gives a version 3 that misses nothing the payments and shares of its version 2, summing to what was paid', () => {
    fc.assert(
      fc.property(completes, (entry) => {
        const { kind, payer, coPayers, total, lines, items } = entry;
        const asV2 = entryV2Schema.parse({ version: 2, kind, payer, ...(coPayers && { coPayers }), total, lines, ...(items && { items }) });
        const effect = computeEffect(bar, entry);
        expect(completedEntry(entry)).toStrictEqual(asV2);
        expect(effect).toStrictEqual(computeEffect(bar, asV2));
        expect(paymentsOf(entry)).toStrictEqual(effect?.payments);
        expect(effect?.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(paidOf(entry));
        expect(effect?.payments.reduce((sum, payment) => sum + payment.amount, 0)).toBe(paidOf(entry));
      }),
    );
  });

  // Any split of the whole total between the four, complete or not, common costs alone often.
  const splits = fc
    .record({
      fixed: fc.oneof(fc.constant<string[]>([]), fc.uniqueArray(fc.constantFrom(...four))),
      items: fc.array(fc.record({ members: fc.uniqueArray(fc.constantFrom(...four), { minLength: 1 }), common: fc.boolean(), off: fc.boolean() }), {
        minLength: 1,
        maxLength: 3,
      }),
      allCommon: fc.boolean(),
    })
    .map(({ fixed, items, allCommon }) =>
      expense({
        total: 100 * (fixed.length + items.length),
        fixed: Object.fromEntries(fixed.map((member) => [member, 100])),
        items: items.flatMap(({ members, common: marked, off }, index) => [
          (allCommon || marked ? common : item)(`item-${String(index)}`, 100, ...members),
          ...(off ? [item(`off-${String(index)}`, -10, ...members)] : []),
        ]),
      }),
    );

  it('keeps every participant of a version 3 that misses nothing in its version 2', () => {
    let completed = 0;
    fc.assert(
      fc.property(splits, (entry) => {
        const asV2 = completedEntry(entry);
        if (asV2 === undefined) {
          return completionOf(entry).missing.length > 0;
        }
        completed += 1;
        const toPay = (asV2.items ?? []).filter((one) => one.amount > 0);
        const named = new Set([...asV2.lines.map((line) => line.member), ...toPay.flatMap((one) => one.members)]);
        return entry.participants.every((member) => named.has(member));
      }),
      { numRuns: 1_000 },
    );
    expect(completed).toBeGreaterThan(50);
  });

  it('has no effect once a cent more is to give, or a participant more has nothing, its payments known all the same', () => {
    fc.assert(
      fc.property(completes, (entry) => {
        const short = entryV3Schema.parse({ ...entry, total: entry.total + 1 });
        expect(computeEffect(bar, short)).toBeUndefined();
        expect(completionOf(short).left).toBe(1);
        expect(paymentsOf(short).reduce((sum, payment) => sum + payment.amount, 0)).toBe(paidOf(short));
        const late = entryV3Schema.parse({ ...entry, participants: [...entry.participants, 'odilon'] });
        expect(computeEffect(bar, late)).toBeUndefined();
        expect(completionOf(late).waitingFor).toStrictEqual(['odilon']);
      }),
    );
  });
});
