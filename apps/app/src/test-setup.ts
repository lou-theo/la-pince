import 'fake-indexeddb/auto';

import { cleanup } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach } from 'vitest';

import { simulateDialogEscape } from './testing/dialog.ts';
import { resetNetwork } from './testing/network.ts';

simulateDialogEscape();

// A new, empty IndexedDB for each test: what one test keeps on the phone never leaks into the next.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

afterEach(() => {
  cleanup();
  resetNetwork();
  localStorage.clear();
  sessionStorage.clear();
});
