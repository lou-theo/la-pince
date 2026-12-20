import {
  allows,
  automaticReminders,
  type GroupId,
  LAST_REMINDER_DAY,
  type LiveRevision,
  type MemberId,
  type Operation,
  type OperationId,
  pendingOf,
  type RemindedResponse,
  type RemindersResponse,
} from '@la-pince/core';

import { log, messageTo, type Notifier, preferencesOf, sendBatches, type SubscriptionRow } from './notifications.ts';

// Reminders of the expenses to complete (docs/architecture/notifications.md): raw statements and JSON lists, as in `notifications.ts`. A member receives one a
// day at most, whoever asks, which counts every expense of the group waiting for them.

const KIND = 'to_complete';

const SECONDS_PER_DAY = 86_400;
const KEPT_DAYS = 30;

// Most expenses whose whole history one pass reads, the heaviest part of its CPU time. The current version of every expense to complete of the groups to remind is
// read besides, without a limit.
export const MAX_PASS_EXPENSES = 50;

const dayOf = (milliseconds: number): number => Math.floor(milliseconds / 1000 / SECONDS_PER_DAY);

// Content the server wrote after `operationSchema`, read back as is: parsing again every version of every expense would cost a pass most of its CPU time.
const operationOf = (content: string): Operation => JSON.parse(content) as Operation;

type Phone = SubscriptionRow & { readonly subject: string };

/** What a group's reminders are decided from, read at a single instant. */
interface GroupWaiting {
  readonly expenses: LiveRevision[];
  /** The expenses waiting for each member, in the order last written. */
  readonly waitingFor: ReadonlyMap<MemberId, LiveRevision[]>;
  readonly phones: Map<string, Phone[]>;
  /** The members whose every phone has its preferences turn the reminders off. */
  readonly remindersOff: ReadonlySet<string>;
  /** A phone was left out, no address of the instance being known. */
  readonly withoutAddress: boolean;
  readonly sent: { readonly member: string; readonly day: number; readonly operations: ReadonlySet<string> }[];
}

// The expenses to complete of the groups, the phones of their members and the reminders sent since a day. A phone subscribed before its address of the
// instance was kept takes `origin`, the one of the request if any, then that of any other phone, only a contact for the push services; left out when there
// is none at all.
async function readWaiting(db: D1Database, groupIds: readonly GroupId[], since: number, origin?: string): Promise<Map<GroupId, GroupWaiting>> {
  const groups = JSON.stringify(groupIds);
  const [expenses, phones, sent] = (await db.batch([
    db
      .prepare(
        `SELECT group_id AS groupId, content FROM operations
         WHERE group_id IN (SELECT value FROM json_each(?)) AND json_extract(content, '$.entry.version') = 3 ORDER BY seq`,
      )
      .bind(groups),
    db
      .prepare(
        `SELECT group_id AS groupId, endpoint, member_id AS member, p256dh, auth, preferences,
           COALESCE(origin, ?2, (SELECT origin FROM subscriptions WHERE origin IS NOT NULL LIMIT 1)) AS subject
         FROM subscriptions WHERE group_id IN (SELECT value FROM json_each(?1))`,
      )
      .bind(groups, origin ?? null),
    db
      .prepare(
        `SELECT group_id AS groupId, member_id AS member, day, operations FROM reminders
         WHERE group_id IN (SELECT value FROM json_each(?)) AND kind = ? AND day >= ?`,
      )
      .bind(groups, KIND, since),
  ])) as unknown as [
    D1Result<{ groupId: string; content: string }>,
    D1Result<SubscriptionRow & { groupId: string; subject: string | null; preferences: string | null }>,
    D1Result<{ groupId: string; member: string; day: number; operations: string }>,
  ];
  return new Map(
    groupIds.map((groupId) => {
      const ofGroup = (row: { readonly groupId: string }) => row.groupId === groupId;
      const phonesOfGroup = phones.results.filter(ofGroup);
      const subscribed = phonesOfGroup.filter((row) => allows(preferencesOf(row.preferences), 'reminders'));
      const remindersOff = new Set(phonesOfGroup.map((row) => row.member).filter((member) => !subscribed.some((row) => row.member === member)));
      const reachable = subscribed.flatMap(({ subject, ...row }) => (subject === null ? [] : [{ ...row, subject }]));
      // A version 3 always carries an entry.
      const ofExpenses = expenses.results.filter(ofGroup).map(({ content }) => operationOf(content) as LiveRevision);
      return [
        groupId,
        {
          expenses: ofExpenses,
          waitingFor: byWaitedMember(ofExpenses),
          phones: Map.groupBy(reachable, (row) => row.member),
          remindersOff,
          withoutAddress: reachable.length < subscribed.length,
          sent: sent.results
            .filter(ofGroup)
            .map(({ member, day, operations }) => ({ member, day, operations: new Set(JSON.parse(operations) as string[]) })),
        },
      ];
    }),
  );
}

function byWaitedMember(expenses: readonly LiveRevision[]): Map<MemberId, LiveRevision[]> {
  const byMember = new Map<MemberId, LiveRevision[]>();
  for (const expense of expenses) {
    for (const member of pendingOf(expense)?.waitingFor ?? []) {
      byMember.set(member, [...(byMember.get(member) ?? []), expense]);
    }
  }
  return byMember;
}

interface Reminder {
  readonly groupId: GroupId;
  readonly member: MemberId;
  /** Every expense of the group waiting for the member, asked about or not, never empty. */
  readonly expenses: readonly LiveRevision[];
  readonly phones: readonly Phone[];
}

const keyOf = ({ groupId, member }: { readonly groupId: string; readonly member: string }): string => `${groupId} ${member}`;

/**
 * Queues the reminders of the day, one message to each phone, leaving out the members who already had theirs. The line that forbids another is written first:
 * of two requests at once, one wins, and a Worker stopped in between loses a reminder rather than sending it twice. When the queue fails, the lines of the members no
 * message left for are taken back, for the next try.
 */
async function send(
  { db, queue }: Notifier,
  day: number,
  reminders: readonly Reminder[],
): Promise<{ sent: Reminder[]; messages: number; failed: boolean }> {
  if (reminders.length === 0) {
    return { sent: [], messages: 0, failed: false };
  }
  const { results } = await db
    .prepare(
      `INSERT INTO reminders (group_id, member_id, kind, day, operations)
       SELECT value ->> 'groupId', value ->> 'member', ?2, ?3, value -> 'operations' FROM json_each(?1) WHERE true
       ON CONFLICT DO NOTHING RETURNING group_id AS groupId, member_id AS member`,
    )
    .bind(
      JSON.stringify(reminders.map(({ groupId, member, expenses }) => ({ groupId, member, operations: expenses.map((expense) => expense.id) }))),
      KIND,
      day,
    )
    .all<{ groupId: string; member: string }>();
  const reserved = new Set(results.map(keyOf));
  const won = reminders.filter((reminder) => reserved.has(keyOf(reminder)));
  const messages = won.flatMap(({ groupId, expenses, phones }) =>
    phones.map((phone) =>
      messageTo(phone, groupId, phone.subject, {
        type: 'operations',
        groupId,
        count: expenses.length,
        notices: expenses.slice(0, 1).map(({ id, title }) => ({ kind: 'reminder', operationId: id, title })),
      }),
    ),
  );
  const left = new Set<string>();
  let queued = 0;
  try {
    for (const batch of sendBatches(messages)) {
      await queue.sendBatch(batch.map((body) => ({ body })));
      queued += batch.length;
      batch.forEach((message) => left.add(keyOf(message)));
    }
  } catch (error) {
    // Before the lines are taken back, which may fail too: the reminders are then lost, not silently.
    log({ reminders: 'not_queued', error: String(error) });
    const unsent = won.filter((reminder) => !left.has(keyOf(reminder)));
    await db
      .prepare(
        `DELETE FROM reminders WHERE kind = ?2 AND day = ?3
         AND (group_id, member_id) IN (SELECT value ->> 'groupId', value ->> 'member' FROM json_each(?1))`,
      )
      .bind(JSON.stringify(unsent.map(({ groupId, member }) => ({ groupId, member }))), KIND, day)
      .run();
    return { sent: won.filter((reminder) => left.has(keyOf(reminder))), messages: queued, failed: true };
  }
  return { sent: won, messages: queued, failed: false };
}

/** A member who asks, at an instant in milliseconds, to remind those who miss something in an expense of the group. */
export interface AskedReminder {
  readonly groupId: GroupId;
  readonly operationId: OperationId;
  readonly member: MemberId;
  /** The instance's address, as the request gave it. */
  readonly origin: string;
  readonly now: number;
}

// Those who miss something in the expense but the one who asks, and where they stand today; nothing when nobody misses: the rest of an expense where everyone has
// something is for whoever looks at it to share.
async function readAsked({ db }: Notifier, { groupId, operationId, member, origin, now }: AskedReminder) {
  const today = dayOf(now);
  const group = (await readWaiting(db, [groupId], today, origin)).get(groupId);
  const missing = pendingOf(group?.expenses.find((expense) => expense.id === operationId))?.missing ?? [];
  if (group === undefined || missing.length === 0) {
    return undefined;
  }
  const asked = missing.filter((other) => other !== member);
  const reachable = asked.filter((other) => group.phones.has(other));
  const already = new Set(group.sent.map((reminder) => reminder.member));
  const off = asked.filter((other) => group.remindersOff.has(other)).length;
  // Left out when nobody turned the reminders off: an app from before the field refuses an answer that has it.
  const state = {
    reachable: reachable.length,
    remindedToday: reachable.filter((other) => already.has(other)).length,
    withoutNotifications: asked.length - reachable.length - off,
    ...(off > 0 && { remindersOff: off }),
  };
  return { today, group, state, toRemind: reachable.filter((other) => !already.has(other)) };
}

// The reminders to those of the members who have a phone to receive it.
function remindersTo(members: ReadonlySet<MemberId>, groupId: GroupId, { waitingFor, phones }: GroupWaiting): Reminder[] {
  return [...waitingFor].flatMap(([member, expenses]) => {
    const ofMember = phones.get(member);
    return members.has(member) && ofMember !== undefined ? [{ groupId, member, expenses, phones: ofMember }] : [];
  });
}

/** Where those who miss something in the expense stand today; `undefined` when nobody does. */
export async function remindersOf(notifier: Notifier, asked: AskedReminder): Promise<RemindersResponse | undefined> {
  return (await readAsked(notifier, asked))?.state;
}

/**
 * Reminds those who miss something in the expense and had no reminder today, and tells where they all stand then; `undefined` when nobody misses,
 * `unavailable` when the queue refused a message, those it took staying reminded.
 */
export async function remindMissing(notifier: Notifier, asked: AskedReminder): Promise<RemindedResponse | 'unavailable' | undefined> {
  const read = await readAsked(notifier, asked);
  if (read === undefined) {
    return undefined;
  }
  const { today, group, state, toRemind } = read;
  const { sent, failed } = await send(notifier, today, remindersTo(new Set(toRemind), asked.groupId, group));
  if (failed) {
    return 'unavailable';
  }
  // Everyone reachable is reminded now, by this request or by another in between.
  return { ...state, remindedToday: state.reachable, sent: sent.length };
}

/**
 * The pass of the planned task: reminds each member an expense has waited for since two days, then seven, and tells the logs what it did, without title nor
 * name. Forgets the old reminders along the way.
 */
export async function remindAutomatically(notifier: Notifier | undefined, now: number): Promise<void> {
  if (notifier === undefined) {
    log({ reminders: 'notifications_disabled' });
    return;
  }
  const { db } = notifier;
  const today = dayOf(now);
  // An expense changed for the last time before then waits for everyone since longer: the forgotten ones leave the pass by themselves. When there are
  // too many, each day reads the next slice: always the same ones would leave the others without a reminder.
  const [{ results: candidates }] = (await db.batch([
    db
      .prepare(
        `SELECT operations.id, operations.group_id AS groupId FROM operations JOIN revisions ON revisions.seq = operations.seq
         WHERE json_extract(operations.content, '$.entry.version') = 3 AND revisions.received_at >= ? ORDER BY operations.seq`,
      )
      .bind((today - LAST_REMINDER_DAY) * SECONDS_PER_DAY),
    db.prepare('DELETE FROM reminders WHERE day < ?').bind(today - KEPT_DAYS),
  ])) as unknown as [D1Result<{ id: OperationId; groupId: GroupId }>];
  const slices = Math.max(1, Math.ceil(candidates.length / MAX_PASS_EXPENSES));
  const start = (today % slices) * MAX_PASS_EXPENSES;
  const read = candidates.slice(start, start + MAX_PASS_EXPENSES);
  const { results: versions } = await db
    .prepare(
      `SELECT operation_id AS id, content, received_at AS receivedAt FROM revisions
       WHERE operation_id IN (SELECT value FROM json_each(?)) ORDER BY seq`,
    )
    .bind(JSON.stringify(read.map(({ id }) => id)))
    .all<{ id: OperationId; content: string; receivedAt: number | null }>();
  const due = read.flatMap(({ id, groupId }) =>
    automaticReminders(
      // A version written before its time was kept is as old as can be: it reminds nobody.
      versions
        .filter((version) => version.id === id)
        .map(({ content, receivedAt }) => ({ operation: operationOf(content), day: dayOf((receivedAt ?? 0) * 1000) })),
      today,
    ).map((reminder) => ({ ...reminder, id, groupId })),
  );
  const waiting = await readWaiting(db, [...new Set(due.map(({ groupId }) => groupId))], today - LAST_REMINDER_DAY);
  const reminders = [...waiting].flatMap(([groupId, group]) => {
    const members = new Set(
      due.flatMap(({ member, id, dueOn, groupId: ofGroup }) =>
        ofGroup === groupId &&
        !group.sent.some((reminder) => reminder.member === member && reminder.day >= dueOn && reminder.operations.has(id)) &&
        // Read again since: someone may have completed it.
        group.waitingFor.get(member)?.some((expense) => expense.id === id) === true
          ? [member]
          : [],
      ),
    );
    return remindersTo(members, groupId, group);
  });
  const { sent, messages } = await send(notifier, today, reminders);
  log({
    reminders: 'passed',
    expenses: read.length,
    due: due.length,
    members: sent.length,
    messages,
    ...(candidates.length > MAX_PASS_EXPENSES && { over: candidates.length }),
    ...([...waiting.values()].some((group) => group.withoutAddress) && { withoutAddress: true }),
  });
}
