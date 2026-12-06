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

function setNetwork({ online, reached }: { readonly online: boolean; readonly reached: boolean }): void {
  down = !reached;
  browser ??= vi.spyOn(navigator, 'onLine', 'get');
  browser.mockReturnValue(online);
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}

/** Cuts the network as a phone does: the browser says offline, and no request reaches the server. */
export function cutNetwork(): void {
  setNetwork({ online: false, reached: false });
}

/** The browser says offline while requests still reach the server, as Chrome on macOS stuck offline. */
export function browserSaysOffline(): void {
  setNetwork({ online: false, reached: true });
}

export function restoreNetwork(): void {
  setNetwork({ online: true, reached: true });
}

/** Between tests: the network back, and the browser's own word. */
export function resetNetwork(): void {
  down = false;
  browser?.mockRestore();
  browser = undefined;
}
