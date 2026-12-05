import { type GroupId, groupIdSchema, type NewGroup, newGroupSchema } from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';

import { createGroup } from './groups.ts';
import type { Env } from './index.ts';

// The statements run against the local D1 of workerd, called from the tests: a concurrent request is played by a group written before the call.
const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc' }] });
let db: D1Database;

beforeAll(async () => {
  await server.listen();
  await server.getWorker().applyD1Migrations('DB');
  db = (await server.getWorker<Env>().getEnv()).DB;
});

afterAll(async () => {
  await server.close();
});

// Each test works under its own ids and hashes, so that tests share the database without seeing each other.
let count = 0;
const fresh = () => {
  count += 1;
  return { groupId: groupIdSchema.parse(`created${String(count)}`), tokenHash: `hash-created${String(count)}` };
};

const request: NewGroup = newGroupSchema.parse({
  title: 'Trip',
  icon: '🏔️',
  members: [
    { id: 'chloe', name: 'Chloé' },
    { id: 'paul', name: 'Paul' },
  ],
});

const groupRow = async (tokenHash: string) => db.prepare('SELECT id, title, icon FROM groups WHERE token_hash = ?').bind(tokenHash).first();
const stored = async (groupId: GroupId) =>
  (await db.prepare('SELECT id, name, position FROM members WHERE group_id = ? ORDER BY position').bind(groupId).all()).results;

describe('createGroup', () => {
  it('writes the group under the id drawn and its members in their order', async () => {
    const { groupId, tokenHash } = fresh();
    expect(await createGroup(db, groupId, tokenHash, request)).toStrictEqual({ outcome: 'created', groupId });
    expect(await groupRow(tokenHash)).toStrictEqual({ id: groupId, title: 'Trip', icon: '"🏔️"' });
    expect(await stored(groupId)).toStrictEqual([
      { id: 'chloe', name: 'Chloé', position: 0 },
      { id: 'paul', name: 'Paul', position: 1 },
    ]);
  });

  it('leaves the icon empty when none is given', async () => {
    const { groupId, tokenHash } = fresh();
    await createGroup(db, groupId, tokenHash, { title: 'Trip', members: request.members });
    expect(await groupRow(tokenHash)).toStrictEqual({ id: groupId, title: 'Trip', icon: null });
  });

  it('answers a replay with the group already created, under its first id, and writes nothing', async () => {
    const first = fresh();
    await createGroup(db, first.groupId, first.tokenHash, request);
    const second = fresh();
    const changed = newGroupSchema.parse({ title: 'Other', members: [{ id: 'chloe', name: 'Chloe' }] });
    expect(await createGroup(db, second.groupId, first.tokenHash, changed)).toStrictEqual({ outcome: 'replayed', groupId: first.groupId });
    expect(await groupRow(first.tokenHash)).toStrictEqual({ id: first.groupId, title: 'Trip', icon: '"🏔️"' });
    expect(await stored(first.groupId)).toHaveLength(2);
    expect(await stored(second.groupId)).toStrictEqual([]);
  });

  it('refuses a token held by a group that does not have the first member, and writes nothing', async () => {
    const holder = fresh();
    await createGroup(db, holder.groupId, holder.tokenHash, request);
    const other = fresh();
    const outsider = newGroupSchema.parse({ title: 'Other', members: [{ id: 'paula', name: 'Paula' }] });
    expect(await createGroup(db, other.groupId, holder.tokenHash, outsider)).toStrictEqual({ outcome: 'token_in_use' });
    expect(await stored(holder.groupId)).toHaveLength(2);
    expect(await stored(other.groupId)).toStrictEqual([]);
  });

  // Whoever sends the token can read the group anyway: the first member only tells a replay from a collision or a token sent by mistake.
  it('judges the replay on the first member of the request alone', async () => {
    const holder = fresh();
    await createGroup(db, holder.groupId, holder.tokenHash, request);
    const other = fresh();
    const second = newGroupSchema.parse({ title: 'Trip', members: [{ id: 'paul', name: 'Paul' }] });
    expect((await createGroup(db, other.groupId, holder.tokenHash, second)).outcome).toBe('replayed');
    const reversed = newGroupSchema.parse({ title: 'Trip', members: [{ id: 'zoe', name: 'Zoé' }, ...request.members] });
    expect((await createGroup(db, other.groupId, holder.tokenHash, reversed)).outcome).toBe('token_in_use');
  });

  it('finds the group a concurrent identical request wrote just before, rather than a second one', async () => {
    const winner = fresh();
    await createGroup(db, winner.groupId, winner.tokenHash, request);
    const loser = fresh();
    expect(await createGroup(db, loser.groupId, winner.tokenHash, request)).toStrictEqual({ outcome: 'replayed', groupId: winner.groupId });
    const total = await db.prepare('SELECT COUNT(*) AS n FROM groups WHERE id IN (?, ?)').bind(winner.groupId, loser.groupId).first('n');
    expect(total).toBe(1);
  });

  it('fails, writing no member into it, when the id drawn is already another group’s', async () => {
    const existing = fresh();
    await createGroup(db, existing.groupId, existing.tokenHash, request);
    const { tokenHash } = fresh();
    const stranger = newGroupSchema.parse({ title: 'Other', members: [{ id: 'zoe', name: 'Zoé' }] });
    await expect(createGroup(db, existing.groupId, tokenHash, stranger)).rejects.toThrow('group not written');
    expect(await stored(existing.groupId)).toHaveLength(2);
    expect(await groupRow(tokenHash)).toBeNull();
  });
});
