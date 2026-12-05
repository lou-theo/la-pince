import { groupTokenSchema } from '@la-pince/core';

import { type GroupSummary, SUMMARY_VERSION, summaryOf } from '../model/groupSummary.ts';
import { forgetLegacyLastGroup, readLegacyLastGroup } from './device.ts';
import { type GroupDb, openGroupDb } from './groupDb.ts';
import { type NotificationDb, openNotificationDb } from './notificationDb.ts';
import { addTakenOver, hasPhoneGroups, listPhoneGroups, type PhoneGroup, refreshSummary } from './phoneGroups.ts';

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
  return copy === undefined
    ? undefined
    : summaryOf(
        copy.group,
        copy.changes,
        outbox.map((queued) => queued.operation),
        member,
      );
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
    if (entry.summary !== undefined && entry.summary !== SUMMARY_VERSION) {
      const summary = await summaryFromCopy(entry.token, sources).catch(() => undefined);
      if (summary !== undefined) {
        refreshSummary(entry.token, summary);
      }
    }
  }
}

async function takeOver(legacy: string | undefined, sources: Sources): Promise<void> {
  const notified = await sources
    .openNotificationDb()
    .then((db) => db.all())
    .catch(() => []);
  const tokens = [...new Set([...(legacy === undefined ? [] : [legacy]), ...notified.map((group) => group.token)])].filter(
    (token) => groupTokenSchema.safeParse(token).success,
  );
  const now = sources.now();
  const taken = await Promise.all(
    tokens.map(async (token): Promise<PhoneGroup> => {
      const summary = await summaryFromCopy(token, sources).catch(() => undefined);
      // Without a copy, the title the notifications kept, else none until the group is opened.
      const title = summary?.title ?? notified.find((group) => group.token === token)?.title;
      return {
        token,
        archived: false,
        // The last group opened first, the others by title.
        openedAt: token === legacy ? now : 0,
        ...(summary === undefined ? (title === undefined ? {} : { title }) : { ...summary, summary: SUMMARY_VERSION }),
      };
    }),
  );
  // Only once the list holds it: an app stopped in between, or a storage full, takes it over again at the next start.
  if (addTakenOver(taken)) {
    forgetLegacyLastGroup();
  }
}
