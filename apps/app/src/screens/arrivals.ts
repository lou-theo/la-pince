import type { MemberId } from '@la-pince/core';
import { useEffect, useState } from 'react';

/**
 * A group this phone just created, handed from « Nouveau groupe » to the group's screen: who I am there, before the sheet « Invite les autres ». In
 * the page's memory, not in storage, so that it works in private browsing too; a reload opens the group as usual.
 */
export interface Arrival {
  readonly member: MemberId;
  /** Ends the hold on a new version of the app, taken by the creation: the screen of the group calls it once « Invite les autres » is closed. */
  readonly release: () => void;
}

const arrivals = new Map<string, Arrival>();

export function arrive(token: string, arrival: Arrival): void {
  arrivals.set(token, arrival);
}

/** The arrival in the group of `token`, read once by its screen and forgotten then, so that coming back to the group later shows nothing again. */
export function useArrival(token: string): Arrival | undefined {
  // Read at the first render, forgotten by an effect: React renders twice in development, which a read that forgets would lose.
  const [arrival] = useState(() => arrivals.get(token));
  useEffect(() => {
    arrivals.delete(token);
  }, [token]);
  return arrival;
}
