import { type DBSchema, openDB } from 'idb';
import { z } from 'zod';

import type { AppWindows } from '../model/notification.ts';

const storedSchema = z.strictObject({ ids: z.array(z.string()) });

interface Schema extends DBSchema {
  windows: { key: string; value: unknown };
}

const key = 'app';

/**
 * The windows of the installed app, by client id, that the service worker reads when a notification is touched: a window says nothing of its
 * display mode to the service worker, which may have stopped since the window told it. One database for the whole browser, apart from the groups
 * notified (`notificationDb.ts`), whose versions an app left open from before would then refuse.
 */
export interface AppWindowsDb {
  readonly read: () => Promise<AppWindows>;
  /** Notes a window of the installed app, and forgets the noted windows no longer among those open, `open`. */
  readonly remember: (id: string, open: readonly string[]) => Promise<void>;
  /** Notes that the app was installed, before any of its windows opens. */
  readonly installed: () => Promise<void>;
}

export async function openAppWindows(): Promise<AppWindowsDb> {
  const db = await openDB<Schema>('la-pince-app-windows', 1, {
    upgrade(database) {
      database.createObjectStore('windows');
    },
    blocking() {
      db.close();
    },
  });
  const ids = (stored: unknown): string[] | undefined => {
    const parsed = storedSchema.safeParse(stored);
    return parsed.success ? parsed.data.ids : undefined;
  };
  return {
    async read() {
      const stored = ids(await db.get('windows', key));
      return { ids: stored ?? [], seen: stored !== undefined };
    },
    async remember(id, open) {
      // One transaction: two windows starting together each keep the other.
      const transaction = db.transaction('windows', 'readwrite');
      const kept = (ids(await transaction.store.get(key)) ?? []).filter((noted) => noted !== id && open.includes(noted));
      await transaction.store.put({ ids: [...kept, id] }, key);
      await transaction.done;
    },
    async installed() {
      const transaction = db.transaction('windows', 'readwrite');
      const noted = ids(await transaction.store.get(key));
      if (noted === undefined) {
        await transaction.store.put({ ids: [] }, key);
      }
      await transaction.done;
    },
  };
}
