import {
  type Change,
  type GroupResponse,
  groupResponseSchema,
  type MemberId,
  memberIdSchema,
  type Operation,
  type OperationId,
  operationSchema,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { groupTotals } from './group.ts';
import { summaryOf } from './groupSummary.ts';

const image = 'AAAAAAAAAAAAAAAAAAAAAA';
const group = groupResponseSchema.parse({
  title: 'Week-end',
  members: [
    { id: 'm1', name: 'Alice' },
    { id: 'm2', name: 'Bruno' },
    { id: 'm3', name: 'Chloé' },
  ],
  emoji: [
    { id: 'e1', name: 'Chalet', keywords: [], image },
    { id: 'e2', name: 'Vieux bar', keywords: [], deleted: true, replacement: '🍺' },
    { id: 'e3', name: 'Ancien logo', keywords: [], deleted: true, replacement: { group: 'e1' } },
    { id: 'e4', name: 'Oublié', keywords: [], deleted: true },
  ],
});
const copy = (changes: Change[]) => new Map<OperationId, Change>(changes.map((current) => [current.id, current]));
// Alice paid 45,00 €: 10,00 on her, 20,00 on Bruno, 15,00 on Chloé.
const shopping = change({
  id: 'op-shopping',
  date: '2026-11-05',
  payer: 'm1',
  lines: [
    ['m1', 1_000],
    ['m2', 2_000],
    ['m3', 1_500],
  ],
});
const bruno = memberIdSchema.parse('m2');
// The summary as the group's screen gives it, from the balances its home shows.
const summed = (shown: GroupResponse, changes: Change[], outbox: Operation[], member: MemberId | undefined) =>
  summaryOf(shown, groupTotals(shown.members, copy(changes), outbox).balances, member);

describe('summaryOf', () => {
  it('gives the title and my balance, computed over the copy', () => {
    expect(summed(group, [shopping], [], bruno)).toStrictEqual({ title: 'Week-end', balance: { member: 'm2', cents: -2_000 } });
    expect(summed(group, [shopping], [], memberIdSchema.parse('m1'))).toStrictEqual({
      title: 'Week-end',
      balance: { member: 'm1', cents: 3_500 },
    });
    expect(summed(group, [], [], bruno).balance).toStrictEqual({ member: 'm2', cents: 0 });
  });

  it('counts what waits to be sent', () => {
    // Bruno pays Alice back 20,00 € offline.
    const reimbursement = operationSchema.parse({
      id: 'op-back',
      revisionId: 'r1',
      title: 'Remboursement',
      date: '2026-11-06',
      entry: { version: 1, kind: 'reimbursement', payer: 'm2', lines: [{ member: 'm1', amount: 2_000 }] },
    });
    expect(summed(group, [shopping], [reimbursement], bruno).balance).toStrictEqual({ member: 'm2', cents: 0 });
  });

  it('gives no balance while this phone does not know who I am, or remembers a member gone from the group', () => {
    expect(summed(group, [shopping], [], undefined)).toStrictEqual({ title: 'Week-end' });
    expect(summed(group, [shopping], [], memberIdSchema.parse('m9'))).toStrictEqual({ title: 'Week-end' });
  });

  it('keeps the icon as shown: an emoji of Unicode, the image of an emoji of the group, a deleted one by its replacement, none for the mascot', () => {
    const iconOf = (icon: unknown) => summed(groupResponseSchema.parse({ ...group, icon }), [], [], undefined).icon;
    expect(iconOf('🏔️')).toBe('🏔️');
    expect(iconOf({ group: 'e1' })).toStrictEqual({ emoji: 'e1', image });
    expect(iconOf({ group: 'e2' })).toBe('🍺');
    expect(iconOf({ group: 'e3' })).toStrictEqual({ emoji: 'e1', image });
    expect(iconOf({ group: 'e4' })).toBeUndefined();
    expect(iconOf({ group: 'unknown' })).toBeUndefined();
    expect(iconOf(undefined)).toBeUndefined();
  });
});
