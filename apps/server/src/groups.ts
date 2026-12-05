import { type GroupId, groupIdSchema, type NewGroup } from '@la-pince/core';

import { log } from './notifications.ts';

export type CreateOutcome = { readonly outcome: 'created' | 'replayed'; readonly groupId: GroupId } | { readonly outcome: 'token_in_use' };

/**
 * Creates a group under its token's hash, with the id the server drew, and its members in the order given. The token, drawn by the phone, is the key
 * of a replay after a lost answer: a group already under that hash that holds the first member of the request (the one who creates it) is the one
 * this request created, answered as it is now, renamed since or not; any other holder of the hash is a token in use. Raw SQL, as in `members.ts`.
 */
export async function createGroup(db: D1Database, groupId: GroupId, tokenHash: string, group: NewGroup): Promise<CreateOutcome> {
  // One batch, which D1 runs as one transaction, so that a group never exists without its members. The members go in one statement through
  // `json_each`, D1 taking at most 100 parameters per statement; they are written only if the group line of this request was, the hash being
  // unique.
  const members = JSON.stringify(group.members);
  await db.batch([
    db
      .prepare('INSERT INTO groups (id, token_hash, title, icon) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING')
      .bind(groupId, tokenHash, group.title, group.icon === undefined ? null : JSON.stringify(group.icon)),
    db
      .prepare(
        `INSERT INTO members (group_id, id, name, position)
         SELECT ?1, json_extract(value, '$.id'), json_extract(value, '$.name'), key FROM json_each(?3)
         WHERE EXISTS (SELECT 1 FROM groups WHERE id = ?1 AND token_hash = ?2)`,
      )
      .bind(groupId, tokenHash, members),
  ]);
  const holder = await db.prepare('SELECT id FROM groups WHERE token_hash = ?1').bind(tokenHash).first<{ id: string }>();
  // Only when the id drawn is already another group's, which a random UUID never is: the guard above kept the members out of that group.
  if (holder === null) {
    throw new Error('group not written: its id is taken');
  }
  const holderId = groupIdSchema.parse(holder.id);
  if (holderId === groupId) {
    // Neither title nor names: enough to watch how open creation is used.
    log({ creation: 'group', members: group.members.length });
    return { outcome: 'created', groupId };
  }
  const known = await db.prepare("SELECT 1 FROM members WHERE group_id = ?1 AND id = json_extract(?2, '$[0].id')").bind(holderId, members).first();
  return known === null ? { outcome: 'token_in_use' } : { outcome: 'replayed', groupId: holderId };
}
