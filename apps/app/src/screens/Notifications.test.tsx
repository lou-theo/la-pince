import { type ApiError, DEFAULT_NOTIFICATION_PREFERENCES, groupIdSchema, memberIdSchema } from '@la-pince/core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openNotificationDb } from '../storage/notificationDb.ts';
import { addTakenOver, forget } from '../storage/phoneGroups.ts';
import { updateJournal } from '../storage/removalJournal.ts';
import { createApiClient } from '../sync/client.ts';
import { ApiClientContext } from '../sync/context.ts';
import { saveSubscription, sendLeft, stopNotifications } from '../sync/groupNotifications.ts';
import type { PushPlatform, PushSupport } from '../sync/push.ts';
import { json } from '../testing/fake-server.ts';
import { Notifications, NotificationsLine } from './Notifications.tsx';
import { useGroupNotifications } from './useGroupNotifications.ts';

const token = 'demo-token-of-the-notification-tests-0123';
const publicKey = `B${'k'.repeat(86)}`;
const keys = { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) };
const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
const member = (id: string) => memberIdSchema.parse(id);

type FakeSubscription = PushSubscription & { unsubscribed: boolean };

const bytesOf = (base64url: string) => Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer;

/** A subscription of the browser, made with the instance's key unless another is given. */
function subscription(name: string, key = publicKey): FakeSubscription {
  const fake = {
    endpoint: endpoint(name),
    options: { applicationServerKey: bytesOf(key) },
    unsubscribed: false,
    toJSON: () => ({ endpoint: endpoint(name), keys }),
    unsubscribe: () => {
      fake.unsubscribed = true;
      return Promise.resolve(true);
    },
  };
  return fake as unknown as FakeSubscription;
}

/**
 * A browser whose permission prompt answers `answer`, once `prompt` settles when given, and whose push service gives a subscription named `phone`,
 * its current one once `held` settles when given.
 */
function browser({
  support = 'ready',
  permission = 'default',
  answer = 'granted',
  current = null,
  prompt,
  held,
}: {
  support?: PushSupport;
  permission?: NotificationPermission;
  answer?: NotificationPermission;
  current?: FakeSubscription | null;
  prompt?: Promise<void>;
  held?: Promise<void>;
} = {}) {
  const state = { permission, current, subscribedWith: [] as string[] };
  const platform: PushPlatform = {
    support,
    permission: () => state.permission,
    requestPermission: async () => {
      await prompt;
      state.permission = answer;
      return answer;
    },
    getSubscription: async () => {
      await held;
      return state.current;
    },
    subscribe: (key) => {
      state.subscribedWith.push(key);
      state.current = subscription('phone');
      return Promise.resolve(state.current);
    },
  };
  return { platform, state };
}

/**
 * The server of the notification routes; `refuse` answers an error to a method and path instead, `unreached` fails them as without network, `hold`
 * delays the answer to a subscription.
 */
function server({
  refuse = {},
  unreached = [],
  hold,
}: {
  refuse?: Record<string, [ApiError['error'], number]>;
  unreached?: readonly string[];
  hold?: (member: string) => Promise<void> | undefined;
} = {}) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const client = createApiClient((url, init) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    if (unreached.includes(`${method} ${url}`)) {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    const refused = refuse[`${method} ${url}`];
    if (refused !== undefined) {
      return Promise.resolve(json({ error: refused[0] }, refused[1]));
    }
    if (url === '/api/notifications/key') {
      return Promise.resolve(json({ publicKey }));
    }
    if (method === 'PUT') {
      const { member: as } = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { member: string };
      return (hold?.(as) ?? Promise.resolve()).then(() => json({ groupId: 'week-end' }));
    }
    return Promise.resolve(new Response(null, { status: method === 'POST' ? 202 : 204 }));
  });
  return { client, calls, writes: () => calls.filter((call) => call.method !== 'GET') };
}

/** My page's line and the screen of the notifications, as the group's screens show them: one check for both, as who I am. */
function Shown({
  as,
  title = 'Week-end',
  threshold = 5_000,
  platform,
}: {
  readonly as: string;
  readonly title?: string;
  readonly threshold?: number;
  readonly platform: PushPlatform;
}) {
  const notifications = useGroupNotifications({ token, as: { title, member: member(as) }, platform });
  return (
    <>
      <NotificationsLine notifications={notifications} />
      <Notifications title={title} threshold={threshold} notifications={notifications} />
    </>
  );
}

function show(client: ReturnType<typeof server>['client'], platform: PushPlatform, as = 'm1', title = 'Week-end', threshold = 5_000) {
  const element = (id: string, named: string, cents = threshold) => (
    <ApiClientContext value={client}>
      <Shown as={id} title={named} threshold={cents} platform={platform} />
    </ApiClientContext>
  );
  const { rerender } = render(element(as, title));
  return {
    become: (id: string) => {
      rerender(element(id, title));
    },
    // The group renamed by a synchronization: the check starts again.
    rename: (named: string) => {
      rerender(element(as, named));
    },
    // The threshold of the group changed by a synchronization.
    setThreshold: (cents: number) => {
      rerender(element(as, title, cents));
    },
  };
}

const subscriptionUrl = `/api/groups/${token}/subscription`;
const saved = async () => (await openNotificationDb()).all();
const remember = async (name: string, as = 'm1', preferences?: object) => {
  await (
    await openNotificationDb()
  ).put({ groupId: groupIdSchema.parse('week-end'), token, title: 'Week-end', endpoint: endpoint(name), member: member(as), ...preferences });
};
const defaults = DEFAULT_NOTIFICATION_PREFERENCES;
const receive = () => screen.getByRole<HTMLInputElement>('switch', { name: 'Recevoir les notifications' });
const findReceive = () => screen.findByRole<HTMLInputElement>('switch', { name: 'Recevoir les notifications' });
/** Waits for the switch to say whether the notifications are on, and the line of my page to agree. */
const expectReceiving = async (on: boolean) => {
  await waitFor(() => {
    expect(receive().checked).toBe(on);
  });
  expect(screen.getByRole('link', { name: 'Notifications' }).textContent).toContain(on ? 'activées' : 'désactivées');
};
const box = (line: string, name: string) => within(screen.getByRole('group', { name: line })).getByRole<HTMLInputElement>('checkbox', { name });

describe('notifications of a group', () => {
  // The group on this phone's list, as once opened: a subscription is only saved for a group the phone still holds.
  beforeEach(() => {
    addTakenOver([{ token, archived: false, openedAt: 0 }]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    cleanup();
    // Takes its turn behind the writes still on their way, which would otherwise land in the phone's base of the next test.
    await sendLeft(server().client);
  });

  it('subscribes this phone as who I am with the default settings, then stops and drops the subscription of the browser', async () => {
    const api = server();
    const { platform, state } = browser();
    show(api.client, platform);
    await expectReceiving(false);
    expect(screen.queryByRole('heading', { name: 'Dépenses' })).toBeNull();
    fireEvent.click(receive());
    await expectReceiving(true);
    expect(state.subscribedWith).toStrictEqual([publicKey]);
    expect(api.writes()).toStrictEqual([
      { method: 'PUT', url: subscriptionUrl, body: { member: 'm1', subscription: { endpoint: endpoint('phone'), keys }, preferences: defaults } },
    ]);
    expect(await saved()).toStrictEqual([
      { groupId: 'week-end', token, title: 'Week-end', endpoint: endpoint('phone'), member: 'm1', preferences: defaults },
    ]);
    expect(screen.getByRole('heading', { name: 'Dépenses' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Dépenses à compléter' })).toBeDefined();

    const held = state.current;
    fireEvent.click(receive());
    await expectReceiving(false);
    expect(api.writes().at(-1)).toStrictEqual({ method: 'DELETE', url: subscriptionUrl, body: { endpoint: endpoint('phone') } });
    expect(await saved()).toStrictEqual([]);
    expect(held?.unsubscribed).toBe(true);
    expect(screen.queryByRole('heading', { name: 'Dépenses' })).toBeNull();
  });

  it('shows the settings of the phone, and saves each box at its touch, the changes greyed and unticked without the additions', async () => {
    const api = server();
    await remember('phone', 'm1', { preferences: { others: 'added', reminders: false } });
    show(api.client, browser({ current: subscription('phone'), permission: 'granted' }).platform);
    await expectReceiving(true);
    expect([box('Qui me concernent', 'Ajouts').checked, box('Qui me concernent', 'Modifications').checked]).toStrictEqual([true, true]);
    expect([box('Les autres', 'Ajouts').checked, box('Les autres', 'Modifications').checked]).toStrictEqual([true, false]);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Ma part à choisir' }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Rappels' }).checked).toBe(false);
    await waitFor(() => {
      expect(api.writes()).toHaveLength(1);
    });

    fireEvent.click(box('Qui me concernent', 'Ajouts'));
    const changes = box('Qui me concernent', 'Modifications');
    expect([changes.checked, changes.disabled]).toStrictEqual([false, true]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Rappels' }));
    fireEvent.click(box('Les autres', 'Modifications'));
    const chosen = { ...defaults, concerning: 'none', others: 'added_and_changed', reminders: true };
    await waitFor(async () => {
      expect((await saved())[0]?.preferences).toStrictEqual(chosen);
    });
    // Kept on the phone before they leave, one at a time: the last one is sent once the earlier ones are answered.
    await waitFor(() => {
      expect(api.writes().map((call) => (call.body as { preferences: object }).preferences)).toStrictEqual([
        { ...defaults, others: 'added', reminders: false },
        { ...defaults, concerning: 'none', others: 'added', reminders: false },
        { ...defaults, concerning: 'none', others: 'added', reminders: true },
        chosen,
      ]);
    });
    // Ticked again, the additions come alone.
    fireEvent.click(box('Qui me concernent', 'Ajouts'));
    expect([box('Qui me concernent', 'Ajouts').checked, box('Qui me concernent', 'Modifications').checked]).toStrictEqual([true, false]);
    await waitFor(async () => {
      expect((await saved())[0]?.preferences).toStrictEqual({ ...chosen, concerning: 'added' });
    });
  });

  it('names the threshold of the group in the settings of the refunds, and saves each of their boxes at its touch', async () => {
    const api = server();
    await remember('phone', 'm1', { preferences: { weeklyBelowThreshold: false } });
    const shown = show(api.client, browser({ current: subscription('phone'), permission: 'granted' }).platform, 'm1', 'Week-end', 2_550);
    await expectReceiving(true);
    const refunds = within(screen.getByRole('region', { name: 'Remboursements' }));
    expect(
      refunds.getAllByRole<HTMLInputElement>('checkbox').map((input) => [input.labels?.[0]?.textContent.replace(/\s/g, ' '), input.checked]),
    ).toStrictEqual([
      ['Je dois plus de 25,50 €', true],
      ['Rappel chaque semaine', false],
      ['Demandes reçues', true],
    ]);
    expect(refunds.getByText('Seuil de 25,50 € réglé dans Le groupe.')).toBeDefined();
    await waitFor(() => {
      expect(api.writes()).toHaveLength(1);
    });

    fireEvent.click(refunds.getByRole('checkbox', { name: /^Je dois plus de 25,50\s€$/ }));
    fireEvent.click(refunds.getByRole('checkbox', { name: 'Rappel chaque semaine' }));
    fireEvent.click(refunds.getByRole('checkbox', { name: 'Demandes reçues' }));
    const chosen = { ...defaults, belowThreshold: false, weeklyBelowThreshold: true, refundRequests: false };
    await waitFor(async () => {
      expect((await saved())[0]?.preferences).toStrictEqual(chosen);
    });
    // The settings go one at a time: the last one leaves once the earlier ones are answered.
    await waitFor(() => {
      expect((api.writes().at(-1)?.body as { preferences: object }).preferences).toStrictEqual(chosen);
    });

    shown.setThreshold(10_000);
    expect(screen.getByRole('checkbox', { name: /^Je dois plus de 100,00\s€$/ })).toBeDefined();
    expect(screen.getByText(/^Seuil de 100,00\s€ réglé dans Le groupe\.$/)).toBeDefined();
  });

  it('keeps on the phone a setting the server did not get, says so, and sends it at the next opening', async () => {
    await remember('phone');
    const platform = browser({ current: subscription('phone'), permission: 'granted' }).platform;
    const down = server({ unreached: [`PUT ${subscriptionUrl}`] });
    show(down.client, platform);
    await expectReceiving(true);
    fireEvent.click(box('Les autres', 'Ajouts'));
    expect(await screen.findByText("Réglage gardé sur ce téléphone : il sera enregistré à la prochaine ouverture de l'app.")).toBeDefined();
    expect(box('Les autres', 'Ajouts').checked).toBe(true);
    expect((await saved())[0]?.preferences).toStrictEqual({ ...defaults, others: 'added' });
    cleanup();

    const api = server();
    show(api.client, platform);
    await waitFor(() => {
      expect(api.writes().map((call) => (call.body as { preferences: object }).preferences)).toStrictEqual([{ ...defaults, others: 'added' }]);
    });
    await expectReceiving(true);
    expect(box('Les autres', 'Ajouts').checked).toBe(true);
  });

  it('starts again from the default settings when turned off then on', async () => {
    const api = server();
    await remember('phone', 'm1', { preferences: { concerning: 'none', toComplete: false } });
    show(api.client, browser({ current: subscription('phone'), permission: 'granted' }).platform);
    await expectReceiving(true);
    fireEvent.click(receive());
    await expectReceiving(false);
    fireEvent.click(receive());
    await expectReceiving(true);
    expect((api.writes().at(-1)?.body as { preferences: object }).preferences).toStrictEqual(defaults);
    expect(box('Qui me concernent', 'Ajouts').checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Ma part à choisir' }).checked).toBe(true);
  });

  it('reads the line and the settings from the phone without network, and asks for it to turn them on', async () => {
    const cut = ['GET /api/notifications/key'];
    const offline = server({ unreached: cut });
    await remember('phone', 'm1', { preferences: { others: 'added' } });
    show(offline.client, browser({ current: subscription('phone'), permission: 'granted' }).platform);
    await expectReceiving(true);
    expect(box('Les autres', 'Ajouts').checked).toBe(true);
    expect(offline.writes()).toStrictEqual([]);
    cleanup();

    await (await openNotificationDb()).remove(groupIdSchema.parse('week-end'));
    show(offline.client, browser().platform);
    await expectReceiving(false);
    fireEvent.click(receive());
    expect(await screen.findByText('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.')).toBeDefined();
    expect(receive().checked).toBe(false);

    // The network back, the key is asked again at the next touch.
    cut.length = 0;
    fireEvent.click(receive());
    await expectReceiving(true);
  });

  it('says nothing of a failed setting once a later one, which carries it, is saved', async () => {
    await remember('phone');
    let gate: Promise<undefined> | undefined;
    const api = server({
      hold: () => {
        const held = gate;
        gate = undefined;
        return held;
      },
    });
    show(api.client, browser({ current: subscription('phone'), permission: 'granted' }).platform);
    await expectReceiving(true);
    await waitFor(() => {
      expect(api.writes()).toHaveLength(1);
    });
    const lost = Promise.withResolvers<undefined>();
    gate = lost.promise;
    fireEvent.click(box('Les autres', 'Ajouts'));
    await waitFor(() => {
      expect(api.writes()).toHaveLength(2);
    });
    fireEvent.click(box('Les autres', 'Modifications'));
    lost.reject(new TypeError('Failed to fetch'));
    await waitFor(() => {
      expect(api.writes()).toHaveLength(3);
    });
    await waitFor(async () => {
      expect((await saved())[0]?.preferences).toStrictEqual({ ...defaults, others: 'added_and_changed' });
    });
    expect(screen.queryByText(/Réglage gardé/)).toBeNull();
  });

  it('keeps on the screen the settings chosen while a check reads older ones', async () => {
    await remember('phone');
    let gate: Promise<undefined> | undefined;
    const api = server({
      hold: () => {
        const held = gate;
        gate = undefined;
        return held;
      },
    });
    const shown = show(api.client, browser({ current: subscription('phone'), permission: 'granted' }).platform);
    await expectReceiving(true);
    await waitFor(() => {
      expect(api.writes()).toHaveLength(1);
    });
    const lost = Promise.withResolvers<undefined>();
    gate = lost.promise;
    fireEvent.click(box('Les autres', 'Ajouts'));
    await waitFor(() => {
      expect(api.writes()).toHaveLength(2);
    });
    fireEvent.click(box('Les autres', 'Modifications'));
    // A check that reads the phone's entry before the second choice reaches it, then waits for its turn behind both.
    shown.rename('Week-end à la mer');
    lost.reject(new TypeError('Failed to fetch'));
    await waitFor(() => {
      expect(api.writes()).toHaveLength(4);
    });
    expect((await saved())[0]?.preferences).toStrictEqual({ ...defaults, others: 'added_and_changed' });
    expect([box('Les autres', 'Ajouts').checked, box('Les autres', 'Modifications').checked]).toStrictEqual([true, true]);
    expect(screen.queryByText(/Réglage gardé/)).toBeNull();
  });

  it('keeps the subscription of the browser while another group is subscribed, even under an older address of it', async () => {
    const api = server();
    const { platform, state } = browser({ current: subscription('phone'), permission: 'granted' });
    await remember('phone');
    await (
      await openNotificationDb()
    ).put({
      groupId: groupIdSchema.parse('other'),
      token: `other-token-${'x'.repeat(32)}`,
      title: 'Coloc',
      endpoint: endpoint('older'),
      member: member('m9'),
    });
    show(api.client, platform);
    await expectReceiving(true);
    fireEvent.click(receive());
    await expectReceiving(false);
    expect((await saved()).map((group) => group.groupId)).toStrictEqual(['other']);
    expect(state.current?.unsubscribed).toBe(false);
  });

  it('saves the subscription again at each opening, as who I am with the settings kept, and follows a change of member', async () => {
    const api = server();
    const { platform } = browser({ current: subscription('phone'), permission: 'granted' });
    // Kept before the settings: sent with the defaults.
    await remember('phone');
    const { become } = show(api.client, platform);
    await expectReceiving(true);
    await waitFor(() => {
      expect(api.writes()).toHaveLength(1);
    });
    become('m2');
    await waitFor(async () => {
      expect((await saved())[0]?.member).toBe('m2');
    });
    expect(api.writes().map((call) => call.body)).toStrictEqual([
      { member: 'm1', subscription: { endpoint: endpoint('phone'), keys }, preferences: defaults },
      { member: 'm2', subscription: { endpoint: endpoint('phone'), keys }, preferences: defaults },
    ]);
  });

  it('renames the group kept on the phone, and saves again a subscription whose address changed', async () => {
    await remember('old');
    show(server().client, browser({ current: subscription('phone'), permission: 'granted' }).platform, 'm1', 'Coloc');
    await waitFor(async () => {
      expect(await saved()).toStrictEqual([
        { groupId: 'week-end', token, title: 'Coloc', endpoint: endpoint('phone'), member: 'm1', preferences: defaults },
      ]);
    });
  });

  it('sends the subscriptions one at a time: a member chosen back reaches the server last, even after a slow answer', async () => {
    const slow = Promise.withResolvers<undefined>();
    const api = server({ hold: (as) => (as === 'm2' ? slow.promise : undefined) });
    await remember('phone');
    const { become } = show(api.client, browser({ current: subscription('phone'), permission: 'granted' }).platform);
    await waitFor(() => {
      expect(api.writes()).toHaveLength(1);
    });
    become('m2');
    await waitFor(() => {
      expect(api.writes()).toHaveLength(2);
    });
    become('m1');
    // The subscription as m1 waits for the one as m2, still unanswered.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.writes()).toHaveLength(2);
    slow.resolve(undefined);
    await waitFor(async () => {
      expect(api.writes().map((call) => (call.body as { member: string }).member)).toStrictEqual(['m1', 'm2', 'm1']);
      expect((await saved())[0]?.member).toBe('m1');
    });
  });

  it('sends the stop of the same group removed earlier before subscribing it again, and does not subscribe while the stop cannot leave', async () => {
    const left = { groupId: groupIdSchema.parse('week-end'), token, title: 'Week-end', endpoint: endpoint('older'), member: member('m1') };
    await (await openNotificationDb()).put(left);
    await (await openNotificationDb()).leave(left);
    // A server that fails: the stop is tried again later.
    const offline = server({ refuse: { [`DELETE ${subscriptionUrl}`]: ['unauthorized', 503] } });
    show(offline.client, browser().platform);
    fireEvent.click(await findReceive());
    await waitFor(() => {
      expect(offline.writes()).toStrictEqual([{ method: 'DELETE', url: subscriptionUrl, body: { endpoint: endpoint('older') } }]);
    });
    expect(await saved()).toStrictEqual([]);
    cleanup();

    const api = server();
    show(api.client, browser().platform);
    fireEvent.click(await findReceive());
    await expectReceiving(true);
    expect(api.writes().map((call) => call.method)).toStrictEqual(['DELETE', 'PUT']);
    expect(await (await openNotificationDb()).leaving()).toStrictEqual([]);
  });

  it('stops in turn with a subscription being saved in another window, which does not come back after the stop', async () => {
    const slow = Promise.withResolvers<undefined>();
    const api = server({ hold: (as) => (as === 'm2' ? slow.promise : undefined) });
    await remember('phone');
    show(api.client, browser({ current: subscription('phone'), permission: 'granted' }).platform);
    await expectReceiving(true);
    // Another window of the same phone saves the subscription as m2, its answer slow.
    const other = saveSubscription(api.client, { token, title: 'Week-end', member: member('m2') }, subscription('phone'));
    await waitFor(() => {
      expect(api.writes()).toHaveLength(2);
    });
    fireEvent.click(receive());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.writes()).toHaveLength(2);
    slow.resolve(undefined);
    await other;
    await expectReceiving(false);
    expect(api.writes().map((call) => call.method)).toStrictEqual(['PUT', 'PUT', 'DELETE']);
    expect(await saved()).toStrictEqual([]);
  });

  it('does not save again at opening a subscription another window stopped while the browser was read', async () => {
    const read = Promise.withResolvers<undefined>();
    const api = server();
    await remember('phone');
    // Another group keeps the subscription of the browser alive after the stop.
    await (
      await openNotificationDb()
    ).put({
      groupId: groupIdSchema.parse('other'),
      token: `other-token-${'x'.repeat(32)}`,
      title: 'Coloc',
      endpoint: endpoint('phone'),
      member: member('m9'),
    });
    const current = subscription('phone');
    show(api.client, browser({ current, permission: 'granted', held: read.promise }).platform);
    await waitFor(() => {
      expect(api.calls.map((call) => call.url)).toContain('/api/notifications/key');
    });
    // The stop of another window, while this one waits for the browser.
    await stopNotifications(api.client, token, browser({ current, permission: 'granted' }).platform);
    read.resolve(undefined);
    await expectReceiving(false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.writes().map((call) => call.method)).toStrictEqual(['DELETE']);
    expect((await saved()).map((group) => group.groupId)).toStrictEqual(['other']);
  });

  it('subscribes no group removed from this phone while the browser asked for its permission', async () => {
    const prompt = Promise.withResolvers<undefined>();
    const api = server();
    show(api.client, browser({ prompt: prompt.promise }).platform);
    fireEvent.click(await findReceive());
    // Removed by another window while the prompt is open, its removal ended.
    forget(token);
    prompt.resolve(undefined);
    // The window still showing it offers them again rather than telling them on.
    await waitFor(() => {
      expect(receive().disabled).toBe(false);
    });
    expect(receive().checked).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.writes()).toStrictEqual([]);
    expect(await saved()).toStrictEqual([]);
  });

  it('subscribes a group opened again while its removal waited in the journal', async () => {
    // A removal stopped at its database, the group opened again since: back in the list, it is no longer removed.
    updateJournal(() => [{ token, step: 'database' }]);
    const api = server();
    show(api.client, browser().platform);
    fireEvent.click(await findReceive());
    await expectReceiving(true);
    expect(api.writes().map((call) => call.method)).toStrictEqual(['PUT']);
  });

  it('tells when the server could not take the subscription at opening, and stays on to try again at the next', async () => {
    await remember('phone');
    show(
      server({ refuse: { [`PUT ${subscriptionUrl}`]: ['too_many_subscriptions', 409] } }).client,
      browser({ current: subscription('phone'), permission: 'granted' }).platform,
    );
    expect(await screen.findByText("Le groupe a atteint le nombre maximal d'appareils abonnés.")).toBeDefined();
    await expectReceiving(true);
    expect((await saved()).map((group) => group.groupId)).toStrictEqual(['week-end']);
  });

  it('forgets a subscription made with other keys, and replaces it when notifications are activated again', async () => {
    const api = server();
    const old = subscription('old', `B${'o'.repeat(86)}`);
    const { platform, state } = browser({ current: old, permission: 'granted' });
    await remember('old');
    show(api.client, platform);
    await expectReceiving(false);
    fireEvent.click(receive());
    await expectReceiving(true);
    expect(old.unsubscribed).toBe(true);
    expect(state.subscribedWith).toStrictEqual([publicKey]);
    expect((await saved())[0]?.endpoint).toBe(endpoint('phone'));
  });

  it('forgets a group whose subscription the browser dropped', async () => {
    await remember('phone');
    show(server().client, browser({ permission: 'granted' }).platform);
    await expectReceiving(false);
    expect(await saved()).toStrictEqual([]);
  });

  it('tells when the browser blocks notifications, at the prompt, already, or since a subscription, and offers them again after a dismissed prompt', async () => {
    const blocked = async () => {
      expect(await screen.findByText(/Les notifications sont bloquées pour ce site/)).toBeDefined();
      expect(screen.getByRole('link', { name: 'Notifications' }).textContent).toContain('bloquées');
      expect(screen.queryByRole('switch')).toBeNull();
    };
    show(server().client, browser({ answer: 'denied' }).platform);
    fireEvent.click(await findReceive());
    await blocked();
    cleanup();

    show(server().client, browser({ permission: 'denied' }).platform);
    await blocked();
    cleanup();

    // Blocked in the browser's settings after a subscription: the entry kept says nothing of it.
    await remember('phone');
    show(server().client, browser({ current: subscription('phone'), permission: 'denied' }).platform);
    await blocked();
    cleanup();

    show(server().client, browser({ answer: 'default' }).platform);
    fireEvent.click(await findReceive());
    await waitFor(() => {
      expect(receive().disabled).toBe(false);
    });
    expect(receive().checked).toBe(false);
  });

  it('tells why the server refused the subscription', async () => {
    show(server({ refuse: { [`PUT ${subscriptionUrl}`]: ['too_many_subscriptions', 409] } }).client, browser().platform);
    fireEvent.click(await findReceive());
    expect(await screen.findByText("Le groupe a atteint le nombre maximal d'appareils abonnés.")).toBeDefined();
    expect(receive().checked).toBe(false);
    expect(await saved()).toStrictEqual([]);
  });

  it('shows nothing on an instance without notifications, nor in a browser without the Push API, and tells an iPhone to use the home screen', async () => {
    const disabled = server({ refuse: { 'GET /api/notifications/key': ['notifications_disabled', 404] } });
    show(disabled.client, browser().platform);
    await waitFor(() => {
      expect(disabled.calls).toHaveLength(1);
    });
    expect(screen.queryByRole('link', { name: 'Notifications' })).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    cleanup();

    const unsupported = server();
    show(unsupported.client, browser({ support: 'unsupported' }).platform);
    expect(screen.queryByRole('link', { name: 'Notifications' })).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(unsupported.calls).toStrictEqual([]);
    cleanup();

    // An iPhone outside the app of its home screen: the way to install it, through the guide of its browser.
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
    );
    show(server().client, browser({ support: 'home_screen' }).platform);
    expect(await screen.findByText(/ajoute d'abord La Pince à l'écran d'accueil/)).toBeDefined();
    expect(screen.getByRole('link', { name: 'Notifications' }).textContent).toContain('désactivées');
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Voir comment faire' }));
    expect(screen.getByRole('dialog', { name: "Installer l'app" })).toBeDefined();
    expect(screen.getByRole('heading', { name: "Touche l'icône Partager, en bas de l'écran" })).toBeDefined();
  });
});
