import { type MemberId, memberIdSchema, memberSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { testTaggedGroup } from '../testing/group.ts';
import { liveOperations } from './group.ts';
import { groupChoice, isBlankProfile, keptSections, PROBABLE_MEMBERS, probableMembers, selectionOrder } from './members.ts';

const members = ['Alice', 'Bruno', 'Chloé', 'Denis', 'Emma'].map((name, index) => memberSchema.parse({ id: `m${String(index + 1)}`, name }));
const names = (order: readonly { name: string }[]) => order.map((member) => member.name);

describe('selectionOrder', () => {
  it('puts who I am first, then the members named most over the 90 days before the last operation, ties in the order they were added', () => {
    const operations = liveOperations([
      // Last operation on 1 March: the window starts after 1 December.
      change({ id: 'a', date: '2026-03-01', payer: 'm4', lines: [['m3', 100]] }),
      change({ id: 'b', date: '2025-12-02', payer: 'm3', lines: [['m5', 100]] }),
      // Out of the window, at 90 days: it does not count.
      change({
        id: 'c',
        date: '2025-12-01',
        payer: 'm2',
        lines: [
          ['m2', 100],
          ['m5', 100],
        ],
      }),
    ]);
    // Chloé 2, Denis 1, Emma 1, Alice 0 then Bruno 0; Bruno is who I am.
    expect(names(selectionOrder(members, memberIdSchema.parse('m2'), operations))).toStrictEqual(['Bruno', 'Chloé', 'Denis', 'Emma', 'Alice']);
  });

  it('counts a member once per operation, as payer and with a share', () => {
    const operations = liveOperations([
      change({ id: 'a', date: '2026-03-01', payer: 'm5', lines: [['m5', 100]] }),
      change({ id: 'b', date: '2026-03-01', payer: 'm4', lines: [['m3', 100]] }),
    ]);
    expect(names(selectionOrder(members, memberIdSchema.parse('m1'), operations))).toStrictEqual(['Alice', 'Chloé', 'Denis', 'Emma', 'Bruno']);
  });

  it('counts a co-payer as a payer', () => {
    const operations = liveOperations([
      change({
        id: 'a',
        date: '2026-03-01',
        entry: {
          version: 2,
          kind: 'expense',
          payer: 'm4',
          coPayers: [{ member: 'm5', amount: 100 }],
          total: 300,
          lines: [{ member: 'm3', amount: 300 }],
        },
      }),
    ]);
    expect(names(selectionOrder(members, memberIdSchema.parse('m1'), operations))).toStrictEqual(['Alice', 'Chloé', 'Denis', 'Emma', 'Bruno']);
  });

  it('keeps the order members were added in a group without operations', () => {
    expect(names(selectionOrder(members, memberIdSchema.parse('m3'), []))).toStrictEqual(['Chloé', 'Alice', 'Bruno', 'Denis', 'Emma']);
  });
});

describe('isBlankProfile', () => {
  it('is blank without a photo nor a means of reimbursement, filled by either', () => {
    expect(isBlankProfile(memberSchema.parse({ id: 'm1', name: 'Alice' }))).toBe(true);
    expect(isBlankProfile(memberSchema.parse({ id: 'm1', name: 'Alice', paymentMethods: [] }))).toBe(true);
    expect(isBlankProfile(memberSchema.parse({ id: 'm1', name: 'Alice', photo: 'AAAAAAAAAAAAAAAAAAAAAA' }))).toBe(false);
    expect(isBlankProfile(memberSchema.parse({ id: 'm1', name: 'Alice', paymentMethods: [{ type: 'wero', phone: '06 12 34 56 78' }] }))).toBe(false);
  });
});

describe('probableMembers', () => {
  // Twelve members, one more than who I am and the probable ones can be: m1 is who I am.
  const group = Array.from({ length: 12 }, (_, index) => memberSchema.parse({ id: `m${String(index + 1)}`, name: `M${String(index + 1)}` }));
  const me = memberIdSchema.parse('m1');
  const ids = (list: readonly { id: string }[] | undefined) => list?.map(({ id }) => id);
  const expense = (id: string, date: string, payer: string, shared: readonly string[], fields: Partial<Parameters<typeof change>[0]> = {}) =>
    change({ id, date, payer, lines: shared.map((member) => [member, 100] as const), ...fields });
  const probable = (changes: Parameters<typeof liveOperations>[0], day = '2026-03-10', tags = {}) =>
    probableMembers(group, me, liveOperations(changes, new Set(), testTaggedGroup), { day, tags });

  it('gives no sections to a group that holds in them', () => {
    expect(probableMembers(group.slice(0, PROBABLE_MEMBERS + 1), me, [], { day: '2026-03-10', tags: {} })).toBeUndefined();
    expect(probableMembers(group.slice(0, PROBABLE_MEMBERS + 2), me, [], { day: '2026-03-10', tags: {} })).toBeDefined();
  });

  it('puts who I am first, then those who shared the most expenses with me over the 90 days up to the day, the others after in their order', () => {
    const result = probable([
      expense('a', '2026-03-01', 'm1', ['m1', 'm3', 'm4']),
      expense('b', '2026-02-01', 'm4', ['m1', 'm4']),
      // As payer only, I shared it too, and so did a member who only paid what I share.
      expense('c', '2026-01-15', 'm1', ['m5']),
      expense('h', '2026-01-16', 'm10', ['m1']),
      // Without me, after the day, at 90 days, or a reimbursement: none counts.
      expense('d', '2026-03-01', 'm2', ['m2', 'm6']),
      expense('e', '2026-03-11', 'm1', ['m1', 'm7']),
      expense('f', '2025-12-10', 'm1', ['m1', 'm8']),
      expense('g', '2026-03-01', 'm1', ['m9'], { kind: 'reimbursement' }),
    ]);
    // m4 2, then m3, m5 and m10 1 each in the order of `selectionOrder`; nobody else shared anything with me.
    expect(ids(result?.probable)).toStrictEqual(['m1', 'm4', 'm3', 'm5', 'm10']);
    expect(ids(result?.others)).toStrictEqual(['m2', 'm6', 'm7', 'm9', 'm8', 'm11', 'm12']);
  });

  it('weighs an expense of the same day and one with a tag in common more', () => {
    const shared = ['m2', 'm3', 'm4'].flatMap((member) =>
      [0, 1, 2].map((n) => expense(`${member}-${String(n)}`, `2026-02-0${String(n + 1)}`, 'm1', ['m1', member])),
    );
    const sameDay = expense('day', '2026-03-10', 'm1', ['m1', 'm5']);
    const tagged = [1, 2].map((n) => expense(`tag-${String(n)}`, `2026-02-2${String(n)}`, 'm1', ['m1', 'm6'], { tags: { category: 't-groceries' } }));
    // Three expenses weigh 3, the same day 1 + 4, two with a tag in common 2 × (1 + 2): m6, then m5, then the three.
    expect(ids(probable([...shared, sameDay, ...tagged], '2026-03-10', { category: 't-groceries' })?.probable)).toStrictEqual([
      'm1',
      'm6',
      'm5',
      'm2',
      'm3',
      'm4',
    ]);
    // Another tag of the same type is no tag in common: m6 weighs 2, after the three.
    expect(ids(probable([...shared, sameDay, ...tagged], '2026-03-10', { category: 't-restaurant' })?.probable)).toStrictEqual([
      'm1',
      'm5',
      'm2',
      'm3',
      'm4',
      'm6',
    ]);
  });

  it(`keeps ${String(PROBABLE_MEMBERS)} probable members at most`, () => {
    const result = probable([
      expense(
        'a',
        '2026-03-01',
        'm1',
        group.map(({ id }) => id),
      ),
    ]);
    expect(result?.probable).toHaveLength(PROBABLE_MEMBERS + 1);
    expect(ids(result?.others)).toStrictEqual(['m11', 'm12']);
  });
});

describe('keptSections', () => {
  it('keeps the probable members in their order among those the group still has, a member added since with the others', () => {
    const order = ['m3', 'm1', 'm5', 'm2', 'm4'].map((id) => memberSchema.parse({ id, name: id }));
    const sections = keptSections(
      order,
      ['m1', 'm2', 'gone', 'm3'].map((id) => memberIdSchema.parse(id)),
    );
    expect(sections.probable.map(({ id }) => id)).toStrictEqual(['m1', 'm2', 'm3']);
    expect(sections.others.map(({ id }) => id)).toStrictEqual(['m5', 'm4']);
  });
});

describe('groupChoice', () => {
  const [me, alice, chloe] = ['m2', 'm1', 'm3'].map((member) => memberIdSchema.parse(member)) as [MemberId, MemberId, MemberId];

  it('checks everyone while nobody else than me is, me included', () => {
    expect(groupChoice([me, alice, chloe], [], me)).toStrictEqual({ type: 'checkAll', members: [me, alice, chloe] });
    expect(groupChoice([me, alice, chloe], [me], me)).toStrictEqual({ type: 'checkAll', members: [me, alice, chloe] });
    // Someone checked in another group does not count.
    expect(groupChoice([alice], [me, chloe], me)).toStrictEqual({ type: 'checkAll', members: [alice] });
  });

  it('clears the others as soon as one is checked, never me', () => {
    expect(groupChoice([me, alice, chloe], [me, chloe], me)).toStrictEqual({ type: 'uncheckAll', members: [alice, chloe] });
    expect(groupChoice([alice, chloe], [alice], me)).toStrictEqual({ type: 'uncheckAll', members: [alice, chloe] });
  });
});
