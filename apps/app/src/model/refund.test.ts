import { memberIdSchema, operationIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { refundedChalet } from '../testing/group.ts';
import { liveOperations } from './group.ts';
import { proposedReceiver, refundableExpenses, refundedExpense, refundedTotal, refundOffers, refundsOf } from './refund.ts';

const chaletId = operationIdSchema.parse('op-chalet');
const refundId = operationIdSchema.parse('op-refund');

describe('what was given back on an expense', () => {
  const { chalet, chaletDeleted, refund, refundDeleted } = refundedChalet();
  const other = refundedChalet({ id: 'op-other', date: '2026-12-03', lines: [['m1', 7_000]] }).refund;

  it('counts the incomes alive, the one being modified left out', () => {
    const operations = liveOperations([chalet, refund, other]);
    expect(refundsOf(operations, chaletId).map(({ id }) => id)).toStrictEqual(['op-other', 'op-refund']);
    expect(refundedTotal(refundsOf(operations, chaletId))).toBe(10_000);
    expect(refundedTotal(refundsOf(operations, chaletId, refundId))).toBe(7_000);
    expect(refundsOf(liveOperations([chalet, refundDeleted]), chaletId)).toStrictEqual([]);
    expect(refundsOf(liveOperations([chaletDeleted, refund]), chaletId)).toStrictEqual([]);
  });

  it('says what is left of each expense, never below zero, and offers those with something left', () => {
    const leftOf = (...args: Parameters<typeof refundableExpenses>) => refundableExpenses(...args).map(({ title, left }) => [title, left]);
    expect(leftOf(liveOperations([chalet]))).toStrictEqual([['Chalet', 9_000]]);
    expect(leftOf(liveOperations([chalet, refund]))).toStrictEqual([['Chalet', 6_000]]);
    expect(leftOf(liveOperations([chalet, refund, other]))).toStrictEqual([['Chalet', 0]]);
    expect(leftOf(liveOperations([chalet, refund, other]), operationIdSchema.parse('op-other'))).toStrictEqual([['Chalet', 6_000]]);
    const offered = (operations: ReturnType<typeof liveOperations>) =>
      refundOffers(refundableExpenses(operations))('chalet').map(({ title }) => title);
    expect(offered(liveOperations([chalet, refund]))).toStrictEqual(['Chalet']);
    expect(offered(liveOperations([chalet, refund, other]))).toStrictEqual([]);
  });

  it('gives the rule the shares given back, and the receiver its payer', () => {
    const [income, expense] = liveOperations([chalet, refund]);
    if (income === undefined || expense === undefined) {
      throw new Error('two operations');
    }
    expect(refundedExpense([income, expense], expense).refunds).toStrictEqual([income.effect.shares]);
    expect(refundedExpense([income, expense], expense, income.id).refunds).toStrictEqual([]);
    expect(proposedReceiver(expense, memberIdSchema.parse('m2'))).toBe('m1');
  });
});
