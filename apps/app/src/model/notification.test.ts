import { type PushMessage, pushMessageSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { appMessageOf, notificationOf, notificationWindow, opensInstalledApp, pathOf } from './notification.ts';

const group = { token: 'abcdefghijklmnopqrstuvwxyz_0123456789-AB', title: 'Week-end' };
const notice = (kind: 'added' | 'changed' | 'deleted' | 'to_complete' | 'completed', title: string, operationId = 'op1') => ({
  kind,
  operationId,
  title,
  author: 'm2',
  authorName: 'Bruno',
});
const operations = (count: number, notices: object[]): PushMessage =>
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

  it('says an expense is to complete, complete, or still waiting, and opens it', () => {
    const told = (one: object) => notificationOf(operations(1, [one]), group);
    const path = `/g/${group.token}/operations/op1`;
    expect(told(notice('to_complete', 'Pizzas'))).toStrictEqual({ title: 'Week-end', body: 'Bruno me laisse « Pizzas » à compléter', path });
    expect(told(notice('completed', 'Pizzas'))).toStrictEqual({ title: 'Week-end', body: '« Pizzas » est complète et compte dans les soldes', path });
    const reminder = { kind: 'reminder', operationId: 'op1', title: 'Pizzas' };
    expect(told(reminder)).toStrictEqual({ title: 'Week-end', body: '« Pizzas » attend que je la complète', path, tag: 'reminder-week-end' });
  });

  it('counts the expenses of a reminder of several, without a title, and opens the group', () => {
    const reminder = { kind: 'reminder', operationId: 'op1', title: 'Pizzas' };
    expect(notificationOf(operations(3, [reminder]), group)).toStrictEqual({
      title: 'Week-end',
      body: '3 dépenses à compléter',
      path: `/g/${group.token}`,
      tag: 'reminder-week-end',
    });
  });

  it('gives its group’s tag to a reminder alone, even from a group the phone no longer knows', () => {
    const reminder = { kind: 'reminder', operationId: 'op1', title: 'Pizzas' };
    expect(notificationOf(operations(1, [reminder]), undefined).tag).toBe('reminder-week-end');
    for (const kind of ['added', 'changed', 'deleted', 'to_complete', 'completed'] as const) {
      expect(notificationOf(operations(1, [notice(kind, 'Pizzas')]), group)).not.toHaveProperty('tag');
    }
    expect(notificationOf(operations(2, [notice('added', 'Bar'), reminder]), group)).not.toHaveProperty('tag');
    expect(notificationOf(pushMessageSchema.parse({ type: 'test', groupId: 'week-end' }), group)).not.toHaveProperty('tag');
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

  it('says who asks to be paid back and how much, in place of the last request of the same creditor in the group', () => {
    const request = (creditor: string, amount: number) =>
      pushMessageSchema.parse({ type: 'refund_request', groupId: 'week-end', creditor, creditorName: 'Gaspard', amount });
    expect(notificationOf(request('gaspard', 9131), group)).toStrictEqual({
      title: 'Week-end',
      body: `Gaspard demande ses 91,31\u00a0€`,
      path: `/g/${group.token}`,
      tag: '["refund-request","week-end","gaspard"]',
    });
    expect(notificationOf(request('gaspard', 1_234_567), group).body).toBe(`Gaspard demande ses 12\u202f345,67\u00a0€`);
    expect(notificationOf(request('eulalie', 1), group).tag).not.toBe(notificationOf(request('gaspard', 1), group).tag);
    expect(notificationOf(request('gaspard', 1), undefined).tag).toBe(notificationOf(request('gaspard', 1), group).tag);
    // Ids may hold dashes: group a-b and creditor c are not group a and creditor b-c.
    const of = (groupId: string, creditor: string) =>
      notificationOf(pushMessageSchema.parse({ type: 'refund_request', groupId, creditor, creditorName: 'C', amount: 1 }), undefined).tag;
    expect(of('a-b', 'c')).not.toBe(of('a', 'b-c'));
  });

  it('says what the member owes and to whom when they cross the threshold, then each week, in place of the last relaunch of the group', () => {
    const relaunch = (kind: string, creditorNames: readonly string[], creditorCount = creditorNames.length, amount = 9910) =>
      pushMessageSchema.parse({ type: 'refund_reminder', groupId: 'week-end', kind, amount, creditorNames, creditorCount });
    expect(notificationOf(relaunch('crossed', ['Gaspard', 'Eulalie']), group)).toStrictEqual({
      title: 'Week-end',
      body: `Je dois 99,10\u00a0€ à Gaspard et Eulalie`,
      path: `/g/${group.token}/moi`,
      tag: '["refund-reminder","week-end"]',
    });
    expect(notificationOf(relaunch('weekly', ['Gaspard', 'Eulalie']), group).body).toBe(`Toujours 99,10\u00a0€ à rembourser à Gaspard et Eulalie`);
    expect(notificationOf(relaunch('weekly', ['Gaspard']), group).tag).toBe(notificationOf(relaunch('crossed', ['Eulalie']), group).tag);
    expect(notificationOf(relaunch('crossed', ['Gaspard'], 1, 5001), group).body).toBe(`Je dois 50,01\u00a0€ à Gaspard`);
    expect(notificationOf(relaunch('crossed', ['Gaspard', 'Eulalie', 'Firmin']), group).body).toBe(
      `Je dois 99,10\u00a0€ à Gaspard, Eulalie et Firmin`,
    );
    expect(notificationOf(relaunch('crossed', ['Gaspard', 'Eulalie', 'Firmin'], 5), group).body).toBe(
      `Je dois 99,10\u00a0€ à Gaspard, Eulalie et 3 autres`,
    );
    expect(notificationOf(relaunch('crossed', ['Gaspard', 'Eulalie', 'Firmin'], 4), undefined).tag).toBe('["refund-reminder","week-end"]');
  });

  it('still shows a notification that opens the app for a message it cannot read or a group it no longer knows', () => {
    const fallback = { title: 'La Pince', body: 'Du nouveau dans un de mes groupes.', path: '/' };
    expect(notificationOf(undefined, group)).toStrictEqual(fallback);
    expect(notificationOf(operations(1, [notice('added', 'Pizza')]), undefined)).toStrictEqual(fallback);
  });
});

// What the service worker read of a push message before the expenses to complete, copied and never to change.
describe('the service worker before the expenses to complete', () => {
  const previousMessage = z.strictObject({
    type: z.literal('operations'),
    groupId: z.string(),
    count: z.int().positive(),
    notices: z
      .array(
        z.strictObject({
          kind: z.enum(['added', 'changed', 'deleted']),
          operationId: z.string(),
          title: z.string(),
          author: z.string(),
          authorName: z.string(),
        }),
      )
      .min(1)
      .max(5),
  });
  const shownBy = (message: PushMessage) => notificationOf(previousMessage.safeParse(message).success ? message : undefined, group);

  it('loses the whole message over a kind it does not know, the changes beside it included, and opens the home', () => {
    const added = notice('added', 'Pizza', 'a');
    expect(shownBy(operations(1, [added])).body).toBe('Bruno a ajouté « Pizza »');
    const fallback = { title: 'La Pince', body: 'Du nouveau dans un de mes groupes.', path: '/' };
    expect(shownBy(operations(2, [added, notice('to_complete', 'Bar', 'b')]))).toStrictEqual(fallback);
    expect(shownBy(operations(1, [notice('completed', 'Bar')]))).toStrictEqual(fallback);
    expect(shownBy(operations(1, [{ kind: 'reminder', operationId: 'op1', title: 'Bar' }]))).toStrictEqual(fallback);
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
