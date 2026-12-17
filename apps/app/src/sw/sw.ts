import { pushMessageSchema } from '@la-pince/core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

import { appMessageOf, type AppWindows, notificationOf, notificationWindow, opensInstalledApp, pathOf } from '../model/notification.ts';
import { isSkipWaitingMessage } from '../model/skipWaiting.ts';
import { openAppWindows } from '../storage/appWindows.ts';
import { CAPTURE_CACHE, isCaptureRequest, serveCapture } from '../storage/captureCache.ts';
import { EMOJI_CATALOG_CACHE, isEmojiCatalogRequest, serveEmojiCatalog } from '../storage/emojiCatalogCache.ts';
import { GROUP_EMOJI_CACHE, isGroupEmojiRequest, serveGroupEmoji } from '../storage/groupEmojiCache.ts';
import { type NotifiedGroup, openNotificationDb } from '../storage/notificationDb.ts';
import { isPhotoRequest, PHOTO_CACHE, servePhoto } from '../storage/photoCache.ts';
import { CURRENT_READER_VERSION, isReaderRequest, READER_CACHE, serveReaderFile } from '../storage/readerCache.ts';

declare const self: ServiceWorkerGlobalScope & { readonly __WB_MANIFEST: Parameters<typeof precacheAndRoute>[0] };

// The shell, the members' photos, the captures of receipts, the images of the groups' emoji, the catalog of emoji and the reader of tickets, whose
// addresses name versions that never change: no other API answer is cached.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/^\/api\//] }));
registerRoute(
  ({ request }) => isPhotoRequest(request, self.location.origin),
  async ({ request }) => servePhoto(request, await caches.open(PHOTO_CACHE), (asked) => fetch(asked)),
);
registerRoute(
  ({ request }) => isCaptureRequest(request, self.location.origin),
  async ({ request }) => serveCapture(request, await caches.open(CAPTURE_CACHE), (asked) => fetch(asked)),
);
registerRoute(
  ({ request }) => isGroupEmojiRequest(request, self.location.origin),
  async ({ request }) => serveGroupEmoji(request, await caches.open(GROUP_EMOJI_CACHE), (asked) => fetch(asked)),
);
registerRoute(
  ({ request }) => isEmojiCatalogRequest(request, self.location.origin),
  async ({ request }) => serveEmojiCatalog(request, await caches.open(EMOJI_CATALOG_CACHE), (asked) => fetch(asked)),
);
// Asked by the page and by the reader's worker, which the service worker of the page serves too.
registerRoute(
  ({ request }) => isReaderRequest(request, self.location.origin),
  async ({ request }) => serveReaderFile(request, await caches.open(READER_CACHE), (asked) => fetch(asked), CURRENT_READER_VERSION),
);

// A new service worker takes over at once; the open page then reloads to run its code, once nothing typed would be lost (`src/update/appUpdate.ts`).
self.addEventListener('install', () => {
  void self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
// Asked again by the page when Chromium left it installed (`src/update/appUpdate.ts`).
self.addEventListener('message', (event) => {
  if (isSkipWaitingMessage(event.data)) {
    event.waitUntil(self.skipWaiting());
  }
});

async function show(data: PushMessageData | null): Promise<void> {
  let raw: unknown;
  try {
    raw = data?.json();
  } catch {
    raw = undefined;
  }
  const parsed = pushMessageSchema.safeParse(raw);
  const message = parsed.success ? parsed.data : undefined;
  let group: NotifiedGroup | undefined;
  try {
    group = message === undefined ? undefined : await (await openNotificationDb()).get(message.groupId);
  } catch {
    // Storage unavailable: the notification still shows, untitled. Safari drops a subscription whose pushes show nothing.
    group = undefined;
  }
  const notification = notificationOf(message, group);
  const { tag } = notification;
  if (tag !== undefined) {
    // Closed rather than left to the tag alone: iOS shows both all the same (WebKit bug 258922), and a notification replaced in place makes no sound.
    const shown = await self.registration.getNotifications({ tag }).catch(() => []);
    shown.forEach((previous) => {
      previous.close();
    });
  }
  await self.registration.showNotification(notification.title, {
    body: notification.body,
    icon: '/icon-192.png',
    // Android draws it in the status bar from its alpha alone: a white silhouette on transparency.
    badge: '/badge-96.png',
    data: { path: notification.path },
    ...(tag === undefined ? {} : { tag }),
  });
}

self.addEventListener('push', (event) => {
  event.waitUntil(show(event.data));
});

async function rememberAppWindow(id: string): Promise<void> {
  const windows = (await self.clients.matchAll({ type: 'window' })).map((client) => client.id);
  const db = await openAppWindows();
  await db.remember(id, windows);
}

self.addEventListener('message', (event) => {
  const told = appMessageOf(event.data);
  // Best effort: what is not noted leaves the notification to the window focused last.
  if (told === 'window' && event.source instanceof WindowClient) {
    event.waitUntil(rememberAppWindow(event.source.id).catch(() => undefined));
  } else if (told === 'installed') {
    event.waitUntil(
      openAppWindows()
        .then((db) => db.installed())
        .catch(() => undefined),
    );
  }
});

const opensInApp = opensInstalledApp(self.navigator.userAgent);

async function appWindows(): Promise<AppWindows> {
  try {
    return await (await openAppWindows()).read();
  } catch {
    return { ids: [], seen: false };
  }
}

async function open(path: string): Promise<void> {
  const url = new URL(path, self.location.origin).href;
  // Read together: the touch allows focusing a window only for a short while.
  const [windows, known] = await Promise.all([self.clients.matchAll({ type: 'window' }), appWindows()]);
  const target = notificationWindow(
    windows.map((client) => client.id),
    known,
    opensInApp,
  );
  const client = target === 'open' ? undefined : windows.find((candidate) => candidate.id === target.navigate);
  if (client !== undefined) {
    // Focused first, while the touch still allows it; then the open app goes to the page of the notification, or a new window opens where the
    // browser refuses to navigate it.
    const focused = await client.focus().catch(() => client);
    const moved = await Promise.resolve()
      .then(() => focused.navigate(url))
      .catch(() => null);
    if (moved !== null) {
      return;
    }
  }
  await self.clients.openWindow(url);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(open(pathOf(event.notification.data)));
});
