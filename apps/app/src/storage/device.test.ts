import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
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
  });
});
