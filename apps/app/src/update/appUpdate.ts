import { useEffect } from 'react';

import { skipWaitingMessage } from '../model/skipWaiting.ts';

/** The browser's APIs that bring a new version of the app into the open page, so that tests hand it fake ones. */
export interface UpdateHost {
  readonly serviceWorker: Pick<ServiceWorkerContainer, 'controller' | 'addEventListener' | 'getRegistration' | 'ready'>;
  readonly document: Pick<Document, 'visibilityState' | 'addEventListener'>;
  readonly reload: () => void;
}

/** Holds the reload that brings a new version while what the person is typing would be lost; returns the way to let it go. */
export interface AppUpdate {
  readonly hold: () => () => void;
}

/**
 * How long a new service worker may stay installed before the page asks it again to take over: once installed, it is activated within
 * milliseconds; Chromium sometimes leaves it installed (`startAppUpdate`).
 */
export const ASK_AGAIN_MS = 1_000;

/**
 * Brings a new version of the app into the open page: the new service worker takes over as soon as it is installed (`src/sw/sw.ts`), and the page
 * then reloads to run its code, at once or as soon as no entry is held. The browser looks for a new version on its own only when the app starts:
 * the page asks again each time it comes back to the foreground, an installed app being left in the background for days.
 */
export function startAppUpdate(host: UpdateHost): AppUpdate {
  let holds = 0;
  let ready = false;
  let reloading = false;
  // The first service worker also takes over the page that installed it, which runs the same code: no reload then.
  let controlled = host.serviceWorker.controller !== null;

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
  // Chromium leaves a new service worker installed, despite `skipWaiting`, when the page sends a request at the moment the old one is let go: five
  // minutes, until the browser lets go of the old one (measured in `tools/e2e/tests/update.spec.ts`). Asked again, it takes over at once.
  const askAgain = (worker: ServiceWorker | null) => {
    if (worker === null) {
      return;
    }
    const ask = () => {
      if (worker.state === 'installed') {
        worker.postMessage(skipWaitingMessage);
        setTimeout(ask, ASK_AGAIN_MS);
      }
    };
    if (worker.state === 'installed') {
      setTimeout(ask, ASK_AGAIN_MS);
      return;
    }
    const installed = () => {
      if (worker.state === 'installed') {
        worker.removeEventListener('statechange', installed);
        setTimeout(ask, ASK_AGAIN_MS);
      }
    };
    worker.addEventListener('statechange', installed);
  };
  void host.serviceWorker.ready.then((registration) => {
    askAgain(registration.waiting);
    askAgain(registration.installing);
    registration.addEventListener('updatefound', () => {
      askAgain(registration.installing);
    });
  });
  host.document.addEventListener('visibilitychange', () => {
    if (host.document.visibilityState === 'visible') {
      // Offline, or the server unreachable: the next return tries again.
      void host.serviceWorker
        .getRegistration()
        .then((registration) => registration?.update())
        .catch(() => undefined);
    }
  });

  return {
    hold: () => {
      holds += 1;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          holds -= 1;
          reloadIfFree();
        }
      };
    },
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

/** Keeps a new version from reloading the page until the returned function is called: a request that must outlive its screen. */
export function holdUpdate(): () => void {
  return current?.hold() ?? (() => undefined);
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
