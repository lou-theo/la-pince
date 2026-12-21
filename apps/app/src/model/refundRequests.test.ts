import { type DebtorRequest, memberIdSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { requestLink } from './refundRequests.ts';

const line = (fields: Partial<DebtorRequest> = {}): DebtorRequest => ({
  debtor: memberIdSchema.parse('m1'),
  amount: 9_131,
  reachable: true,
  requestedToday: false,
  ...fields,
});

describe('requestLink', () => {
  it('offers nothing for a debtor the server did not name', () => {
    expect(requestLink(undefined, false)).toBeUndefined();
    expect(requestLink(undefined, true)).toBeUndefined();
  });

  it('offers to ask, the day after a request too, and to try again after a request not confirmed', () => {
    expect(requestLink(line(), false)).toBe('ask');
    expect(requestLink(line({ lastRequestedAt: '2026-12-09T18:00:00.000Z' }), false)).toBe('ask');
    expect(requestLink(line(), true)).toBe('retry');
  });

  it('says a request went today, to a debtor who turned the requests off since too', () => {
    expect(requestLink(line({ requestedToday: true }), false)).toBe('asked');
    expect(requestLink(line({ requestedToday: true, reachable: false }), true)).toBe('asked');
  });

  it('says a debtor no phone lets a request through to, without asking', () => {
    expect(requestLink(line({ reachable: false }), false)).toBe('unreachable');
    expect(requestLink(line({ reachable: false }), true)).toBe('unreachable');
  });
});
