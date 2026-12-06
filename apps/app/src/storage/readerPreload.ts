import { relaxedSimd, simd } from 'wasm-feature-detect';

import type { WasmSupport } from '../model/readerFiles.ts';
import { preloadReader } from './readerCache.ts';

/** What this browser's WebAssembly supports, which chooses the core of the reader. */
export async function wasmSupport(): Promise<WasmSupport> {
  const [relaxed, plain] = await Promise.all([relaxedSimd(), simd()]);
  return { relaxedSimd: relaxed, simd: plain };
}

/** The browser's APIs that start the preloading, so that tests hand fake ones. */
export interface PreloadHost {
  /** Resolves once a service worker is active, which keeps the files and serves them to the reader's worker. */
  readonly ready: Promise<unknown>;
  readonly online: () => boolean;
  /** Whether the person asked the browser to spare data (`navigator.connection.saveData`, Chromium only). */
  readonly saveData: () => boolean;
  /** Runs `task` once the page is idle. */
  readonly whenIdle: (task: () => void) => void;
  readonly onOnline: (task: () => void) => void;
  readonly preload: () => Promise<void>;
}

/**
 * Preloads the reader after the first load, in the background (docs/decisions/import-de-ticket.md, point 3): once the service worker is ready and
 * the page idle, so as not to slow the opening of a group; again when the network comes back, after a failure. Never while offline nor when the
 * person spares data: the reader then loads at the first expense with a ticket.
 */
export function startReaderPreload(host: PreloadHost): void {
  let running = false;
  let started = false;
  const attempt = () => {
    if (!started || running || !host.online() || host.saveData()) {
      return;
    }
    running = true;
    void host
      .preload()
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  };
  host.onOnline(attempt);
  void host.ready.then(() => {
    host.whenIdle(() => {
      started = true;
      attempt();
    });
  });
}

/** Starts the preloading for the whole page, from `main.tsx`; nothing without a service worker, which alone keeps the files for offline. */
export function followReaderPreload(): void {
  if (!('serviceWorker' in navigator)) {
    return;
  }
  const connection = (navigator as Navigator & { readonly connection?: { readonly saveData?: boolean } }).connection;
  startReaderPreload({
    ready: navigator.serviceWorker.ready,
    online: () => navigator.onLine,
    saveData: () => connection?.saveData === true,
    // Missing from some browsers, Safari among them.
    whenIdle: (task) => {
      if ('requestIdleCallback' in window) {
        requestIdleCallback(task);
      } else {
        setTimeout(task, 1_000);
      }
    },
    onOnline: (task) => {
      window.addEventListener('online', task);
    },
    preload: async () => {
      await preloadReader(await wasmSupport(), (request) => fetch(request));
    },
  });
}
