import { groupResponseSchema } from '@la-pince/core';

/** Tags invented for the tests, never taken from a real group: the types beside « Catégorie » by name and hue, and the tags of each type. */
export const DEMO_TAG_TYPES = [
  { id: 'event', name: 'Événement', hue: 276 },
  { id: 'place', name: 'Lieu', hue: 15 },
] as const;

export const DEMO_TAGS: readonly { readonly id: string; readonly type: string; readonly name: string; readonly archived?: boolean }[] = [
  { id: 't-groceries', type: 'category', name: 'Courses' },
  { id: 't-restaurant', type: 'category', name: 'Resto' },
  { id: 't-transport', type: 'category', name: 'Transport' },
  { id: 't-delivery', type: 'category', name: 'Livraison', archived: true },
  { id: 't-rally', type: 'event', name: 'Rallye' },
  { id: 't-lake', type: 'place', name: 'Lac d’Annecy' },
];

/** Expenses invented for the tests, by title, and the tags each carries, by type. */
export const DEMO_TAGGED: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  ['Pizzeria', { category: 't-restaurant', event: 't-rally' }],
  ['Brasserie', { category: 't-restaurant', place: 't-lake' }],
  ['Supermarché', { category: 't-groceries' }],
  ['Péage A7', { category: 't-transport', event: 't-rally' }],
  ['Pizza livrée', { category: 't-delivery' }],
];

async function send(url: URL, method: string, body: object): Promise<void> {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) {
    throw new Error(`${method} ${url.pathname} refused: ${String(response.status)} ${await response.text()}`);
  }
}

/**
 * Gives the group of `token`, through the API at `baseUrl` as the app writes them, the demo types and tags, archived ones included, and the demo
 * expenses carrying them, paid by its first member for its second; the ids being fixed, a second run changes nothing.
 */
export async function seedTags(baseUrl: string, token: string): Promise<void> {
  const api = (path: string) => new URL(`/api/groups/${token}${path}`, baseUrl);
  for (const type of DEMO_TAG_TYPES) {
    await send(api('/tag-types'), 'POST', type);
  }
  for (const { archived = false, ...tag } of DEMO_TAGS) {
    await send(api('/tags'), 'POST', tag);
    if (archived) {
      await send(api(`/tags/${tag.id}`), 'PATCH', { archived: true });
    }
  }
  const { members } = groupResponseSchema.parse(await (await fetch(api(''))).json());
  const [payer, other] = members.map((member) => member.id);
  // Operations and revisions are known across groups: their ids carry the group's, as each browser seeds its own.
  const operations = DEMO_TAGGED.map(([title, tags], index) => ({
    id: `${token}-tagged-${String(index)}`,
    revisionId: `${token}-tagged-${String(index)}-1`,
    title,
    date: '2026-11-20',
    tags,
    entry: { version: 1, kind: 'expense', payer, lines: [{ member: other, amount: 2_000 }] },
  }));
  const response = await fetch(api('/operations'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operations }),
  });
  const { results } = (await response.json()) as { results: { status: string }[] };
  // A replay answers `duplicate`, as every creation above answers a replay without changing anything.
  if (results.some((result) => result.status !== 'written' && result.status !== 'duplicate')) {
    throw new Error(`tagged expenses not written: ${JSON.stringify(results)}`);
  }
}
