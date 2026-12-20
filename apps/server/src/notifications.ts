import { encryptNotification, vapidHeaders } from '@block65/webcrypto-web-push';
import {
  allows,
  type GroupId,
  groupIdSchema,
  isReminder,
  MAX_PUSH_NOTICES,
  type MemberId,
  memberIdSchema,
  noticesByMember,
  type NotificationPreferences,
  notificationPreferencesSchema,
  type Operation,
  type OperationId,
  operationSchema,
  pushMessageSchema,
  type RevisionId,
  sameContent,
  type SubscribeRequest,
} from '@la-pince/core';
import { z } from 'zod';

import { readJson } from './json.ts';
import { toBase64Url } from './vapid.ts';

// Raw statements throughout, so that one style serves the guarded insert and the lists, passed as one JSON parameter (`json_each`) since D1
// takes at most 100 parameters per statement. Table and column names follow `schema.ts`.

/** One push to one phone, as the queue carries it from the request that wrote the revisions to the consumer that encrypts and sends it. */
const notificationMessageSchema = z.strictObject({
  endpoint: z.string(),
  keys: z.strictObject({ p256dh: z.string(), auth: z.string() }),
  groupId: groupIdSchema,
  member: memberIdSchema,
  // The instance's address, the contact VAPID asks for (docs/architecture/notifications.md): no e-mail address to configure.
  subject: z.string(),
  message: pushMessageSchema,
});
export type NotificationMessage = z.infer<typeof notificationMessageSchema>;

/** The daily pass of the relaunch of the refunds over one group, on a UTC day, which the planned task queues for the consumer (`refundReminders.ts`). */
export const refundPassSchema = z.strictObject({ type: z.literal('refund_pass'), groupId: groupIdSchema, day: z.int() });
export type RefundPass = z.infer<typeof refundPassSchema>;

/** What the queue carries: a push to one phone, or the pass over one group. */
export type QueuedMessage = NotificationMessage | RefundPass;
type PushNotice = Extract<NotificationMessage['message'], { type: 'operations' }>['notices'][number];

/** Bindings of the notifications; an instance missing one of them runs without notifications. */
export interface NotificationEnv {
  readonly DB: D1Database;
  readonly NOTIFICATIONS?: Queue<QueuedMessage>;
  readonly VAPID_PUBLIC_KEY?: string;
  readonly VAPID_PRIVATE_KEY?: string;
}

export interface Notifier {
  readonly db: D1Database;
  readonly queue: Queue<QueuedMessage>;
  readonly publicKey: string;
}

/** What sending notifications takes, or nothing when the instance has not set it up. */
export function notifierOf(env: NotificationEnv): Notifier | undefined {
  const { DB: db, NOTIFICATIONS: queue, VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = env;
  return queue === undefined || publicKey === undefined || publicKey === '' || privateKey === undefined || privateKey === ''
    ? undefined
    : { db, queue, publicKey };
}

/** Whether the group has the member. */
export async function hasMember(db: D1Database, groupId: GroupId, member: MemberId): Promise<boolean> {
  return (await db.prepare('SELECT 1 FROM members WHERE group_id = ? AND id = ?').bind(groupId, member).first()) !== null;
}

/** Most subscriptions a group keeps: far above a group's phones, it bounds what a leaked link can make the server send for each change. */
export const MAX_GROUP_SUBSCRIPTIONS = 200;

/**
 * Saves the subscription of a phone as the member it says it is, or moves it to that member; refused when the group already holds the most. `origin`
 * is the instance's address it was asked at, kept for the messages no request asks for. Preferences replace those kept, which a request without
 * them leaves as they are.
 */
export async function saveSubscription(
  db: D1Database,
  groupId: GroupId,
  request: SubscribeRequest,
  origin: string,
): Promise<'saved' | 'unknown_member' | 'full'> {
  if (!(await hasMember(db, groupId, request.member))) {
    return 'unknown_member';
  }
  const { endpoint, keys } = request.subscription;
  const preferences = request.preferences === undefined ? null : JSON.stringify(request.preferences);
  // The count lives in the statement, so that concurrent subscriptions cannot go past the limit together.
  const result = await db
    .prepare(
      `INSERT INTO subscriptions (group_id, endpoint, member_id, p256dh, auth, origin, preferences)
       SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM subscriptions WHERE group_id = ? AND endpoint <> ?) < ?
       ON CONFLICT (group_id, endpoint) DO UPDATE
       SET member_id = excluded.member_id, p256dh = excluded.p256dh, auth = excluded.auth, origin = excluded.origin,
         preferences = COALESCE(excluded.preferences, preferences)`,
    )
    .bind(groupId, endpoint, request.member, keys.p256dh, keys.auth, origin, preferences, groupId, endpoint, MAX_GROUP_SUBSCRIPTIONS)
    .run();
  return result.meta.changes === 1 ? 'saved' : 'full';
}

/** Stops the subscription of a phone to the group; nothing to do when there is none. */
export async function deleteSubscription(db: D1Database, groupId: GroupId, endpoint: string): Promise<void> {
  await db.prepare('DELETE FROM subscriptions WHERE group_id = ? AND endpoint = ?').bind(groupId, endpoint).run();
}

/** A subscription as the statements of this file and of `reminders.ts` read it. */
export interface SubscriptionRow {
  readonly endpoint: string;
  readonly member: string;
  readonly p256dh: string;
  readonly auth: string;
}

// Read key by key: a key written by a later version, then rolled back, leaves the others as they were chosen.
const keptPreferencesSchema = z.object(notificationPreferencesSchema.shape);

/**
 * The preferences kept with a subscription, a key this version does not know left out; none, every one at its default, for a phone that never gave any,
 * or for a column it cannot read: a notification is never worth a failed send.
 */
export function preferencesOf(column: string | null): NotificationPreferences {
  if (column === null) {
    return {};
  }
  const parsed = keptPreferencesSchema.safeParse(readJson(column));
  return parsed.success ? parsed.data : {};
}

/** A subscription with the contact VAPID asks for: the instance's address it was made at, or the one of the request. */
export type Phone = SubscriptionRow & { readonly subject: string };

export const SECONDS_PER_DAY = 86_400;

/** The UTC day of an instant in milliseconds, counted since the epoch, which the limits of one a day count by. */
export const dayOf = (milliseconds: number): number => Math.floor(milliseconds / 1000 / SECONDS_PER_DAY);

/**
 * Content the server wrote after `operationSchema`, read back as is: parsing again every version of every expense would cost a reminders pass most of
 * its CPU time.
 */
export const operationOf = (content: string): Operation => JSON.parse(content) as Operation;

export function messageTo(row: SubscriptionRow, groupId: GroupId, subject: string, message: NotificationMessage['message']): NotificationMessage {
  return {
    endpoint: row.endpoint,
    keys: { p256dh: row.p256dh, auth: row.auth },
    groupId,
    member: memberIdSchema.parse(row.member),
    subject,
    message,
  };
}

/** Queues a test notification to one subscription of the group; false when the group has no subscription behind the endpoint. */
export async function queueTest(notifier: Notifier, groupId: GroupId, endpoint: string, subject: string): Promise<boolean> {
  const row = await notifier.db
    .prepare('SELECT endpoint, member_id AS member, p256dh, auth FROM subscriptions WHERE group_id = ? AND endpoint = ?')
    .bind(groupId, endpoint)
    .first<SubscriptionRow>();
  if (row === null) {
    return false;
  }
  await notifier.queue.send(messageTo(row, groupId, subject, { type: 'test', groupId }));
  return true;
}

// Limits of one `sendBatch` (Queues limits: 100 messages, 256 KB in all), the bytes with a margin for what the queue adds to each message.
const MAX_SEND_MESSAGES = 100;
const MAX_SEND_BYTES = 200_000;

const byteLength = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/** Splits the messages into the batches `sendBatch` takes, in order. */
export function sendBatches<Message extends QueuedMessage>(messages: readonly Message[]): Message[][] {
  const batches: Message[][] = [];
  let bytes = 0;
  for (const message of messages) {
    const size = byteLength(message);
    const last = batches.at(-1);
    if (last === undefined || last.length === MAX_SEND_MESSAGES || bytes + size > MAX_SEND_BYTES) {
      batches.push([message]);
      bytes = size;
    } else {
      last.push(message);
      bytes += size;
    }
  }
  return batches;
}

// Every message is padded to this size before encryption, so that its length tells the push service nothing of its content. It stays under
// what the push service of Firefox on Android takes: it relays the body to FCM in base64, with fields of its own, within 4096 bytes
// (autopush-rs, `FcmClient::send`), which a body of 4096 bytes, the library's padding, goes past. 2800 bytes make a body of 2903, 3871 in
// base64, about 150 bytes under that limit.
export const MAX_PUSH_BYTES = 2800;

// Drops the last notices until the message fits: a title in control characters weighs six bytes a character once in JSON. One notice always
// fits (a title of 100 characters, a name of 50 and two ids of 64, under 1 200 bytes), and `count` still tells how many there were.
function fitted(notices: readonly PushNotice[]): PushNotice[] {
  const kept = [...notices];
  // The other fields of the message (type, group, count) weigh under 150 bytes.
  while (kept.length > 1 && byteLength(kept) > MAX_PUSH_BYTES - 150) {
    kept.pop();
  }
  return kept;
}

// Content written by the server after `operationSchema`, parsed again all the same: a notification is never worth a wrong read.
const parseOperation = (content: string): Operation => operationSchema.parse(JSON.parse(content));

/**
 * Queues one message to each phone of each member the revisions just written concern (`noticesByMember`), with the notices its preferences let through,
 * and returns how many. Reads the revisions back from the database, with the version of each operation before them, so that the request that wrote
 * them answers first.
 * Called once per request, with every revision it wrote. When another request wrote a revision of an operation in between, what this one wrote before
 * it is left out, so that a completion the other request told is not told twice.
 */
export async function queueNotifications(notifier: Notifier, groupId: GroupId, revisionIds: readonly RevisionId[], subject: string): Promise<number> {
  const { db } = notifier;
  const { results: writtenRows } = await db
    .prepare(
      `SELECT seq, content, json_extract(received, '$.basedOn') IS NOT NULL AS answer FROM revisions
       WHERE group_id = ? AND revision_id IN (SELECT value FROM json_each(?)) ORDER BY seq`,
    )
    .bind(groupId, JSON.stringify(revisionIds))
    .all<{ seq: number; content: string; answer: number }>();
  const rows = writtenRows.map(({ seq, content, answer }) => ({ seq, operation: parseOperation(content), answer: answer === 1 }));
  if (rows.every(({ operation }) => operation.author === undefined)) {
    return 0;
  }
  const lastSeqs = Object.fromEntries(rows.map(({ seq, operation }) => [operation.id, seq]));
  // SQLite takes the bare column `content` from the row of `MAX(seq)`: the last revision of each operation another request wrote before the last
  // one of this request.
  const { results: previousRows } = await db
    .prepare(
      `SELECT content, MAX(seq) AS seq FROM revisions
       WHERE group_id = ?1 AND operation_id IN (SELECT key FROM json_each(?2)) AND seq < (SELECT value FROM json_each(?2) WHERE key = operation_id)
         AND revision_id NOT IN (SELECT value FROM json_each(?3)) GROUP BY operation_id`,
    )
    .bind(groupId, JSON.stringify(lastSeqs), JSON.stringify(revisionIds))
    .all<{ seq: number; content: string }>();
  const previousSeqs = new Map<OperationId, number>();
  const previous = new Map<OperationId, Operation>();
  for (const { seq, content } of previousRows) {
    const operation = parseOperation(content);
    previousSeqs.set(operation.id, seq);
    previous.set(operation.id, operation);
  }
  const last = new Map(previous);
  const written: Operation[] = [];
  for (const { seq, operation, answer } of rows) {
    const before = last.get(operation.id);
    if (seq > (previousSeqs.get(operation.id) ?? 0)) {
      last.set(operation.id, operation);
      // An answer someone had already given the same changes nothing: nobody is told.
      if (!(answer && before !== undefined && sameContent(before, operation))) {
        written.push(operation);
      }
    }
  }
  const [{ results: subscriptionRows }, { results: memberRows }] = await Promise.all([
    db
      .prepare('SELECT endpoint, member_id AS member, p256dh, auth, preferences FROM subscriptions WHERE group_id = ?')
      .bind(groupId)
      .all<SubscriptionRow & { preferences: string | null }>(),
    db.prepare('SELECT id, name FROM members WHERE group_id = ?').bind(groupId).all<{ id: string; name: string }>(),
  ]);
  if (subscriptionRows.length === 0) {
    return 0;
  }
  const phones = Map.groupBy(subscriptionRows, (row) => row.member);
  // Every subscribed member, so that a phone that wants the other expenses of the group is told about them.
  const notices = noticesByMember(
    previous,
    written,
    [...phones.keys()].map((member) => memberIdSchema.parse(member)),
  );
  const names = new Map(memberRows.map((row) => [row.id, row.name]));
  const messages = [...notices].flatMap(([member, memberNotices]) =>
    (phones.get(member) ?? []).flatMap(({ preferences, ...row }) => {
      const chosen = preferencesOf(preferences);
      const allowed = memberNotices.filter((notice) => allows(chosen, notice.setting));
      return allowed.length === 0
        ? []
        : [
            messageTo(row, groupId, subject, {
              type: 'operations',
              groupId,
              count: allowed.length,
              // The id stands in for a name the group no longer has, which the server never lets happen: an author is checked against the members.
              notices: fitted(
                allowed
                  .slice(0, MAX_PUSH_NOTICES)
                  .map(({ kind, operationId, title, author }) => ({ kind, operationId, title, author, authorName: names.get(author) ?? author })),
              ),
            }),
          ];
    }),
  );
  for (const batch of sendBatches(messages)) {
    await notifier.queue.sendBatch(batch.map((body) => ({ body })));
  }
  return messages.length;
}

/** Writes one line to the Worker's logs, which `wrangler tail` shows. */
export function log(line: Readonly<Record<string, unknown>>): void {
  // eslint-disable-next-line no-console -- the console is where a Worker's logs go.
  console.log(JSON.stringify(line));
}

/** Sends a request: `fetch`, played by the tests. */
export type Send = (endpoint: string, init: RequestInit) => Promise<Response>;

/**
 * The topic of a reminder (RFC 8030, section 5.4): the push service drops the one still waiting for the phone when the next of the same group arrives,
 * which counts every expense again. Nothing for any other message, each telling something of its own. The push service reads it: the secret it does not
 * have, drawn by each phone, keeps it from telling the group, or that two phones share one.
 */
async function topicOf({ groupId, keys, message }: NotificationMessage): Promise<string | undefined> {
  if (!isReminder(message)) {
    return undefined;
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`reminder ${groupId} ${keys.auth}`));
  // 24 bytes make the 32 characters of base64url a topic may have at most.
  return toBase64Url(new Uint8Array(digest, 0, 24));
}

type Outcome = 'sent' | 'gone' | 'refused' | 'retry' | 'invalid';

async function pushRequest(message: NotificationMessage, vapid: { subject: string; publicKey: string; privateKey: string }): Promise<RequestInit> {
  const subscription = { endpoint: message.endpoint, expirationTime: null, keys: message.keys };
  const json = new TextEncoder().encode(JSON.stringify(message.message));
  // Padded with spaces, which JSON reads past, rather than by the library, which pads every record to 4096 bytes.
  const plaintext = new Uint8Array(Math.max(MAX_PUSH_BYTES, json.byteLength)).fill(0x20);
  plaintext.set(json);
  const [{ headers }, body, topic] = await Promise.all([
    vapidHeaders(subscription, vapid),
    encryptNotification(subscription, plaintext, { pad: false }),
    topicOf(message),
  ]);
  return {
    method: 'post',
    // A day, then the push service drops it: a phone off for longer catches up when the app opens.
    headers: {
      ...headers,
      ttl: '86400',
      urgency: 'normal',
      ...(topic === undefined ? {} : { topic }),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
    },
    body,
  };
}

async function deliver(
  body: unknown,
  env: NotificationEnv,
  send: Send,
): Promise<{ outcome: Outcome; status?: number; message?: NotificationMessage; error?: string }> {
  const parsed = notificationMessageSchema.safeParse(body);
  if (!parsed.success || env.VAPID_PUBLIC_KEY === undefined || env.VAPID_PRIVATE_KEY === undefined) {
    return { outcome: 'invalid' };
  }
  const message = parsed.data;
  const vapid = { subject: message.subject, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  let payload: RequestInit;
  try {
    payload = await pushRequest(message, vapid);
  } catch (error) {
    // A phone key that is not a point of P-256, which the subscription's schema cannot check, or broken VAPID keys: it would fail again on
    // every try.
    return { outcome: 'invalid', message, error: String(error) };
  }
  let response: Response;
  try {
    response = await send(message.endpoint, payload);
  } catch (error) {
    return { outcome: 'retry', message, error: String(error) };
  }
  const { status } = response;
  if (status === 404 || status === 410) {
    // The phone gave up the subscription (app removed, permission withdrawn): every group it was subscribed to forgets it.
    await env.DB.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(message.endpoint).run();
    return { outcome: 'gone', status, message };
  }
  if (status === 429 || status >= 500) {
    return { outcome: 'retry', status, message };
  }
  return { outcome: status >= 200 && status < 300 ? 'sent' : 'refused', status, message };
}

/** Consumer of the pushes: encrypts and sends each message, forgets the subscriptions their push service says are gone, retries later on a failure of the service. */
export async function deliverBatch(batch: Pick<MessageBatch, 'messages'>, env: NotificationEnv, send: Send): Promise<void> {
  for (const queued of batch.messages) {
    const { outcome, status, message, error } = await deliver(queued.body, env, send);
    // What `wrangler tail` shows of each push: neither the endpoint, which lets anyone send to the phone, nor the content.
    log({ notification: outcome, status, group: message?.groupId, member: message?.member, attempt: queued.attempts, error });
    if (outcome === 'retry') {
      queued.retry({ delaySeconds: 30 });
    } else {
      queued.ack();
    }
  }
}
