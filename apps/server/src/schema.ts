import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const groups = sqliteTable('groups', {
  id: text('id').primaryKey(),
  // SHA-256 of the link's token, so that reading the database does not give access to the groups.
  tokenHash: text('token_hash').notNull().unique(),
  title: text('title').notNull(),
  // Icon of the group, the emoji (`emojiSchema`) in JSON; null until someone chooses one.
  icon: text('icon'),
  // Picture of the link's preview, drawn by a phone (`groupPreviewSchema`), in JSON; null until a phone sends one. Its bytes live in KV (`previews.ts`).
  preview: text('preview'),
  // Threshold of the relaunch of the refunds, in cents (`refundThresholdSchema`): a member who owes more than it is invited to pay back.
  refundThreshold: integer('refund_threshold').notNull().default(5000),
});

export const members = sqliteTable(
  'members',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    id: text('id').notNull(),
    name: text('name').notNull(),
    // Order in which members were added, which the phone uses to break ties when it orders members.
    position: integer('position').notNull(),
    // Versions of the member's photo and of the one before it, kept for an undo; the bytes live in KV under keys named by them (`photos.ts`).
    photo: text('photo'),
    previousPhoto: text('previous_photo'),
    // Payment methods of the member in order of preference (`paymentMethodsSchema`), in JSON; null for none.
    paymentMethods: text('payment_methods'),
    // Id of the member it settles with; null when it settles with the group.
    settlesWith: text('settles_with'),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.id] })],
);

// Emoji of a group, images imported by its members; the bytes live in KV under keys named by the version (`emoji.ts`). A deleted emoji keeps its line,
// without image, naming its replacement, for the operations and the icon that still name it.
export const groupEmoji = sqliteTable(
  'group_emoji',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    id: text('id').notNull(),
    name: text('name').notNull(),
    // `memberNameKey` of the name: two emoji alive of a group never share it, which the partial index below guards.
    nameKey: text('name_key').notNull(),
    // JSON array of the keywords.
    keywords: text('keywords').notNull(),
    image: text('image'),
    deleted: integer('deleted', { mode: 'boolean' }).notNull().default(false),
    // The emoji (`emojiSchema`) that replaces a deleted one, in JSON; null for none.
    replacement: text('replacement'),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.id] }),
    uniqueIndex('group_emoji_names')
      .on(table.groupId, table.nameKey)
      .where(sql`${table.deleted} = 0`),
  ],
);

// Types of tag of a group (`tags.ts`), alive and deleted: a deleted type keeps its line, so that the type every group receives (`category`) is never
// created again once deleted.
export const tagTypes = sqliteTable(
  'tag_types',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    id: text('id').notNull(),
    name: text('name').notNull(),
    // `memberNameKey` of the name: two types alive of a group never share it, which the partial index below guards.
    nameKey: text('name_key').notNull(),
    hue: integer('hue').notNull(),
    // Order of creation, which the group's answer follows: 0 for `category`, from 1 for the others.
    position: integer('position').notNull(),
    deleted: integer('deleted', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.id] }),
    uniqueIndex('tag_types_names')
      .on(table.groupId, table.nameKey)
      .where(sql`${table.deleted} = 0`),
  ],
);

// Tags of a group, alive (archived or not) and deleted, each in a type that never changes. Revisions name them without a foreign key: a revision
// entered offline may name a tag deleted since.
export const tags = sqliteTable(
  'tags',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    id: text('id').notNull(),
    typeId: text('type_id').notNull(),
    name: text('name').notNull(),
    // `memberNameKey` of the name: two tags alive of a type never share it, an archived one keeping its name, which the partial index below guards.
    nameKey: text('name_key').notNull(),
    // JSON array of the keywords.
    keywords: text('keywords').notNull(),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    deleted: integer('deleted', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.id] }),
    uniqueIndex('tags_names')
      .on(table.groupId, table.typeId, table.nameKey)
      .where(sql`${table.deleted} = 0`),
  ],
);

// Every revision received, kept to recover an overwritten change; `seq` is the counter of the sync, shared by all groups, given again only after
// the database is restored to an earlier point, which the read of the changes detects (`unknown_cursor`). The read of the changes sends them all.
export const revisions = sqliteTable(
  'revisions',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    revisionId: text('revision_id').notNull().unique(),
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    operationId: text('operation_id').notNull(),
    // The revision as written, in JSON (`operationSchema`, without `basedOn`): as received, or added to the answers of others.
    content: text('content').notNull(),
    // The revision as received, in JSON, when it is not the one written: tells a resend, and is the version a later answer of the same phone starts from.
    received: text('received'),
    // When it was written, in seconds since the epoch, by the clock of the server; null on the revisions written before this column.
    receivedAt: integer('received_at'),
  },
  (table) => [index('revisions_changes').on(table.groupId, table.seq), index('revisions_operations').on(table.operationId, table.seq)],
);

// Current state of each operation: its last revision written. An operation id belongs to a single group.
export const operations = sqliteTable(
  'operations',
  {
    id: text('id').primaryKey(),
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    seq: integer('seq').notNull(),
    createdSeq: integer('created_seq').notNull(),
    content: text('content').notNull(),
  },
  (table) => [
    // Read by no query, kept so that sending only the current revisions again stays a change of the query alone.
    index('operations_changes').on(table.groupId, table.seq),
    // The expenses to complete, the only ones written in version 3 (`writtenRevision`). A query uses it only with the same condition, its 3 written in full.
    index('operations_waiting')
      .on(table.groupId, table.seq)
      .where(sql`json_extract(${table.content}, '$.entry.version') = 3`),
  ],
);

// Push subscription of a phone to a group's notifications, as the member it said it was; one per phone and group, since the endpoint names the
// phone's browser. Removed when the phone stops it or when its push service says it is gone.
export const subscriptions = sqliteTable(
  'subscriptions',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    endpoint: text('endpoint').notNull(),
    memberId: text('member_id').notNull(),
    // Public key of the phone and authentication secret, in base64url: what the server encrypts each message with.
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    // Address of the instance the phone subscribed at, for a message no request asks for; null until a phone from before this column opens the group again.
    origin: text('origin'),
    // What the phone wants to be told (`notificationPreferencesSchema`), in JSON, a missing key taking its default; null for a phone that never gave any.
    preferences: text('preferences'),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.endpoint] }),
    index('subscriptions_members').on(table.groupId, table.memberId),
    index('subscriptions_endpoint').on(table.endpoint),
  ],
);

// Reminders sent to a member, whose key is the limit itself: one a day of each kind, whoever asks and however often (`reminders.ts`).
export const reminders = sqliteTable(
  'reminders',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    memberId: text('member_id').notNull(),
    // What the reminder is about: `to_complete`, the only one so far.
    kind: text('kind').notNull(),
    // UTC day, in days since the epoch.
    day: integer('day').notNull(),
    // JSON array of the ids of the operations the message counted: a reminder due that day for one of them is then done.
    operations: text('operations').notNull(),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.memberId, table.kind, table.day] })],
);

// The last refund request of a creditor to a debtor, whose key is the limit of one a day (`refundRequests.ts`).
export const refundRequests = sqliteTable(
  'refund_requests',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    creditorId: text('creditor_id').notNull(),
    debtorId: text('debtor_id').notNull(),
    // UTC day of the last request, in days since the epoch.
    day: integer('day').notNull(),
    // When it was asked, in seconds since the epoch, by the clock of the server.
    requestedAt: integer('requested_at').notNull(),
    // The request this one replaced, put back when the queue takes none of its messages; null when there was none.
    previousDay: integer('previous_day'),
    previousRequestedAt: integer('previous_requested_at'),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.creditorId, table.debtorId] })],
);

// Where the relaunch of each member who owes more than the group's threshold stands (`refundReminders.ts`); the line goes once they no longer do.
export const refundReminders = sqliteTable(
  'refund_reminders',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    memberId: text('member_id').notNull(),
    // UTC day the member came to owe more than the threshold, and day of their last notice, in days since the epoch.
    since: integer('since').notNull(),
    last: integer('last').notNull(),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.memberId] })],
);
