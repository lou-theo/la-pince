import { groupTokenSchema } from '@la-pince/core';

import { groupTotals } from '../model/group.ts';
import { type GroupSummary, SUMMARY_VERSION, summaryOf } from '../model/groupSummary.ts';
import { forgetLegacyLastGroup, readLegacyLastGroup } from './device.ts';
import { type GroupDb, openGroupDb } from './groupDb.ts';
import { type NotificationDb, openNotificationDb } from './notificationDb.ts';
import { addTakenOver, hasPhoneGroups, listPhoneGroups, type PhoneGroup, refreshSummary } from './phoneGroups.ts';
import { pendingRemovals } from './removalJournal.ts';

interface Sources {
  readonly openGroupDb: (token: string) => Promise<GroupDb>;
  readonly openNotificationDb: () => Promise<NotificationDb>;
  readonly now: () => number;
}

const defaultSources: Sources = { openGroupDb, openNotificationDb, now: Date.now };

/** The summary of a group from its copy on this phone, outbox and who I am included; nothing without a copy. */
async function summaryFromCopy(token: string, sources: Sources): Promise<GroupSummary | undefined> {
  const db = await sources.openGroupDb(token);
  const [copy, member, outbox] = await Promise.all([db.loadCopy(), db.loadCurrentMember(), db.loadOutbox()]);
  if (copy === undefined) {
    return undefined;
  }
  // Without who I am, the summary has no balance: no pass over the operations.
  const balances =
    member === undefined
      ? []
      : groupTotals(
          copy.group.members,
          copy.changes,
          outbox.map((queued) => queued.operation),
        ).balances;
  return summaryOf(copy.group, balances, member);
}

/**
 * Takes over the groups an older app knew: the last one opened (`la-pince:last-group`) and those it receives notifications from, summed up from
 * their copy; the other groups opened once are not found, their databases being named after a hash of the token. Then computes again from its copy
 * each summary of another `SUMMARY_VERSION`. Run at each start without waiting; may run again, and never writes over what an opening wrote meanwhile.
 */
export async function migratePhoneGroups(sources: Sources = defaultSources): Promise<void> {
  const legacy = readLegacyLastGroup();
  if (!hasPhoneGroups() || legacy !== undefined) {
    await takeOver(legacy, sources);
  }
  for (const entry of listPhoneGroups()) {
    // Only an older one: a newer app open in another window wrote a newer one.
    if (entry.summary !== undefined && entry.summary < SUMMARY_VERSION) {
      const summary = await summaryFromCopy(entry.token, sources).catch(() => undefined);
      if (summary !== undefined) {
        refreshSummary(entry.token, summary);
      }
    }
  }
}

async function takeOver(legacy: string | undefined, sources: Sources): Promise<void> {
  // Taken before any wait: a group opened meanwhile, by a notification, stays the last opened.
  const now = sources.now();
  // A failure stops the take-over before it writes: the old key stays, and the next start tries again.
  const notified = await sources.openNotificationDb().then((db) => db.all());
  // A group whose removal is not ended yet stays removed: its notifications may still be on the phone.
  const removed = pendingRemovals();
  const tokens = [...new Set([...(legacy === undefined ? [] : [legacy]), ...notified.map((group) => group.token)])].filter(
    (token) => groupTokenSchema.safeParse(token).success && !removed.includes(token),
  );
  const taken = await Promise.all(
    tokens.map(async (token): Promise<PhoneGroup> => {
      const summary = await summaryFromCopy(token, sources).catch(() => undefined);
      // The last group opened first, the others by title.
      const entry = { token, archived: false, openedAt: token === legacy ? now : 0 };
      if (summary !== undefined) {
        return { ...entry, ...summary, summary: SUMMARY_VERSION };
      }
      // Without a copy, the title the notifications kept, else none until the group is opened.
      const title = notified.find((group) => group.token === token)?.title;
      return title === undefined ? entry : { ...entry, title };
    }),
  );
  // Only once the list holds it: an app stopped in between, or a storage full, takes it over again at the next start.
  if (addTakenOver(taken)) {
    forgetLegacyLastGroup();
  }
}
