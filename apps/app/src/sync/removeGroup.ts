import { CAPTURE_CACHE } from '../storage/captureCache.ts';
import { forgetLegacyLastGroup, readLegacyLastGroup } from '../storage/device.ts';
import { deleteGroupDb, type GroupDb, openGroupDb, withEntryLock, withOutboxLock } from '../storage/groupDb.ts';
import { GROUP_EMOJI_CACHE } from '../storage/groupEmojiCache.ts';
import { withLock } from '../storage/locks.ts';
import { forget, listPhoneGroups, nextGroup } from '../storage/phoneGroups.ts';
import { PHOTO_CACHE } from '../storage/photoCache.ts';
import { readJournal, type Removal, type RemovalStep, removalSteps, updateJournal } from '../storage/removalJournal.ts';
import { dropUnder, openCache, type ResponseCache } from '../storage/responseCache.ts';
import type { ApiClient } from './client.ts';
import { leaveNotifications, sendLeft } from './groupNotifications.ts';
import { browserPushPlatform, type PushPlatform } from './push.ts';

/** What a removal needs of the phone, so that a test hands its own. */
export interface RemovalSources {
  readonly openGroupDb: (token: string) => Promise<GroupDb>;
  readonly deleteGroupDb: (token: string) => Promise<void>;
  readonly leaveNotifications: (token: string, platform: PushPlatform) => Promise<void>;
  readonly openCache: (name: string) => Promise<ResponseCache | undefined>;
  readonly platform: () => PushPlatform;
}

const defaultSources: RemovalSources = { openGroupDb, deleteGroupDb, leaveNotifications, openCache, platform: browserPushPlatform };

/** What stands in the way of removing a group: the entries waiting in its outbox, and whether its link no longer works, which lets them go. */
export interface RemovalCheck {
  readonly pending: number;
  readonly notFound: boolean;
}

const linkDead = (token: string) => listPhoneGroups().some((entry) => entry.token === token && entry.notFound === true);

const pendingOf = async (db: GroupDb | undefined, shown: number) => Math.max(shown, (await db?.countOutbox()) ?? 0);

export type RemovalResult = { readonly removed: true; readonly next: string | undefined } | ({ readonly removed: false } & RemovalCheck);

/**
 * Removes a group from this phone (decision `docs/decisions/plusieurs-groupes.md`, point h), refused while entries wait in its outbox, counted under
 * the locks of its sender and of its entries so that none is being sent or queued, those this app cannot read included: `shown`, the entries the screen holds, counts too, for an
 * outbox in memory only. A group whose link no longer works is removed over `lose` entries at most, which will never leave. Once accepted, the group
 * leaves the list at once and `next` names the group to open; the rest (`resumeRemovals`) needs no network and ends at the next start if stopped.
 */
export async function removeGroup(
  token: string,
  { shown = 0, lose = 0 }: { readonly shown?: number; readonly lose?: number } = {},
  sources: RemovalSources = defaultSources,
): Promise<RemovalResult> {
  const db = await sources.openGroupDb(token).catch(() => undefined);
  const decide = async (): Promise<RemovalResult> => {
    const pending = await pendingOf(db, shown);
    const notFound = linkDead(token);
    if (pending > 0 && !(notFound && pending <= lose)) {
      return { removed: false, pending, notFound };
    }
    // In the journal first: an app stopped right after finds the rest to do.
    updateJournal((removals) => [...removals.filter((removal) => removal.token !== token), { token, step: 'notifications' }]);
    forget(token);
    if (readLegacyLastGroup() === token) {
      forgetLegacyLastGroup();
    }
    return { removed: true, next: nextGroup(listPhoneGroups(), token) };
  };
  // The lock of the outbox waits for an entry being sent, that of the entries for one being queued by another window, which then finds the removal.
  return db === undefined ? decide() : withOutboxLock(db.name, () => withEntryLock(db.name, decide));
}

async function runStep(token: string, step: RemovalStep, sources: RemovalSources): Promise<void> {
  switch (step) {
    case 'notifications':
      await sources.leaveNotifications(token, sources.platform());
      return;
    case 'database':
      await sources.deleteGroupDb(token);
      return;
    case 'caches': {
      const prefix = `/api/groups/${encodeURIComponent(token)}/`;
      for (const name of [PHOTO_CACHE, CAPTURE_CACHE, GROUP_EMOJI_CACHE]) {
        const cache = await sources.openCache(name);
        if (cache !== undefined) {
          await dropUnder(cache, prefix);
        }
      }
      return;
    }
  }
}

/** Runs what is left of the removal of one group, step by step, each written to the journal once done; stops at the first that fails. */
async function finish(removal: Removal, sources: RemovalSources): Promise<void> {
  for (const step of removalSteps.slice(removalSteps.indexOf(removal.step))) {
    // Back in the list: opened again since, by a window of an app that does not wait for the removal. Its copy is no longer the removed one's.
    if (listPhoneGroups().some((entry) => entry.token === removal.token)) {
      updateJournal((removals) => removals.filter((other) => other.token !== removal.token));
      return;
    }
    await runStep(removal.token, step, sources);
    const following = removalSteps[removalSteps.indexOf(step) + 1];
    // Only the entry still there: another window may have ended it meanwhile.
    updateJournal((removals) =>
      following === undefined
        ? removals.filter((other) => other.token !== removal.token)
        : removals.map((other) => (other.token === removal.token ? { token: other.token, step: following } : other)),
    );
  }
}

// One run at a time on the phone, every window included, each reading the journal once its turn comes: a removal resumed and the opening of its
// link do not delete the database the other just opened.
let running: Promise<void> = Promise.resolve();
function inTurn(run: () => Promise<void>): Promise<void> {
  const next = running.then(() => withLock('la-pince-removals', run));
  running = next.catch(() => undefined);
  return next;
}

/**
 * Ends the removals of the journal, each one from where it stopped; one that fails (database still open in an app that does not close it) stays for
 * the next call, the others going on. Every step may run again without harm.
 */
export function resumeRemovals(sources: RemovalSources = defaultSources): Promise<void> {
  return inTurn(async () => {
    for (const removal of readJournal()) {
      await finish(removal, sources).catch(() => undefined);
    }
  });
}

/**
 * Before the copy of a group opens: the removal of its link, if one is still to end, ends first, so that the group opened again starts from an empty
 * copy, who I am asked again.
 */
export function settleRemoval(token: string, sources: RemovalSources = defaultSources): Promise<void> {
  return inTurn(async () => {
    const removal = readJournal().find((entry) => entry.token === token);
    if (removal !== undefined) {
      await finish(removal, sources);
    }
  });
}

/** How many entries wait in the outbox of a group, as `removeGroup` counts them, without waiting for its sender: what the screen asks first. */
export async function checkRemoval(token: string, shown = 0, sources: RemovalSources = defaultSources): Promise<RemovalCheck> {
  const db = await sources.openGroupDb(token).catch(() => undefined);
  return { pending: await pendingOf(db, shown), notFound: linkDead(token) };
}

/** Ends the removals of the journal, then sends the stops of notifications the server did not get. */
export function runRemovals(client: ApiClient, sources: RemovalSources = defaultSources): Promise<void> {
  return resumeRemovals(sources).then(() => sendLeft(client));
}

/**
 * Ends the removals left halfway and sends the stops of notifications the server did not get, now, when the network comes back and when the app
 * comes back to the foreground; gives the function that stops it.
 */
export function followRemovals(client: ApiClient, sources: RemovalSources = defaultSources): () => void {
  const run = () => {
    void runRemovals(client, sources).catch(() => undefined);
  };
  const runIfVisible = () => {
    if (document.visibilityState === 'visible') {
      run();
    }
  };
  window.addEventListener('online', run);
  document.addEventListener('visibilitychange', runIfVisible);
  run();
  return () => {
    window.removeEventListener('online', run);
    document.removeEventListener('visibilitychange', runIfVisible);
  };
}
