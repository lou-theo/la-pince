import { DEFAULT_NOTIFICATION_PREFERENCES, type MemberId } from '@la-pince/core';
import { useEffect, useRef, useState } from 'react';

import { notificationErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { type ChosenPreferences, chosenPreferences } from '../model/notificationSettings.ts';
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

interface Checked {
  readonly status: NotificationStatus;
  readonly preferences: ChosenPreferences;
  readonly error?: NotificationError;
}

const off: Checked = { status: 'off', preferences: DEFAULT_NOTIFICATION_PREFERENCES };

/**
 * Where the phone stands for this group, brought in line with the browser and the server: blocked in the browser whatever the entry says; an entry
 * whose subscription the browser dropped, or made with other keys, is forgotten; otherwise the subscription is saved again at each opening, as the
 * current member and address and with the preferences of the entry, which also restores it on a server restored from a backup and sends a setting
 * whose save failed. A failed save keeps the entry and is told, the next opening trying again. Before who I am is known (an arrival), nothing is
 * saved: the entry kept says the group is on. Without the instance's key (no network), the entry alone tells, as the phone last knew it.
 */
async function reconcile(
  client: ApiClient,
  platform: PushPlatform,
  token: string,
  as: NotifiedAs | undefined,
  publicKey: string | undefined,
  wanted: () => boolean,
): Promise<Checked> {
  const db = await openNotificationDb();
  const entry = await entryOf(db, token);
  if (platform.permission() === 'denied') {
    return { ...off, status: 'denied' };
  }
  if (entry === undefined) {
    return off;
  }
  const preferences = chosenPreferences(entry.preferences);
  if (publicKey === undefined) {
    return { status: 'on', preferences };
  }
  const subscription = await platform.getSubscription();
  if (subscription === null || otherKeys(subscription, publicKey)) {
    await db.remove(entry.groupId);
    return off;
  }
  if (as === undefined) {
    return { status: 'on', preferences };
  }
  const saved = await saveSubscription(client, { token, ...as }, subscription, { wanted, renewal: true });
  if (saved.ok && saved.value === 'skipped') {
    // The group stopped or removed meanwhile in another window.
    return off;
  }
  // Read again: settings chosen before the save took its turn in the queue went first, and the entry read above is older than them.
  const sent = chosenPreferences((await entryOf(await openNotificationDb(), token))?.preferences ?? entry.preferences);
  return saved.ok ? { status: 'on', preferences: sent } : { status: 'on', preferences: sent, error: saved.error };
}

// Failures a setting is sent again after, at the next opening: the server out of reach or failing.
const keptOnPhone = (error: NotificationError) => error === 'network' || error === 'unexpected';

export interface GroupNotifications {
  readonly status: NotificationStatus;
  /** The instance's key could not be read for want of network: the status is the one the phone last knew. */
  readonly offline: boolean;
  /** What this phone wants to be told of the group: those its entry keeps, the defaults while off. */
  readonly preferences: ChosenPreferences;
  /** What the last action or check has to tell: a failure. */
  readonly message: string | undefined;
  /** An activation or a stop on its way: the others wait. */
  readonly busy: boolean;
  /**
   * Activates the notifications as `as`, by default the one the hook was given: the browser's permission is asked at the first activation only,
   * then this browser subscribed and the subscription saved with the default preferences, unless no longer `wanted` once its turn comes (a member
   * chosen meanwhile). Gives the status it ends in: `off` with a message when the subscription failed, `off` too when the prompt was dismissed.
   */
  readonly enable: (as?: NotifiedAs, wanted?: () => boolean) => Promise<NotificationStatus>;
  readonly disable: () => Promise<void>;
  /**
   * Changes the preferences: kept on the phone at once, then sent with the subscription, in turn with the other writes. A send that fails on the
   * network or the server says the setting is kept on the phone, sent again at the next opening.
   */
  readonly choose: (preferences: ChosenPreferences) => Promise<void>;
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
 * activated, set or stopped. One for my page, its line and its screen, and one for the step of an arrival.
 */
export function useGroupNotifications({ token, as, platform: given, active = true }: Options): GroupNotifications {
  const client = useApiClient();
  const platform = pushPlatform(given);
  const [status, setStatus] = useState<NotificationStatus>('checking');
  const [offline, setOffline] = useState(false);
  const [preferences, setPreferences] = useState<ChosenPreferences>(DEFAULT_NOTIFICATION_PREFERENCES);
  const [publicKey, setPublicKey] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  // Settings chosen since the mount: a check that started before the last of them does not show the preferences it read, older than the screen's.
  const choices = useRef(0);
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
      if (!key.ok && key.error !== 'network') {
        // An instance without notifications, or failing: nothing to offer until the next opening.
        setStatus('hidden');
        return;
      }
      setOffline(!key.ok);
      setPublicKey(key.ok ? key.value : undefined);
      if (platform.support === 'home_screen') {
        setStatus('home_screen');
        return;
      }
      const saved = title === undefined || member === undefined ? undefined : { title, member };
      const chosenBefore = choices.current;
      const next = await reconcile(client, platform, token, saved, key.ok ? key.value : undefined, isLive);
      if (isLive()) {
        setStatus(next.status);
        if (choices.current === chosenBefore) {
          setPreferences(next.preferences);
          setMessage(next.error === undefined ? undefined : notificationErrorMessage(next.error));
        }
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

  const enable = (chosenAs?: NotifiedAs, wanted?: () => boolean) =>
    act(async (): Promise<NotificationStatus> => {
      const who = chosenAs ?? (title === undefined || member === undefined ? undefined : { title, member });
      if (who === undefined) {
        return status;
      }
      let publicKeyNow = publicKey;
      if (publicKeyNow === undefined) {
        // Read without network at the opening: asked again, since subscribing needs it.
        const key = await client.fetchPushKey();
        if (!key.ok) {
          setMessage(notificationErrorMessage(key.error));
          return status;
        }
        publicKeyNow = key.value;
        setPublicKey(publicKeyNow);
        setOffline(false);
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
        if (current !== null && !otherKeys(current, publicKeyNow)) {
          subscription = current;
        } else {
          // The other groups on old keys get the new subscription at their next opening.
          await current?.unsubscribe();
          subscription = await platform.subscribe(publicKeyNow);
        }
      } catch {
        setMessage(m.notifications_subscribe_failed());
        return 'off';
      }
      // Activated again after a stop, a group starts from the defaults.
      const chosen = DEFAULT_NOTIFICATION_PREFERENCES;
      const result = await saveSubscription(client, { token, ...who }, subscription, {
        preferences: chosen,
        ...(wanted === undefined ? {} : { wanted }),
      });
      if (!result.ok) {
        setMessage(notificationErrorMessage(result.error));
        return 'off';
      }
      if (result.value === 'skipped') {
        setStatus('off');
        return 'off';
      }
      setPreferences(chosen);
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

  const choose = async (chosen: ChosenPreferences) => {
    if (title === undefined || member === undefined) {
      return;
    }
    choices.current += 1;
    const choice = choices.current;
    // Only the last choice speaks: it carries all the earlier ones, so an earlier one failing says nothing once it is saved.
    const say = (said: string | undefined) => {
      if (choices.current === choice) {
        setMessage(said);
      }
    };
    setPreferences(chosen);
    setMessage(undefined);
    // A new version of the app waits: a reload would drop a setting on its way to the phone's base.
    const release = holdUpdate();
    try {
      const subscription = await platform.getSubscription().catch(() => null);
      if (subscription === null) {
        say(m.notifications_subscribe_failed());
        return;
      }
      const result = await saveSubscription(client, { token, title, member }, subscription, { renewal: true, preferences: chosen });
      if (!result.ok) {
        say(keptOnPhone(result.error) ? m.notifications_kept() : notificationErrorMessage(result.error));
      } else if (result.value === 'skipped') {
        // Stopped meanwhile in another window.
        setStatus('off');
      }
    } finally {
      release();
    }
  };

  return { status, offline, preferences, message, busy, enable, disable, choose };
}
