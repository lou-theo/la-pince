import { appInstalledMessage, appWindowMessage } from '../model/notification.ts';
import { isStandalone } from './platform.ts';

/** The browser's APIs that tell the service worker about the installed app, so that tests hand it fake ones. */
export interface AppWindowHost {
  readonly serviceWorker: Pick<ServiceWorkerContainer, 'ready'>;
  readonly window: Pick<Window, 'addEventListener'>;
  readonly standalone: boolean;
}

/**
 * Tells the service worker, once it is active, that this page is a window of the installed app, and that the app was installed from this tab, for a
 * touched notification to open in the app rather than in a tab of the browser left open on the site (`src/sw/sw.ts`).
 */
export function startAppWindow(host: AppWindowHost): void {
  const tell = (message: object) => {
    // Best effort: a service worker not told opens the notification in the window focused last.
    void host.serviceWorker.ready.then((registration) => registration.active?.postMessage(message)).catch(() => undefined);
  };
  if (host.standalone) {
    tell(appWindowMessage);
  }
  // Installed from this tab, the app may never be opened before a notification comes.
  host.window.addEventListener('appinstalled', () => {
    tell(appInstalledMessage);
  });
}

/** Tells the service worker about the installed app for the whole page, from `main.tsx`; nothing without service workers. */
export function followAppWindow(): void {
  if ('serviceWorker' in navigator) {
    startAppWindow({ serviceWorker: navigator.serviceWorker, window, standalone: isStandalone() });
  }
}
