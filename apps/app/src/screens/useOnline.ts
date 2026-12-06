import { useEffect, useState, useSyncExternalStore } from 'react';

import { useApiClient } from '../sync/context.ts';

// While the browser says offline, how often the server is asked again.
const PROBE_INTERVAL = 30_000;

function subscribe(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

/**
 * Whether the app has a network. The browser's word is not trusted alone either way: Chrome on macOS has been seen saying offline for a day with
 * the network working, so while it says offline the server is asked, and its answer wins; its `true` is wrong on a captive network or with the
 * server down, which a failed request tells.
 */
export function useOnline(): boolean {
  const client = useApiClient();
  const browser = useSyncExternalStore(subscribe, () => navigator.onLine);
  const [answered, setAnswered] = useState(false);
  useEffect(() => {
    if (browser) {
      return undefined;
    }
    let live = true;
    const probe = () => {
      void client.reachable().then((reached) => {
        if (live) {
          setAnswered(reached);
        }
      });
    };
    probe();
    const interval = setInterval(probe, PROBE_INTERVAL);
    return () => {
      live = false;
      clearInterval(interval);
      // An answer from before the browser came back online says nothing of its next time offline.
      setAnswered(false);
    };
  }, [browser, client]);
  return browser || answered;
}
