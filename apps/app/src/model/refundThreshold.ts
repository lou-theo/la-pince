import { DEFAULT_REFUND_THRESHOLD } from '@la-pince/core';

import { type AmountError, typedCents } from './operationForm.ts';

/** The threshold of the relaunch of the refunds of a group, in cents: the one the server sent, or the default for a copy saved before it existed. */
export function thresholdOf(group: { readonly refundThreshold?: number | undefined }): number {
  return group.refundThreshold ?? DEFAULT_REFUND_THRESHOLD;
}

/** A threshold as typed in its sheet, in cents, from one cent to the cap of an amount; refused empty, unreadable or at zero, as a form's amount. */
export function readThreshold(typed: string): { readonly ok: true; readonly cents: number } | { readonly ok: false; readonly error: AmountError } {
  const text = typed.trim();
  if (text === '') {
    return { ok: false, error: 'required' };
  }
  const cents = typedCents(text);
  if (cents === undefined) {
    return { ok: false, error: 'invalid' };
  }
  return cents === 0 ? { ok: false, error: 'zero' } : { ok: true, cents };
}
