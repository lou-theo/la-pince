import { describe, expect, it, vi } from 'vitest';

import { appMessageOf } from '../model/notification.ts';
import { startAppWindow } from './appWindow.ts';

const host = (standalone: boolean) => {
  const postMessage = vi.fn();
  const serviceWorker = { ready: Promise.resolve({ active: { postMessage } } as unknown as ServiceWorkerRegistration) };
  const target = new EventTarget();
  return { host: { serviceWorker, window: target as unknown as Window, standalone }, postMessage, target };
};

const told = (postMessage: ReturnType<typeof vi.fn>) => postMessage.mock.calls.map(([message]) => appMessageOf(message));

describe('startAppWindow', () => {
  it('tells the active service worker that the page is a window of the installed app', async () => {
    const { host: app, postMessage } = host(true);
    startAppWindow(app);
    await vi.waitFor(() => {
      expect(told(postMessage)).toStrictEqual(['window']);
    });
  });

  it('tells nothing from a tab of the browser, until the app is installed from it', async () => {
    const { host: tab, postMessage, target } = host(false);
    startAppWindow(tab);
    await tab.serviceWorker.ready;
    await Promise.resolve();
    expect(postMessage).not.toHaveBeenCalled();
    target.dispatchEvent(new Event('appinstalled'));
    await vi.waitFor(() => {
      expect(told(postMessage)).toStrictEqual(['installed']);
    });
  });
});
