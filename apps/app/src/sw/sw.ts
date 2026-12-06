import { pushMessageSchema } from '@la-pince/core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

import { notificationOf, pathOf } from '../model/notification.ts';
import { EMOJI_CATALOG_CACHE, isEmojiCatalogRequest, serveEmojiCatalog } from '../storage/emojiCatalogCache.ts';
import { GROUP_EMOJI_CACHE, isGroupEmojiRequest, serveGroupEmoji } from '../storage/groupEmojiCache.ts';
import { type NotifiedGroup, openNotificationDb } from '../storage/notificationDb.ts';
import { isPhotoRequest, PHOTO_CACHE, servePhoto } from '../storage/photoCache.ts';
import { CURRENT_READER_DIRECTORY, isReaderRequest, READER_CACHE, serveReaderFile } from '../storage/readerCache.ts';

declare const self: ServiceWorkerGlobalScope & { readonly __WB_MANIFEST: Parameters<typeof precacheAndRoute>[0] };

// The shell, the members' photos, the images of the groups' emoji, the catalog of emoji and the reader of tickets, whose addresses name versions that
// never change: no other API answer is cached.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/^\/api\//] }));
registerRoute(
  ({ request }) => isPhotoRequest(request, self.location.origin),
  async ({ request }) => servePhoto(request, await caches.open(PHOTO_CACHE), (asked) => fetch(asked)),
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
  async ({ request }) => serveReaderFile(request, await caches.open(READER_CACHE), (asked) => fetch(asked), CURRENT_READER_DIRECTORY),
);

// A new service worker takes over at once; the open page then reloads to run its code, once nothing typed would be lost (`src/update/appUpdate.ts`).
self.addEventListener('install', () => {
  void self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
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
  await self.registration.showNotification(notification.title, {
    body: notification.body,
    icon: '/icon-192.png',
    // Android draws it in the status bar from its alpha alone: a white silhouette on transparency.
    badge: '/badge-96.png',
    data: { path: notification.path },
  });
}

self.addEventListener('push', (event) => {
  event.waitUntil(show(event.data));
});

async function open(path: string): Promise<void> {
  const url = new URL(path, self.location.origin).href;
  const [client] = await self.clients.matchAll({ type: 'window' });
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
