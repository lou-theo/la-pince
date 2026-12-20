import { type ApiError, DEFAULT_NOTIFICATION_PREFERENCES, groupIdSchema, groupResponseSchema, memberIdSchema } from '@la-pince/core';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { rememberInstallOffered } from '../storage/device.ts';
import { openNotificationDb } from '../storage/notificationDb.ts';
import { type FakeServer, fakeServer, json } from '../testing/fake-server.ts';
import { testGroup } from '../testing/group.ts';
import { renderApp } from '../testing/render.tsx';
import { arrive } from './arrivals.ts';

const token = 'demo-token-of-the-arrival-notifications-01';
const publicKey = `B${'k'.repeat(86)}`;
const endpoint = 'https://fcm.googleapis.com/fcm/send/phone';
const subscriptionUrl = `/api/groups/${token}/subscription`;
const keyUrl = '/api/notifications/key';
const androidChrome = 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const title = 'Recevoir les notifications ?';

const subscription = {
  endpoint,
  options: { applicationServerKey: null },
  toJSON: () => ({ endpoint, keys: { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) } }),
  unsubscribe: () => Promise.resolve(true),
} as unknown as PushSubscription;

/** What the browser's push APIs answer, set by each test: the app keeps one object of them for the page. */
interface Browser {
  permission: NotificationPermission;
  answer: NotificationPermission;
  prompt: Promise<void> | undefined;
  current: PushSubscription | null;
  subscribeFails: boolean;
  readFails: boolean;
  asked: number;
}
let shown: Browser;

// The browser's notification and push APIs, which the test environment lacks, answering from `shown`.
beforeAll(() => {
  const pushManager = {
    getSubscription: () => (shown.readFails ? Promise.reject(new Error('push service unreachable')) : Promise.resolve(shown.current)),
    subscribe: () => (shown.subscribeFails ? Promise.reject(new Error('push service refused')) : Promise.resolve((shown.current = subscription))),
  };
  const registration = { pushManager };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: () => Promise.resolve(registration), ready: Promise.resolve(registration) },
  });
  // Only its presence is read.
  Object.defineProperty(window, 'PushManager', { configurable: true, value: Object });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: {
      get permission() {
        return shown.permission;
      },
      requestPermission: async () => {
        shown.asked += 1;
        await shown.prompt;
        shown.permission = shown.answer;
        return shown.answer;
      },
    },
  });
});

afterAll(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(window, 'PushManager');
  Reflect.deleteProperty(window, 'Notification');
});

/** A browser of `userAgent` with the push APIs, whose prompt answers `answer` once `prompt` settles; `subscribe` may fail. */
function phone({
  userAgent = androidChrome,
  permission = 'default',
  answer = 'granted',
  prompt,
  subscribeFails = false,
}: {
  userAgent?: string;
  permission?: NotificationPermission;
  answer?: NotificationPermission;
  prompt?: Promise<void>;
  subscribeFails?: boolean;
} = {}): Browser {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  shown = { permission, answer, prompt, current: null, subscribeFails, readFails: false, asked: 0 };
  return shown;
}

/** The server of the group, with notifications set up unless `key` answers another way, and a subscription refused when `refuse` is given. */
function server({ key, refuse }: { key?: () => Promise<Response>; refuse?: ApiError['error'] } = {}): FakeServer & { writes: () => string[] } {
  const writes: string[] = [];
  const served = fakeServer({
    token,
    group: testGroup,
    answer: (url) => {
      if (url === keyUrl) {
        return key?.() ?? Promise.resolve(json({ publicKey }));
      }
      if (url === subscriptionUrl) {
        writes.push(url);
        return Promise.resolve(refuse === undefined ? json({ groupId: 'week-end' }) : json({ error: refuse } satisfies ApiError, 409));
      }
      return undefined;
    },
  });
  return { ...served, writes: () => writes };
}

const saved = async () => (await openNotificationDb()).all();

/** Opens the group on a fresh phone and chooses Alice, who has no photo on an instance that keeps none: no blank profile. */
async function arriveAsAlice(served: FakeServer) {
  const user = userEvent.setup();
  renderApp(`/g/${token}`, served.fetch);
  await screen.findByRole('heading', { name: 'Qui es-tu ?' });
  await user.click(screen.getByRole('button', { name: 'Alice' }));
  return user;
}

beforeEach(() => {
  // The offer to install made already: only the screens of the arrival show.
  rememberInstallOffered();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('« Recevoir les notifications ? » at an arrival', () => {
  it('comes last on an Android phone, its point counted from the grid, and « Activer » subscribes as who I am before the group opens', async () => {
    const state = phone();
    const served = server();
    const user = userEvent.setup();
    renderApp(`/g/${token}`, served.fetch);
    await screen.findByRole('heading', { name: 'Qui es-tu ?' });
    expect(screen.getByText('Étape 1 sur 3')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Alice' }));

    expect(await screen.findByRole('heading', { level: 2, name: title })).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'Week-end' })).toBeDefined();
    expect(screen.getByText('Étape 3 sur 3')).toBeDefined();
    expect(screen.getByText("Quand quelqu'un ajoute, modifie ou supprime une dépense qui me concerne dans ce groupe.")).toBeDefined();
    expect(screen.getByText("Tu pourras changer d'avis dans Moi.")).toBeDefined();
    // Nothing asked of the browser before the touch.
    expect(state.asked).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Activer' }));
    expect(await screen.findByText('Je suis Alice')).toBeDefined();
    expect(state.asked).toBe(1);
    // Saved again by the entry of my page once the group shows, as at every opening.
    expect(served.writes()).toContain(subscriptionUrl);
    expect(await saved()).toStrictEqual([
      { groupId: groupIdSchema.parse('week-end'), token, title: 'Week-end', endpoint, member: 'm1', preferences: DEFAULT_NOTIFICATION_PREFERENCES },
    ]);
  });

  it('opens the group on « Plus tard », nothing asked nor subscribed, and never comes when who I am is asked again from my page', async () => {
    const state = phone();
    const served = server();
    const user = await arriveAsAlice(served);
    await user.click(await screen.findByRole('button', { name: 'Plus tard' }));
    expect(screen.getByText('Je suis Alice')).toBeDefined();
    expect(state.asked).toBe(0);
    expect(served.writes()).toStrictEqual([]);

    await user.click(screen.getByRole('link', { name: 'Je suis Alice' }));
    await user.click(screen.getByRole('button', { name: "Ce n'est pas moi" }));
    await user.click(screen.getByRole('button', { name: 'Bruno' }));
    // Back on my page, as Bruno.
    expect(screen.getByRole('heading', { level: 2, name: 'Bruno' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
  });

  it('opens the group once refused in the prompt', async () => {
    phone({ answer: 'denied' });
    const user = await arriveAsAlice(server());
    await user.click(await screen.findByRole('button', { name: 'Activer' }));
    expect(await screen.findByText('Je suis Alice')).toBeDefined();
  });

  it('stays on a prompt dismissed, the touch asking again', async () => {
    const state = phone({ answer: 'default' });
    const user = await arriveAsAlice(server());
    await user.click(await screen.findByRole('button', { name: 'Activer' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Activer' }).getAttribute('aria-disabled')).toBe('false');
    });
    expect(screen.getByRole('heading', { level: 2, name: title })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Activer' }));
    await waitFor(() => {
      expect(state.asked).toBe(2);
    });
  });

  it('tells a subscription the browser could not make, and « Plus tard » still opens the group', async () => {
    phone({ subscribeFails: true });
    const user = await arriveAsAlice(server());
    await user.click(await screen.findByRole('button', { name: 'Activer' }));
    expect((await screen.findByRole('alert')).textContent).toBe("Ce navigateur n'a pas pu s'abonner aux notifications : réessaie plus tard.");
    expect(await saved()).toStrictEqual([]);
    await user.click(screen.getByRole('button', { name: 'Plus tard' }));
    expect(screen.getByText('Je suis Alice')).toBeDefined();
  });

  it('tells a subscription the server refused, and stays', async () => {
    phone();
    const refused = await arriveAsAlice(server({ refuse: 'too_many_subscriptions' }));
    await refused.click(await screen.findByRole('button', { name: 'Activer' }));
    expect((await screen.findByRole('alert')).textContent).toBe("Le groupe a atteint le nombre maximal d'appareils abonnés.");
    expect(screen.getByRole('heading', { level: 2, name: title })).toBeDefined();
  });

  it.each([
    ['on a computer', () => phone({ userAgent: windows }), () => server()],
    ['once refused in the browser', () => phone({ permission: 'denied' }), () => server()],
    [
      'on an instance without notifications',
      () => phone(),
      () => server({ key: () => Promise.resolve(json({ error: 'notifications_disabled' } satisfies ApiError, 404)) }),
    ],
  ])('is skipped %s, two points counted from the grid', async (_, browser, instance) => {
    browser();
    const served = instance();
    const user = userEvent.setup();
    renderApp(`/g/${token}`, served.fetch);
    await screen.findByRole('heading', { name: 'Qui es-tu ?' });
    // The key read with the group: known before the grid shows, which then counts two points.
    await waitFor(() => {
      expect(screen.getByText('Étape 1 sur 2')).toBeDefined();
    });
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    expect(screen.getByText('Je suis Alice')).toBeDefined();
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
  });

  it('is skipped for a group this phone is already subscribed to', async () => {
    const state = phone({ permission: 'granted' });
    state.current = subscription;
    await (
      await openNotificationDb()
    ).put({ groupId: groupIdSchema.parse('week-end'), token, title: 'Week-end', endpoint, member: memberIdSchema.parse('m2') });
    await arriveAsAlice(server());
    expect(await screen.findByText('Je suis Alice')).toBeDefined();
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
  });

  it('opens the group when the check fails, rather than holding the arrival', async () => {
    const state = phone({ permission: 'granted' });
    state.current = subscription;
    state.readFails = true;
    await (
      await openNotificationDb()
    ).put({ groupId: groupIdSchema.parse('week-end'), token, title: 'Week-end', endpoint, member: memberIdSchema.parse('m2') });
    await arriveAsAlice(server());
    expect(await screen.findByText('Je suis Alice')).toBeDefined();
  });

  it('is skipped without network, the key of the instance out of reach', async () => {
    phone();
    await arriveAsAlice(server({ key: () => Promise.reject(new TypeError('Failed to fetch')) }));
    expect(await screen.findByText('Je suis Alice')).toBeDefined();
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
  });

  it('keeps the grid while the phone still checks, then comes, its point counted all along', async () => {
    phone();
    const key = Promise.withResolvers<Response>();
    const user = await arriveAsAlice(server({ key: () => key.promise }));
    // Who I am chosen, the check not over: the grid stays, Alice marked, rather than the group flashing before the step.
    expect(screen.getByRole('heading', { name: 'Qui es-tu ?' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Alice' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Étape 1 sur 3')).toBeDefined();
    key.resolve(json({ publicKey }));
    expect(await screen.findByRole('heading', { level: 2, name: title })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Plus tard' }));
    expect(screen.getByText('Je suis Alice')).toBeDefined();
  });

  it('keeps « Ajoute-toi au groupe » opened from the grid kept while the phone checks', async () => {
    phone();
    const key = Promise.withResolvers<Response>();
    const user = await arriveAsAlice(server({ key: () => key.promise }));
    await user.click(screen.getByRole('button', { name: 'Je ne suis pas dans la liste' }));
    expect(await screen.findByRole('heading', { name: 'Ajoute-toi au groupe' })).toBeDefined();
    key.resolve(json({ publicKey }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole('heading', { name: 'Ajoute-toi au groupe' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
  });

  it('subscribes no one when another member is chosen from my page while an activation left by « Plus tard » runs', async () => {
    const prompt = Promise.withResolvers<undefined>();
    phone({ prompt: prompt.promise });
    const served = server();
    const user = await arriveAsAlice(served);
    await user.click(await screen.findByRole('button', { name: 'Activer' }));
    await user.click(screen.getByRole('button', { name: 'Plus tard' }));
    await user.click(screen.getByRole('link', { name: 'Je suis Alice' }));
    await user.click(screen.getByRole('button', { name: "Ce n'est pas moi" }));
    await user.click(screen.getByRole('button', { name: 'Bruno' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Bruno' })).toBeDefined();
    prompt.resolve(undefined);
    // The activation goes on with nothing left to save: no subscription as Alice reaches the server nor the phone.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(served.writes()).toStrictEqual([]);
    expect(await saved()).toStrictEqual([]);
  });

  it('leaves its point unreached when the check ends without it, the grid kept meanwhile', async () => {
    phone();
    const key = Promise.withResolvers<Response>();
    await arriveAsAlice(server({ key: () => key.promise }));
    expect(screen.getByText('Étape 1 sur 3')).toBeDefined();
    key.resolve(json({ error: 'notifications_disabled' } satisfies ApiError, 404));
    expect(await screen.findByText('Je suis Alice')).toBeDefined();
  });
});

describe('« Recevoir les notifications ? » at the creation of a group', () => {
  const created = groupResponseSchema.parse({ ...testGroup, title: 'Ski' });

  it('comes first, without points, then « Invite les autres », the update held until it is closed', async () => {
    phone();
    const release = vi.fn<() => void>();
    arrive(token, { member: memberIdSchema.parse('m1'), release });
    const user = userEvent.setup();
    renderApp(
      `/g/${token}`,
      fakeServer({ token, group: created, answer: (url) => (url === keyUrl ? Promise.resolve(json({ publicKey })) : undefined) }).fetch,
    );
    expect(await screen.findByRole('heading', { level: 2, name: title })).toBeDefined();
    expect(screen.queryByText(/^Étape/)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Plus tard' }));
    const invite = await screen.findByRole('dialog', { name: 'Invite les autres' });
    expect(release).not.toHaveBeenCalled();
    await user.click(within(invite).getByRole('button', { name: 'Plus tard' }));
    await waitFor(() => {
      expect(release).toHaveBeenCalled();
    });
    expect(screen.getByText('Je suis Alice')).toBeDefined();
  });

  it('opens « Invite les autres » at once where it does not ask', async () => {
    phone({ userAgent: windows });
    arrive(token, { member: memberIdSchema.parse('m1'), release: () => undefined });
    renderApp(`/g/${token}`, fakeServer({ token, group: created }).fetch);
    expect(await screen.findByRole('dialog', { name: 'Invite les autres' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
  });
});
