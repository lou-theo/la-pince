import {
  canonicalJson,
  type Conflict,
  type GroupId,
  type LiveRevision,
  type MemberId,
  type Merge,
  mergeRevision,
  type Operation,
  type OperationId,
  operationSchema,
  type RejectionReason,
  type RevisionId,
  unknownMembers,
  writtenRevision,
} from '@la-pince/core';

/** A revision of the batch, as the envelope gave it: its id and the rest, judged against the schemas of the core. */
export interface BatchItem {
  readonly revisionId: RevisionId;
  readonly raw: Readonly<Record<string, unknown>>;
}

/** A revision of the batch read once, however many times it is judged: its operation, absent when it is outside the schema, and the same in canonical JSON. */
export interface ReceivedRevision {
  readonly revisionId: RevisionId;
  readonly valid: { readonly operation: Operation; readonly received: string } | undefined;
}

export function readBatch(batch: readonly BatchItem[]): ReceivedRevision[] {
  return batch.map(({ revisionId, raw }) => {
    const parsed = operationSchema.safeParse(raw);
    return { revisionId, valid: parsed.success ? { operation: parsed.data, received: canonicalJson(parsed.data) } : undefined };
  });
}

/** A revision as the database keeps it: its group, its content as written, and as received when that differs, both in canonical JSON. */
export interface StoredRevision {
  readonly groupId: GroupId;
  readonly content: string;
  readonly received: string | null;
}

/** The current state of an operation: its group, its last revision and the content of that one. */
export interface StoredOperation {
  readonly groupId: GroupId;
  readonly revisionId: RevisionId;
  readonly content: string;
}

/**
 * What the batch's revisions meet in the database: the group's members, the revisions already received and those the answers start from, and the
 * current state of each operation.
 */
export interface BatchContext {
  readonly groupId: GroupId;
  readonly members: ReadonlySet<MemberId>;
  readonly storedRevisions: ReadonlyMap<RevisionId, StoredRevision>;
  readonly storedOperations: ReadonlyMap<OperationId, StoredOperation>;
}

/** A revision to write. */
export interface RevisionWrite {
  readonly revisionId: RevisionId;
  readonly operationId: OperationId;
  /** In canonical JSON. */
  readonly content: string;
  /** As received, when that differs from `content`. */
  readonly received?: string;
  /** The current revision of the operation it was decided upon, without which it is not written. */
  readonly onto?: RevisionId;
}

export type Decision =
  | ({ readonly status: 'write' } & RevisionWrite)
  | { readonly revisionId: RevisionId; readonly status: 'duplicate' }
  | { readonly revisionId: RevisionId; readonly status: 'rejected'; readonly reason: RejectionReason }
  | {
      readonly revisionId: RevisionId;
      readonly status: 'rejected';
      readonly reason: 'not_added';
      readonly conflict: Conflict;
      /** The current revision it was compared to, absent for an operation the server does not know. */
      readonly onto?: RevisionId;
    };

/**
 * Decides, in the order sent, what becomes of each revision of a batch: written, a resend of a revision already received with the same content in
 * the same group, or rejected with its reason. A revision is judged on its own, so that one refusal never holds back the others; a revision met
 * earlier in the batch counts as received, and its operation is then as that revision left it.
 *
 * A revision that names the version it starts from (`basedOn`) is added to the current one (`mergeRevision`), or rejected with the conflict; any other
 * replaces it. An answer followed in the batch by a revision of the same expense received before was refused then, the batch being sent again: it stays
 * so, as it would otherwise be written over what came after it. `refused` holds the answers of the batch refused so far, in canonical JSON: the next answer of the same phone started from them, and
 * only what it changed itself is added.
 */
export function decideRevisions(
  batch: readonly ReceivedRevision[],
  context: BatchContext,
  refused: ReadonlyMap<RevisionId, string> = new Map(),
): Decision[] {
  const known = new Map(context.storedRevisions);
  const current = new Map(context.storedOperations);
  const notAdded = new Map(refused);
  // Operations an answer of the batch was added to: what follows it there is written only after it.
  const answered = new Set<OperationId>();
  const lastReceived = new Map(
    batch.flatMap(({ revisionId, valid }, index) =>
      valid !== undefined && context.storedRevisions.has(revisionId) ? [[valid.operation.id, index] as const] : [],
    ),
  );
  // An expense answered many times in one batch is read once from each of its contents.
  const read = new Map<string, Operation>();
  // Written by the server after the same schema: content it cannot read (written by a later version, then reverted) fails the request, which the phone
  // sends again, rather than losing the answer.
  const operationOf = (content: string): Operation => {
    const operation = read.get(content) ?? operationSchema.parse(JSON.parse(content));
    read.set(content, operation);
    return operation;
  };

  const add = (sent: LiveRevision, { revision, as }: NonNullable<LiveRevision['basedOn']>): Merge => {
    const stored = known.get(revision);
    const content = as === 'written' ? stored?.content : (stored?.received ?? stored?.content ?? notAdded.get(revision));
    const base = content === undefined ? undefined : operationOf(content);
    const now = current.get(sent.id);
    // An operation belongs to a single group, checked before: the one of the answer is enough to tell a version of another group.
    return base?.id === sent.id && 'entry' in base && now !== undefined
      ? mergeRevision(base, operationOf(now.content), sent)
      : { ok: false, conflict: { kind: 'unknown_base' } };
  };

  return batch.map(({ revisionId, valid }, index): Decision => {
    if (valid === undefined) {
      return { revisionId, status: 'rejected', reason: 'invalid_operation' };
    }
    const { operation, received } = valid;
    const stored = known.get(revisionId);
    if (stored !== undefined) {
      return stored.groupId === context.groupId && (stored.received ?? stored.content) === received
        ? { revisionId, status: 'duplicate' }
        : { revisionId, status: 'rejected', reason: 'revision_conflict' };
    }
    const before = current.get(operation.id);
    if (before !== undefined && before.groupId !== context.groupId) {
      return { revisionId, status: 'rejected', reason: 'operation_in_other_group' };
    }
    if (unknownMembers(operation, context.members).length > 0) {
      return { revisionId, status: 'rejected', reason: 'unknown_member' };
    }
    read.set(received, operation);
    let written = writtenRevision(operation);
    if ('entry' in operation && operation.basedOn !== undefined) {
      const merge = add(operation, operation.basedOn);
      if (!merge.ok || index < (lastReceived.get(operation.id) ?? -1)) {
        notAdded.set(revisionId, received);
        const conflict: Conflict = merge.ok ? { kind: 'other' } : merge.conflict;
        return { revisionId, status: 'rejected', reason: 'not_added', conflict, ...(before && { onto: before.revisionId }) };
      }
      written = merge.operation;
      answered.add(operation.id);
    }
    const content = canonicalJson(written);
    read.set(content, written);
    known.set(revisionId, { groupId: context.groupId, content, received });
    current.set(operation.id, { groupId: context.groupId, revisionId, content });
    return {
      revisionId,
      status: 'write',
      operationId: operation.id,
      content,
      ...(received !== content && { received }),
      ...(before && answered.has(operation.id) && { onto: before.revisionId }),
    };
  });
}
