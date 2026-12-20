import 'fake-indexeddb/auto';

import { cleanup, configure } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, vi } from 'vitest';

import { simulateDialogEscape } from './testing/dialog.ts';
import { resetNetwork } from './testing/network.ts';

simulateDialogEscape();

// The runner of the CI, which tests every package at once, runs these tests 10 to 20 times slower than a laptop: a screen that shows in 50 ms here
// can take longer there than the second `findBy` and `waitFor` wait by default.
configure({ asyncUtilTimeout: 3000 });

// A new, empty IndexedDB for each test: what one test keeps on the phone never leaks into the next. The phone's day set to 20 December 2026, time
// running on from there, so that the list and the statistics, which start from the last 12 months, keep the operations of the tests in them; a
// test that needs another day sets its own.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 11, 20, 12));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  resetNetwork();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '');
});
