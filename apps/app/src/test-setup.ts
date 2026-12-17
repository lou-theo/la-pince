import 'fake-indexeddb/auto';

import { cleanup, configure } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach } from 'vitest';

import { simulateDialogEscape } from './testing/dialog.ts';
import { resetNetwork } from './testing/network.ts';

simulateDialogEscape();

// The runner of the CI, which tests every package at once, runs these tests 10 to 20 times slower than a laptop: a screen that shows in 50 ms here
// can take longer there than the second `findBy` and `waitFor` wait by default.
configure({ asyncUtilTimeout: 3000 });

// A new, empty IndexedDB for each test: what one test keeps on the phone never leaks into the next.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

afterEach(() => {
  cleanup();
  resetNetwork();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '');
});
