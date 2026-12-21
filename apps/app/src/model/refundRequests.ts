import type { DebtorRequest } from '@la-pince/core';

/**
 * What a line of « Me doivent » offers under the debtor's name (docs/decisions/demande-de-remboursement.md): « Demander », « Demandé aujourd'hui »
 * once a request went today, « Pas de notifications » for a debtor no phone lets it through to, or « Réessayer » after a request not confirmed.
 */
export type RequestLink = 'ask' | 'asked' | 'unreachable' | 'retry';

/**
 * The link under a debtor's name, from where the server last said their request stands, absent when it did not name them (a phone ahead of or behind
 * its copy, an instance without notifications). A request gone today is said even to a debtor who turned the requests off since.
 */
export function requestLink(state: DebtorRequest | undefined, failed: boolean): RequestLink | undefined {
  if (state === undefined) {
    return undefined;
  }
  if (state.requestedToday) {
    return 'asked';
  }
  if (!state.reachable) {
    return 'unreachable';
  }
  return failed ? 'retry' : 'ask';
}
