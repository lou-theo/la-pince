import {
  type GroupId,
  groupIdSchema,
  memberIdSchema,
  operationIdSchema,
  type RevisionId,
  revisionIdSchema,
  type RevisionResult,
} from '@la-pince/core';
import { eq, type SQL, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';

import {
  type BatchContext,
  type BatchItem,
  decideRevisions,
  type Decision,
  readBatch,
  type ReceivedRevision,
  type RevisionWrite,
} from './revisions.ts';
import { members, operations, revisions } from './schema.ts';

/** Most times the revisions of a batch are judged: others who keep writing the same expense in between leave the rest to a later request. */
export const MAX_PASSES = 3;

// A batch and the versions its answers start from make up to 100 ids, passed as one JSON parameter: D1 takes at most 100 parameters per statement.
const among = (column: SQLiteColumn, ids: readonly string[]): SQL => sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;

/**
 * Reads what the batch's revisions meet in the database (`BatchContext`), at a single instant: the same batch, sent again while its first request
 * still runs, would otherwise see the state that one left without the revisions it wrote, and write a refused answer over them.
 */
export async function readBatchContext(db: D1Database, groupId: GroupId, batch: readonly ReceivedRevision[]): Promise<BatchContext> {
  const orm = drizzle(db);
  const sent = batch.flatMap(({ valid }) => (valid === undefined ? [] : [valid.operation]));
  const bases = sent.flatMap((operation) => ('entry' in operation && operation.basedOn !== undefined ? [operation.basedOn.revision] : []));
  const [memberRows, revisionRows, operationRows] = await orm.batch([
    orm.select({ id: members.id }).from(members).where(eq(members.groupId, groupId)),
    orm
      .select({ revisionId: revisions.revisionId, groupId: revisions.groupId, content: revisions.content, received: revisions.received })
      .from(revisions)
      .where(among(revisions.revisionId, [...new Set([...batch.map((item) => item.revisionId), ...bases])])),
    orm
      .select({ id: operations.id, groupId: operations.groupId, revisionId: revisions.revisionId, content: operations.content })
      .from(operations)
      .innerJoin(revisions, eq(revisions.seq, operations.seq))
      .where(among(operations.id, [...new Set(sent.map((operation) => operation.id))])),
  ]);
  return {
    groupId,
    members: new Set(memberRows.map((row) => memberIdSchema.parse(row.id))),
    storedRevisions: new Map(
      revisionRows.map(({ revisionId, content, received, ...row }) => [
        revisionIdSchema.parse(revisionId),
        { groupId: groupIdSchema.parse(row.groupId), content, received },
      ]),
    ),
    storedOperations: new Map(
      operationRows.map(({ id, content, ...row }) => [
        operationIdSchema.parse(id),
        { groupId: groupIdSchema.parse(row.groupId), revisionId: revisionIdSchema.parse(row.revisionId), content },
      ]),
    ),
  };
}

/**
 * Writes the revisions in one D1 batch, D1's transaction, and returns the seq of each revision this call wrote. A revision already received, or
 * whose operation belongs to another group, is left out, even when another request wrote it after the context was read, and so is one decided upon a
 * revision (`onto`) that is no longer the current one: the guards live in the statements, not in the reads before them.
 */
export async function writeRevisions(db: D1Database, groupId: GroupId, writes: readonly RevisionWrite[]): Promise<Map<RevisionId, number>> {
  if (writes.length === 0) {
    return new Map();
  }
  // Raw statements: Drizzle's D1 batch takes neither an `INSERT … SELECT … WHERE` nor `changes()`. Table and column names follow `schema.ts`.
  const statements = writes.flatMap(({ revisionId, operationId, content, received, onto }) => [
    db
      .prepare(
        `INSERT INTO revisions (revision_id, group_id, operation_id, content, received, received_at)
         SELECT ?1, ?2, ?3, ?4, ?5, unixepoch() WHERE NOT EXISTS (SELECT 1 FROM operations WHERE id = ?3 AND group_id <> ?2)
           AND (?6 IS NULL OR ?6 = (SELECT latest.revision_id FROM operations JOIN revisions AS latest ON latest.seq = operations.seq WHERE operations.id = ?3))
         ON CONFLICT DO NOTHING RETURNING seq`,
      )
      .bind(revisionId, groupId, operationId, content, received ?? null, onto ?? null),
    // `changes()` counts the rows of the insert just above: the current state moves only for a revision this statement pair wrote, never for a
    // replay (`last_insert_rowid()` would not tell, it keeps the last insert of the connection). The upsert's own guards, a last resort, keep it in its group and from going back.
    db
      .prepare(
        `INSERT INTO operations (id, group_id, seq, created_seq, content)
         SELECT ?, ?, seq, seq, ? FROM revisions WHERE revision_id = ? AND changes() = 1
         ON CONFLICT (id) DO UPDATE SET seq = excluded.seq, content = excluded.content
         WHERE operations.group_id = excluded.group_id AND excluded.seq > operations.seq`,
      )
      .bind(operationId, groupId, content, revisionId),
  ]);
  const results = await db.batch<{ seq: number }>(statements);
  return new Map(
    writes.flatMap((write, index) => {
      const seq = results[index * 2]?.results[0]?.seq;
      return seq === undefined ? [] : [[write.revisionId, seq] as const];
    }),
  );
}

/** What a batch came to. */
export interface Settled {
  /** The revisions written, in the order sent, those of an unfinished batch included: they are never written again, so told now or never. */
  readonly written: readonly RevisionId[];
  /** The answer to each revision, in the order sent; `undefined` when some are still to judge after `MAX_PASSES`. */
  readonly results: readonly RevisionResult[] | undefined;
}

/**
 * Judges the batch against a context read before, writes what it can, and answers each revision in the order sent. A revision left unwritten, taken by
 * a concurrent request or decided upon a version that another one replaced meanwhile, is judged again on a fresh read, as if it had come later; so is
 * an answer refused over a revision of the batch left unwritten. Only answers may go on failing, when others keep writing the same expense.
 */
export async function settleBatch(db: D1Database, batch: readonly ReceivedRevision[], context: BatchContext): Promise<Settled> {
  const results = new Map<number, RevisionResult>();
  const refused = new Map<RevisionId, string>();
  let waiting = batch.map((revision, place) => ({ ...revision, place }));
  let met = context;
  for (let pass = 1; ; pass += 1) {
    const decisions = decideRevisions(waiting, met, refused);
    const writes = decisions.filter((decision) => decision.status === 'write');
    const seqs = await writeRevisions(db, context.groupId, writes);
    const unwritten = new Set(writes.flatMap(({ revisionId }) => (seqs.has(revisionId) ? [] : [revisionId])));
    waiting = waiting.filter(({ revisionId, valid, place }, index) => {
      const result = resultOf(decisions[index], seqs, unwritten);
      if (result === undefined) {
        return true;
      }
      results.set(place, result);
      if (valid !== undefined && result.status === 'rejected' && result.reason === 'not_added') {
        refused.set(revisionId, valid.received);
      }
      return false;
    });
    if (waiting.length === 0 || pass === MAX_PASSES) {
      const inOrder = batch.flatMap((_, place) => results.get(place) ?? []);
      return {
        written: inOrder.flatMap((result) => (result.status === 'written' ? [result.revisionId] : [])),
        results: waiting.length === 0 ? inOrder : undefined,
      };
    }
    met = await readBatchContext(db, context.groupId, waiting);
  }
}

/** The answer to a revision once its pass is written, or nothing when it is to judge again. */
function resultOf(
  decision: Decision | undefined,
  seqs: ReadonlyMap<RevisionId, number>,
  unwritten: ReadonlySet<RevisionId>,
): RevisionResult | undefined {
  if (decision?.status === 'write') {
    const seq = seqs.get(decision.revisionId);
    return seq === undefined ? undefined : { revisionId: decision.revisionId, status: 'written', seq };
  }
  if (decision?.status === 'rejected' && decision.reason === 'not_added') {
    const { onto, ...result } = decision;
    return onto !== undefined && unwritten.has(onto) ? undefined : result;
  }
  return decision;
}

/** Reads the batch and its context, then settles it. */
export async function applyBatch(db: D1Database, groupId: GroupId, batch: readonly BatchItem[]): Promise<Settled> {
  const received = readBatch(batch);
  return settleBatch(db, received, await readBatchContext(db, groupId, received));
}
