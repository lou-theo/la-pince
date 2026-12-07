// What this phone remembers between visits, outside of any group (the copy of a group and who I am in it: `groupDb.ts`; the list of its groups:
// `phoneGroups.ts`). Storage may be unavailable (private browsing, blocked site data): the app then asks again rather than failing.

// Where an older app kept the last group opened, before the list of groups took it over (`migratePhoneGroups.ts`).
const legacyLastGroupKey = 'la-pince:last-group';

// The storage is reached inside the `try`: merely reading `localStorage` throws where site data is blocked.
const local = () => localStorage;

function read(key: string, storage = local): string | undefined {
  try {
    return storage().getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function remove(key: string, storage = local): void {
  try {
    storage().removeItem(key);
  } catch {
    // Storage refused: nothing was kept either.
  }
}

/** Whether the value was stored. */
function write(key: string, value: string, storage = local): boolean {
  try {
    storage().setItem(key, value);
    return true;
  } catch {
    // Not remembered: asked again on the next visit.
    return false;
  }
}

/** Token of the last group an older app opened, until the list of groups takes it over. */
export const readLegacyLastGroup = (): string | undefined => read(legacyLastGroupKey);
export const forgetLegacyLastGroup = (): void => {
  remove(legacyLastGroupKey);
};

const installOfferedKey = 'la-pince:install-offered';
// Where the browser refuses storage: offered once per visit, rather than at each screen.
let offeredInMemory = false;

/**
 * Whether this browser was offered to install the app: offered once, whatever came of it (“Plus tard”, guide left halfway), then only on demand.
 * Kept by browser, not by phone: another browser of the same phone offers it again.
 */
export const wasInstallOffered = (): boolean => offeredInMemory || read(installOfferedKey) !== undefined;
export const rememberInstallOffered = (): void => {
  offeredInMemory ||= !write(installOfferedKey, new Date().toISOString());
};

const inAppBannerKey = 'la-pince:in-app-banner-hidden';
let hiddenInMemory = false;

/**
 * Whether the banner of a browser built into an app was hidden: kept for the page's session, so that it does not come back at each screen, and
 * shown again when a link opens the app anew.
 */
export const wasInAppBannerHidden = (): boolean => hiddenInMemory || read(inAppBannerKey, () => sessionStorage) !== undefined;
export const hideInAppBanner = (): void => {
  hiddenInMemory ||= !write(inAppBannerKey, '1', () => sessionStorage);
};

/** The theme of the app on this phone: the phone's own, or one forced whatever the phone says. */
export type ThemeChoice = 'system' | 'light' | 'dark';

// Also read by the script of `index.html`, which sets the theme before the first paint.
export const themeKey = 'la-pince:theme';

export const readTheme = (): ThemeChoice => {
  const stored = read(themeKey);
  return stored === 'light' || stored === 'dark' ? stored : 'system';
};
export const saveTheme = (choice: ThemeChoice): void => {
  write(themeKey, choice);
};

const missingCapturesKey = 'la-pince:captures-missing';
// The captures last found missing, so that the list stays small: one found again is forgotten, and a phone sees few go missing for good.
const MAX_MISSING_CAPTURES = 100;
// Where the browser refuses storage: kept for the page's life, the absence judged again from its first sight at the next visit.
const missingInMemory = new Map<string, number>();

function readMissing(): Map<string, number> {
  const raw = read(missingCapturesKey);
  let parsed: unknown;
  try {
    parsed = raw === undefined ? undefined : JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  const stored = typeof parsed === 'object' && parsed !== null ? Object.entries(parsed) : [];
  return new Map([...stored.flatMap(([key, value]) => (typeof value === 'number' ? [[key, value] as const] : [])), ...missingInMemory]);
}

function writeMissing(missing: ReadonlyMap<string, number>): void {
  const kept = [...missing].slice(-MAX_MISSING_CAPTURES);
  missingInMemory.clear();
  if (!write(missingCapturesKey, JSON.stringify(Object.fromEntries(kept)))) {
    for (const [key, value] of kept) {
      missingInMemory.set(key, value);
    }
  }
}

/**
 * When this phone first found the capture `key` (`<operation>/<version>`) missing from the server, `now` the first time, kept across visits: an
 * absence for ten minutes since is one for good (`captureAbsence`).
 */
export function captureMissingSince(key: string, now: number): number {
  const missing = readMissing();
  const since = missing.get(key);
  if (since !== undefined) {
    return since;
  }
  missing.set(key, now);
  writeMissing(missing);
  return now;
}

/** The capture `key` was found: a later absence starts again. */
export function forgetCaptureMissing(key: string): void {
  const missing = readMissing();
  if (missing.delete(key)) {
    writeMissing(missing);
  }
}
