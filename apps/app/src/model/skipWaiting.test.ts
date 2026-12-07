import { describe, expect, it } from 'vitest';

import { isSkipWaitingMessage, skipWaitingMessage } from './skipWaiting.ts';

describe('isSkipWaitingMessage', () => {
  it('knows the message the page sends', () => {
    expect(isSkipWaitingMessage(skipWaitingMessage)).toBe(true);
    expect(isSkipWaitingMessage(structuredClone(skipWaitingMessage))).toBe(true);
  });

  it('refuses any other message', () => {
    expect(isSkipWaitingMessage({ type: 'la-pince:app-window' })).toBe(false);
    expect(isSkipWaitingMessage({})).toBe(false);
    expect(isSkipWaitingMessage(null)).toBe(false);
    expect(isSkipWaitingMessage('la-pince:skip-waiting')).toBe(false);
  });
});
