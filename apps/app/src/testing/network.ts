import { act } from '@testing-library/react';
import { type MockInstance, vi } from 'vitest';

import type { Fetch } from '../sync/client.ts';

let down = false;
let browser: MockInstance<() => boolean> | undefined;

/** The transport of `renderApp`: fails as a browser without network does while the network is cut. */
export const throughNetwork =
  (fetchFn: Fetch): Fetch =>
  (url, init) =>
    down ? Promise.reject(new TypeError('Failed to fetch')) : fetchFn(url, init);

function setNetwork(up: boolean): void {
  down = !up;
  browser ??= vi.spyOn(navigator, 'onLine', 'get');
  browser.mockReturnValue(up);
  act(() => {
    window.dispatchEvent(new Event(up ? 'online' : 'offline'));
  });
}

/** Cuts the network as a phone does: the browser says offline, and no request reaches the server. */
export function cutNetwork(): void {
  setNetwork(false);
}

export function restoreNetwork(): void {
  setNetwork(true);
}

/** Between tests: the network back, and the browser's own word. */
export function resetNetwork(): void {
  down = false;
  browser?.mockRestore();
  browser = undefined;
}
