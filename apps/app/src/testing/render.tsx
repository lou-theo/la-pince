import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';

import { App } from '../App.tsx';
import { createApiClient, type Fetch } from '../sync/client.ts';
import { throughNetwork } from './network.ts';

/** Renders the app at a path with a fake transport; the location records where the app went. */
export const renderApp = (path: string, fetchFn: Fetch): ReturnType<typeof memoryLocation> =>
  renderAt(path, <App client={createApiClient(throughNetwork(fetchFn))} />).location;

/** Renders screens at a path, as the app does its own; the location records where they went, `show` renders others in their place. */
export function renderAt(
  path: string,
  screens: ReactNode,
): { readonly location: ReturnType<typeof memoryLocation>; readonly show: (screens: ReactNode) => void } {
  const location = memoryLocation({ path, record: true });
  // Nor does it give the browser's history the state an entry is pushed with, which a screen reads there.
  const navigate: typeof location.navigate = (to, options) => {
    window.history.replaceState(options?.state ?? null, '');
    location.navigate(to, options);
  };
  const hook = () => [location.hook()[0], navigate] as ReturnType<typeof location.hook>;
  hook.searchHook = location.searchHook;
  // The memory location has no way back: the browser's, which the steps of a form use, leaves the last entry of its history for the one before, at once where a browser waits: the real order is the end-to-end tests'.
  Object.defineProperty(window.history, 'back', {
    configurable: true,
    value: () => {
      const { history } = location;
      const previous = history.at(-2);
      if (previous !== undefined) {
        history.splice(-2);
        location.navigate(previous);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    },
  });
  const routed = (shown: ReactNode) => <Router hook={hook}>{shown}</Router>;
  const { rerender } = render(routed(screens));
  return {
    location,
    show: (shown) => {
      rerender(routed(shown));
    },
  };
}
