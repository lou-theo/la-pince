import { describe, expect, it, vi } from 'vitest';

import { startAppUpdate } from './appUpdate.ts';

interface FakeHostOptions {
  readonly controlled?: boolean;
  readonly visibility?: DocumentVisibilityState;
  readonly update?: () => Promise<unknown>;
}

function fakeHost({ controlled = true, visibility = 'visible', update = vi.fn(() => Promise.resolve()) }: FakeHostOptions = {}) {
  const workers = new EventTarget();
  const page = new EventTarget();
  const reload = vi.fn();
  const getRegistration = vi.fn(() => Promise.resolve({ update } as unknown as ServiceWorkerRegistration));
  const worker = (state: ServiceWorkerState) => Object.assign(new EventTarget(), { state }) as unknown as ServiceWorker;
  const host = {
    serviceWorker: Object.assign(workers, { controller: controlled ? worker('activated') : null, getRegistration }),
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
        Object.assign(next, { state: reached });
        next.dispatchEvent(new Event('statechange'));
      };
    },
    show: (state: DocumentVisibilityState) => {
      host.document.visibilityState = state;
      page.dispatchEvent(new Event('visibilitychange'));
    },
    updateCalls: update,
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
});
