import { type PushMessage, pushMessageSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { appMessageOf, notificationOf, notificationWindow, opensInstalledApp, pathOf } from './notification.ts';

const group = { token: 'abcdefghijklmnopqrstuvwxyz_0123456789-AB', title: 'Week-end' };
const notice = (kind: 'added' | 'changed' | 'deleted', title: string, operationId = 'op1') => ({
  kind,
  operationId,
  title,
  author: 'm2',
  authorName: 'Bruno',
});
const operations = (count: number, notices: ReturnType<typeof notice>[]): PushMessage =>
  pushMessageSchema.parse({ type: 'operations', groupId: 'week-end', count, notices });

describe('notificationOf', () => {
  it('tells one change by its author and title, and opens the operation', () => {
    expect(notificationOf(operations(1, [notice('added', 'Pizza')]), group)).toStrictEqual({
      title: 'Week-end',
      body: 'Bruno a ajouté « Pizza »',
      path: `/g/${group.token}/operations/op1`,
    });
    expect(notificationOf(operations(1, [notice('changed', 'Pizza')]), group).body).toBe('Bruno a modifié « Pizza »');
  });

  it('opens the deleted operation for a deletion, whose detail offers to restore it', () => {
    expect(notificationOf(operations(1, [notice('deleted', 'Pizza')]), group)).toStrictEqual({
      title: 'Week-end',
      body: 'Bruno a supprimé « Pizza »',
      path: `/g/${group.token}/operations/op1`,
    });
  });

  it('lists the changes of a batch one per line, says how many more there were, and opens the group', () => {
    const notices = [notice('added', 'Pizza', 'a'), notice('deleted', 'Taxi', 'b')];
    expect(notificationOf(operations(2, notices), group)).toStrictEqual({
      title: 'Week-end',
      body: 'Bruno a ajouté « Pizza »\nBruno a supprimé « Taxi »',
      path: `/g/${group.token}`,
    });
    expect(notificationOf(operations(9, notices), group).body).toBe('Bruno a ajouté « Pizza »\nBruno a supprimé « Taxi »\nEt 7 de plus');
  });

  it('confirms a test notification in the group', () => {
    expect(notificationOf(pushMessageSchema.parse({ type: 'test', groupId: 'week-end' }), group)).toStrictEqual({
      title: 'Week-end',
      body: 'Les notifications marchent sur cet appareil.',
      path: `/g/${group.token}`,
    });
  });

  it('still shows a notification that opens the app for a message it cannot read or a group it no longer knows', () => {
    const fallback = { title: 'La Pince', body: 'Du nouveau dans un de mes groupes.', path: '/' };
    expect(notificationOf(undefined, group)).toStrictEqual(fallback);
    expect(notificationOf(operations(1, [notice('added', 'Pizza')]), undefined)).toStrictEqual(fallback);
  });
});

describe('pathOf', () => {
  it('opens the path a notification was shown with, and the home for anything else', () => {
    expect(pathOf({ path: `/g/${group.token}/operations/op1` })).toBe(`/g/${group.token}/operations/op1`);
    expect(pathOf({ path: 'https://elsewhere.example/' })).toBe('/');
    expect(pathOf({ path: 3 })).toBe('/');
    expect(pathOf({})).toBe('/');
    expect(pathOf(null)).toBe('/');
    expect(pathOf(undefined)).toBe('/');
  });
});

describe('notificationWindow', () => {
  const none = { ids: [], seen: false };

  it('moves the window of the installed app rather than a tab of the browser focused after it', () => {
    expect(notificationWindow(['tab', 'app'], { ids: ['app'], seen: true }, true)).toStrictEqual({ navigate: 'app' });
    expect(notificationWindow(['tab', 'app'], { ids: ['app'], seen: true }, false)).toStrictEqual({ navigate: 'app' });
    expect(notificationWindow(['app', 'tab', 'other-app'], { ids: ['other-app', 'app'], seen: true }, false)).toStrictEqual({ navigate: 'app' });
  });

  it('opens a new window in Chrome on Android when the app was installed but none of its windows is open, for Chrome to open it in the app', () => {
    expect(notificationWindow(['tab'], { ids: ['gone'], seen: true }, true)).toBe('open');
    expect(notificationWindow([], { ids: [], seen: true }, true)).toBe('open');
  });

  it('moves the most recently focused window otherwise, and opens one when none is open', () => {
    expect(notificationWindow(['tab', 'other-tab'], none, true)).toStrictEqual({ navigate: 'tab' });
    expect(notificationWindow(['tab', 'other-tab'], { ids: ['gone'], seen: true }, false)).toStrictEqual({ navigate: 'tab' });
    expect(notificationWindow([], none, false)).toBe('open');
  });
});

describe('appMessageOf', () => {
  it('reads what a page tells of the installed app, and nothing else', () => {
    expect(appMessageOf({ type: 'la-pince:app-window' })).toBe('window');
    expect(appMessageOf({ type: 'la-pince:app-installed' })).toBe('installed');
    expect(appMessageOf({ type: 'other' })).toBeUndefined();
    expect(appMessageOf('la-pince:app-window')).toBeUndefined();
    expect(appMessageOf(null)).toBeUndefined();
  });
});

describe('opensInstalledApp', () => {
  it('is Chrome on Android, neither Firefox on Android nor a computer', () => {
    expect(
      opensInstalledApp('Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36'),
    ).toBe(true);
    expect(opensInstalledApp('Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0')).toBe(false);
    expect(
      opensInstalledApp('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'),
    ).toBe(false);
  });
});
