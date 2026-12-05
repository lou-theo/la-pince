import { type MemberId, pushSubscriptionSchema } from '@la-pince/core';

import { withLock } from '../storage/locks.ts';
import { type NotificationDb, type NotifiedGroup, openNotificationDb } from '../storage/notificationDb.ts';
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

/**
 * Saves the subscription of this browser on the server as the member, then on the phone under the group's id, which push messages carry; skipped
 * when, its turn come, it is no longer `wanted` (a member chosen since). The stop of the same group removed earlier goes first, else it would stop
 * the subscription saved here: a failed stop fails the save.
 */
export function saveSubscription(
  client: ApiClient,
  group: GroupAs,
  subscription: PushSubscription,
  wanted: () => boolean = () => true,
): Promise<ApiResult<undefined, NotificationError>> {
  return serialized(async () => {
    if (!wanted()) {
      return { ok: true, value: undefined } as const;
    }
    const json = pushSubscriptionSchema.safeParse(subscription.toJSON());
    if (!json.success) {
      return { ok: false, error: 'invalid_request' } as const;
    }
    if (!(await stopLeft(client, group.token))) {
      return { ok: false, error: 'network' } as const;
    }
    const result = await client.subscribe(group.token, { member: group.member, subscription: json.data });
    if (!result.ok) {
      return result;
    }
    await (await openNotificationDb()).put({ groupId: result.value, ...group, endpoint: json.data.endpoint });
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
