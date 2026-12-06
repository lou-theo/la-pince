import type { MemberId } from '@la-pince/core';
import { useEffect, useState } from 'react';

import { notificationErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { openNotificationDb } from '../storage/notificationDb.ts';
import type { ApiClient, NotificationError } from '../sync/client.ts';
import { useApiClient } from '../sync/context.ts';
import { entryOf, saveSubscription, stopNotifications } from '../sync/groupNotifications.ts';
import { browserPushPlatform, type PushPlatform, subscriptionKey } from '../sync/push.ts';
import { holdUpdate } from '../update/appUpdate.ts';

/**
 * Where the phone stands for the notifications of a group: `checking` until known; `hidden` on an instance without notifications or out of reach;
 * `home_screen` on an iPhone outside the app of its home screen; `denied` once refused in the browser; `off`, to activate; `on`.
 */
export type NotificationStatus = 'checking' | 'hidden' | 'home_screen' | 'denied' | 'off' | 'on';

// One instance: `platform` is an effect dependency, and a new object at each render would start the effect again.
let browser: PushPlatform | undefined;

/** The browser's push APIs, the same object at each call, or the one a test hands. */
export const pushPlatform = (given?: PushPlatform): PushPlatform => given ?? (browser ??= browserPushPlatform());

/** The group, its title and who I am in it, as a subscription is saved. */
export interface NotifiedAs {
  readonly title: string;
  readonly member: MemberId;
}

// A subscription the browser made with other keys than the instance's (keys changed since): its push service refuses what the server sends.
const otherKeys = (subscription: PushSubscription, publicKey: string) => {
  const key = subscriptionKey(subscription);
  return key !== undefined && key !== publicKey;
};

/**
 * Where the phone stands for this group, brought in line with the browser and the server: an entry whose subscription the browser dropped, or made
 * with other keys, is forgotten; otherwise the subscription is saved again at each opening, as the current member and address, which also restores
 * it on a server restored from a backup. A failed save keeps the entry and is told, the next opening trying again. Before who I am is known (an
 * arrival), nothing is saved: the entry kept says the group is on.
 */
async function reconcile(
  client: ApiClient,
  platform: PushPlatform,
  token: string,
  as: NotifiedAs | undefined,
  publicKey: string,
  wanted: () => boolean,
): Promise<{ status: NotificationStatus; error?: NotificationError }> {
  const db = await openNotificationDb();
  const entry = await entryOf(db, token);
  if (entry === undefined) {
    return { status: platform.permission() === 'denied' ? 'denied' : 'off' };
  }
  const subscription = await platform.getSubscription();
  if (subscription === null || otherKeys(subscription, publicKey)) {
    await db.remove(entry.groupId);
    return { status: 'off' };
  }
  if (as === undefined) {
    return { status: 'on' };
  }
  const saved = await saveSubscription(client, { token, ...as }, subscription, { wanted, renewal: true });
  // Skipped: the group stopped or removed meanwhile in another window.
  return saved.ok ? { status: saved.value === 'saved' ? 'on' : 'off' } : { status: 'on', error: saved.error };
}

export interface GroupNotifications {
  readonly status: NotificationStatus;
  /** What the last action or check has to tell: a failure, the test sent. */
  readonly message: string | undefined;
  /** An action on its way: the others wait. */
  readonly busy: boolean;
  /**
   * Activates the notifications as `as`: the browser's permission is asked at the first activation only, then this browser subscribed and the
   * subscription saved, unless no longer `wanted` once its turn comes (a member chosen meanwhile). Gives the status it ends in: `off` with a message
   * when the subscription failed, `off` too when the prompt was dismissed.
   */
  readonly enable: (as: NotifiedAs, wanted?: () => boolean) => Promise<NotificationStatus>;
  readonly disable: () => Promise<void>;
  /** Asks the server for a test notification to this phone. */
  readonly test: () => Promise<void>;
}

interface Options {
  readonly token: string;
  /** Who I am and the group's title, whose subscription each check saves again; unknown at an arrival, until who I am is chosen. */
  readonly as?: NotifiedAs | undefined;
  /** The browser's APIs by default; tests hand a fake one. */
  readonly platform?: PushPlatform | undefined;
  /** Whether to check at all: nothing is read while false, the status staying `checking`. */
  readonly active?: boolean;
}

/**
 * The notifications of a group on this phone: checked at once, without network for what the phone knows and with it for the instance's key, then
 * activated, tested or stopped. Shared by the entry of my page and by the step of an arrival.
 */
export function useGroupNotifications({ token, as, platform: given, active = true }: Options): GroupNotifications {
  const client = useApiClient();
  const platform = pushPlatform(given);
  const [status, setStatus] = useState<NotificationStatus>('checking');
  const [publicKey, setPublicKey] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const title = as?.title;
  const member = as?.member;

  useEffect(() => {
    if (!active || platform.support === 'unsupported') {
      return;
    }
    // Left by a later run (member changed) or by unmounting: its results are dropped. Read through a function, which TypeScript does not narrow.
    let live = true;
    const isLive = () => live;
    void (async () => {
      const key = await client.fetchPushKey();
      if (!isLive()) {
        return;
      }
      if (!key.ok) {
        // An instance without notifications, or out of reach: nothing to offer until the next opening.
        setStatus('hidden');
        return;
      }
      setPublicKey(key.value);
      if (platform.support === 'home_screen') {
        setStatus('home_screen');
        return;
      }
      const saved = title === undefined || member === undefined ? undefined : { title, member };
      const next = await reconcile(client, platform, token, saved, key.value, isLive);
      if (isLive()) {
        setStatus(next.status);
        setMessage(next.error === undefined ? undefined : notificationErrorMessage(next.error));
      }
    })().catch(() => {
      // The phone's base or the browser failing to answer: nothing to offer, rather than a check that never ends and holds an arrival.
      if (isLive()) {
        setStatus('hidden');
      }
    });
    return () => {
      live = false;
    };
  }, [client, platform, token, title, member, active]);

  async function act<T>(action: () => Promise<T>): Promise<T> {
    setBusy(true);
    setMessage(undefined);
    // A new version of the app waits: a reload would drop a subscription on its way.
    const release = holdUpdate();
    try {
      return await action();
    } finally {
      release();
      setBusy(false);
    }
  }

  const enable = (who: NotifiedAs, wanted?: () => boolean) =>
    act(async (): Promise<NotificationStatus> => {
      if (publicKey === undefined) {
        return status;
      }
      const permission = await platform.requestPermission();
      if (permission !== 'granted') {
        // Dismissed, the prompt can be asked again; refused, only the browser's settings lift it.
        const next = permission === 'denied' ? 'denied' : 'off';
        setStatus(next);
        return next;
      }
      let subscription: PushSubscription;
      try {
        const current = await platform.getSubscription();
        if (current !== null && !otherKeys(current, publicKey)) {
          subscription = current;
        } else {
          // The other groups on old keys get the new subscription at their next opening.
          await current?.unsubscribe();
          subscription = await platform.subscribe(publicKey);
        }
      } catch {
        setMessage(m.notifications_subscribe_failed());
        return 'off';
      }
      const result = await saveSubscription(client, { token, ...who }, subscription, wanted === undefined ? {} : { wanted });
      if (!result.ok) {
        setMessage(notificationErrorMessage(result.error));
        return 'off';
      }
      if (result.value === 'skipped') {
        setStatus('off');
        return 'off';
      }
      setStatus('on');
      return 'on';
    });

  const disable = () =>
    act(async () => {
      const result = await stopNotifications(client, token, platform);
      if (result.ok) {
        setStatus('off');
      } else {
        setMessage(notificationErrorMessage(result.error));
      }
    });

  const test = () =>
    act(async () => {
      const db = await openNotificationDb();
      const entry = await entryOf(db, token);
      const result = entry === undefined ? ({ ok: false, error: 'subscription_not_found' } as const) : await client.sendTest(token, entry.endpoint);
      if (result.ok) {
        setMessage(m.notifications_test_sent());
        return;
      }
      if (result.error === 'subscription_not_found') {
        if (entry !== undefined) {
          await db.remove(entry.groupId);
        }
        setStatus('off');
      }
      setMessage(notificationErrorMessage(result.error));
    });

  return { status, message, busy, enable, disable, test };
}
