import { APP_VERSION_HEADER } from '@la-pince/core';
import { useEffect, useSyncExternalStore } from 'react';

import { skipWaitingMessage } from '../model/skipWaiting.ts';
import type { Fetch } from '../sync/client.ts';

/** The browser's APIs that bring a new version of the app into the open page, so that tests hand it fake ones. */
export interface UpdateHost {
  readonly serviceWorker: Pick<ServiceWorkerContainer, 'controller' | 'addEventListener' | 'getRegistration' | 'ready'>;
  readonly document: Pick<Document, 'visibilityState' | 'addEventListener'>;
  readonly reload: () => void;
}

/**
 * Holds the reload that brings a new version while what the person is typing would be lost, `hold` returning the way to let it go; tells whether the
 * screen saying that a new version installs is due, and when that changes.
 */
export interface AppUpdate {
  readonly hold: () => () => void;
  readonly installing: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  /** Hears the version of the app an answer of the API names (`APP_VERSION_HEADER`), `null` when it names none. */
  readonly served: (version: string | null) => void;
}

/**
 * How many times a page looks for each version answers of the API name: four syncs of a page left open, a minute and a half apart from the first,
 * about how long a deployment may take to reach every request (seen right after deployments, not measured).
 */
export const MAX_LOOKS = 4;

/** How long a new service worker may stay installed before the page asks it again to take over: it is activated within milliseconds otherwise. */
export const ASK_AGAIN_MS = 1_000;

/**
 * Brings a new version of the app into the open page: the new service worker takes over as soon as it is installed (`src/sw/sw.ts`), and the page
 * then reloads to run its code, at once or as soon as no entry is held. The browser looks for a new version on its own only when the app starts:
 * the page asks again each time it comes back to the foreground, an installed app being left in the background for days, and as soon as an answer
 * of the API names a version other than the first one it read, a page left open on screen possibly never coming back to the foreground.
 */
export function startAppUpdate(host: UpdateHost): AppUpdate {
  let holds = 0;
  let ready = false;
  let reloading = false;
  // The first service worker also takes over the page that installed it, which runs the same code: no reload then.
  let controlled = host.serviceWorker.controller !== null;

  // The new service worker on its way while the page runs an older one: the screen shows from its discovery to the reload, except while something
  // typed holds the reload, and goes away if it fails to install, the page staying on the version it runs.
  let coming: ServiceWorker | null = null;
  let shown = false;
  const listeners = new Set<() => void>();
  const publish = () => {
    const due = coming !== null && holds === 0;
    if (due !== shown) {
      shown = due;
      listeners.forEach((listener) => {
        listener();
      });
    }
  };
  const follow = (worker: ServiceWorker | null) => {
    // Without a controller, the page installs the first service worker: it runs the latest code already.
    if (worker === null || worker === coming || host.serviceWorker.controller === null) {
      return;
    }
    coming = worker;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'redundant' && coming === worker) {
        coming = null;
        publish();
      }
    });
    publish();
  };

  const reloadIfFree = () => {
    if (ready && holds === 0 && !reloading) {
      reloading = true;
      host.reload();
    }
  };

  const activated = () => {
    ready = true;
    reloadIfFree();
  };

  host.serviceWorker.addEventListener('controllerchange', () => {
    if (!controlled) {
      controlled = true;
      return;
    }
    const worker = host.serviceWorker.controller;
    // The page's requests wait for the new worker to be activated, a second on Chromium: reloading before would show a blank page all along,
    // where the open page stays usable meanwhile.
    if (worker === null || worker.state === 'activated') {
      activated();
      return;
    }
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') {
        activated();
      }
    });
  });
  // Chromium leaves a new service worker installed, despite `skipWaiting`, when a request of the page reaches the old one as it is let go (more
  // than 48 s seen, five minutes during a preload). Asked again, it takes over at once.
  const followed = new WeakSet<ServiceWorker>();
  const askAgain = (worker: ServiceWorker | null) => {
    if (worker === null || followed.has(worker)) {
      return;
    }
    followed.add(worker);
    const ask = () => {
      if (worker.state === 'installed') {
        worker.postMessage(skipWaitingMessage);
        setTimeout(ask, ASK_AGAIN_MS);
      }
    };
    // A worker reaches `installed` once: one chain of asks at most.
    const arm = () => {
      if (worker.state === 'installed') {
        setTimeout(ask, ASK_AGAIN_MS);
      }
    };
    arm();
    worker.addEventListener('statechange', arm);
  };
  void host.serviceWorker.ready.then((registration) => {
    follow(registration.waiting);
    follow(registration.installing);
    askAgain(registration.waiting);
    askAgain(registration.installing);
    registration.addEventListener('updatefound', () => {
      follow(registration.installing);
      askAgain(registration.installing);
    });
  });
  // Gives the registration once the browser has looked: a new service worker it found is installing by then.
  const lookForUpdate = () =>
    host.serviceWorker.getRegistration().then(async (registration) => {
      await registration?.update();
      return registration;
    });
  host.document.addEventListener('visibilitychange', () => {
    if (host.document.visibilityState === 'visible') {
      // Offline, or the server unreachable: the next return tries again.
      void lookForUpdate().catch(() => undefined);
    }
  });

  // Looked for once per version named, rather than at each answer while it differs: a sync every 30 s would otherwise fetch the service worker
  // again each time while an entry holds the reload of the version already found. A look that fails, or finds nothing new while no new version is
  // on its way (an instance still serving its former service worker right after a deployment), is tried again at the next answer, up to
  // `MAX_LOOKS` times: a first answer read from a Worker not yet deployed, the page running the new version, would otherwise never stop them.
  let startVersion: string | undefined;
  let lookedFor: string | undefined;
  const looks = new Map<string, number>();
  const served = (version: string | null) => {
    if (version === null) {
      return;
    }
    if (startVersion === undefined) {
      startVersion = version;
      return;
    }
    if (version === startVersion || version === lookedFor) {
      return;
    }
    const done = looks.get(version) ?? 0;
    if (done === MAX_LOOKS) {
      return;
    }
    looks.set(version, done + 1);
    lookedFor = version;
    const lookAgain = () => {
      if (lookedFor === version) {
        lookedFor = undefined;
      }
    };
    void lookForUpdate().then((registration) => {
      const found = (registration?.installing ?? registration?.waiting ?? null) !== null;
      if (!found && coming === null && !ready) {
        lookAgain();
      }
    }, lookAgain);
  };

  return {
    hold: () => {
      holds += 1;
      publish();
      let released = false;
      return () => {
        if (!released) {
          released = true;
          holds -= 1;
          reloadIfFree();
          publish();
        }
      };
    },
    installing: () => shown,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    served,
  };
}

let current: AppUpdate | undefined;

/** Starts following new versions for the whole page, from `main.tsx`; without it (tests, a browser without service workers) holds do nothing. */
export function followAppUpdates(): void {
  if (current === undefined && 'serviceWorker' in navigator) {
    current = startAppUpdate({
      serviceWorker: navigator.serviceWorker,
      document,
      reload: () => {
        location.reload();
      },
    });
  }
}

/** The fetch of the API client, telling the page which version of the app each answer names; without `followAppUpdates`, a plain fetch. */
export function watchAppVersion(fetchFn: Fetch): Fetch {
  return async (url, init) => {
    const response = await fetchFn(url, init);
    current?.served(response.headers.get(APP_VERSION_HEADER));
    return response;
  };
}

/** Keeps a new version from reloading the page until the returned function is called: a request that must outlive its screen. */
export function holdUpdate(): () => void {
  return current?.hold() ?? (() => undefined);
}

const subscribeToNothing = (): (() => void) => () => undefined;

/** Whether the screen saying that a new version installs is due (`UpdateScreen.tsx`); never without `followAppUpdates`. */
export function useUpdateInstalling(): boolean {
  return useSyncExternalStore(current?.subscribe ?? subscribeToNothing, () => current?.installing() ?? false);
}

/** Keeps a new version from reloading the page while `active`: something typed and not yet saved, or a save on its way. */
export function useHoldUpdate(active: boolean): void {
  useEffect(() => {
    if (active) {
      return current?.hold();
    }
    return undefined;
  }, [active]);
}
