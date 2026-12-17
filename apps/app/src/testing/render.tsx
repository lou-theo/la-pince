import { render } from '@testing-library/react';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';

import { App } from '../App.tsx';
import { createApiClient, type Fetch } from '../sync/client.ts';
import { throughNetwork } from './network.ts';

/** Renders the app at a path with a fake transport; the location records where the app went. */
export function renderApp(path: string, fetchFn: Fetch): ReturnType<typeof memoryLocation> {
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
  render(
    <Router hook={hook}>
      <App client={createApiClient(throughNetwork(fetchFn))} />
    </Router>,
  );
  return location;
}
