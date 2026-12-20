import { describe, expect, it } from 'vitest';

import { appVersionOf } from './appVersion.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('appVersionOf', () => {
  it('gives the same version for the same service worker, another one as soon as it changes', async () => {
    const worker = 'precacheAndRoute([{"revision":"abc","url":"index.html"}])';
    const version = await appVersionOf(bytes(worker));
    expect(version).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await appVersionOf(bytes(worker))).toBe(version);
    expect(await appVersionOf(bytes(worker.replace('abc', 'abd')))).not.toBe(version);
  });

  it('is the first 16 bytes of the SHA-256', async () => {
    // SHA-256 of nothing: e3b0c442 98fc1c14 9afbf4c8 996fb924 …
    expect(await appVersionOf(new Uint8Array())).toBe('47DEQpj8HBSa-_TImW-5JA');
  });
});
