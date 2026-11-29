import { useSyncExternalStore } from 'react';

import { localDay } from '../model/dates.ts';

function subscribe(listener: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Armed for the next midnight of the phone; a phone asleep past it wakes the app through `visibilitychange` instead.
  const arm = () => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(() => {
      listener();
      arm();
    }, midnight.getTime() - now.getTime());
  };
  arm();
  document.addEventListener('visibilitychange', listener);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', listener);
  };
}

const snapshot = () => localDay(new Date());

/** The day of the phone, `YYYY-MM-DD`, read again at midnight and when the app comes back to the screen, so that « 30 jours » follows the days. */
export function useToday(): string {
  return useSyncExternalStore(subscribe, snapshot);
}
