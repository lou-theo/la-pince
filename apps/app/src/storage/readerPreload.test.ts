import { describe, expect, it } from 'vitest';

import { type PreloadHost, startReaderPreload } from './readerPreload.ts';

describe('startReaderPreload', () => {
  /** A host whose service worker is ready at once, whose idle time and network return the test triggers itself. */
  function fakeHost({ online = true, saveData = false, preload = () => Promise.resolve() } = {}) {
    const idle: (() => void)[] = [];
    const back: (() => void)[] = [];
    const state = { online, preloads: 0 };
    const host: PreloadHost = {
      ready: Promise.resolve(),
      online: () => state.online,
      saveData: () => saveData,
      whenIdle: (task) => idle.push(task),
      onOnline: (task) => back.push(task),
      preload: () => {
        state.preloads += 1;
        return preload();
      },
    };
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    return {
      host,
      state,
      idle: async () => {
        await flush();
        idle.splice(0).forEach((task) => {
          task();
        });
        await flush();
      },
      networkBack: async () => {
        back.forEach((task) => {
          task();
        });
        await flush();
      },
    };
  }

  it('preloads once the service worker is ready and the page idle, not before', async () => {
    const fake = fakeHost();
    startReaderPreload(fake.host);
    await fake.networkBack();
    expect(fake.state.preloads).toBe(0);
    await fake.idle();
    expect(fake.state.preloads).toBe(1);
  });

  it('waits for the network when offline, and tries again when it comes back after a failure', async () => {
    const fake = fakeHost({ online: false, preload: () => Promise.reject(new TypeError('Failed to fetch')) });
    startReaderPreload(fake.host);
    await fake.idle();
    expect(fake.state.preloads).toBe(0);
    fake.state.online = true;
    await fake.networkBack();
    expect(fake.state.preloads).toBe(1);
    await fake.networkBack();
    expect(fake.state.preloads).toBe(2);
  });

  it('never runs two preloads at once', async () => {
    let finish: () => void = () => undefined;
    const fake = fakeHost({
      preload: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    });
    startReaderPreload(fake.host);
    await fake.idle();
    await fake.networkBack();
    expect(fake.state.preloads).toBe(1);
    finish();
    // Nothing left to run at idle: lets the finished preload settle.
    await fake.idle();
    await fake.networkBack();
    expect(fake.state.preloads).toBe(2);
  });

  it('preloads nothing when the person spares data', async () => {
    const fake = fakeHost({ saveData: true });
    startReaderPreload(fake.host);
    await fake.idle();
    await fake.networkBack();
    expect(fake.state.preloads).toBe(0);
  });
});
