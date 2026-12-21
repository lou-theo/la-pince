import { convertTricount } from '@la-pince/core';
import { type BrowserContext, devices, expect, type Page } from '@playwright/test';

import { demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, openAs, restoreUrl, test } from './app.ts';

const memberId = (token: string, name: string) => convertTricount(demoGroup(token)).members.find((member) => member.name === name)?.id;

// The push service of a headless browser cannot be reached: the subscription is the one a phone would give, and the push arrives through the
// DevTools protocol, unencrypted, as the browser hands it to the service worker once decrypted (project `chromium-notifications`). Its key is no
// point of P-256: the Worker stops at the encryption of what it sends, which it logs, and no request ever leaves for the push service.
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

const receive = (page: Page) => page.getByRole('switch', { name: 'Recevoir les notifications' });

/** From the group, opens the screen of its notifications by my page and turns them on; gives the answer to the subscription. */
async function turnOn(page: Page, token: string) {
  await page.getByRole('link', { name: 'Je suis Agathe' }).click();
  await page.getByRole('link', { name: 'Notifications' }).click();
  const subscribed = page.waitForResponse(`${appUrl()}/api/groups/${token}/subscription`);
  await receive(page).click();
  const response = await subscribed;
  await expect(receive(page)).toBeChecked();
  return response;
}

/** Delivers a push to the service worker of the page, and waits until the browser has displayed its notification. */
async function pushes(page: Page, context: BrowserContext): Promise<(data: object) => Promise<void>> {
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
  return async (data: object) => {
    const shown = displayed + 1;
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: appUrl(), registrationId, data: JSON.stringify(data) });
    await expect.poll(() => displayed).toBe(shown);
  };
}

/** The notifications the service worker of the page shows, as a phone would show them. */
const shownNotifications = (page: Page) =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return (await registration?.getNotifications())?.map((shown) => ({
      title: shown.title,
      body: shown.body,
      // Exposed by Chromium, but absent from TypeScript's DOM types.
      badge: (shown as Notification & { readonly badge: string }).badge,
      data: shown.data as unknown,
    }));
  });

// On a computer, the arrival ends at « who I am » (`openAs`): notifications are offered from my page only.
test('a phone subscribes as who it is, and a push about an expense shows a notification titled with the group', async ({ page, context }) => {
  await context.grantPermissions(['notifications'], { origin: appUrl() });
  await fakePushService(page);
  const token = tokenFor('chromium', 'notifications');
  await openAs(page, token, 'Agathe');
  const title = (await page.getByRole('heading', { level: 1 }).textContent()) ?? '';

  // The notifications live with who I am, behind the avatar of the band.
  const response = await turnOn(page, token);
  // Sent as who the phone is: Agathe's id in the group, drawn by the corpus.
  expect((response.request().postDataJSON() as { member: string }).member).toBe(memberId(token, 'Agathe'));
  const { groupId } = (await response.json()) as { groupId: string };

  const deliver = await pushes(page, context);
  const message = {
    type: 'operations',
    groupId,
    count: 1,
    notices: [{ kind: 'added', operationId: 'e2e-pizza', title: 'Pizza', author: 'someone', authorName: 'Basile' }],
  };
  await deliver(message);

  await expect
    .poll(() => shownNotifications(page))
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

test('a setting changed in one group changes what the server sends this phone for that group only', async ({ page, context }) => {
  await context.grantPermissions(['notifications'], { origin: appUrl() });
  await fakePushService(page);
  const told = tokenFor('chromium', 'notifications-settings');
  const untold = tokenFor('chromium', 'notifications-settings-other');
  const groupIds = new Map<string, string>();
  for (const token of [untold, told]) {
    await openAs(page, token, 'Agathe');
    groupIds.set(token, ((await (await turnOn(page, token)).json()) as { groupId: string }).groupId);
  }
  // In the group shown last, the expenses of the others too.
  const others = page.getByRole('group', { name: 'Les autres' });
  const saved = page.waitForResponse(`${appUrl()}/api/groups/${told}/subscription`);
  await others.getByRole('checkbox', { name: 'Ajouts' }).click();
  expect((await saved).request().postDataJSON()).toMatchObject({ preferences: { others: 'added' } });
  await expect(others.getByRole('checkbox', { name: 'Modifications' })).toBeEnabled();

  // An expense of Basile's that does not concern Agathe, in each group, the group left at its defaults first.
  for (const token of [untold, told]) {
    const idOf = (name: string) => memberId(token, name) ?? name;
    const [basile, capucine] = [idOf('Basile'), idOf('Capucine')];
    const lines = [basile, capucine].map((member) => ({ member, amount: 1_200 }));
    const entry = { version: 3, kind: 'expense', payer: basile, total: 2_400, participants: [basile, capucine], lines };
    const operation = {
      id: `e2e-settings-${token}`,
      revisionId: `e2e-settings-${token}-1`,
      title: 'Cinéma',
      date: '2026-11-24',
      author: idOf('Basile'),
      entry,
    };
    const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operations: [operation] }),
    });
    expect(await response.json()).toMatchObject({ results: [{ status: 'written' }] });
  }
  // What the queue handed this phone, one message at a time in the order queued: once the second group's message is there, the first's would be.
  const sent = async (token: string) => {
    const lines = (await (await fetch(`${restoreUrl()}/logs`)).json()) as string[];
    return lines
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as { notification?: string; group?: string; member?: string }];
        } catch {
          return [];
        }
      })
      .filter((line) => line.notification !== undefined && line.group === groupIds.get(token) && line.member === memberId(token, 'Agathe'));
  };
  await expect.poll(async () => (await sent(told)).length).toBe(1);
  expect(await sent(untold)).toStrictEqual([]);
});

// The push the Worker queues cannot leave for a push service (`fakePushService`): its log says it was handed to the queue for Agathe, and the same
// message is delivered by the DevTools protocol. A touch cannot be simulated either: the page goes to the path the notification carries, which the
// service worker opens (`notificationWindow`, unit tests).
test('a creditor asks Agathe to pay back from their page, and the notification she receives opens the transfer to pay them', async ({
  page,
  context,
  browser,
}) => {
  await context.grantPermissions(['notifications'], { origin: appUrl() });
  await fakePushService(page);
  const token = tokenFor('chromium', 'notifications-refund');
  const group = convertTricount(demoGroup(token));
  const agathe = memberId(token, 'Agathe') ?? '';
  await openAs(page, token, 'Agathe');
  const title = (await page.getByRole('heading', { level: 1 }).textContent()) ?? '';
  const { groupId } = (await (await turnOn(page, token)).json()) as { groupId: string };

  // A member Agathe owes by the server's suggested transfers, given a payment method so that the touch opens the sheet to pay them.
  const api = `${appUrl()}/api/groups/${token}`;
  const owedBy = async (member: string) =>
    ((await (await fetch(`${api}/refund-requests?member=${member}`)).json()) as { debtors: { debtor: string }[] }).debtors.map(
      ({ debtor }) => debtor,
    );
  let creditor: (typeof group.members)[number] | undefined;
  for (const member of group.members) {
    if ((await owedBy(member.id)).includes(agathe)) {
      creditor = member;
      break;
    }
  }
  if (creditor === undefined) {
    throw new Error('Agathe owes nobody in the corpus');
  }
  const methods = { paymentMethods: [{ type: 'paypal', via: 'paypalMe', name: 'e2e-demo' }] };
  const patched = await fetch(`${api}/members/${creditor.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(methods),
  });
  expect(patched.status).toBe(200);

  // The creditor, on another phone, asks Agathe from « Me doivent ».
  const other = await browser.newContext();
  const elsewhere = await other.newPage();
  await openAs(elsewhere, token, creditor.name);
  await elsewhere.getByRole('link', { name: `Je suis ${creditor.name}` }).click();
  const asked = elsewhere.waitForResponse((response) => response.url() === `${api}/refund-requests` && response.request().method() === 'POST');
  await elsewhere.getByRole('button', { name: 'Demander à Agathe de me rembourser' }).click();
  const answer = (await (await asked).json()) as { amount: number; sent: boolean };
  expect(answer.sent).toBe(true);
  const owed = elsewhere.getByRole('region', { name: 'Me doivent' });
  await expect(owed.getByText("Demandé aujourd'hui")).toBeVisible();
  await other.close();

  const queued = async () => {
    const lines = (await (await fetch(`${restoreUrl()}/logs`)).json()) as string[];
    return lines.filter((line) => {
      try {
        const logged = JSON.parse(line) as { notification?: string; group?: string; member?: string };
        return logged.notification !== undefined && logged.group === groupId && logged.member === agathe;
      } catch {
        return false;
      }
    }).length;
  };
  await expect.poll(queued).toBe(1);

  const deliver = await pushes(page, context);
  await deliver({ type: 'refund_request', groupId, creditor: creditor.id, creditorName: creditor.name, amount: answer.amount });
  const amount = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(answer.amount / 100);
  const path = `/g/${token}/moi?rembourser=${creditor.id}`;
  await expect
    .poll(() => shownNotifications(page))
    .toStrictEqual([{ title, body: `${creditor.name} demande ses ${amount}`, badge: `${appUrl()}/badge-96.png`, data: { path } }]);

  await page.goto(`${appUrl()}${path}`);
  const sheet = page.getByRole('dialog', { name: `Rembourser ${creditor.name}` });
  await expect(sheet).toContainText(amount);
  await expect(sheet.getByRole('button', { name: "C'est payé" })).toBeVisible();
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
    await expect(page.getByRole('link', { name: 'Notifications' })).toContainText('activées');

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
