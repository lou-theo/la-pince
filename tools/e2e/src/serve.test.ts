import { describe, expect, it } from 'vitest';

import { delayFor, fileFor } from './serve.ts';

describe('delayFor', () => {
  it('waits the milliseconds a test asks for in the query, and never otherwise', () => {
    expect(delayFor('/logo.svg?e2e-delay=1500')).toBe(1500);
    expect(delayFor('/logo.svg?__WB_REVISION__=abc&e2e-delay=20')).toBe(20);
    expect(delayFor('/logo.svg')).toBe(0);
    expect(delayFor('/logo.svg?e2e-delay=soon')).toBe(0);
    expect(delayFor('/logo.svg?e2e-delay=-5')).toBe(0);
  });
});

describe('fileFor', () => {
  it('serves a file of the build, index.html for a route of the app, and nothing outside the build', () => {
    expect(fileFor('/build', '/assets/index-abc.js?v=1')).toBe('/build/assets/index-abc.js');
    expect(fileFor('/build', '/sw.js')).toBe('/build/sw.js');
    expect(fileFor('/build', '/g/some-token/soldes')).toBe('/build/index.html');
    expect(fileFor('/build', '/../../etc/passwd.txt')).toBe('/build/etc/passwd.txt');
    expect(fileFor('/build', '/%2e%2e/%2e%2e/secret.txt')).toBe('/build/secret.txt');
  });
});
