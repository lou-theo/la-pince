import { z } from 'zod';

import { type MemberId, memberIdSchema } from './ids.ts';
import { pendingOf } from './notifications.ts';
import type { Operation } from './operation.ts';

// An expense reminds whoever it waits for twice, then never again: from its second day, and from its seventh. A range rather than a day, so that a pass that
// did not run is caught up by the next one: a first reminder caught up on the sixth day is followed by the second the day after.
const REMINDER_DAYS = [
  { from: 2, to: 6 },
  { from: 7, to: 9 },
] as const;

/** Days after which an expense that has waited for the same member since reminds them no more. */
export const LAST_REMINDER_DAY = REMINDER_DAYS[1].to;

/** A member to remind of an expense, unless a message has counted it since the day the reminder was due. */
export interface AutomaticReminder {
  readonly member: MemberId;
  readonly dueOn: number;
}

/**
 * Since which day the expense waits for each member without interruption, from all its versions in order. It starts again when the expense waited for
 * them no more in between, and for everyone when what it waits for changes: someone who misses something, or a rest nobody in particular misses.
 */
function waitedSince(versions: readonly { readonly operation: Operation; readonly day: number }[]): Map<MemberId, number> {
  let since = new Map<MemberId, number>();
  let someoneMissed = false;
  for (const { operation, day } of versions) {
    const pending = pendingOf(operation);
    const someoneMisses = pending !== undefined && pending.missing.length > 0;
    const before = someoneMisses === someoneMissed ? since : undefined;
    since = new Map(pending?.waitingFor.map((member) => [member, before?.get(member) ?? day]));
    someoneMissed = someoneMisses;
  }
  return since;
}

/**
 * The members an expense reminds by itself on a day, from all its versions in order, each with the day the server received it. Days are UTC days, counted
 * since the epoch: a change of time moves none. When something is left though nobody misses, who wrote the last version is not reminded of it.
 */
export function automaticReminders(versions: readonly { readonly operation: Operation; readonly day: number }[], today: number): AutomaticReminder[] {
  const last = versions.at(-1)?.operation;
  const settling = pendingOf(last)?.missing.length === 0 ? last?.author : undefined;
  return [...waitedSince(versions)].flatMap(([member, since]) => {
    const due = REMINDER_DAYS.find(({ from, to }) => today - since >= from && today - since <= to);
    return due === undefined || member === settling ? [] : [{ member, dueOn: since + due.from }];
  });
}

/** Who asks to remind those who miss something in an expense: never reminded themselves. Body of the request, and query of the read before it. */
export const reminderRequestSchema = z.strictObject({ member: memberIdSchema });

const countSchema = z.int().nonnegative();

/**
 * Where the members who miss something in an expense stand, the one who asks left out, in numbers and never by name: how many have notifications on, how
 * many of those already had a reminder today, from anyone and about any expense, how many have none, and how many have notifications but turned the
 * reminders off on every phone (`remindersOff`, left out when none, so that an app from before it still reads the answer).
 */
export const remindersResponseSchema = z.strictObject({
  reachable: countSchema,
  remindedToday: countSchema,
  withoutNotifications: countSchema,
  remindersOff: countSchema.optional(),
});
export type RemindersResponse = z.infer<typeof remindersResponseSchema>;

/** The same once the reminder is sent, `sent` telling how many of `remindedToday` this request reminded: none when all already were. */
export const remindedResponseSchema = remindersResponseSchema.extend({ sent: countSchema });
export type RemindedResponse = z.infer<typeof remindedResponseSchema>;
