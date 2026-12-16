import {
  type Balance,
  canonicalJson,
  type Change,
  changesQuerySchema,
  changesResponseSchema,
  computeBalances,
  computeEffect,
  convertTricount,
  type Emoji,
  emojiCatalogSchema,
  groupResponseSchema,
  importedEmoji,
  type ImportedOperation,
  MAX_BATCH_REVISIONS,
  type MemberId,
  type Operation,
  operationBatchResponseSchema,
  operationEffect,
  type OperationId,
  operationSchema,
  pageFollowsQuery,
} from '@la-pince/core';
import catalogData from '@la-pince/core/emoji-catalog.json' with { type: 'json' };

/** A failure the import reports and stops on: a refusal of the server, or a group read back that differs from the export. */
export class ImportError extends Error {}

export interface ImportOptions {
  /** The Tricount export, as read from its file. */
  readonly data: unknown;
  /** Where the server answers, `http://localhost:8787` for `wrangler dev`. */
  readonly serverUrl: string;
  readonly adminToken: string;
  /** The group's link token: a new one on the first import, the same one afterwards to keep the link. */
  readonly token: string;
  /** `fetch` by default; the tests put a faulty server in between. */
  readonly fetch?: (url: URL, init?: RequestInit) => Promise<Response>;
}

export interface ImportReport {
  readonly title: string;
  /** Revisions the server wrote: new or changed operations, then deletions. */
  readonly written: number;
  readonly deleted: number;
  /** Whether the import gave the group the tricount's emoji as its icon, the group having none. */
  readonly iconSet: boolean;
  /** Totals read back from the server, in cents. */
  readonly spent: number;
  readonly reimbursed: number;
  readonly balances: ReadonlyMap<MemberId, Balance>;
}

// An operation as the export wants it on the server: imported with the emoji its title gives, or the mark of one deleted.
type Imported = ImportedOperation & { readonly emoji?: Emoji };
type Content = Imported | { readonly id: OperationId; readonly title: string; readonly date: string; readonly deleted: true };

const catalog = emojiCatalogSchema.parse(catalogData);

// `recordedAt` is left out of the comparison: an operation imported before the import gave the time it was entered in Tricount is not written again
// for that time alone, which would add a version that changes nothing to the history of each one.
const COMPARED_OUT = new Set(['revisionId', 'seq', 'createdSeq', 'recordedAt']);

// What a revision says, whatever its revision id and seq: two revisions with the same content are the same state of the operation.
const contentOf = (operation: Content | Change): string =>
  canonicalJson(Object.fromEntries(Object.entries(operation).filter(([field]) => !COMPARED_OUT.has(field))));

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Buffer.from(digest).toString('hex');
}

/**
 * Overwrites the group on the server with the export: title and members by the admin route, operations by the sync API with the emoji their title
 * gives, an operation absent from the export being marked deleted; the tricount's emoji becomes the icon of a group that has none. Then reads the group back and stops at the first difference with the export, balances
 * compared to the cent.
 */
export async function importTricount(options: ImportOptions): Promise<ImportReport> {
  const group = convertTricount(options.data);
  const call = async (path: string, init?: RequestInit): Promise<unknown> => {
    const response = await (options.fetch ?? fetch)(new URL(path, options.serverUrl), init);
    const body: unknown = await response.json();
    if (!response.ok) {
      throw new ImportError(`${init?.method ?? 'GET'} ${path.replace(options.token, '<token>')}: ${String(response.status)} ${JSON.stringify(body)}`);
    }
    return body;
  };
  await call(`/api/admin/groups/${group.id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${options.adminToken}` },
    body: JSON.stringify({ title: group.title, token: options.token, members: group.members }),
  });
  // The icon is a setting of the group: given once, never overwritten by a new import.
  // shortcut: an icon chosen in the app between the read and the write is overwritten; the import being run by hand, a guarded write on the server is
  // left for when the import runs on its own.
  let iconSet = false;
  if (group.icon !== undefined && groupResponseSchema.parse(await call(`/api/groups/${options.token}`)).icon === undefined) {
    await call(`/api/groups/${options.token}`, { method: 'PATCH', body: JSON.stringify({ icon: group.icon }) });
    iconSet = true;
  }
  const readAll = async (): Promise<Map<OperationId, Change>> => {
    const current = new Map<OperationId, Change>();
    let revision: string | undefined;
    for (let since = 0, hasMore = true; hasMore;) {
      const params = { since: String(since), ...(revision === undefined ? {} : { revision }) };
      const query = changesQuerySchema.parse(params);
      const page = changesResponseSchema.parse(await call(`/api/groups/${options.token}/changes?${new URLSearchParams(params).toString()}`));
      if (!pageFollowsQuery(query, page)) {
        throw new ImportError(`page read from ${String(since)} does not follow its query`);
      }
      for (const change of page.changes) {
        current.set(change.id, change);
      }
      ({ cursor: since, hasMore } = page);
      revision = page.changes.at(-1)?.revisionId ?? revision;
    }
    return current;
  };

  const before = await readAll();
  const imported = group.operations.map((operation): Imported => {
    const emoji = importedEmoji(operation, catalog);
    return emoji === undefined ? operation : { ...operation, emoji };
  });
  const exported = new Map(imported.map((operation) => [operation.id, operation]));
  // Tricount lists the newest first: sent oldest first, operations get their `createdSeq` in the order they were entered.
  const wanted: Content[] = [
    ...imported.toReversed(),
    ...[...before.values()]
      .filter((change) => !exported.has(change.id) && !('deleted' in change))
      .map((change): Content => ({ id: change.id, title: change.title, date: change.date, deleted: true })),
  ];
  const revisions: Operation[] = [];
  // The revision each new one follows, from the group's last change: after the database is restored, an import that differs anywhere gives other
  // ids to every revision after the difference, so that a phone's cursor never names one of them in a history it did not read.
  let previous = [...before.values()].toSorted((a, b) => b.seq - a.seq)[0]?.revisionId ?? '';
  for (const content of wanted) {
    const current = before.get(content.id);
    if (current === undefined || contentOf(current) !== contentOf(content)) {
      // From the group, the content as sent and the revision it replaces: going back to an earlier state is a new revision, not taken for a resend,
      // and a revision id stays the group's own. Two imports of the same export from the same state still send the same ids, counted once.
      const sent = canonicalJson(content);
      const revisionId = await sha256(`${group.id}\n${sent}\n${current === undefined ? '' : String(current.seq)}\n${previous}`);
      revisions.push(operationSchema.parse({ ...content, revisionId }));
      previous = revisionId;
    }
  }
  let written = 0;
  for (let start = 0; start < revisions.length; start += MAX_BATCH_REVISIONS) {
    const { results } = operationBatchResponseSchema.parse(
      await call(`/api/groups/${options.token}/operations`, {
        method: 'POST',
        body: JSON.stringify({ operations: revisions.slice(start, start + MAX_BATCH_REVISIONS) }),
      }),
    );
    const rejected = results.flatMap((result) => (result.status === 'rejected' ? [`${result.revisionId}: ${result.reason}`] : []));
    if (rejected.length > 0) {
      throw new ImportError(`revisions rejected by the server: ${rejected.join(', ')}`);
    }
    // A revision another import of the same export sent meanwhile comes back as a duplicate.
    written += results.filter((result) => result.status === 'written').length;
  }

  const after = await readAll();
  const differences = [
    ...[...after.values()].flatMap((change) => (exported.has(change.id) || 'deleted' in change ? [] : [`${change.id}: not in the export`])),
    ...imported.flatMap((operation) => {
      const change = after.get(operation.id);
      return change !== undefined && contentOf(change) === contentOf(operation) ? [] : [`${operation.id}: differs from the export`];
    }),
  ];
  const effects = [...after.values()].flatMap((change) => {
    const effect = operationEffect(change);
    return effect === undefined ? [] : [effect];
  });
  const balances = computeBalances(effects);
  const expected = computeBalances(group.operations.map((operation) => computeEffect(operation.id, operation.entry)));
  for (const member of new Set([...balances.keys(), ...expected.keys()])) {
    if (balances.get(member) !== expected.get(member)) {
      differences.push(`balance of ${member}: ${String(balances.get(member))} read, ${String(expected.get(member))} from the export`);
    }
  }
  if (differences.length > 0) {
    throw new ImportError(`group read back differs from the export:\n${differences.join('\n')}`);
  }
  // An income, which no export holds yet, is neither spent nor reimbursed.
  const total = (countsAsSpending: boolean) =>
    effects
      .filter((effect) => effect.direction === 'paid' && effect.countsAsSpending === countsAsSpending)
      .reduce((sum, effect) => sum + effect.total, 0);
  return {
    title: group.title,
    written,
    deleted: revisions.filter((revision) => 'deleted' in revision).length,
    iconSet,
    spent: total(true),
    reimbursed: total(false),
    balances,
  };
}
