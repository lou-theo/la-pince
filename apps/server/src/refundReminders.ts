import {
  allows,
  debtsOf,
  type GroupId,
  MAX_NAMED_CREDITORS,
  type MemberId,
  memberIdSchema,
  type NoticeSetting,
  type RefundReminderState,
  refundReminderStep,
} from '@la-pince/core';

import {
  dayOf,
  deliverBatch,
  log,
  messageTo,
  type NotificationEnv,
  type NotificationMessage,
  type Notifier,
  notifierOf,
  operationOf,
  type Phone,
  preferencesOf,
  type RefundPass,
  refundPassSchema,
  type Send,
  sendBatches,
} from './notifications.ts';
import { remindAutomatically } from './reminders.ts';

// Relaunch of the refunds (docs/architecture/relance-remboursements.md): raw statements and JSON lists, as in `notifications.ts`. The planned task queues
// one pass per group that has a phone subscribed; the consumer computes the group and decides, member by member, from where their relaunch stands.

/**
 * Whether the passes send their notices. Off, a pass computes and logs what it would do, writes nothing and queues nothing, so that the CPU time of the
 * passes is read on an instance before anyone receives a notice; the state of the relaunch stays empty, and the first pass that sends invites every member
 * who already owes more than the threshold.
 */
export const SEND_REFUND_REMINDERS = false;

/**
 * The planned task: the reminders of the expenses to complete, then the passes of the refunds, queued even when the reminders fail, whose error is logged
 * then thrown again, so that the run shows as failed.
 */
export async function plannedTask(notifier: Notifier | undefined, now: number, remind = remindAutomatically): Promise<void> {
  let failure: { readonly error: unknown } | undefined;
  try {
    await remind(notifier, now);
  } catch (error) {
    log({ reminders: 'failed', error: String(error) });
    failure = { error };
  }
  await queueRefundPasses(notifier, now);
  if (failure !== undefined) {
    throw failure.error;
  }
}

/** Queues the pass of the day over each group that has a phone subscribed, and tells the logs how many. */
export async function queueRefundPasses(notifier: Notifier | undefined, now: number): Promise<void> {
  if (notifier === undefined) {
    log({ refundReminders: 'notifications_disabled' });
    return;
  }
  const { results } = await notifier.db.prepare('SELECT DISTINCT group_id AS groupId FROM subscriptions').all<{ groupId: GroupId }>();
  const day = dayOf(now);
  const passes = results.map(({ groupId }): RefundPass => ({ type: 'refund_pass', groupId, day }));
  for (const batch of sendBatches(passes)) {
    await notifier.queue.sendBatch(batch.map((body) => ({ body })));
  }
  log({ refundReminders: 'queued', groups: passes.length });
}

type Step = NonNullable<ReturnType<typeof refundReminderStep>>;
type Relaunch = Exclude<Step, 'cleared'>;

const SETTING_OF: Readonly<Record<Relaunch, NoticeSetting>> = { crossed: 'belowThreshold', weekly: 'weeklyBelowThreshold' };

/** What one member's relaunch does in a pass. */
interface Decided {
  readonly member: MemberId;
  readonly step: Step;
  /** The day of their last notice before the pass, which a weekly reminder replaces. */
  readonly last?: number;
  /** The messages to their phones that let the notice through, none when it clears. */
  readonly messages: readonly NotificationMessage[];
}

// The group as one call to D1 reads it: the current operations, the members in the order they were added, the phones, the threshold and the relaunches. A
// phone subscribed before its address of the instance was kept takes the one of any other phone, only a contact for the push services.
async function readGroup(db: D1Database, groupId: GroupId) {
  const [operations, members, phones, group, states] = (await db.batch([
    db.prepare('SELECT content FROM operations WHERE group_id = ?').bind(groupId),
    db.prepare('SELECT id, name, settles_with AS settlesWith FROM members WHERE group_id = ? ORDER BY position, id').bind(groupId),
    db
      .prepare(
        `SELECT endpoint, member_id AS member, p256dh, auth, preferences,
           COALESCE(origin, (SELECT origin FROM subscriptions WHERE origin IS NOT NULL LIMIT 1)) AS subject
         FROM subscriptions WHERE group_id = ?`,
      )
      .bind(groupId),
    db.prepare('SELECT refund_threshold AS threshold FROM groups WHERE id = ?').bind(groupId),
    db.prepare('SELECT member_id AS member, since, last FROM refund_reminders WHERE group_id = ?').bind(groupId),
  ])) as unknown as [
    D1Result<{ content: string }>,
    D1Result<{ id: string; name: string; settlesWith: string | null }>,
    D1Result<Omit<Phone, 'subject'> & { subject: string | null; preferences: string | null }>,
    D1Result<{ threshold: number }>,
    D1Result<RefundReminderState & { member: string }>,
  ];
  return {
    operations: operations.results.map(({ content }) => operationOf(content)),
    members: members.results.map(({ id, name, settlesWith }) => ({
      id: memberIdSchema.parse(id),
      name,
      settlesWith: memberIdSchema.safeParse(settlesWith).data,
    })),
    phones: Map.groupBy(phones.results, (phone) => phone.member),
    threshold: group.results[0]?.threshold,
    states: new Map(states.results.map(({ member, since, last }) => [member, { since, last }])),
  };
}

/** Decides the relaunch of each member of the group on the day: a notice to those with a phone subscribed, the relaunch of the others left as it is. */
function decide(
  groupId: GroupId,
  day: number,
  group: Awaited<ReturnType<typeof readGroup>>,
  threshold: number,
): { decided: Decided[]; above: number } {
  const debts = debtsOf(group);
  const names = new Map(group.members.map(({ id, name }) => [id, name]));
  const decided = group.members.flatMap(({ id: member }): Decided[] => {
    const debt = debts.get(member);
    const state = group.states.get(member);
    const phones = group.phones.get(member);
    const step = refundReminderStep(debt?.amount ?? 0, threshold, state, day);
    const last = state === undefined ? {} : { last: state.last };
    if (step === 'cleared') {
      return [{ member, step, ...last, messages: [] }];
    }
    // A member who owes more always has a debt; one without a phone keeps their relaunch as it is, a crossing waiting for their first phone.
    if (step === undefined || phones === undefined || debt === undefined) {
      return [];
    }
    const message = {
      type: 'refund_reminder',
      groupId,
      kind: step,
      amount: debt.amount,
      // The id stands in for a name the group no longer has, which the server never lets happen.
      creditorNames: debt.creditors.slice(0, MAX_NAMED_CREDITORS).map((creditor) => names.get(creditor) ?? creditor),
      creditorCount: debt.creditors.length,
    } as const;
    const messages = phones.flatMap(({ subject, preferences, ...phone }) =>
      subject !== null && allows(preferencesOf(preferences), SETTING_OF[step]) ? [messageTo(phone, groupId, subject, message)] : [],
    );
    return [{ member, step, ...last, messages }];
  });
  const above = group.members.filter(({ id }) => (debts.get(id)?.amount ?? 0) > threshold).length;
  return { decided, above };
}

const jsonOf = (decided: readonly Decided[], step: Step) =>
  JSON.stringify(decided.filter((one) => one.step === step).map(({ member, last }) => ({ member, last: last ?? null })));

/**
 * Writes the relaunches the pass decided, then queues the notices of those it wrote. A line is written only if it is still the one read, so that a pass
 * played again the same day, the queue retrying it, sends nothing twice. When the queue fails, the lines of the members no message left for are put back
 * as they were, and the error goes up for the queue to retry the pass. A Worker stopped between the write and the queue loses the notices of the day rather
 * than sending them twice, as the reminders of the expenses to complete do.
 */
async function apply({ db, queue }: Notifier, groupId: GroupId, day: number, decided: readonly Decided[]): Promise<number> {
  const [crossed, weekly] = (await db.batch([
    db
      .prepare(
        `INSERT INTO refund_reminders (group_id, member_id, since, last) SELECT ?1, value ->> 'member', ?2, ?2 FROM json_each(?3) WHERE true
         ON CONFLICT DO NOTHING RETURNING member_id AS member`,
      )
      .bind(groupId, day, jsonOf(decided, 'crossed')),
    db
      .prepare(
        `UPDATE refund_reminders SET last = ?2
         WHERE group_id = ?1 AND (member_id, last) IN (SELECT value ->> 'member', value ->> 'last' FROM json_each(?3)) RETURNING member_id AS member`,
      )
      .bind(groupId, day, jsonOf(decided, 'weekly')),
    db
      .prepare(`DELETE FROM refund_reminders WHERE group_id = ?1 AND member_id IN (SELECT value ->> 'member' FROM json_each(?2))`)
      .bind(groupId, jsonOf(decided, 'cleared')),
  ])) as unknown as [D1Result<{ member: string }>, D1Result<{ member: string }>];
  const written = new Set([...crossed.results, ...weekly.results].map(({ member }) => member));
  const won = decided.filter(({ member, step }) => step !== 'cleared' && written.has(member));
  const left = new Set<string>();
  let queued = 0;
  try {
    for (const batch of sendBatches(won.flatMap(({ messages }) => messages))) {
      await queue.sendBatch(batch.map((body) => ({ body })));
      queued += batch.length;
      batch.forEach(({ member }) => left.add(member));
    }
  } catch (error) {
    const unsent = won.filter(({ member, messages }) => messages.length > 0 && !left.has(member));
    await db.batch([
      db
        .prepare(`DELETE FROM refund_reminders WHERE group_id = ?1 AND last = ?2 AND member_id IN (SELECT value ->> 'member' FROM json_each(?3))`)
        .bind(groupId, day, jsonOf(unsent, 'crossed')),
      db
        .prepare(
          `UPDATE refund_reminders SET last = (SELECT value ->> 'last' FROM json_each(?3) WHERE value ->> 'member' = member_id)
           WHERE group_id = ?1 AND last = ?2 AND member_id IN (SELECT value ->> 'member' FROM json_each(?3))`,
        )
        .bind(groupId, day, jsonOf(unsent, 'weekly')),
    ]);
    throw error;
  }
  return queued;
}

/**
 * The pass over one group on a day: computes what each member owes by the suggested transfers, decides their relaunch, and, when `sending`, writes it and
 * queues the notices. Tells the logs what it did in numbers alone, without a name nor an amount.
 */
export async function passRefunds(notifier: Notifier, { groupId, day }: RefundPass, sending = SEND_REFUND_REMINDERS): Promise<void> {
  const group = await readGroup(notifier.db, groupId);
  if (group.phones.size === 0 || group.threshold === undefined) {
    log({ refundReminders: 'skipped', group: groupId });
    return;
  }
  const { decided, above } = decide(groupId, day, group, group.threshold);
  const count = (step: Step) => decided.filter((one) => one.step === step).length;
  const messages = sending ? await apply(notifier, groupId, day, decided) : 0;
  log({
    refundReminders: 'passed',
    group: groupId,
    sending,
    operations: group.operations.length,
    above,
    crossed: count('crossed'),
    weekly: count('weekly'),
    cleared: count('cleared'),
    messages,
  });
}

/** Consumer of the queue: plays the passes over the groups, retried later when one fails, and hands the pushes to `deliverBatch`. */
export async function consumeBatch(batch: Pick<MessageBatch, 'messages'>, env: NotificationEnv, send: Send): Promise<void> {
  const pushes: Message[] = [];
  const notifier = notifierOf(env);
  for (const queued of batch.messages) {
    const pass = refundPassSchema.safeParse(queued.body);
    if (!pass.success) {
      pushes.push(queued);
      continue;
    }
    try {
      if (notifier === undefined) {
        log({ refundReminders: 'notifications_disabled', group: pass.data.groupId });
      } else {
        await passRefunds(notifier, pass.data);
      }
      queued.ack();
    } catch (error) {
      log({ refundReminders: 'failed', group: pass.data.groupId, attempt: queued.attempts, error: String(error) });
      queued.retry({ delaySeconds: 30 });
    }
  }
  if (pushes.length > 0) {
    await deliverBatch({ messages: pushes }, env, send);
  }
}
