import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';

import { openAppWindows } from './appWindows.ts';

describe('openAppWindows', () => {
  it('knows no window of the app, nor the app, before a window tells it', async () => {
    expect(await (await openAppWindows()).read()).toStrictEqual({ ids: [], seen: false });
  });

  it('keeps the windows of the app still open across openings, and that the app was seen once they are all closed', async () => {
    const db = await openAppWindows();
    await db.remember('a', ['a']);
    await db.remember('b', ['a', 'b', 'tab']);
    await db.remember('a', ['a', 'b']);
    expect(await (await openAppWindows()).read()).toStrictEqual({ ids: ['b', 'a'], seen: true });
    await db.remember('c', ['c', 'tab']);
    expect(await db.read()).toStrictEqual({ ids: ['c'], seen: true });
  });

  it('keeps both windows that tell it together', async () => {
    const db = await openAppWindows();
    await Promise.all([db.remember('a', ['a', 'b']), db.remember('b', ['a', 'b'])]);
    expect([...(await db.read()).ids].sort()).toStrictEqual(['a', 'b']);
  });

  it('knows the app installed before any of its windows opens, and keeps the windows noted', async () => {
    const db = await openAppWindows();
    await db.installed();
    expect(await db.read()).toStrictEqual({ ids: [], seen: true });
    await db.remember('a', ['a']);
    await db.installed();
    expect(await db.read()).toStrictEqual({ ids: ['a'], seen: true });
  });

  it('starts again from no window when what it kept no longer matches its schema', async () => {
    const raw = await openDB('la-pince-app-windows', 1, {
      upgrade(database) {
        database.createObjectStore('windows');
      },
    });
    await raw.put('windows', { ids: 3 }, 'app');
    raw.close();
    const db = await openAppWindows();
    expect(await db.read()).toStrictEqual({ ids: [], seen: false });
    await db.remember('a', ['a']);
    expect(await db.read()).toStrictEqual({ ids: ['a'], seen: true });
  });
});
