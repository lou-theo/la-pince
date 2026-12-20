import type { RemindersResponse } from '@la-pince/core';

import { m } from '../i18n/paraglide/messages.js';

/** Those who miss something in an expense but who I am, when the screen names them: no more than two. */
export interface NamedMissing {
  readonly names: string;
  readonly count: number;
}

// Said of those a reminder cannot reach: without notifications, or, once one of them turned the reminders off, without reminders, which is true of both.
const unreachableTexts = {
  notifications: {
    unreachable: m.remind_unreachable,
    unreachableOne: m.remind_unreachable_one,
    without: m.remind_without,
    withoutOne: m.remind_without_one,
    and: m.remind_and_without,
  },
  reminders: {
    unreachable: m.remind_off_unreachable,
    unreachableOne: m.remind_off_unreachable_one,
    without: m.remind_off_without,
    withoutOne: m.remind_off_without_one,
    and: m.remind_and_off,
  },
};

/**
 * Where those who miss something in an expense stand today, in one line: how many had their reminder, `justSent` when I asked for it and it left,
 * already otherwise, for this expense or another; and how many it cannot reach, without notifications or with the reminders turned off. Nothing when
 * all can be reminded. The server gives numbers alone: someone is named only when the numbers leave no doubt about who.
 */
export function remindedText(state: RemindersResponse, justSent: boolean, named: NamedMissing | undefined): string | undefined {
  const { reachable, remindedToday: reminded, withoutNotifications, remindersOff = 0 } = state;
  const without = withoutNotifications + remindersOff;
  const texts = unreachableTexts[remindersOff > 0 ? 'reminders' : 'notifications'];
  const all = reachable + without;
  // The numbers of another version of the expense than the one shown name nobody.
  const known = named?.count === all ? named : undefined;
  if (reachable === 0) {
    const names = known?.names ?? String(without);
    return without === 0 ? undefined : (without === 1 ? texts.unreachableOne : texts.unreachable)({ names });
  }
  if (reminded === 0) {
    return without === 0 ? undefined : without === 1 ? texts.withoutOne() : texts.without({ count: String(without) });
  }
  const count = String(reminded);
  const text =
    known === undefined
      ? reminded === 1
        ? (justSent ? m.remind_sent_one : m.remind_already_one)()
        : (justSent ? m.remind_sent : m.remind_already)({ count })
      : reminded === all
        ? (justSent ? m.remind_sent_named : m.remind_already_named)()
        : // One of the two named: which one is not said.
          (justSent ? m.remind_sent_named_one : m.remind_already_named_one)();
  return without === 0 ? text : texts.and({ reminded: text, count: String(without) });
}
