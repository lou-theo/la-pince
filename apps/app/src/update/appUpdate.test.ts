import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { skipWaitingMessage } from '../model/skipWaiting.ts';
import { ASK_AGAIN_MS, followAppUpdates, MAX_LOOKS, startAppUpdate, watchAppVersion } from './appUpdate.ts';

interface FakeHostOptions {
  readonly controlled?: boolean;
  readonly visibility?: DocumentVisibilityState;
  readonly update?: () => Promise<unknown>;
  /** The new service worker the registration holds when the page starts. */
  readonly waiting?: ServiceWorker;
  /** The new service worker the registration is installing when the page starts. */
  readonly installing?: ServiceWorker;
}

/** A service worker in `state`, whose messages are noted. */
function worker(state: ServiceWorkerState) {
  const posted = vi.fn();
  return Object.assign(new EventTarget(), {
    state,
    posted,
    postMessage: (message: unknown) => {
      posted(message);
    },
  }) as unknown as ServiceWorker & { readonly posted: typeof posted };
}

/** Moves a service worker to `state`, as the browser does. */
function reach(target: ServiceWorker, state: ServiceWorkerState): void {
  Object.assign(target, { state });
  target.dispatchEvent(new Event('statechange'));
}

function fakeHost({ controlled = true, visibility = 'visible', update = vi.fn(() => Promise.resolve()), waiting, installing }: FakeHostOptions = {}) {
  const workers = new EventTarget();
  const page = new EventTarget();
  const reload = vi.fn();
  const registration = Object.assign(new EventTarget(), { update, waiting: waiting ?? null, installing: installing ?? null });
  const getRegistration = vi.fn(() => Promise.resolve(registration as unknown as ServiceWorkerRegistration));
  const host = {
    serviceWorker: Object.assign(workers, {
      controller: controlled ? worker('activated') : null,
      getRegistration,
      ready: Promise.resolve(registration as unknown as ServiceWorkerRegistration),
    }),
    document: Object.assign(page, { visibilityState: visibility }),
    reload,
  };
  return {
    update: startAppUpdate(host),
    reload,
    getRegistration,
    /** A new service worker takes over the page, in `state`; returns the way to finish its activation. */
    newVersion: (state: ServiceWorkerState = 'activated') => {
      const next = worker(state);
      host.serviceWorker.controller = next;
      workers.dispatchEvent(new Event('controllerchange'));
      return (reached: ServiceWorkerState = 'activated') => {
        reach(next, reached);
      };
    },
    show: (state: DocumentVisibilityState) => {
      host.document.visibilityState = state;
      page.dispatchEvent(new Event('visibilitychange'));
    },
    updateCalls: update,
    registration,
    /** The browser finds a new service worker, which starts installing. */
    found: (next = worker('installing')) => {
      registration.installing = next;
      registration.dispatchEvent(new Event('updatefound'));
      return next;
    },
  };
}

describe('startAppUpdate', () => {
  it('reloads the page once a new version takes over', () => {
    const { newVersion, reload } = fakeHost();
    newVersion();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('reloads once the new service worker is activated, the page staying as it is meanwhile', () => {
    const { newVersion, reload } = fakeHost();
    const activate = newVersion('activating');
    expect(reload).not.toHaveBeenCalled();
    activate('activating');
    expect(reload).not.toHaveBeenCalled();
    activate();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does not reload when the first service worker takes over the page that installed it, but does at the next version', () => {
    const { newVersion, reload } = fakeHost({ controlled: false });
    newVersion();
    expect(reload).not.toHaveBeenCalled();
    newVersion();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('waits for every hold to be let go, then reloads once', () => {
    const { update, newVersion, reload } = fakeHost();
    const releaseForm = update.hold();
    const releaseSheet = update.hold();
    newVersion();
    releaseForm();
    // Let go twice: counted once.
    releaseForm();
    expect(reload).not.toHaveBeenCalled();
    releaseSheet();
    expect(reload).toHaveBeenCalledOnce();
    newVersion();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does not reload when a hold is let go without a new version', () => {
    const { update, reload } = fakeHost();
    update.hold()();
    expect(reload).not.toHaveBeenCalled();
  });

  it('looks for a new version each time the page comes back to the foreground, and never fails on an unreachable server', async () => {
    const update = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(undefined);
    const { show, updateCalls, getRegistration } = fakeHost({ update });
    show('hidden');
    expect(getRegistration).not.toHaveBeenCalled();
    show('visible');
    show('visible');
    await vi.waitFor(() => {
      expect(updateCalls).toHaveBeenCalledTimes(2);
    });
  });

  describe('the version of the app the API names', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('keeps the first one, and looks for a new version once for each other one that brings one', async () => {
      const { update, updateCalls, found } = fakeHost();
      update.served('v1');
      update.served('v1');
      update.served('v2');
      found();
      await settle();
      update.served('v2');
      update.served('v1');
      update.served('v3');
      await vi.waitFor(() => {
        expect(updateCalls).toHaveBeenCalledTimes(2);
      });
    });

    it('looks again at the next answer when the browser found nothing new, the instance still serving its former service worker', async () => {
      const { update, updateCalls, found } = fakeHost();
      update.served('v1');
      update.served('v2');
      await settle();
      expect(updateCalls).toHaveBeenCalledOnce();
      update.served('v2');
      found();
      await settle();
      update.served('v2');
      await settle();
      expect(updateCalls).toHaveBeenCalledTimes(2);
    });

    it('does nothing for answers that name none, before or after the first one', async () => {
      const { update, getRegistration } = fakeHost();
      update.served(null);
      update.served('v1');
      update.served(null);
      await settle();
      expect(getRegistration).not.toHaveBeenCalled();
    });

    it('looks again at the next answer when the server could not be reached', async () => {
      const update = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(undefined);
      const { update: appUpdate, updateCalls, found } = fakeHost({ update });
      appUpdate.served('v1');
      appUpdate.served('v2');
      await vi.waitFor(() => {
        expect(updateCalls).toHaveBeenCalledOnce();
      });
      await settle();
      appUpdate.served('v2');
      found();
      await settle();
      appUpdate.served('v2');
      await settle();
      expect(updateCalls).toHaveBeenCalledTimes(2);
    });

    it('stops looking for a version that never brings a new service worker, and looks for the next one', async () => {
      const { update, updateCalls } = fakeHost();
      update.served('v1');
      for (let i = 0; i < MAX_LOOKS + 2; i += 1) {
        update.served('v2');
        await settle();
      }
      expect(updateCalls).toHaveBeenCalledTimes(MAX_LOOKS);
      update.served('v3');
      await settle();
      update.served('v2');
      await settle();
      expect(updateCalls).toHaveBeenCalledTimes(MAX_LOOKS + 1);
    });

    it('does not look again while the new service worker found earlier is on its way, out of the registration', async () => {
      const { update, updateCalls, found, registration } = fakeHost();
      await settle();
      update.served('v1');
      found();
      registration.installing = null;
      update.served('v2');
      await settle();
      update.served('v2');
      await settle();
      expect(updateCalls).toHaveBeenCalledOnce();
    });

    it('does not look again while the version found waits for an entry to be done', async () => {
      const { update, updateCalls, newVersion, reload } = fakeHost();
      update.served('v1');
      update.hold();
      newVersion();
      update.served('v2');
      await settle();
      update.served('v2');
      await settle();
      expect(updateCalls).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
    });
  });

  describe('a new service worker left installed', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('is asked again to take over, each second while it stays installed', async () => {
      const { found } = fakeHost();
      await vi.advanceTimersByTimeAsync(0);
      const next = found();
      reach(next, 'installed');
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS - 1);
      expect(next.posted).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(next.posted).toHaveBeenCalledExactlyOnceWith(skipWaitingMessage);
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      expect(next.posted).toHaveBeenCalledTimes(2);
      reach(next, 'activating');
      await vi.advanceTimersByTimeAsync(10 * ASK_AGAIN_MS);
      expect(next.posted).toHaveBeenCalledTimes(2);
    });

    it('is not asked when it is activated at once', async () => {
      const { found } = fakeHost();
      await vi.advanceTimersByTimeAsync(0);
      const next = found();
      reach(next, 'installed');
      reach(next, 'activating');
      await vi.advanceTimersByTimeAsync(10 * ASK_AGAIN_MS);
      expect(next.posted).not.toHaveBeenCalled();
    });

    it('is asked when the page starts after it was installed', async () => {
      const waiting = worker('installed');
      fakeHost({ waiting });
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      expect(waiting.posted).toHaveBeenCalledExactlyOnceWith(skipWaitingMessage);
    });

    it('is asked when the page starts while it installs', async () => {
      const installing = worker('installing');
      fakeHost({ installing });
      await vi.advanceTimersByTimeAsync(0);
      reach(installing, 'installed');
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      expect(installing.posted).toHaveBeenCalledExactlyOnceWith(skipWaitingMessage);
    });

    it('is asked once a second, even when the browser tells of it after the page found it installing', async () => {
      const installing = worker('installing');
      const { found } = fakeHost({ installing });
      await vi.advanceTimersByTimeAsync(0);
      found(installing);
      reach(installing, 'installed');
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      expect(installing.posted).toHaveBeenCalledExactlyOnceWith(skipWaitingMessage);
    });

    it('is no longer asked once it is replaced', async () => {
      const waiting = worker('installed');
      fakeHost({ waiting });
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      reach(waiting, 'redundant');
      await vi.advanceTimersByTimeAsync(10 * ASK_AGAIN_MS);
      expect(waiting.posted).toHaveBeenCalledOnce();
    });
  });

  describe('the screen saying that a new version installs', () => {
    /** Lets the page read the registration, as it does once its service worker is ready. */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('shows from the moment a new version is found until the page reloads, and says when it changes', async () => {
      const { update, found, newVersion, reload } = fakeHost();
      const told = vi.fn();
      update.subscribe(told);
      await settle();
      expect(update.installing()).toBe(false);
      const next = found();
      expect(update.installing()).toBe(true);
      expect(told).toHaveBeenCalledOnce();
      reach(next, 'installed');
      newVersion();
      expect(reload).toHaveBeenCalledOnce();
      expect(update.installing()).toBe(true);
      expect(told).toHaveBeenCalledOnce();
    });

    it('does not show while the page installs the first service worker', async () => {
      const { update, found } = fakeHost({ controlled: false });
      await settle();
      found();
      expect(update.installing()).toBe(false);
    });

    it('shows when the page starts while the new version installs, or once it is installed', async () => {
      const starting = fakeHost({ installing: worker('installing') });
      const installed = fakeHost({ waiting: worker('installed') });
      await settle();
      expect(starting.update.installing()).toBe(true);
      expect(installed.update.installing()).toBe(true);
    });

    it('waits while something typed holds the reload, and shows once it is let go if the new version still installs', async () => {
      const { update, found } = fakeHost();
      const release = update.hold();
      await settle();
      found();
      expect(update.installing()).toBe(false);
      release();
      expect(update.installing()).toBe(true);
      update.hold();
      expect(update.installing()).toBe(false);
    });

    it('goes away when the new version fails to install, and shows again for the next one', async () => {
      const { update, found } = fakeHost();
      await settle();
      const failed = found();
      reach(failed, 'redundant');
      expect(update.installing()).toBe(false);
      found();
      expect(update.installing()).toBe(true);
    });

    it('stays while the next version installs, once the version it replaces is let go', async () => {
      const waiting = worker('installed');
      const { update, found } = fakeHost({ waiting });
      await settle();
      found();
      reach(waiting, 'redundant');
      expect(update.installing()).toBe(true);
    });

    it('stops telling a listener that unsubscribed', async () => {
      const { update, found } = fakeHost();
      const told = vi.fn();
      update.subscribe(told)();
      await settle();
      found();
      expect(told).not.toHaveBeenCalled();
    });
  });
});

describe('watchAppVersion', () => {
  it('hands the answer over as it came, without a page that follows new versions', async () => {
    const answer = new Response('{}', { headers: { 'App-Version': 'v1' } });
    const fetchFn = vi.fn(() => Promise.resolve(answer));
    expect(await watchAppVersion(fetchFn)('/api/groups/t', { method: 'GET' })).toBe(answer);
    expect(fetchFn).toHaveBeenCalledExactlyOnceWith('/api/groups/t', { method: 'GET' });
  });

  it('tells the page that follows new versions the version each answer names', async () => {
    const update = vi.fn(() => Promise.resolve());
    const registration = Object.assign(new EventTarget(), { update, waiting: null, installing: null });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        controller: null,
        getRegistration: () => Promise.resolve(registration),
        ready: Promise.resolve(registration),
      }),
    });
    followAppUpdates();
    const answering = (version: string) => () => Promise.resolve(new Response('{}', { headers: { 'App-Version': version } }));
    await watchAppVersion(answering('v1'))('/api/groups/t');
    await watchAppVersion(answering('v1'))('/api/groups/t');
    expect(update).not.toHaveBeenCalled();
    await watchAppVersion(answering('v2'))('/api/groups/t');
    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
  });
});
