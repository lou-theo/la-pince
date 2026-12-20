import { type MemberId, pushSubscriptionSchema } from '@la-pince/core';

import { type ChosenPreferences, chosenPreferences } from '../model/notificationSettings.ts';
import { withLock } from '../storage/locks.ts';
import { type NotificationDb, type NotifiedGroup, openNotificationDb } from '../storage/notificationDb.ts';
import { listPhoneGroups } from '../storage/phoneGroups.ts';
import type { ApiClient, ApiResult, NotificationError } from './client.ts';
import type { PushPlatform } from './push.ts';

// Subscription writes, one at a time on the phone, every window included: a member chosen then chosen back reaches the server last, whatever the
// network does, the stop of a group left reaches it before a new subscription of the same group, and a group removed during a subscription leaves
// with it.
let writes: Promise<unknown> = Promise.resolve();
function serialized<T>(write: () => Promise<T>): Promise<T> {
  const next = writes.then(() => withLock('la-pince-notification-writes', write));
  writes = next.catch(() => undefined);
  return next;
}

export const entryOf = async (db: NotificationDb, token: string): Promise<NotifiedGroup | undefined> =>
  (await db.all()).find((group) => group.token === token);

// Worth trying again: the server was not reached, or failed. Any other answer means it holds no subscription of the group to stop (group gone,
// notifications no longer set up) or never will take this request.
const retried = (error: NotificationError) => error === 'network' || error === 'unexpected';

/** Tells the server to stop the subscriptions of the groups left, those of `token` only when given; gives whether none is left to stop. */
async function stopLeft(client: ApiClient, token?: string): Promise<boolean> {
  const db = await openNotificationDb();
  let done = true;
  for (const group of await db.leaving()) {
    if (token !== undefined && group.token !== token) {
      continue;
    }
    const result = await client.unsubscribe(group.token, group.endpoint);
    if (result.ok || !retried(result.error)) {
      await db.left(group.groupId);
    } else {
      done = false;
    }
  }
  return done;
}

/** Sends the stops of the groups removed from this phone that the server did not get yet (no network at the removal). */
export function sendLeft(client: ApiClient): Promise<void> {
  return serialized(async () => {
    await stopLeft(client);
  });
}

/** The group, its title and who I am in it, as a subscription is saved. */
export interface GroupAs {
  readonly token: string;
  readonly title: string;
  readonly member: MemberId;
}

// Read once a write's turn comes: a window that waited for the browser's permission meanwhile may hold a group another window removed since. A
// removal leaves the list at once; a group back in it was opened again, which ends its removal.
const onPhone = (token: string) => listPhoneGroups().some((entry) => entry.token === token);

interface SaveOptions {
  /** Read once its turn comes: false when a member was chosen since. */
  readonly wanted?: () => boolean;
  /** Saved again at an opening, from the phone's entry read before its turn: skipped if the entry went meanwhile (stopped in another window). */
  readonly renewal?: boolean;
  /**
   * What the phone wants to be told of the group, just chosen: kept in its entry before the server is asked, so that a failed save sends them
   * again at the next opening. Without them, those of the entry, read once its turn comes, the defaults for a new entry.
   */
  readonly preferences?: ChosenPreferences;
}

/**
 * Saves the subscription of this browser on the server as the member, with its preferences, then on the phone under the group's id, which push
 * messages carry; skipped, and told so, when, its turn come, it is no longer `wanted`, the group is no longer on this phone, or a renewal's entry is
 * gone. The stop of the same group removed earlier goes first, else it would stop the subscription saved here: a failed stop fails the save.
 */
export function saveSubscription(
  client: ApiClient,
  group: GroupAs,
  subscription: PushSubscription,
  { wanted = () => true, renewal = false, preferences: chosen }: SaveOptions = {},
): Promise<ApiResult<'saved' | 'skipped', NotificationError>> {
  return serialized(async () => {
    const db = await openNotificationDb();
    const entry = await entryOf(db, group.token);
    if (!wanted() || !onPhone(group.token) || (renewal && entry === undefined)) {
      return { ok: true, value: 'skipped' } as const;
    }
    const json = pushSubscriptionSchema.safeParse(subscription.toJSON());
    if (!json.success) {
      return { ok: false, error: 'invalid_request' } as const;
    }
    if (chosen !== undefined && entry !== undefined) {
      await db.put({ ...entry, preferences: chosen });
    }
    const preferences = chosen ?? chosenPreferences(entry?.preferences);
    if (!(await stopLeft(client, group.token))) {
      return { ok: false, error: 'network' } as const;
    }
    const result = await client.subscribe(group.token, { member: group.member, subscription: json.data, preferences });
    if (!result.ok) {
      return result;
    }
    // Opened again after the network: a base held open meanwhile may have been closed for a newer version of the app.
    await (await openNotificationDb()).put({ groupId: result.value, ...group, endpoint: json.data.endpoint, preferences });
    return { ok: true, value: 'saved' } as const;
  });
}

/**
 * Stops the notifications of a group on this phone, asked from my page: the server first, then the phone's entry, and the browser's subscription
 * with the last group. In turn with the other writes, so that a subscription being saved in another window does not come back after the stop.
 */
export function stopNotifications(client: ApiClient, token: string, platform: PushPlatform): Promise<ApiResult<undefined, NotificationError>> {
  return serialized(async () => {
    const db = await openNotificationDb();
    const entry = await entryOf(db, token);
    if (entry !== undefined) {
      const result = await client.unsubscribe(token, entry.endpoint);
      // A group gone from the server has no subscription left to stop.
      if (!result.ok && result.error !== 'group_not_found') {
        return result;
      }
      await db.remove(entry.groupId);
    }
    await dropBrowserSubscriptionIfLast(db, platform);
    return { ok: true, value: undefined } as const;
  });
}

/** One subscription per browser, shared by its groups: dropped only with the last one, even if another still holds an older address of it. */
export async function dropBrowserSubscriptionIfLast(db: NotificationDb, platform: PushPlatform): Promise<void> {
  const subscription = await platform.getSubscription();
  if (subscription !== null && (await db.all()).length === 0) {
    await subscription.unsubscribe().catch(() => false);
  }
}

/**
 * The notifications of a group removed from this phone: its entry moves to the stops to send, which `sendLeft` sends, at once or once the network is
 * back, and the browser's subscription goes with the last group. Needs no network.
 */
export function leaveNotifications(token: string, platform: PushPlatform): Promise<void> {
  return serialized(async () => {
    const db = await openNotificationDb();
    const entry = await entryOf(db, token);
    // A group never subscribed leaves the browser alone, one without the Push API included.
    if (entry !== undefined) {
      await db.leave(entry);
      // A browser whose push service cannot be reached keeps it: the server, told to stop, sends it nothing more for this group.
      await dropBrowserSubscriptionIfLast(db, platform).catch(() => undefined);
    }
  });
}
