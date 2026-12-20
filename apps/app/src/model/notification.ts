import { isReminder, type PushMessage } from '@la-pince/core';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from './money.ts';

/** What this phone knows of a group whose notifications it receives: the link's token, to open it, and the title, to name it. */
export interface NotifiedGroupLink {
  readonly token: string;
  readonly title: string;
}

/** A notification as the service worker shows it, and the path a touch on it opens. */
export interface ShownNotification {
  readonly title: string;
  readonly body: string;
  readonly path: string;
  /** The notification takes the place of the one shown under the same tag. */
  readonly tag?: string;
}

type SentNotice = Extract<PushMessage, { type: 'operations' }>['notices'][number];

function line(notice: SentNotice): string {
  const { title } = notice;
  switch (notice.kind) {
    case 'added':
      return m.notification_added({ author: notice.authorName, title });
    case 'changed':
      return m.notification_changed({ author: notice.authorName, title });
    case 'deleted':
      return m.notification_deleted({ author: notice.authorName, title });
    case 'to_complete':
      return m.notification_to_complete({ author: notice.authorName, title });
    case 'completed':
      return m.notification_completed({ title });
    case 'reminder':
      return m.notification_reminder({ title });
  }
}

/** The path a touched notification opens, from the data it was shown with; the app's home for anything else. */
export function pathOf(data: unknown): string {
  return typeof data === 'object' && data !== null && 'path' in data && typeof data.path === 'string' && data.path.startsWith('/') ? data.path : '/';
}

const fallback = (): ShownNotification => ({ title: m.app_name(), body: m.notification_fallback_body(), path: '/' });

// The tag of a notification the next one of the same tag replaces: a reminder of the group, whose count is out of date, a request of the same
// creditor in the group, whose amount may be, or a relaunch of the refunds of the group, crossing or weekly, whose amount may be too. In JSON, so that
// ids holding dashes never make two groups or creditors share a tag.
function tagOf(message: PushMessage): string | undefined {
  if (isReminder(message)) {
    return `reminder-${message.groupId}`;
  }
  if (message.type === 'refund_reminder') {
    return JSON.stringify(['refund-reminder', message.groupId]);
  }
  return message.type === 'refund_request' ? JSON.stringify(['refund-request', message.groupId, message.creditor]) : undefined;
}

const creditorList = new Intl.ListFormat('fr', { type: 'conjunction' });

type RefundReminder = Extract<PushMessage, { type: 'refund_reminder' }>;

// The creditors of a relaunch, all of them up to three, else the first two and how many others: never more than three items in the list.
function creditorsOf({ creditorNames, creditorCount }: RefundReminder): string {
  const shown =
    creditorCount > creditorNames.length
      ? [...creditorNames.slice(0, 2), m.notification_other_creditors({ count: creditorCount - 2 })]
      : creditorNames;
  return creditorList.format(shown);
}

/**
 * The notification of a push message: titled with the group, one line per notice and how many more there were, or how many expenses are to complete for
 * a reminder of several. A touch opens the operation when the message tells about one, deleted or not (its detail offers to restore a deleted one), the
 * group otherwise. A message it cannot read, or from a group this phone no longer knows, still shows a notification, which browsers require of every
 * push, and opens the app. A reminder takes the place of the last one of its group, whose count is out of date. A refund request says who asks and how
 * much, and opens the group. A relaunch of the refunds says what the member owes and to whom, opens Moi, where their suggested refunds are, and takes the
 * place of the last relaunch of the group.
 */
export function notificationOf(message: PushMessage | undefined, group: NotifiedGroupLink | undefined): ShownNotification {
  if (message === undefined) {
    return fallback();
  }
  const reminds = isReminder(message);
  const tag = tagOf(message);
  const replaces = tag === undefined ? {} : { tag };
  if (group === undefined) {
    return { ...fallback(), ...replaces };
  }
  const home = `/g/${group.token}`;
  if (message.type === 'test') {
    return { title: group.title, body: m.notification_test(), path: home };
  }
  if (message.type === 'refund_request') {
    return {
      title: group.title,
      body: m.notification_refund_request({ creditor: message.creditorName, amount: formatCents(message.amount) }),
      path: home,
      ...replaces,
    };
  }
  if (message.type === 'refund_reminder') {
    const owed = { amount: formatCents(message.amount), creditors: creditorsOf(message) };
    return {
      title: group.title,
      body: message.kind === 'crossed' ? m.notification_refund_crossed(owed) : m.notification_refund_weekly(owed),
      path: `${home}/moi`,
      ...replaces,
    };
  }
  if (reminds && message.count > 1) {
    return { title: group.title, body: m.notification_reminders({ count: message.count }), path: home, ...replaces };
  }
  const lines = message.notices.map(line);
  const more = message.count - message.notices.length;
  const [only] = message.notices;
  const path = message.count === 1 && only !== undefined ? `${home}/operations/${only.operationId}` : home;
  return { title: group.title, body: [...lines, ...(more > 0 ? [m.notification_more({ count: more })] : [])].join('\n'), path, ...replaces };
}

/** What a window of the installed app sends the service worker when it starts, so that a touched notification opens there. */
export const appWindowMessage = { type: 'la-pince:app-window' } as const;

/** What a tab of the browser sends the service worker once the app is installed from it, the app's window not opened yet. */
export const appInstalledMessage = { type: 'la-pince:app-installed' } as const;

/** What a message to the service worker tells of the installed app: a window of it, its install, or nothing. */
export function appMessageOf(data: unknown): 'window' | 'installed' | undefined {
  if (typeof data !== 'object' || data === null || !('type' in data)) {
    return undefined;
  }
  if (data.type === appWindowMessage.type) {
    return 'window';
  }
  return data.type === appInstalledMessage.type ? 'installed' : undefined;
}

/**
 * Whether the browser of this user agent opens a new window within the scope of the installed app in the app: Chrome on Android, which launches
 * the WebAPK (`ServiceTabLauncher.java` of Chromium). Other browsers built on Chromium share its user agent, unverified; Firefox opens a tab.
 */
export function opensInstalledApp(userAgent: string): boolean {
  return userAgent.includes('Android') && userAgent.includes('Chrome/');
}

/** The windows of the installed app this browser has seen, by client id, kept by the service worker (`src/storage/appWindows.ts`). */
export interface AppWindows {
  readonly ids: readonly string[];
  /** Whether the app was installed in this browser: one of its windows told the service worker, or the tab it was installed from. */
  readonly seen: boolean;
}

/** Where a touched notification opens: an open window, by client id, moved to its page, or a new window. */
export type NotificationWindow = { readonly navigate: string } | 'open';

/**
 * Where a touched notification opens, from the open windows of the site, by client id, most recently focused first. A window of the installed app
 * comes before any tab of the browser, which says nothing of its display mode to the service worker. In Chrome on Android, with the app installed
 * but none of its windows open, a new window opens, which Chrome opens in the installed app when the address is within its scope, where moving a
 * tab would leave the page there; `opensInApp` says the browser is one that does. Otherwise the most recently focused window.
 */
export function notificationWindow(windows: readonly string[], appWindows: AppWindows, opensInApp: boolean): NotificationWindow {
  const app = windows.find((id) => appWindows.ids.includes(id));
  if (app !== undefined) {
    return { navigate: app };
  }
  const [first] = windows;
  return first === undefined || (opensInApp && appWindows.seen) ? 'open' : { navigate: first };
}
