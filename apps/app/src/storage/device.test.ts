import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  captureMissingSince,
  forgetCaptureMissing,
  forgetLegacyLastGroup,
  hideInAppBanner,
  readLegacyLastGroup,
  readTheme,
  rememberInstallOffered,
  saveTheme,
  themeKey,
  wasInAppBannerHidden,
  wasInstallOffered,
} from './device.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('device storage', () => {
  it('reads, then forgets, the last group an older app kept', () => {
    expect(readLegacyLastGroup()).toBeUndefined();
    localStorage.setItem('la-pince:last-group', 'token-a');
    expect(readLegacyLastGroup()).toBe('token-a');
    forgetLegacyLastGroup();
    expect(readLegacyLastGroup()).toBeUndefined();
  });

  it("remembers the theme under the key that index.html reads before the first paint, an unknown value being the phone's", () => {
    expect(readTheme()).toBe('system');
    saveTheme('dark');
    expect(readTheme()).toBe('dark');
    expect(readFileSync('index.html', 'utf8')).toContain(`localStorage.getItem('${themeKey}')`);
    localStorage.setItem(themeKey, 'pink');
    expect(readTheme()).toBe('system');
  });

  it('remembers that the install was offered, across visits', () => {
    expect(wasInstallOffered()).toBe(false);
    rememberInstallOffered();
    expect(localStorage.getItem('la-pince:install-offered')).not.toBeNull();
    expect(wasInstallOffered()).toBe(true);
  });

  it("remembers the banner hidden for the page's session only", () => {
    expect(wasInAppBannerHidden()).toBe(false);
    hideInAppBanner();
    expect(wasInAppBannerHidden()).toBe(true);
    expect(localStorage.length).toBe(0);
    sessionStorage.clear();
    expect(wasInAppBannerHidden()).toBe(false);
  });

  it('remembers when a capture was first found missing, across visits, until it is found', () => {
    expect(captureMissingSince('op-1/a', 1_000)).toBe(1_000);
    expect(captureMissingSince('op-1/a', 5_000)).toBe(1_000);
    expect(captureMissingSince('op-1/b', 6_000)).toBe(6_000);
    expect(JSON.parse(localStorage.getItem('la-pince:captures-missing') ?? '')).toStrictEqual({ 'op-1/a': 1_000, 'op-1/b': 6_000 });
    forgetCaptureMissing('op-1/a');
    forgetCaptureMissing('op-1/z');
    expect(captureMissingSince('op-1/a', 9_000)).toBe(9_000);
    // A value that is not ours is read as nothing kept.
    localStorage.setItem('la-pince:captures-missing', '{"op-1/a": "soon"}');
    expect(captureMissingSince('op-1/a', 10_000)).toBe(10_000);
    localStorage.setItem('la-pince:captures-missing', 'not json');
    expect(captureMissingSince('op-1/a', 11_000)).toBe(11_000);
    // The most recent hundred only.
    for (let index = 0; index < 101; index += 1) {
      captureMissingSince(`op-2/${String(index)}`, index);
    }
    expect(captureMissingSince('op-2/0', 50_000)).toBe(50_000);
    expect(captureMissingSince('op-2/100', 50_000)).toBe(100);
  });

  it('forgets rather than fails when the browser refuses storage', () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });
    vi.stubGlobal('sessionStorage', { getItem: refuse, setItem: refuse });
    expect(readLegacyLastGroup()).toBeUndefined();
    expect(() => {
      forgetLegacyLastGroup();
    }).not.toThrow();
    // Offered once in this visit all the same, not at each screen.
    expect(wasInstallOffered()).toBe(false);
    rememberInstallOffered();
    expect(wasInstallOffered()).toBe(true);
    hideInAppBanner();
    expect(wasInAppBannerHidden()).toBe(true);
    // A capture found missing is remembered for the page's life.
    expect(captureMissingSince('op-3/a', 1_000)).toBe(1_000);
    expect(captureMissingSince('op-3/a', 2_000)).toBe(1_000);
    forgetCaptureMissing('op-3/a');
    expect(captureMissingSince('op-3/a', 3_000)).toBe(3_000);
  });
});
