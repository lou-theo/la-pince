import {
  type Change,
  type Conflict,
  type Cursor,
  cursorSchema,
  type GroupResponse,
  MAX_BATCH_REVISIONS,
  type MemberId,
  type Operation,
  type OperationId,
  operationSchema,
  type RevisionId,
  type RevisionResult,
  unknownMembers,
} from '@la-pince/core';

import type { AnswerStart } from '../model/group.ts';
import { capturesOf, type EncodedCapture, withCaptures, withoutCapture } from '../model/keptCaptures.ts';
import { keepSentCapture } from '../storage/captureCache.ts';
import {
  askPersistentStorage,
  type CompleteRead,
  currentOnly,
  type GroupDb,
  type History,
  openGroupDb,
  type Queued,
  type QueuedCapture,
  withEntryLock,
  withOutboxLock,
} from '../storage/groupDb.ts';
import { pendingRemovals } from '../storage/removalJournal.ts';
import { holdUpdate } from '../update/appUpdate.ts';
import { type CaptureToKeep, encodeCaptures } from './captures.ts';
import { type ApiClient, type CaptureError, captureUrl, type LoadError } from './client.ts';

export type GroupState =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: LoadError }
  | {
      readonly status: 'ready';
      readonly group: GroupResponse;
      /** Current revision of each operation, deleted ones included, read up to a page with `hasMore: false`. */
      readonly changes: ReadonlyMap<OperationId, Change>;
      /** Every revision of each operation of `changes`, by increasing seq, the last one being its revision in `changes`, deleted ones included. */
      readonly history: History;
      /**
       * Whether `history` holds every revision: false while the copy kept on the phone is shown and its history not read yet, or when that copy was
       * saved before the phone kept every revision, `history` then holding the current revision of each operation alone, until a read from the start.
       */
      readonly historyComplete: boolean;
      readonly cursor: Cursor;
      /** When the last complete read ended, in milliseconds since the epoch. */
      readonly readAt: number;
      /** Revisions entered on this phone and not yet acknowledged, in the order they were entered; the screens show them over `changes`. */
      readonly outbox: readonly Operation[];
      /** Who I am, as chosen on this phone; the screens check it is still a member. */
      readonly currentMember: MemberId | undefined;
      /** Why the last read failed, the group shown being the last one read in full; cleared by the next read that succeeds. */
      readonly readError?: LoadError;
    };

/** Why a revision was not queued: it names someone who is not a member of the group, or the phone could not store it. */
export type QueueError = 'unknown_member' | 'not_stored';
export type QueueResult = { readonly ok: true } | { readonly ok: false; readonly error: QueueError };

/**
 * Captures of a revision of an expense that were not kept, out of those it was given (« 2 captures sur 3 non gardées »): refused by the server (no images on the
 * instance, daily quota spent, value refused), left out past `MAX_RECEIPT_CAPTURES`, or all of them when the phone could not encode or store them.
 */
export interface CapturesNotKept {
  readonly operation: OperationId;
  readonly revision: RevisionId;
  readonly notKept: number;
  readonly total: number;
}

/** An answer to an expense to complete the server did not add to those received, which left the outbox: why, for the detail of the expense to say it. */
export interface RefusedAnswer {
  readonly operation: OperationId;
  readonly revision: RevisionId;
  readonly conflict: Conflict;
}

export interface GroupStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => GroupState;
  /**
   * Reads the group and every change since the last read; a call during a read waits for that read. The first call shows the copy kept on this
   * phone, if any, before asking the server.
   */
  readonly load: () => Promise<void>;
  /**
   * Queues a revision on the phone with the instant it was recorded, shows it at once over the server's copy, then tries to send the outbox. The
   * captures of a receipt it brings are encoded once, cited by the revision after those it cites already, and sent before it; the phone short of
   * room for them, the revision is queued without them. `unkept` counts captures of the receipt the screen could not bring (past the most a revision
   * cites, not reduced), told with those not kept here.
   */
  readonly enqueue: (operation: Operation, captures?: readonly CaptureToKeep[], unkept?: number) => Promise<QueueResult>;
  /**
   * Captures not kept since the last `dismissCapturesNotKept`, one report per revision in the order they were found, for the screen to tell and then
   * dismiss; the same array until it changes.
   */
  readonly capturesNotKept: () => readonly CapturesNotKept[];
  readonly dismissCapturesNotKept: () => void;
  /**
   * The answers refused while the screen that sent them waited, the last one of each expense, told once a read has brought the expense as it is now;
   * the same array until it changes. One sent later, the server not having answered at once, is refused without notice
   * (docs/decisions/depense-a-completer.md).
   */
  readonly refusedAnswers: () => readonly RefusedAnswer[];
  /** Forgets the refusals, and the answers still waited for, but those of the expense whose detail is on screen: all of them without one. */
  readonly keepAnswersOf: (operation: OperationId | undefined) => void;
  /** Sends the outbox, then reads what changed. */
  readonly sync: () => Promise<void>;
  /**
   * Syncs now, then on the way back of the network, when the app comes back to the foreground and every 30 s while it is visible, a failed send
   * being tried again sooner with a growing wait; gives the function that stops it all.
   */
  readonly start: () => () => void;
  /** Remembers who I am on this phone. */
  readonly chooseMember: (member: MemberId) => void;
  /**
   * Shows the group a route that edits it answered (title, members), then reads it again with its changes. A read that started before keeps this
   * group when it ends: it would otherwise bring back the members as they were, and an expense on a member just added would be refused.
   */
  readonly applyGroup: (group: GroupResponse) => void;
  /** Reads the group again once the read running now, if any, is done: that one may have fetched it before what is to be seen. */
  readonly reread: () => Promise<void>;
}

type PassResult = 'empty' | 'sent' | 'failed';

// Answers that keep a capture out for good: the revision goes without it. Any other failure stops the pass, the revision waiting.
const NOT_KEPT: ReadonlySet<CaptureError> = new Set(['photos_disabled', 'photos_unavailable', 'invalid_request']);

/** Whether two entries of the outbox are the same: a key names one revision, which only ever loses a capture the server did not keep. */
const sameEntry = (a: Queued, b: Queued | undefined) => a.key === b?.key && capturesOf(a.operation).length === capturesOf(b.operation).length;

/**
 * Most answers to an expense to complete in one batch. The server compares each with the version it starts from and the current one: about 0.7 ms
 * for an expense of 100 dishes, measured under Node, out of the 10 ms of computation a request has on the free plan of Cloudflare.
 */
const MAX_BATCH_ANSWERS = 5;

const isAnswer = ({ operation }: Queued) => 'entry' in operation && operation.basedOn !== undefined;

/** The first entries of the outbox that go in one batch. */
function nextBatch(outbox: readonly Queued[]): readonly Queued[] {
  let answers = 0;
  const end = outbox.findIndex((entry, index) => index === MAX_BATCH_REVISIONS || (isAnswer(entry) && (answers += 1) > MAX_BATCH_ANSWERS));
  return end === -1 ? outbox : outbox.slice(0, end);
}

const start = cursorSchema.parse(0);
const SYNC_INTERVAL = 30_000;
const FIRST_RETRY = 1_000;

/**
 * The group of one link, read by the screens through `useSyncExternalStore` and kept on the phone by `openDb`. A read is published and saved only
 * once complete (a page with `hasMore: false`): balances computed from part of the changes would leave operations out. Without storage (refused,
 * private browsing), the group and its outbox live in memory only, and `hold` keeps a new version of the app from reloading the page meanwhile.
 */
export function createGroupStore(
  client: ApiClient,
  token: string,
  openDb: () => Promise<GroupDb> = () => openGroupDb(token),
  hold: () => () => void = holdUpdate,
): GroupStore {
  let state: GroupState = { status: 'loading' };
  const listeners = new Set<() => void>();
  let reading: Promise<void> | undefined;
  let currentMember: MemberId | undefined;
  let chosen = false;
  let outbox: readonly Queued[] = [];
  // Keys of the outbox kept in memory, without storage, and the captures of its revisions.
  let memoryKey = 0;
  const memoryCaptures = new Map<number, QueuedCapture[]>();
  let notKept: readonly CapturesNotKept[] = [];
  // Answers entered on this screen and not answered yet; those refused, until a read brings the expense as it is now; then those told.
  const awaited = new Map<RevisionId, OperationId>();
  let untold: readonly RefusedAnswer[] = [];
  let refused: readonly RefusedAnswer[] = [];
  // What each answer refused here started from: the server kept nothing of it, and would refuse the next one for starting from it.
  const refusedStarts = new Map<RevisionId, AnswerStart>();
  // Answers that hold, as sent, something of one refused: compared with them, the next one may be refused over a change the group never saw.
  const unseen = new Set<RevisionId>();
  let persistenceAsked = false;
  const db = openDb().catch(() => undefined);
  // Opened and read once, before the first read from the server.
  let restored: Promise<void> | undefined;
  const restoreOnce = () => (restored ??= restore());
  // Whether the last read published was also saved on the phone.
  let lastReadSaved = false;
  let flushing: Promise<boolean> | undefined;
  // Counts the calls of `flush`, so that one that comes during a pass makes it run again.
  let flushRequests = 0;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  // Counts the groups applied from an edit, so that a read started before one does not publish the group it fetched earlier.
  let applied = 0;

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const publish = (next: GroupState) => {
    state = next;
    notify();
  };
  // One report per revision not yet dismissed: captures left out when queued and others refused when sent add up, out of all those it was given,
  // the most of the totals told (those left out count only when queued).
  const reportNotKept = (report: CapturesNotKept) => {
    const earlier = notKept.find((kept) => kept.revision === report.revision);
    const merged =
      earlier === undefined ? report : { ...report, notKept: earlier.notKept + report.notKept, total: Math.max(earlier.total, report.total) };
    notKept = [...notKept.filter((kept) => kept !== earlier), merged];
    notify();
  };
  /** Told with the read that follows them, in the same publication. */
  const tellRefused = () => {
    if (untold.length > 0) {
      refused = [...new Map([...refused, ...untold].map((answer) => [answer.operation, answer])).values()];
      untold = [];
    }
  };
  /** An answer whose form opened on one refused since: it says again what that one said, and starts from where it did. */
  const fromKeptVersion = (operation: Operation): Operation => {
    if (!('entry' in operation) || operation.basedOn === undefined) {
      return operation;
    }
    let basedOn = operation.basedOn;
    for (let earlier = refusedStarts.get(basedOn.revision); earlier !== undefined; earlier = refusedStarts.get(basedOn.revision)) {
      basedOn = earlier;
    }
    return { ...operation, basedOn };
  };
  /** Why an answer was not added, as the group can tell it; notes what the next ones need to know of it. */
  const conflictOf = (operation: Operation, result: RevisionResult | undefined): Conflict | undefined => {
    if (!('entry' in operation) || operation.basedOn === undefined) {
      return undefined;
    }
    const fromUnseen = operation.basedOn.as === 'sent' && unseen.has(operation.basedOn.revision);
    const conflict = result?.status === 'rejected' && result.reason === 'not_added' ? result.conflict : undefined;
    if (fromUnseen || conflict !== undefined) {
      unseen.add(operation.revisionId);
    } else {
      unseen.delete(operation.revisionId);
    }
    if (conflict === undefined) {
      // Refused earlier, kept in the outbox by a storage that failed, and written by its resend.
      refusedStarts.delete(operation.revisionId);
      return undefined;
    }
    refusedStarts.set(operation.revisionId, operation.basedOn);
    return fromUnseen ? { kind: 'other' } : conflict;
  };
  const queued = () => outbox.map((entry) => entry.operation);
  // An outbox kept in memory is lost with the page: a new version waits for it to be sent, until the group's screen is left.
  let memoryHold: (() => void) | undefined;
  let left = false;
  const holdMemoryOutbox = () => {
    if (!left && memoryKey > 0 && outbox.length > 0) {
      memoryHold ??= hold();
    } else {
      memoryHold?.();
      memoryHold = undefined;
    }
  };
  const publishOutbox = () => {
    holdMemoryOutbox();
    if (state.status === 'ready') {
      publish({ ...state, outbox: queued() });
    }
  };

  async function restore(): Promise<void> {
    const opened = await db;
    const [copy, member, stored] = await Promise.all([opened?.loadCopy(), opened?.loadCurrentMember(), opened?.loadOutbox()]).catch(
      () => [undefined, undefined, undefined] as const,
    );
    // A choice made meanwhile (the one who just created the group) is newer than the copy.
    if (!chosen) {
      currentMember = member;
    }
    outbox = stored ?? [];
    if (copy !== undefined) {
      publish({ status: 'ready', ...copy, history: currentOnly(copy.changes), historyComplete: false, outbox: queued(), currentMember });
      // Read once the copy is on screen, which reading every revision would delay.
      await showStoredCopy();
    }
  }

  async function save(completed: CompleteRead): Promise<GroupState> {
    // Built once the saves are done, for who I am or the outbox may have changed meanwhile.
    const inMemory = (): GroupState => ({
      status: 'ready',
      group: completed.group,
      changes: completed.known,
      history: completed.history,
      historyComplete: true,
      cursor: completed.cursor,
      readAt: Date.now(),
      outbox: queued(),
      currentMember,
    });
    const opened = await db;
    lastReadSaved = false;
    if (opened === undefined) {
      return inMemory();
    }
    try {
      const saved = await opened.saveRead(completed);
      lastReadSaved = true;
      if (!persistenceAsked) {
        persistenceAsked = true;
        void askPersistentStorage().catch(() => undefined);
      }
      return { status: 'ready', ...saved, outbox: queued(), currentMember };
    } catch {
      // Not saved (storage full, database closed by a newer version of the app, until the app reloads): the read still shows, and the next save
      // that finds the stored copy short of where it started writes the whole copy.
      return inMemory();
    }
  }

  async function read(): Promise<GroupState> {
    const appliedBefore = applied;
    await restoreOnce();
    const group = await client.fetchGroup(token);
    if (!group.ok) {
      return { status: 'error', error: group.error };
    }
    let known = new Map(state.status === 'ready' ? state.changes : []);
    let history = new Map(state.status === 'ready' ? state.history : []);
    let since = state.status === 'ready' ? state.cursor : start;
    let reset = false;
    let cursor = since;
    // The revision received at the cursor, which the server checks to tell a database restored behind it.
    let revision = since === start ? undefined : [...known.values()].find((change) => change.seq === since)?.revisionId;
    const changes: Change[] = [];
    // Drops the copy and reads it all again; the outbox stays.
    const restart = () => {
      known = new Map();
      history = new Map();
      since = start;
      reset = true;
      cursor = start;
      revision = undefined;
      changes.length = 0;
    };
    // A copy that lacks the change at its cursor cannot name it; one at 0 that holds changes is of an older format (`loadCopy`); one without its
    // whole history would keep it short for good. All are read again whole, an operation the server no longer has leaving the phone too.
    if (since === start ? known.size > 0 : revision === undefined || state.status !== 'ready' || !state.historyComplete) {
      restart();
    }
    for (;;) {
      const page = await client.fetchChanges(token, cursor, revision);
      if (!page.ok) {
        // The database was restored behind our cursor: what the copy holds past the restored point no longer exists. Once only.
        if (page.error === 'unknown_cursor' && since !== start) {
          restart();
          continue;
        }
        return { status: 'error', error: page.error === 'unknown_cursor' ? 'unexpected' : page.error };
      }
      for (const change of page.value.changes) {
        changes.push(change);
        known.set(change.id, change);
        history.set(change.id, [...(history.get(change.id) ?? []), change]);
      }
      cursor = page.value.cursor;
      revision = page.value.changes.at(-1)?.revisionId ?? revision;
      if (!page.value.hasMore) {
        // An edit answered meanwhile has the later group: saved in its place, the copy keeps it should the next read fail.
        const latest = applied !== appliedBefore && state.status === 'ready' ? state.group : group.value;
        return save({ group: latest, since, changes, cursor, known, history, reset });
      }
    }
  }

  function load(): Promise<void> {
    if (reading === undefined) {
      if (state.status === 'error') {
        publish({ status: 'loading' });
      }
      const appliedBefore = applied;
      reading = read()
        // A group already shown stays on screen when a read fails, with the error beside it.
        .then((next) => {
          if (next.status === 'ready') {
            tellRefused();
          }
          if (state.status === 'ready' && next.status === 'error') {
            publish({ ...state, readError: next.error });
          } else if (state.status === 'ready' && next.status === 'ready' && applied !== appliedBefore) {
            publish({ ...next, group: state.group });
          } else {
            publish(next);
          }
        })
        .finally(() => {
          reading = undefined;
        });
    }
    return reading;
  }

  async function reread(): Promise<void> {
    await reading;
    await load();
  }

  async function removeFromOutbox(keys: readonly number[]): Promise<void> {
    if (keys.length === 0) {
      return;
    }
    await (await db)?.removeFromOutbox(keys);
    outbox = outbox.filter((entry) => !keys.includes(entry.key));
    for (const key of keys) {
      memoryCaptures.delete(key);
    }
    publishOutbox();
  }

  async function loadCaptures(opened: GroupDb | undefined, key: number): Promise<readonly QueuedCapture[]> {
    return opened === undefined ? (memoryCaptures.get(key) ?? []) : opened.loadCaptures(key);
  }

  async function settleCapture(opened: GroupDb | undefined, operation: OperationId, capture: QueuedCapture, kept: boolean): Promise<void> {
    const { entry, position, version } = capture;
    if (opened !== undefined) {
      await opened.settleCapture(entry, position, kept);
      return;
    }
    const status = kept ? 'sent' : 'dropped';
    memoryCaptures.set(
      entry,
      (memoryCaptures.get(entry) ?? []).map((other) => (other.position === position ? { entry, position, version, status } : other)),
    );
    if (!kept) {
      outbox = outbox.map((waiting) =>
        waiting.operation.id === operation ? { key: waiting.key, operation: withoutCapture(waiting.operation, version) } : waiting,
      );
    }
  }

  /**
   * Sends the captures each revision of `batch` brought before the revisions: a capture the server refuses is marked so and leaves the revisions
   * of the outbox before their first send, which go without it (docs/decisions/captures-stockage.md, point d). Gives false on any other failure,
   * which leaves the batch waiting, the captures answered staying so.
   */
  async function sendCaptures(opened: GroupDb | undefined, batch: readonly Queued[]): Promise<boolean> {
    let dropped = false;
    try {
      for (const { key, operation } of batch) {
        // Most revisions bring no capture: not looked up.
        if (capturesOf(operation).length === 0) {
          continue;
        }
        const brought = await loadCaptures(opened, key);
        for (const capture of brought.filter((answered) => answered.status === 'pending')) {
          const answer = await client.sendCapture(token, operation.id, capture.version, capture.value);
          if (!answer.ok && !NOT_KEPT.has(answer.error)) {
            return false;
          }
          await settleCapture(opened, operation.id, capture, answer.ok);
          if (!answer.ok) {
            dropped = true;
            // Told at once, a later capture of the revision possibly waiting for the network.
            reportNotKept({ operation: operation.id, revision: operation.revisionId, notKept: 1, total: brought.length });
          }
        }
      }
      return true;
    } finally {
      if (dropped) {
        // The revisions without the captures refused, as stored, so that the screens and the send see them so.
        if (opened !== undefined) {
          outbox = await opened.loadOutbox();
        }
        publishOutbox();
      }
    }
  }

  /**
   * Sends the outbox by batches, in the order of entry, one request at a time and without merging revisions of one operation: an old revision
   * arriving after a newer one would win. Each revision leaves the outbox once answered: refused ones at once, without notice (docs/decisions/conflits-hors-ligne.md);
   * written ones and resends once a read made after the send has brought the server's copy, and saved it on the phone, so that the operation never
   * disappears from the screen in between, nor from the copy the app opens on. Gives whether the outbox is empty, and whether that took a read.
   */
  async function pass(): Promise<PassResult> {
    const opened = await db;
    let sent = false;
    for (;;) {
      if (opened !== undefined) {
        // Read again under the lock: another window may have sent part of it.
        const stored = await opened.loadOutbox();
        if (outbox.some((entry) => !stored.some((kept) => kept.key === entry.key))) {
          await showStoredCopy();
        }
        // Most often the entries shown already, an entry just queued included: published again, they would make the screens compute the group's
        // balances again right after the entry shows.
        if (stored.length !== outbox.length || stored.some((entry, index) => !sameEntry(entry, outbox[index]))) {
          outbox = stored;
          publishOutbox();
        }
      }
      const keys = nextBatch(outbox).map((entry) => entry.key);
      if (keys.length === 0) {
        return sent ? 'sent' : 'empty';
      }
      if (!(await sendCaptures(opened, outbox.slice(0, keys.length)))) {
        return 'failed';
      }
      // Read again: a capture refused has left some of them.
      const batch = outbox.filter((entry) => keys.includes(entry.key));
      const answer = await client.sendOperations(
        token,
        batch.map((entry) => entry.operation),
      );
      if (!answer.ok) {
        return 'failed';
      }
      // Before anything else is waited for: an answer entered meanwhile starts from what is kept.
      const conflicts = batch.map(({ operation }, index) => conflictOf(operation, answer.value[index]));
      await removeFromOutbox(batch.filter((_, index) => answer.value[index]?.status === 'rejected').map((entry) => entry.key));
      // A read that started before the send may have missed it: wait for it, then read again.
      await reading;
      untold = [
        ...untold,
        ...answer.value.flatMap((result, index): RefusedAnswer[] => {
          const awaitedOn = awaited.get(result.revisionId);
          awaited.delete(result.revisionId);
          const conflict = conflicts[index];
          return awaitedOn === undefined || conflict === undefined ? [] : [{ operation: awaitedOn, revision: result.revisionId, conflict }];
        }),
      ];
      await load();
      if (state.status !== 'ready' || state.readError !== undefined || (opened !== undefined && !lastReadSaved)) {
        // Written but not read back, or not saved: sent again next time, the server answering `duplicate`.
        return 'failed';
      }
      await removeFromOutbox(batch.map((entry) => entry.key));
      sent = true;
    }
  }

  /**
   * The window that sent part of the outbox saved the server's copy holding it before taking it out: shown here too, so that the operation never
   * leaves the screen, even when this window cannot read the server.
   */
  async function showStoredCopy(): Promise<void> {
    const appliedBefore = applied;
    const copy = await (await db)?.loadFullCopy().catch(() => undefined);
    if (copy === undefined || state.status !== 'ready' || copy.cursor < state.cursor) {
      return;
    }
    if (copy.readAt === state.readAt && copy.cursor === state.cursor) {
      // The save on screen, read again for its history: its operations kept, so that the screens do not compute the balances again.
      publish({ ...state, history: copy.history, historyComplete: copy.historyComplete });
    } else {
      // An edit answered while the copy was read has the later group.
      publish({ ...state, ...copy, group: applied === appliedBefore ? copy.group : state.group });
    }
  }

  /** One sender for every window of the group: the lock of its database, held for a whole pass. */
  async function exclusive(run: () => Promise<PassResult>) {
    const opened = await db;
    return opened === undefined ? run() : withOutboxLock(opened.name, run);
  }

  function scheduleRetry() {
    failures += 1;
    clearTimeout(retry);
    if (started) {
      retry = setTimeout(() => void sync(), Math.min(SYNC_INTERVAL, FIRST_RETRY * 2 ** (failures - 1)));
    }
  }

  /** Gives whether a read followed what was sent. */
  function flush(): Promise<boolean> {
    flushRequests += 1;
    if (flushing !== undefined) {
      return flushing;
    }
    flushing = (async () => {
      let readBack = false;
      for (;;) {
        const requests = flushRequests;
        const result = await exclusive(pass).catch(() => 'failed' as const);
        if (result === 'failed') {
          // What is still in the outbox leaves it later, without notice.
          awaited.clear();
          scheduleRetry();
          return readBack;
        }
        readBack ||= result === 'sent';
        if (flushRequests === requests) {
          failures = 0;
          clearTimeout(retry);
          return readBack;
        }
      }
    })().finally(() => {
      flushing = undefined;
    });
    return flushing;
  }

  async function sync(): Promise<void> {
    await restoreOnce();
    if (!(await flush())) {
      await load();
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    capturesNotKept: () => notKept,
    dismissCapturesNotKept() {
      if (notKept.length > 0) {
        notKept = [];
        notify();
      }
    },
    refusedAnswers: () => refused,
    keepAnswersOf(operation) {
      for (const [revision, answered] of awaited) {
        if (answered !== operation) {
          awaited.delete(revision);
        }
      }
      untold = untold.filter((answer) => answer.operation === operation);
      const kept = refused.filter((answer) => answer.operation === operation);
      if (kept.length < refused.length) {
        refused = kept;
        notify();
      }
    },
    load,
    sync,
    async enqueue(entered, captures = [], unkept = 0) {
      // The server would refuse it: checked before queuing, so that the person can still change it.
      if (state.status === 'ready' && unknownMembers(entered, new Set(state.group.members.map((member) => member.id))).length > 0) {
        return { ok: false, error: 'unknown_member' };
      }
      // Set once, before the outbox, so that a resend carries the same revision. Left out when the clock gives an instant the schema refuses (a year
      // past 9999): the server would refuse the revision, and the change would be lost without notice.
      const stamped = { ...entered, recordedAt: new Date().toISOString() };
      const plain = fromKeptVersion(operationSchema.safeParse(stamped).success ? stamped : entered);
      // Encoded once: the outbox sends these very bytes, under the version the revision cites.
      const encoded = captures.length === 0 ? [] : await encodeCaptures(captures).catch(() => undefined);
      const cited = withCaptures(
        plain,
        (encoded ?? []).map((capture) => capture.version),
      );
      const brought = (encoded ?? []).filter((capture) => cited.added.includes(capture.version));
      const opened = await db;
      const store = (revision: Operation, kept: readonly EncodedCapture[]) =>
        opened === undefined
          ? ++memoryKey
          : withEntryLock(opened.name, async () => {
              // Removed from this phone by another window, its database about to go: the entry would be lost with it.
              if (pendingRemovals().includes(token)) {
                throw new Error('group removed');
              }
              return opened.addToOutbox(revision, kept);
            });
      let operation = cited.operation;
      let stored = brought;
      let key: number;
      try {
        key = await store(operation, stored);
      } catch {
        if (stored.length === 0) {
          return { ok: false, error: 'not_stored' };
        }
        // No room for the captures (storage full): the expense is queued without them, which the screen tells as captures the server refused.
        operation = plain;
        stored = [];
        try {
          key = await store(operation, stored);
        } catch {
          return { ok: false, error: 'not_stored' };
        }
      }
      if (opened === undefined && stored.length > 0) {
        memoryCaptures.set(
          key,
          stored.map(({ version, value }, position) => ({ entry: key, position, version, status: 'pending', value })),
        );
      }
      // Not kept: those past the most a revision cites, and those the phone could not encode or store; one the revision cites already is kept.
      const lost = (encoded === undefined ? captures.length : cited.leftOut.length + brought.length - stored.length) + unkept;
      if (lost > 0) {
        reportNotKept({
          operation: operation.id,
          revision: operation.revisionId,
          notKept: lost,
          total: (encoded?.length ?? captures.length) + unkept,
        });
      }
      // A pass may have read the outbox again since the revision was stored.
      if (!outbox.some((entry) => entry.key === key)) {
        outbox = [...outbox, { key, operation }];
      }
      for (const [revision, answered] of awaited) {
        if (answered === operation.id) {
          awaited.delete(revision);
        }
      }
      if (isAnswer({ key, operation })) {
        awaited.set(operation.revisionId, operation.id);
      }
      untold = untold.filter((answer) => answer.operation !== operation.id);
      refused = refused.filter((answer) => answer.operation !== operation.id);
      publishOutbox();
      void flush();
      // Kept on this phone, under the addresses the server will serve them at, so that their author sees them offline; not waited for, the entry
      // showing first.
      for (const { version, value } of stored) {
        void keepSentCapture(captureUrl(token, operation.id, version), value).catch(() => undefined);
      }
      return { ok: true };
    },
    start() {
      started = true;
      left = false;
      holdMemoryOutbox();
      const wake = () => void sync();
      const wakeIfVisible = () => {
        if (document.visibilityState === 'visible') {
          wake();
        }
      };
      // `navigator.onLine` is never trusted alone: a request tells whether the server answers.
      window.addEventListener('online', wake);
      document.addEventListener('visibilitychange', wakeIfVisible);
      const interval = setInterval(wakeIfVisible, SYNC_INTERVAL);
      wake();
      return () => {
        started = false;
        left = true;
        holdMemoryOutbox();
        window.removeEventListener('online', wake);
        document.removeEventListener('visibilitychange', wakeIfVisible);
        clearInterval(interval);
        clearTimeout(retry);
      };
    },
    chooseMember(member) {
      chosen = true;
      currentMember = member;
      if (state.status === 'ready') {
        publish({ ...state, currentMember });
      }
      void db.then((opened) => opened?.saveCurrentMember(member)).catch(() => undefined);
    },
    applyGroup(group) {
      applied += 1;
      if (state.status === 'ready') {
        publish({ ...state, group });
      }
      void reread();
    },
    reread,
  };
}
