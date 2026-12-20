import {
  allows,
  type DebtorRequest,
  type GroupId,
  type MemberId,
  memberIdSchema,
  type RefundRequestedResponse,
  type RefundRequestsResponse,
  requestedRefunds,
} from '@la-pince/core';

import { dayOf, log, messageTo, type Notifier, operationOf, type Phone, preferencesOf, sendBatches } from './notifications.ts';

// Refund requests (docs/architecture/demande-de-remboursement.md): raw statements, as in `notifications.ts`. A creditor asks each debtor once a day at
// most, the amount computed here from the server's copy of the group, whatever the phone shows.

/** A member who asks, at an instant in milliseconds, about the members who owe them. */
export interface AskedRefunds {
  readonly groupId: GroupId;
  readonly creditor: MemberId;
  /** The instance's address, as the request gave it: the contact of a phone that has none kept. */
  readonly origin: string;
  readonly now: number;
}

interface LastRequest {
  readonly day: number;
  readonly requestedAt: number;
}

/** What the requests of a creditor are decided from, read at a single instant. */
interface CreditorRefunds {
  readonly names: ReadonlyMap<string, string>;
  readonly owed: ReadonlyMap<MemberId, number>;
  /** The phones of each member whose preferences let a refund request through. */
  readonly phones: ReadonlyMap<string, Phone[]>;
  readonly last: ReadonlyMap<string, LastRequest>;
}

async function readRefunds(db: D1Database, { groupId, creditor, origin }: AskedRefunds): Promise<CreditorRefunds> {
  const [operations, members, phones, last] = (await db.batch([
    db.prepare('SELECT content FROM operations WHERE group_id = ?').bind(groupId),
    db.prepare('SELECT id, name, settles_with AS settlesWith FROM members WHERE group_id = ?').bind(groupId),
    db
      .prepare(
        `SELECT endpoint, member_id AS member, p256dh, auth, preferences, COALESCE(origin, ?2) AS subject
         FROM subscriptions WHERE group_id = ?1`,
      )
      .bind(groupId, origin),
    db
      .prepare('SELECT debtor_id AS debtor, day, requested_at AS requestedAt FROM refund_requests WHERE group_id = ? AND creditor_id = ?')
      .bind(groupId, creditor),
  ])) as unknown as [
    D1Result<{ content: string }>,
    D1Result<{ id: string; name: string; settlesWith: string | null }>,
    D1Result<Phone & { preferences: string | null }>,
    D1Result<LastRequest & { debtor: string }>,
  ];
  const settling = members.results.map(({ id, settlesWith }) => ({
    id: memberIdSchema.parse(id),
    settlesWith: memberIdSchema.safeParse(settlesWith).data,
  }));
  const allowed = phones.results.filter(({ preferences }) => allows(preferencesOf(preferences), 'refundRequests'));
  return {
    names: new Map(members.results.map(({ id, name }) => [id, name])),
    owed: requestedRefunds({ members: settling, operations: operations.results.map(({ content }) => operationOf(content)) }, creditor),
    phones: Map.groupBy(allowed, (phone) => phone.member),
    last: new Map(last.results.map(({ debtor, day, requestedAt }) => [debtor, { day, requestedAt }])),
  };
}

const instantOf = (seconds: number): string => new Date(seconds * 1000).toISOString();

function stateOf(refunds: CreditorRefunds, debtor: MemberId, amount: number, today: number): DebtorRequest {
  const last = refunds.last.get(debtor);
  return {
    debtor,
    amount,
    reachable: refunds.phones.has(debtor),
    requestedToday: last?.day === today,
    ...(last === undefined ? {} : { lastRequestedAt: instantOf(last.requestedAt) }),
  };
}

/** Where the requests of the creditor to each member who owes them stand; `unknown_member` when the group does not have the creditor. */
export async function refundRequestsOf({ db }: Notifier, asked: AskedRefunds): Promise<RefundRequestsResponse | 'unknown_member'> {
  const refunds = await readRefunds(db, asked);
  if (!refunds.names.has(asked.creditor)) {
    return 'unknown_member';
  }
  const today = dayOf(asked.now);
  return { debtors: [...refunds.owed].map(([debtor, amount]) => stateOf(refunds, debtor, amount, today)) };
}

/**
 * Asks the debtor to pay the creditor back the amount of their suggested transfer, one message to each phone of theirs that lets it through, unless a
 * request already went today. The line that forbids another is written first: of two requests at once, one wins. When the queue takes none of the
 * messages, the line takes back the request it replaced, for the next try, and the answer is `unavailable`; when it took some, the debtor was asked.
 * `refund_not_owed` when the debtor owes the creditor nothing by the suggested transfers; `unknown_member` when the group lacks one of them.
 */
export async function requestRefund(
  { db, queue }: Notifier,
  asked: AskedRefunds & { readonly debtor: MemberId },
): Promise<RefundRequestedResponse | 'refund_not_owed' | 'unknown_member' | 'unavailable'> {
  const { groupId, creditor, debtor, now } = asked;
  const refunds = await readRefunds(db, asked);
  const creditorName = refunds.names.get(creditor);
  if (creditorName === undefined || !refunds.names.has(debtor)) {
    return 'unknown_member';
  }
  const amount = refunds.owed.get(debtor);
  if (amount === undefined) {
    return 'refund_not_owed';
  }
  const requestedAt = Math.floor(now / 1000);
  const today = dayOf(now);
  const state = stateOf(refunds, debtor, amount, today);
  const phones = refunds.phones.get(debtor);
  if (phones === undefined || state.requestedToday) {
    return { ...state, sent: false };
  }
  const key = [groupId, creditor, debtor] as const;
  // The line keeps the request it replaces, which a failed queue puts back: the one read before may be out of date, another request having replaced it since.
  const won = await db
    .prepare(
      `INSERT INTO refund_requests (group_id, creditor_id, debtor_id, day, requested_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET previous_day = day, previous_requested_at = requested_at, day = excluded.day, requested_at = excluded.requested_at
       WHERE refund_requests.day < excluded.day RETURNING 1`,
    )
    .bind(...key, today, requestedAt)
    .first();
  if (won === null) {
    // Another request went in between, unless the queue failed it since.
    const other = await db
      .prepare('SELECT day, requested_at AS requestedAt FROM refund_requests WHERE group_id = ? AND creditor_id = ? AND debtor_id = ?')
      .bind(...key)
      .first<LastRequest>();
    return other?.day === today
      ? { ...state, requestedToday: true, lastRequestedAt: instantOf(other.requestedAt), sent: false }
      : { ...state, sent: false };
  }
  const messages = phones.map((phone) =>
    messageTo(phone, groupId, phone.subject, { type: 'refund_request', groupId, creditor, creditorName, amount }),
  );
  let queued = 0;
  try {
    for (const batch of sendBatches(messages)) {
      await queue.sendBatch(batch.map((body) => ({ body })));
      queued += batch.length;
    }
  } catch (error) {
    // Before the line is set back, which may fail too: the request of the day is then lost, not silently.
    log({ refundRequest: 'not_queued', queued, error: String(error) });
    if (queued === 0) {
      await takeBack(db, [...key, today, requestedAt]);
      return 'unavailable';
    }
  }
  return { ...state, requestedToday: true, lastRequestedAt: instantOf(requestedAt), sent: true };
}

// Puts back the request the line held before this one, or removes the line when there was none; nothing when another request has replaced this one.
async function takeBack(db: D1Database, ours: readonly [GroupId, MemberId, MemberId, number, number]): Promise<void> {
  const where = 'group_id = ? AND creditor_id = ? AND debtor_id = ? AND day = ? AND requested_at = ?';
  await db.batch([
    db.prepare(`DELETE FROM refund_requests WHERE ${where} AND previous_day IS NULL`).bind(...ours),
    db
      .prepare(
        `UPDATE refund_requests SET day = previous_day, requested_at = previous_requested_at, previous_day = NULL, previous_requested_at = NULL
         WHERE ${where}`,
      )
      .bind(...ours),
  ]);
}
