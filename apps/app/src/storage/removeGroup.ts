import { groupTokenSchema } from '@la-pince/core';
import { z } from 'zod';

import type { ApiClient } from '../sync/client.ts';
import { leaveNotifications, sendLeft } from '../sync/groupNotifications.ts';
import { browserPushPlatform, type PushPlatform } from '../sync/push.ts';
import { forgetLegacyLastGroup, readLegacyLastGroup } from './device.ts';
import { deleteGroupDb, type GroupDb, openGroupDb, withOutboxLock } from './groupDb.ts';
import { GROUP_EMOJI_CACHE } from './groupEmojiCache.ts';
import { forget, listPhoneGroups, nextGroup } from './phoneGroups.ts';
import { PHOTO_CACHE } from './photoCache.ts';
import { dropUnder, openCache, type ResponseCache } from './responseCache.ts';

/** Where the removals begun and not finished are kept, so that a removal stopped halfway (app killed) ends at the next start. */
export const removalsKey = 'la-pince:removals';

// What is left to do, in this order, once the group is out of the list: its notifications, its database, the answers kept for it.
const steps = ['notifications', 'database', 'caches'] as const;
type Step = (typeof steps)[number];

const removalSchema = z.object({ token: groupTokenSchema, step: z.enum(steps) });
type Removal = z.infer<typeof removalSchema>;

/** What a removal needs of the phone, so that a test hands its own. */
export interface RemovalSources {
  readonly openGroupDb: (token: string) => Promise<GroupDb>;
  readonly deleteGroupDb: (token: string) => Promise<void>;
  readonly leaveNotifications: (token: string, platform: PushPlatform) => Promise<void>;
  readonly openCache: (name: string) => Promise<ResponseCache | undefined>;
  readonly platform: () => PushPlatform;
}

const defaultSources: RemovalSources = { openGroupDb, deleteGroupDb, leaveNotifications, openCache, platform: browserPushPlatform };

// Where the browser refuses storage, the journal lives for the page, as the list of groups does.
let memory: string | undefined;

function readJournal(): Removal[] {
  let raw: string | null;
  try {
    raw = localStorage.getItem(removalsKey);
  } catch {
    raw = memory ?? null;
  }
  let stored: unknown;
  try {
    stored = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  return (Array.isArray(stored) ? stored : []).flatMap((entry) => {
    const parsed = removalSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Writes the journal `change` gives from the one stored now, read again just before. */
function updateJournal(change: (removals: Removal[]) => Removal[]): void {
  const raw = JSON.stringify(change(readJournal()));
  try {
    localStorage.setItem(removalsKey, raw);
  } catch {
    memory = raw;
  }
}

/** What stands in the way of removing a group: the entries waiting in its outbox, and whether its link no longer works, which lets them go. */
export interface RemovalCheck {
  readonly pending: number;
  readonly notFound: boolean;
}

const linkDead = (token: string) => listPhoneGroups().some((entry) => entry.token === token && entry.notFound === true);

export type RemovalResult = { readonly removed: true; readonly next: string | undefined } | ({ readonly removed: false } & RemovalCheck);

/**
 * Removes a group from this phone (decision `docs/decisions/plusieurs-groupes.md`, point h), refused while entries wait in its outbox, counted under
 * the lock of its sender so that none is being sent, those this app cannot read included: `shown`, the entries the screen holds, counts too, for an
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
    const pending = Math.max(shown, (await db?.countOutbox()) ?? 0);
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
  return db === undefined ? decide() : withOutboxLock(db.name, decide);
}

async function runStep(token: string, step: Step, sources: RemovalSources): Promise<void> {
  switch (step) {
    case 'notifications':
      await sources.leaveNotifications(token, sources.platform());
      return;
    case 'database':
      await sources.deleteGroupDb(token);
      return;
    case 'caches': {
      const prefix = `/api/groups/${encodeURIComponent(token)}/`;
      for (const name of [PHOTO_CACHE, GROUP_EMOJI_CACHE]) {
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
  // Back in the list: opened again since, by a window that did not wait for the removal. Its copy is no longer the removed one's.
  if (listPhoneGroups().some((entry) => entry.token === removal.token)) {
    updateJournal((removals) => removals.filter((other) => other.token !== removal.token));
    return;
  }
  for (const step of steps.slice(steps.indexOf(removal.step))) {
    await runStep(removal.token, step, sources);
    const following = steps[steps.indexOf(step) + 1];
    // Only the entry still there: another window may have ended it meanwhile.
    updateJournal((removals) =>
      following === undefined
        ? removals.filter((other) => other.token !== removal.token)
        : removals.map((other) => (other.token === removal.token ? { token: other.token, step: following } : other)),
    );
  }
}

// One run at a time in the page: a removal resumed and the opening of its link do not delete the database the other just opened.
let running: Promise<void> = Promise.resolve();
function inTurn(run: () => Promise<void>): Promise<void> {
  const next = running.then(run);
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
  const pending = Math.max(shown, (await db?.countOutbox()) ?? 0);
  return { pending, notFound: linkDead(token) };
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

/** The tokens of the removals not ended yet, which the take-over of an older app's groups leaves out. */
export const pendingRemovals = (): readonly string[] => readJournal().map((removal) => removal.token);
