import { render } from '@testing-library/react';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';

import { App } from '../App.tsx';
import { createApiClient, type Fetch } from '../sync/client.ts';
import { throughNetwork } from './network.ts';

/** Renders the app at a path with a fake transport; the location records where the app went. */
export function renderApp(path: string, fetchFn: Fetch): ReturnType<typeof memoryLocation> {
  const location = memoryLocation({ path, record: true });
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
    <Router hook={location.hook}>
      <App client={createApiClient(throughNetwork(fetchFn))} />
    </Router>,
  );
  return location;
}
