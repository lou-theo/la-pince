import { emojiImageVersionSchema, groupEmojiIdSchema, groupTitleSchema, groupTokenSchema, memberIdSchema, standardEmojiSchema } from '@la-pince/core';
import { z } from 'zod';

import { type GroupSummary, SUMMARY_VERSION, type SummaryBalance, type SummaryIcon } from '../model/groupSummary.ts';

/** Where the list of this phone's groups lives in `localStorage`, read at once by `/` and by the list of groups, and told to other windows by `storage`. */
export const phoneGroupsKey = 'la-pince:groups';

const FORMAT = 1;

// Each entry is read on its own: one that no longer matches is skipped, the others kept; loose, so that a field a newer app added is written back. `exactOptional`: a field left out stays absent, as
// `PhoneGroup` wants under `exactOptionalPropertyTypes`, rather than read as `undefined`.
const entrySchema = z.looseObject({
  token: groupTokenSchema,
  // Absent for a group taken over from an older app without its copy, until it is opened.
  title: groupTitleSchema.exactOptional(),
  icon: z.union([standardEmojiSchema, z.strictObject({ emoji: groupEmojiIdSchema, image: emojiImageVersionSchema })]).exactOptional(),
  archived: z.boolean(),
  /** When the group was last opened on this phone, in milliseconds since the epoch; 0 for one never opened since the list exists. */
  openedAt: z.number().nonnegative(),
  balance: z.strictObject({ member: memberIdSchema, cents: z.int() }).exactOptional(),
  /** The last read of the group was answered `group_not_found`: its link no longer works. */
  notFound: z.literal(true).exactOptional(),
  /** `SUMMARY_VERSION` of the title, icon and balance kept, absent while the group was never summed up. */
  summary: z.int().exactOptional(),
});
const listSchema = z.object({ version: z.literal(FORMAT), groups: z.array(z.unknown()) });

/** A group this phone knows, as the list of groups shows it without opening its copy. */
export interface PhoneGroup {
  readonly token: string;
  readonly title?: string;
  readonly icon?: SummaryIcon;
  readonly archived: boolean;
  readonly openedAt: number;
  readonly balance?: SummaryBalance;
  readonly notFound?: true;
  readonly summary?: number;
}

// Where the browser refuses storage (private browsing, blocked site data), the list lives for the page, as the theme does.
let memory: string | undefined;
const listeners = new Set<() => void>();
let cached: { readonly raw: string | null; readonly groups: readonly PhoneGroup[] } | undefined;

function readRaw(): string | null {
  try {
    return localStorage.getItem(phoneGroupsKey);
  } catch {
    return memory ?? null;
  }
}

/**
 * The list as stored: the entries this app reads, and those it does not (`unread`), which a newer app may have written and which every write keeps
 * in place, as the outbox keeps a revision it cannot read; a list of another format is read as empty and never written over (`writable`).
 */
function parse(raw: string | null): { readonly groups: PhoneGroup[]; readonly unread: unknown[]; readonly writable: boolean } {
  const empty = { groups: [], unread: [], writable: true };
  if (raw === null) {
    return empty;
  }
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    // Not even JSON: nothing to keep.
    return empty;
  }
  const list = listSchema.safeParse(stored);
  if (!list.success) {
    // Of another format, whatever its shape: kept for the app that wrote it.
    return { ...empty, writable: typeof stored !== 'object' || stored === null || !('version' in stored) };
  }
  const groups: PhoneGroup[] = [];
  const unread: unknown[] = [];
  for (const entry of list.data.groups) {
    const parsed = entrySchema.safeParse(entry);
    if (!parsed.success) {
      unread.push(entry);
    } else if (!groups.some((known) => known.token === parsed.data.token)) {
      groups.push(parsed.data);
    }
  }
  return { groups, unread, writable: true };
}

const byRecency = (a: PhoneGroup, b: PhoneGroup) =>
  a.openedAt === b.openedAt ? (a.title ?? '').localeCompare(b.title ?? '', 'fr') : b.openedAt - a.openedAt;

/**
 * This phone's groups, the last opened first, then by title; the same array while nothing changed, as `useSyncExternalStore` needs. An empty list
 * until the first group is read or the groups of an older app are taken over.
 */
export function listPhoneGroups(): readonly PhoneGroup[] {
  const raw = readRaw();
  if (cached?.raw !== raw) {
    cached = { raw, groups: parse(raw).groups.sort(byRecency) };
  }
  return cached.groups;
}

/** Whether the list was ever written on this phone: until then, `/` falls back on the last group an older app kept. */
export const hasPhoneGroups = (): boolean => readRaw() !== null;

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

const onStorage = (event: StorageEvent) => {
  // `null`: the whole storage was cleared.
  if (event.key === phoneGroupsKey || event.key === null) {
    notify();
  }
};

/** Calls `listener` whenever the list changes, in this window or in another one; returns the way to stop. */
export function subscribePhoneGroups(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener('storage', onStorage);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener('storage', onStorage);
    }
  };
}

/**
 * Writes the list `change` gives from the one stored now, read again just before; nothing when it stays the same, so that no other window is woken.
 * Whether the storage holds the result, rather than the page only.
 */
function update(
  change: (groups: readonly PhoneGroup[]) => readonly PhoneGroup[],
  { create = false, unreadKept = () => true }: { readonly create?: boolean; readonly unreadKept?: (entry: unknown) => boolean } = {},
): boolean {
  const before = readRaw();
  const { groups: current, unread: read, writable } = parse(before);
  const unread = read.filter(unreadKept);
  if (!writable) {
    return false;
  }
  // Through the schema, so that fields come in the same order as those read, whatever order they were set in; an entry it refuses is not written.
  const next = change(current).flatMap((entry) => {
    const parsed = entrySchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
  const raw = JSON.stringify({ version: FORMAT, groups: [...next, ...unread] });
  // An empty list is written only to say the groups of an older app were taken over (`hasPhoneGroups`).
  if (raw === JSON.stringify({ version: FORMAT, groups: [...current, ...read] }) && !(create && before === null)) {
    return true;
  }
  let stored = true;
  try {
    localStorage.setItem(phoneGroupsKey, raw);
  } catch {
    memory = raw;
    stored = false;
  }
  notify();
  return stored;
}

const updateEntry = (token: string, change: (entry: PhoneGroup) => PhoneGroup) => {
  update((groups) => groups.map((entry) => (entry.token === token ? change(entry) : entry)));
};

function withSummary(entry: PhoneGroup, summary: GroupSummary): PhoneGroup {
  // A copy without the fields the summary sets, a field it leaves out (no icon, no balance) going with it; the others, unknown ones included, stay.
  const next: { -readonly [K in keyof PhoneGroup]: PhoneGroup[K] } = { ...entry };
  delete next.title;
  delete next.icon;
  delete next.balance;
  return { ...next, ...summary, summary: SUMMARY_VERSION };
}

/**
 * The group of `token` was opened, at `at`: the only call that adds a group to the list, once its read ended; kept archived if it was. Once per
 * opening, not at each sync, so that a group open in the background does not come first.
 */
export function recordOpening(token: string, summary: GroupSummary, at: number): void {
  update((groups) => {
    const known = groups.find((entry) => entry.token === token);
    const opened = { ...withSummary(known ?? { token, archived: false, openedAt: at }, summary), openedAt: at };
    return [opened, ...groups.filter((entry) => entry.token !== token)];
  });
}

/**
 * What the group shows now, after a read, an edit or the choice of who I am, and whether its link still works (`notFound`, left as it is when
 * omitted); never brings back a group no longer in the list, which another window may have removed.
 */
export function updateSummary(
  token: string,
  { summary, notFound }: { readonly summary?: GroupSummary | undefined; readonly notFound?: boolean | undefined },
): void {
  updateEntry(token, (entry) => {
    const summed = summary === undefined ? entry : withSummary(entry, summary);
    if (notFound === undefined) {
      return summed;
    }
    const next: { -readonly [K in keyof PhoneGroup]: PhoneGroup[K] } = { ...summed };
    delete next.notFound;
    return notFound ? { ...next, notFound: true } : next;
  });
}

/**
 * The summary of a group computed again from its copy, kept only if the group still holds a summary of an older version: an opening meanwhile wrote
 * a current one.
 */
export function refreshSummary(token: string, summary: GroupSummary): void {
  updateEntry(token, (entry) => (entry.summary === undefined || entry.summary >= SUMMARY_VERSION ? entry : withSummary(entry, summary)));
}

/** Archives a group, or brings it back among the others. */
export function setArchived(token: string, archived: boolean): void {
  updateEntry(token, (entry) => ({ ...entry, archived }));
}

/** Removes a group from the list, an entry of it that a newer app wrote and this one cannot read included, so that none stays behind. */
export function forget(token: string): void {
  const other = (entry: unknown) => typeof entry !== 'object' || entry === null || !('token' in entry) || entry.token !== token;
  update((groups) => groups.filter((entry) => entry.token !== token), { unreadKept: other });
}

/** Adds the groups taken over from an older app that the list does not hold yet, without touching the others; whether the storage holds them. */
export function addTakenOver(taken: readonly PhoneGroup[]): boolean {
  return update((groups) => [...groups, ...taken.filter((entry) => !groups.some((known) => known.token === entry.token))], { create: true });
}

/** The group `/` opens: the last one opened, archived or not. */
export const lastOpened = (groups: readonly PhoneGroup[]): string | undefined => groups[0]?.token;

/**
 * The group to open once `removed` left the phone: the last opened among those not archived, else the last opened among the archived, else none
 * (the base page).
 */
export function nextGroup(groups: readonly PhoneGroup[], removed: string): string | undefined {
  const others = groups.filter((entry) => entry.token !== removed);
  return (others.find((entry) => !entry.archived) ?? others[0])?.token;
}
