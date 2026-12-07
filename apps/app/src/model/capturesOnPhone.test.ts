import {
  type CaptureVersion,
  captureVersionSchema,
  type Change,
  changeSchema,
  type Operation,
  type OperationId,
  operationSchema,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { capturesOnPhone } from './capturesOnPhone.ts';

const version = (index: number): CaptureVersion => captureVersionSchema.parse(`capture-${String(index).padStart(14, '0')}`);
const entry = { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm1', amount: 1250 }] };
const cited = (captures: readonly number[]) => (captures.length === 0 ? {} : { captures: captures.map((index) => ({ version: version(index) })) });

const expense = (id: string, captures: readonly number[]): Operation =>
  operationSchema.parse({ id, revisionId: `${id}-${captures.join('-')}`, title: 'Livraison', date: '2026-12-04', entry, ...cited(captures) });
const read = (id: string, seq: number, captures: readonly number[]): Change => changeSchema.parse({ ...expense(id, captures), seq, createdSeq: 1 });
const deleted = (id: string, seq: number): Change =>
  changeSchema.parse({ id, revisionId: `${id}-deleted`, title: 'Livraison', date: '2026-12-04', deleted: true, seq, createdSeq: 1 });

const changesOf = (...changes: Change[]) => new Map<OperationId, Change>(changes.map((change) => [change.id, change]));
const names = (captures: ReturnType<typeof capturesOnPhone>) => captures.map(({ operation, version: kept }) => `${operation} ${kept.slice(-2)}`);

describe('capturesOnPhone', () => {
  it('gives the captures of the current revisions, the newest revision first, each in the order it cites them', () => {
    const changes = changesOf(read('a', 3, [1, 2]), read('b', 7, [3]), read('c', 5, []), deleted('d', 9));
    expect(names(capturesOnPhone(changes, [], 100))).toStrictEqual(['b 03', 'a 01', 'a 02']);
  });

  it('puts the revisions waiting to be sent first, the last entered first, over the revision read of the same operation', () => {
    const changes = changesOf(read('a', 3, [1]), read('b', 7, [3]));
    const outbox = [expense('a', [1, 4]), expense('c', [5]), expense('a', [1, 6])];
    expect(names(capturesOnPhone(changes, outbox, 100))).toStrictEqual(['a 01', 'a 06', 'c 05', 'b 03']);
  });

  it('keeps the newest captures past the most the phone keeps, cutting a revision if need be', () => {
    const changes = changesOf(read('a', 3, [1, 2]), read('b', 7, [3, 4]));
    expect(names(capturesOnPhone(changes, [], 3))).toStrictEqual(['b 03', 'b 04', 'a 01']);
    expect(capturesOnPhone(changes, [], 0)).toStrictEqual([]);
  });
});
