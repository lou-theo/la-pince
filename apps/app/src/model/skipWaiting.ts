/** What the page sends a new service worker left installed, for it to take over the page (`src/update/appUpdate.ts`). */
export const skipWaitingMessage = { type: 'la-pince:skip-waiting' } as const;

/** Whether a message to the service worker asks it to take over. */
export function isSkipWaitingMessage(data: unknown): boolean {
  return typeof data === 'object' && data !== null && 'type' in data && data.type === skipWaitingMessage.type;
}
