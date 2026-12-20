import { convertTricount } from '@la-pince/core';
import { devices, expect, type Page } from '@playwright/test';

import { demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, openAs, test } from './app.ts';

const memberId = (token: string, name: string) => convertTricount(demoGroup(token)).members.find((member) => member.name === name)?.id;

// The push service of a headless browser cannot be reached: the subscription is the one a phone would give, and the push arrives through the
// DevTools protocol, unencrypted, as the browser hands it to the service worker once decrypted (project `chromium-notifications`).
async function fakePushService(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/e2e-phone';
    const subscription = {
      endpoint,
      toJSON: () => ({ endpoint, keys: { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) } }),
      unsubscribe: () => Promise.resolve(true),
    };
    let current: typeof subscription | null = null;
    PushManager.prototype.subscribe = () => Promise.resolve((current = subscription) as unknown as PushSubscription);
    PushManager.prototype.getSubscription = () => Promise.resolve(current as unknown as PushSubscription | null);
  });
}

// On a computer, the arrival ends at « who I am » (`openAs`): notifications are offered from my page only.
test('a phone subscribes as who it is, and a push about an expense shows a notification titled with the group', async ({ page, context }) => {
  await context.grantPermissions(['notifications'], { origin: appUrl() });
  await fakePushService(page);
  const token = tokenFor('chromium', 'notifications');
  await openAs(page, token, 'Agathe');
  const title = (await page.getByRole('heading', { level: 1 }).textContent()) ?? '';

  // The notifications live with who I am, behind the avatar of the band.
  await page.getByRole('link', { name: 'Je suis Agathe' }).click();
  const subscribed = page.waitForResponse(`${appUrl()}/api/groups/${token}/subscription`);
  await page.getByRole('button', { name: 'Activer les notifications' }).click();
  const response = await subscribed;
  // Sent as who the phone is: Agathe's id in the group, drawn by the corpus.
  expect((response.request().postDataJSON() as { member: string }).member).toBe(memberId(token, 'Agathe'));
  const { groupId } = (await response.json()) as { groupId: string };
  await expect(page.getByText('Notifications activées sur cet appareil.')).toBeVisible();

  const cdp = await context.newCDPSession(page);
  const registrations = new Promise<string>((resolve) => {
    cdp.on(
      'ServiceWorker.workerRegistrationUpdated',
      ({ registrations: updated }: { registrations: { registrationId: string; isDeleted: boolean }[] }) => {
        const live = updated.find((registration) => !registration.isDeleted);
        if (live !== undefined) {
          resolve(live.registrationId);
        }
      },
    );
  });
  await cdp.send('ServiceWorker.enable');
  const message = {
    type: 'operations',
    groupId,
    count: 1,
    notices: [{ kind: 'added', operationId: 'e2e-pizza', title: 'Pizza', author: 'someone', authorName: 'Basile' }],
  };
  const registrationId = await registrations;
  // Chromium's `getNotifications` also deletes for good the notifications that the browser does not display yet: a read that falls while a push
  // is being shown loses its notification. Each push waits until the browser has displayed its notification, as DevTools record it.
  let displayed = 0;
  cdp.on('BackgroundService.backgroundServiceEventReceived', ({ backgroundServiceEvent }: { backgroundServiceEvent: { eventName: string } }) => {
    if (backgroundServiceEvent.eventName === 'Notification displayed') {
      displayed += 1;
    }
  });
  await cdp.send('BackgroundService.startObserving', { service: 'notifications' });
  await cdp.send('BackgroundService.setRecording', { shouldRecord: true, service: 'notifications' });
  const deliver = async (data: object) => {
    const shown = displayed + 1;
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: appUrl(), registrationId, data: JSON.stringify(data) });
    await expect.poll(() => displayed).toBe(shown);
  };
  await deliver(message);

  await expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        return (await registration?.getNotifications())?.map((shown) => ({
          title: shown.title,
          body: shown.body,
          // Exposed by Chromium, but absent from TypeScript's DOM types.
          badge: (shown as Notification & { readonly badge: string }).badge,
          data: shown.data as unknown,
        }));
      }),
    )
    .toStrictEqual([
      { title, body: 'Basile a ajouté « Pizza »', badge: `${appUrl()}/badge-96.png`, data: { path: `/g/${token}/operations/e2e-pizza` } },
    ]);

  // A reminder takes the place of the one before it, and of no other notification.
  const bodies = () =>
    page.evaluate(async () => (await (await navigator.serviceWorker.getRegistration())?.getNotifications())?.map((shown) => shown.body).sort());
  const reminder = { kind: 'reminder', operationId: 'e2e-pizza', title: 'Pizza' };
  await deliver({ ...message, notices: [reminder] });
  await expect.poll(bodies).toStrictEqual(['Basile a ajouté « Pizza »', '« Pizza » attend que je la complète']);
  await deliver({ ...message, count: 3, notices: [reminder] });
  await expect.poll(bodies).toStrictEqual(['3 dépenses à compléter', 'Basile a ajouté « Pizza »']);
  const badge = await page.request.get(`${appUrl()}/badge-96.png`);
  expect(badge.headers()['content-type']).toBe('image/png');
});

// A touch on a notification cannot be simulated (the DevTools protocol has no click on a notification): the service worker's choice of window is
// covered by the app's unit tests, the window it learns of here.
test('the tab the app is installed from, then a window of the app, tell the service worker; a tab of the browser is not noted', async ({
  context,
}) => {
  const tab = await context.newPage();
  await tab.goto(`${appUrl()}/nouveau-groupe`);
  await tab.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const app = await context.newPage();
  await app.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      const list = real(query);
      return query === '(display-mode: standalone)' ? Object.defineProperty(list, 'matches', { value: true }) : list;
    };
  });

  // Read by the service worker itself, which alone knows the windows by client id.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const noted = () =>
    worker.evaluate(async () => {
      // The types of a worker are not those of this project, the DOM's.
      const scope = self as unknown as {
        readonly clients: { readonly matchAll: (options: { type: 'window' }) => Promise<{ id: string; url: string }[]> };
      };
      if (!(await indexedDB.databases()).some((database) => database.name === 'la-pince-app-windows')) {
        return undefined;
      }
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('la-pince-app-windows');
        request.onsuccess = () => {
          resolve(request.result);
        };
        request.onerror = () => {
          reject(request.error ?? new Error('IndexedDB refused'));
        };
      });
      const stored = await new Promise<unknown>((resolve, reject) => {
        const request = db.transaction('windows').objectStore('windows').get('app');
        request.onsuccess = () => {
          resolve(request.result);
        };
        request.onerror = () => {
          reject(request.error ?? new Error('IndexedDB refused'));
        };
      });
      db.close();
      const ids = (stored as { ids?: string[] } | undefined)?.ids ?? [];
      const windows = await scope.clients.matchAll({ type: 'window' });
      return ids.map((id) => new URL(windows.find((client) => client.id === id)?.url ?? 'about:blank').pathname);
    });
  expect(await noted()).toBeUndefined();
  // The install ends in the tab, the app's window not opened yet: noted as installed, without a window.
  await tab.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect.poll(noted).toStrictEqual([]);
  await app.goto(`${appUrl()}/`);
  await expect.poll(noted).toStrictEqual(['/']);
  await tab.reload();
  await tab.waitForFunction(() => navigator.serviceWorker.controller !== null);
  expect(await noted()).toStrictEqual(['/']);
});

test.describe('on an Android phone', () => {
  const phone = devices['Pixel 7'];
  test.use({ userAgent: phone.userAgent, viewport: phone.viewport, deviceScaleFactor: phone.deviceScaleFactor, isMobile: true, hasTouch: true });

  const step = (page: Page) => page.getByRole('heading', { level: 2, name: 'Recevoir les notifications ?' });

  /** Opens a group of the corpus at its link and chooses Agathe, who has no photo: « Salut Agathe ! » passed by « Plus tard », up to the step. */
  async function arriveAsAgathe(page: Page, token: string): Promise<void> {
    await page.goto(`${appUrl()}/g/${token}`);
    await page.getByRole('button', { name: 'Agathe', exact: true }).click();
    const profile = page.getByRole('heading', { name: 'Salut Agathe !' });
    await page.locator('form').filter({ has: profile }).getByRole('button', { name: 'Plus tard', exact: true }).click();
    await expect(step(page)).toBeVisible();
  }

  test('asks for the notifications at the end of each arrival, and « Activer » subscribes as who the phone is', async ({ page, context }) => {
    await context.grantPermissions(['notifications'], { origin: appUrl() });
    await fakePushService(page);
    const token = tokenFor('chromium', 'notifications-arrival');
    await page.goto(`${appUrl()}/g/${token}`);
    // The offer to install comes first, over « Qui es-tu ? », once per browser.
    await page.getByRole('dialog', { name: "Installer l'app ?" }).getByRole('button', { name: 'Plus tard' }).click();
    await arriveAsAgathe(page, token);
    await expect(page.getByText('Étape 3 sur 3')).toBeAttached();

    const subscribed = page.waitForResponse(`${appUrl()}/api/groups/${token}/subscription`);
    await page.getByRole('button', { name: 'Activer', exact: true }).click();
    const response = await subscribed;
    expect(response.status()).toBe(200);
    expect((response.request().postDataJSON() as { member: string }).member).toBe(memberId(token, 'Agathe'));
    await expect(page.getByText('Je suis Agathe')).toBeVisible();
    await page.getByRole('link', { name: 'Je suis Agathe' }).click();
    await expect(page.getByText('Notifications activées sur cet appareil.')).toBeVisible();

    // Another group asks again, the browser's permission already given.
    const second = tokenFor('chromium', 'notifications-second');
    await arriveAsAgathe(page, second);
    await page.getByRole('button', { name: 'Plus tard', exact: true }).click();
    await expect(page.getByText('Je suis Agathe')).toBeVisible();
  });

  test('asks for them first at the creation of a group, without points, then « Invite les autres »', async ({ page, context }) => {
    await context.grantPermissions(['notifications'], { origin: appUrl() });
    await fakePushService(page);
    // The offer to install made already: it would come once « Invite les autres » is closed.
    await page.addInitScript(() => {
      localStorage.setItem('la-pince:install-offered', new Date().toISOString());
    });
    await page.goto(`${appUrl()}/nouveau-groupe`);
    await page.getByLabel('Nom du groupe').fill('Ski à Morzine');
    await page.getByLabel('Ton prénom').fill('Agathe');
    await page.getByRole('button', { name: 'Créer le groupe' }).click();
    await expect(step(page)).toBeVisible();
    await expect(page.getByText(/^Étape/)).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Plus tard', exact: true }).click();
    const invite = page.getByRole('dialog', { name: 'Invite les autres' });
    await invite.getByRole('button', { name: 'Plus tard' }).click();
    await expect(invite).toBeHidden();
    await expect(page.getByText('Je suis Agathe')).toBeVisible();
  });
});
