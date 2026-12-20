import {
  adminGroupSchema,
  type ApiError,
  APP_VERSION_HEADER,
  captureVersion,
  captureVersionSchema,
  changesQuerySchema,
  type ChangesResponse,
  decodeStoredCapture,
  EMOJI_IMAGE_VERSION_HEADER,
  emojiImageVersionSchema,
  endpointRequestSchema,
  groupEmojiDeletionSchema,
  type GroupEmojiId,
  groupEmojiIdSchema,
  groupEmojiUpdateSchema,
  type GroupId,
  groupIdSchema,
  type GroupResponse,
  groupTokenSchema,
  groupUpdateSchema,
  isAcceptedEmojiImage,
  isAcceptedPhoto,
  isAcceptedPreview,
  MAX_BATCH_REVISIONS,
  MAX_EMOJI_IMAGE_BYTES,
  MAX_PHOTO_BYTES,
  MAX_PREVIEW_BYTES,
  MAX_STORED_CAPTURE_BYTES,
  type MemberId,
  memberIdSchema,
  memberUpdateSchema,
  newGroupEmojiSchema,
  newGroupSchema,
  newMemberSchema,
  newTagSchema,
  newTagTypeSchema,
  type OperationBatchResponse,
  operationIdSchema,
  type PhotoChangeResponse,
  photoUndoSchema,
  photoVersionSchema,
  previewSourceSchema,
  previewVersionSchema,
  type PushKeyResponse,
  readEmojiSchema,
  readPaymentMethodsSchema,
  type RefundRequestedResponse,
  refundRequestSchema,
  refundRequestsQuerySchema,
  type RefundRequestsResponse,
  type RemindedResponse,
  reminderRequestSchema,
  type RemindersResponse,
  revisionIdSchema,
  subscribeRequestSchema,
  type SubscribeResponse,
  tagIdSchema,
  tagTypeIdSchema,
  tagTypeUpdateSchema,
  tagUpdateSchema,
} from '@la-pince/core';
import { and, asc, eq, gt } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { readCapture, storeCapture } from './captures.ts';
import { createEmoji, deleteEmoji, dropImages, type EmojiChanged, readGroupEmoji, readImage, replaceImage, updateEmoji } from './emoji.ts';
import { createGroup } from './groups.ts';
import { readJson } from './json.ts';
import { addMember, readMembers, updateMember } from './members.ts';
import {
  deleteSubscription,
  hasMember,
  log,
  type NotificationEnv,
  type Notifier,
  notifierOf,
  queueNotifications,
  queueTest,
  saveSubscription,
} from './notifications.ts';
import { type Changed, dropPhotos, type PhotoStore, readPhoto, removePhoto, setPhoto, undoPhoto } from './photos.ts';
import { previewTags } from './preview.ts';
import { dropPreview, readPreview, readPreviewImage, setPreview } from './previews.ts';
import { consumeBatch, queueRefundPasses } from './refundReminders.ts';
import { type AskedRefunds, refundRequestsOf, requestRefund } from './refundRequests.ts';
import { remindAutomatically, remindersOf, remindMissing } from './reminders.ts';
import { groups, members, operations, revisions } from './schema.ts';
import { applyBatch } from './store.ts';
import { createTag, createTagType, deleteTag, deleteTagType, readTags, updateTag, updateTagType } from './tags.ts';

export interface Env extends NotificationEnv {
  /** Secret of the admin route; the route refuses everything when it is not set. */
  readonly ADMIN_TOKEN?: string;
  /** Version of the app the instance serves, given by the deployment script (`scripts/deploy.ts`); without it, no answer names one. */
  readonly APP_VERSION?: string;
  /** KV namespace of the members' photos; without it the instance keeps no photos (`photos_disabled`) and the group shows none. */
  readonly PHOTOS?: KVNamespace;
  /** The built app (`assets` of the config); absent from local runs, where Vite serves the app. */
  readonly ASSETS?: Fetcher;
}

type AppContext = Context<{ Bindings: Env }>;

// The envelope only: each revision is then judged on its own, so that one the server refuses never blocks the outbox. A revision without a readable
// id cannot be answered, which only a bug of the client produces: the whole batch is refused.
const batchEnvelopeSchema = z.strictObject({
  operations: z
    .array(z.looseObject({ revisionId: revisionIdSchema }))
    .min(1)
    .max(MAX_BATCH_REVISIONS),
});

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function apiError(context: AppContext, error: ApiError['error'], status: 400 | 401 | 404 | 409 | 503): Response {
  return context.json({ error } satisfies ApiError, status);
}

async function findGroup(context: AppContext): Promise<GroupId | undefined> {
  const tokenHash = await sha256(context.req.param('token') ?? '');
  const [group] = await drizzle(context.env.DB).select({ id: groups.id }).from(groups).where(eq(groups.tokenHash, tokenHash));
  return group === undefined ? undefined : groupIdSchema.parse(group.id);
}

async function readGroup(env: Env, groupId: GroupId): Promise<GroupResponse> {
  const db = drizzle(env.DB);
  const [group] = await db
    .select({ title: groups.title, icon: groups.icon, preview: groups.preview, refundThreshold: groups.refundThreshold })
    .from(groups)
    .where(eq(groups.id, groupId));
  const rows = await db
    .select({ id: members.id, name: members.name, photo: members.photo, paymentMethods: members.paymentMethods, settlesWith: members.settlesWith })
    .from(members)
    .where(eq(members.groupId, groupId))
    // Two members may share a position when the admin route and the app add one at the same time: the id settles the order the same way each time.
    .orderBy(asc(members.position), asc(members.id));
  // Read back from what the server wrote, which went through the same schemas. An instance whose KV binding was removed shows initials again
  // rather than photos it can no longer serve, and no emoji of the group, whose images it can no longer serve either. An icon of a kind this
  // version does not know (written by a newer one, then reverted) is left out rather than making the whole group unreadable.
  const icon = group?.icon === null || group?.icon === undefined ? undefined : readEmojiSchema.parse(JSON.parse(group.icon));
  const photos = env.PHOTOS !== undefined;
  const emoji = photos ? await readGroupEmoji(env.DB, groupId) : [];
  const { tagTypes, tags } = await readTags(env.DB, groupId);
  const preview = photos ? readPreview(group?.preview ?? null) : undefined;
  return {
    title: group?.title ?? '',
    ...(icon === undefined ? {} : { icon }),
    members: rows.map((row) => {
      // Read by the schemas of the phones: a method or a member to settle with this version cannot read is left out, never the group. Left out
      // when empty, as a photo.
      const paymentMethods = row.paymentMethods === null ? undefined : readPaymentMethodsSchema.parse(readJson(row.paymentMethods));
      const settlesWith = memberIdSchema.safeParse(row.settlesWith).data;
      return {
        id: memberIdSchema.parse(row.id),
        name: row.name,
        ...(photos && row.photo !== null ? { photo: photoVersionSchema.parse(row.photo) } : {}),
        ...(paymentMethods === undefined || paymentMethods.length === 0 ? {} : { paymentMethods }),
        ...(settlesWith === undefined ? {} : { settlesWith }),
      };
    }),
    ...(photos ? { photos: true as const } : {}),
    // Left out when there are none, as a member's photo.
    ...(emoji.length > 0 ? { emoji } : {}),
    // Always given, empty lists included, unlike the emoji: an app reading them can tell a group without tags from a server that does not know them.
    tagTypes,
    tags,
    // Left out until a phone sends one, and on an instance without photos, whose KV would hold it.
    ...(preview === undefined ? {} : { preview }),
    ...(group === undefined ? {} : { refundThreshold: group.refundThreshold }),
  };
}

const app = new Hono<{ Bindings: Env }>();

// Set once the route has answered, so that every answer carries it, errors and photos included: a page left open compares it with the first one it
// read and looks for a new version of the app when it changes.
app.use('/api/*', async (context, next) => {
  await next();
  const version = context.env.APP_VERSION;
  if (version !== undefined && version !== '') {
    context.header(APP_VERSION_HEADER, version);
  }
});

app.get('/api/groups/:token', async (context) => {
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return context.json(await readGroup(context.env, groupId));
});

// Above the heaviest group `JSON.stringify` writes (about 24 KB), with room for a client that escapes every character out of ASCII.
const MAX_NEW_GROUP_BYTES = 64 * 1024;

// Open to whoever reaches the instance, without secret (docs/decisions/plusieurs-groupes.md, e). The token is drawn by the phone, so
// that a request sent again after a lost answer finds the group it created; the group's id is drawn here. Answers with the whole group, as `GET`.
app.put(
  '/api/groups/:token',
  bodyLimit({ maxSize: MAX_NEW_GROUP_BYTES, onError: (context) => context.json({ error: 'invalid_request' } satisfies ApiError, 400) }),
  async (context) => {
    const token = groupTokenSchema.safeParse(context.req.param('token'));
    const group = newGroupSchema.safeParse(await context.req.json().catch(() => undefined));
    if (!token.success || !group.success) {
      return apiError(context, 'invalid_request', 400);
    }
    const created = await createGroup(context.env.DB, groupIdSchema.parse(crypto.randomUUID()), await sha256(token.data), group.data);
    if (created.outcome === 'token_in_use') {
      return apiError(context, 'token_in_use', 409);
    }
    return context.json(await readGroup(context.env, created.groupId), created.outcome === 'created' ? 201 : 200);
  },
);

// The routes that edit the group answer with the whole group, as `GET` does, so that the phone shows what the server holds. The last write wins
// when two phones change the same field; neither an added member nor a change of title, name, icon or threshold notifies anyone.
app.patch('/api/groups/:token', async (context) => {
  const update = groupUpdateSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!update.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const { title, icon, refundThreshold } = update.data;
  const db = drizzle(context.env.DB);
  await db
    .update(groups)
    .set({
      ...(title === undefined ? {} : { title }),
      ...(icon === undefined ? {} : { icon: icon === null ? null : JSON.stringify(icon) }),
      ...(refundThreshold === undefined ? {} : { refundThreshold }),
    })
    .where(eq(groups.id, groupId));
  return context.json(await readGroup(context.env, groupId));
});

app.post('/api/groups/:token/members', async (context) => {
  const member = newMemberSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!member.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const outcome = await addMember(context.env.DB, groupId, member.data, await readMembers(context.env.DB, groupId));
  if (outcome === 'too_many_members' || outcome === 'member_name_taken') {
    return apiError(context, outcome, 409);
  }
  return context.json(await readGroup(context.env, groupId), outcome === 'added' ? 201 : 200);
});

// Above the heaviest body the schema accepts (10 payment methods at their longest, about 7 KB), with room for a client that escapes every character
// out of ASCII.
const MAX_MEMBER_UPDATE_BYTES = 32 * 1024;

app.patch(
  '/api/groups/:token/members/:id',
  bodyLimit({ maxSize: MAX_MEMBER_UPDATE_BYTES, onError: (context) => context.json({ error: 'invalid_request' } satisfies ApiError, 400) }),
  async (context) => {
    const memberId = memberIdSchema.safeParse(context.req.param('id'));
    const update = memberUpdateSchema.safeParse(await context.req.json().catch(() => undefined));
    if (!memberId.success || !update.success) {
      return apiError(context, 'invalid_request', 400);
    }
    const groupId = await findGroup(context);
    if (groupId === undefined) {
      return apiError(context, 'group_not_found', 404);
    }
    const outcome = await updateMember(context.env.DB, groupId, memberId.data, update.data, await readMembers(context.env.DB, groupId));
    if (outcome === 'member_not_found') {
      return apiError(context, outcome, 404);
    }
    if (outcome === 'member_name_taken' || outcome === 'settles_with_refused') {
      return apiError(context, outcome, 409);
    }
    // Settling with oneself is a request no app sends.
    if (outcome === 'settles_with_self') {
      return apiError(context, 'invalid_request', 400);
    }
    return context.json(await readGroup(context.env, groupId));
  },
);

// Photos of the members: bytes in KV under keys that never change, versions in D1 (`photos.ts`), which holds no image. KV may show a write elsewhere
// only up to a minute later, which a key that never changes turns into a missing photo for that while, never a stale one. Every route answers
// `photos_disabled` on an instance without the binding, and no answer but a photo is kept by a cache: a photo missing a moment ago may be there now.
const photoRoutes: MiddlewareHandler<{ Bindings: Env }> = (context, next) => {
  context.header('Cache-Control', 'no-store');
  return context.env.PHOTOS === undefined ? Promise.resolve(apiError(context, 'photos_disabled', 404)) : next();
};
app.use('/api/groups/:token/members/:id/photo', photoRoutes);
app.use('/api/groups/:token/members/:id/photo/*', photoRoutes);
app.use('/api/groups/:token/members/:id/photos/*', photoRoutes);

function photosOf(env: Env): PhotoStore {
  // Never taken: `photoRoutes` answers before any photo route on an instance without the binding.
  if (env.PHOTOS === undefined) {
    throw new Error('photo route reached without the PHOTOS binding');
  }
  return env.PHOTOS;
}

// Answers a photo change with the whole group, as the other routes that edit it do, and the undo of the change; then deletes the bytes no version
// points to any more.
const photoErrorStatus = { member_not_found: 404, photo_changed: 409, photos_unavailable: 503 } as const;
type PhotoError = keyof typeof photoErrorStatus;

async function answerPhotoChange(
  context: AppContext,
  groupId: GroupId,
  memberId: MemberId,
  changed: Changed<'set' | 'undone' | 'removed' | 'replayed' | PhotoError>,
): Promise<Response> {
  const { outcome, dropped, undo } = changed;
  if (outcome === 'member_not_found' || outcome === 'photo_changed' || outcome === 'photos_unavailable') {
    return apiError(context, outcome, photoErrorStatus[outcome]);
  }
  if (dropped.length > 0) {
    context.executionCtx.waitUntil(dropPhotos(context.env.DB, photosOf(context.env), groupId, memberId, dropped));
  }
  return context.json({ ...(await readGroup(context.env, groupId)), ...(undo === undefined ? {} : { undo }) } satisfies PhotoChangeResponse);
}

// The phone sends the JPEG it reduced, as is: a body of another type, too heavy or too wide only comes from a bug or a forged client.
app.put(
  '/api/groups/:token/members/:id/photo',
  bodyLimit({ maxSize: MAX_PHOTO_BYTES, onError: (context) => context.json({ error: 'invalid_request' } satisfies ApiError, 400) }),
  async (context) => {
    const memberId = memberIdSchema.safeParse(context.req.param('id'));
    const type = context.req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase();
    if (!memberId.success || type !== 'image/jpeg') {
      return apiError(context, 'invalid_request', 400);
    }
    const bytes = new Uint8Array(await context.req.arrayBuffer());
    if (!isAcceptedPhoto(bytes)) {
      return apiError(context, 'invalid_request', 400);
    }
    const groupId = await findGroup(context);
    if (groupId === undefined) {
      return apiError(context, 'group_not_found', 404);
    }
    return answerPhotoChange(context, groupId, memberId.data, await setPhoto(context.env.DB, photosOf(context.env), groupId, memberId.data, bytes));
  },
);

app.post('/api/groups/:token/members/:id/photo/undo', async (context) => {
  const memberId = memberIdSchema.safeParse(context.req.param('id'));
  const undo = photoUndoSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!memberId.success || !undo.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerPhotoChange(context, groupId, memberId.data, await undoPhoto(context.env.DB, groupId, memberId.data, undo.data));
});

app.delete('/api/groups/:token/members/:id/photo', async (context) => {
  const memberId = memberIdSchema.safeParse(context.req.param('id'));
  if (!memberId.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerPhotoChange(context, groupId, memberId.data, await removePhoto(context.env.DB, groupId, memberId.data));
});

// The address names the version, whose bytes never change: kept a year by the browser, `private` because the link's token is in the address.
app.get('/api/groups/:token/members/:id/photos/:version', async (context) => {
  const memberId = memberIdSchema.safeParse(context.req.param('id'));
  const version = photoVersionSchema.safeParse(context.req.param('version'));
  if (!memberId.success || !version.success) {
    return apiError(context, 'photo_not_found', 404);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const bytes = await readPhoto(photosOf(context.env), groupId, memberId.data, version.data);
  if (bytes === null) {
    return apiError(context, 'photo_not_found', 404);
  }
  return context.body(bytes, 200, {
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'private, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
});

// Emoji of the group: images in the same KV as the photos, the rest in D1 (`emoji.ts`), under the same rules as the photos' routes.
app.use('/api/groups/:token/emoji', photoRoutes);
app.use('/api/groups/:token/emoji/*', photoRoutes);

const emojiErrorStatus = {
  emoji_not_found: 404,
  emoji_name_taken: 409,
  too_many_emoji: 409,
  replacement_unavailable: 409,
  photos_unavailable: 503,
} as const;
type EmojiError = keyof typeof emojiErrorStatus;
type EmojiOutcome = 'created' | 'replayed' | 'replaced' | 'updated' | 'deleted' | EmojiError;
const isEmojiError = (outcome: EmojiOutcome): outcome is EmojiError => outcome in emojiErrorStatus;

// Answers a change of an emoji with the whole group, as the other routes that edit it do, and deletes after it the bytes no line points to any more.
async function answerEmojiChange(
  context: AppContext,
  groupId: GroupId,
  emojiId: GroupEmojiId,
  { outcome, dropped, written }: EmojiChanged<EmojiOutcome>,
): Promise<Response> {
  // Refused changes too: bytes stored for an import refused by its name, or an image sent to an emoji deleted meanwhile.
  if (dropped.length > 0) {
    context.executionCtx.waitUntil(dropImages(photosOf(context.env), groupId, emojiId, dropped));
  }
  if (isEmojiError(outcome)) {
    return apiError(context, outcome, emojiErrorStatus[outcome]);
  }
  // The version this request wrote, which the group read after it may no longer show (another phone replaced the image in between): the phone keeps
  // the image it sent under that version only.
  if (written !== undefined) {
    context.header(EMOJI_IMAGE_VERSION_HEADER, written);
  }
  return context.json(await readGroup(context.env, groupId), outcome === 'created' ? 201 : 200);
}

// Room for the fields beside the image; an image is refused on its own size below.
const MAX_EMOJI_IMPORT_BYTES = MAX_EMOJI_IMAGE_BYTES + 16 * 1024;
const invalidBody = { onError: (context: Context) => context.json({ error: 'invalid_request' } satisfies ApiError, 400) };

// The phone sends the PNG it reduced, beside the fields, in one multipart form, so that an emoji never exists without its image.
app.post('/api/groups/:token/emoji', bodyLimit({ maxSize: MAX_EMOJI_IMPORT_BYTES, ...invalidBody }), async (context) => {
  const form = await context.req.parseBody().catch(() => undefined);
  const image = form?.image;
  const keywords = form?.keywords;
  const emoji = newGroupEmojiSchema.safeParse({
    id: form?.id,
    name: form?.name,
    keywords: typeof keywords === 'string' ? readJson(keywords) : undefined,
  });
  if (!emoji.success || !(image instanceof File) || image.type !== 'image/png') {
    return apiError(context, 'invalid_request', 400);
  }
  const bytes = new Uint8Array(await image.arrayBuffer());
  if (!isAcceptedEmojiImage(bytes)) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const changed = await createEmoji(context.env.DB, photosOf(context.env), groupId, emoji.data, bytes);
  return answerEmojiChange(context, groupId, emoji.data.id, changed);
});

app.put('/api/groups/:token/emoji/:id/image', bodyLimit({ maxSize: MAX_EMOJI_IMAGE_BYTES, ...invalidBody }), async (context) => {
  const emojiId = groupEmojiIdSchema.safeParse(context.req.param('id'));
  const type = context.req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  if (!emojiId.success || type !== 'image/png') {
    return apiError(context, 'invalid_request', 400);
  }
  const bytes = new Uint8Array(await context.req.arrayBuffer());
  if (!isAcceptedEmojiImage(bytes)) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerEmojiChange(context, groupId, emojiId.data, await replaceImage(context.env.DB, photosOf(context.env), groupId, emojiId.data, bytes));
});

app.patch('/api/groups/:token/emoji/:id', async (context) => {
  const emojiId = groupEmojiIdSchema.safeParse(context.req.param('id'));
  const update = groupEmojiUpdateSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!emojiId.success || !update.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const outcome = await updateEmoji(context.env.DB, groupId, emojiId.data, update.data);
  return answerEmojiChange(context, groupId, emojiId.data, { outcome, dropped: [] });
});

app.delete('/api/groups/:token/emoji/:id', async (context) => {
  const emojiId = groupEmojiIdSchema.safeParse(context.req.param('id'));
  const deletion = groupEmojiDeletionSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!emojiId.success || !deletion.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerEmojiChange(context, groupId, emojiId.data, await deleteEmoji(context.env.DB, groupId, emojiId.data, deletion.data.replacement));
});

// As a photo: the address names the version, whose bytes never change.
app.get('/api/groups/:token/emoji/:id/images/:version', async (context) => {
  const emojiId = groupEmojiIdSchema.safeParse(context.req.param('id'));
  const version = emojiImageVersionSchema.safeParse(context.req.param('version'));
  if (!emojiId.success || !version.success) {
    return apiError(context, 'emoji_not_found', 404);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const bytes = await readImage(photosOf(context.env), groupId, emojiId.data, version.data);
  if (bytes === null) {
    return apiError(context, 'emoji_not_found', 404);
  }
  return context.body(bytes, 200, {
    'Content-Type': 'image/png',
    'Cache-Control': 'private, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
});

// Picture of the link's preview, drawn by a phone (`previews.ts`), under the same rules as the photos' routes. The phone sends it with what it drew
// it from, as the query, only when the group's picture is missing or out of date: each picture sent costs a write of KV.
app.use('/api/groups/:token/preview', photoRoutes);
app.use('/api/previews/*', photoRoutes);

app.put('/api/groups/:token/preview', bodyLimit({ maxSize: MAX_PREVIEW_BYTES, ...invalidBody }), async (context) => {
  const source = previewSourceSchema.safeParse(context.req.query());
  const type = context.req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  if (!source.success || type !== 'image/png') {
    return apiError(context, 'invalid_request', 400);
  }
  const bytes = new Uint8Array(await context.req.arrayBuffer());
  if (!isAcceptedPreview(bytes)) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const changed = await setPreview(context.env.DB, photosOf(context.env), groupId, bytes, source.data);
  if (changed.outcome === 'photos_unavailable') {
    return apiError(context, 'photos_unavailable', 503);
  }
  if (changed.outcome === 'set' && changed.replaced !== undefined) {
    context.executionCtx.waitUntil(dropPreview(photosOf(context.env), groupId, changed.replaced));
  }
  return context.json(await readGroup(context.env, groupId));
});

// Read by the robots of link previews. Its address names the random version alone, never the link's token, which gives write access and would follow
// the picture into the robots' proxies and logs; no read of D1 is spent. `public`, unlike a photo: the robots' proxies keep it rather than asking the
// Worker again.
app.get('/api/previews/:version', async (context) => {
  const version = previewVersionSchema.safeParse(context.req.param('version'));
  const bytes = version.success ? await readPreviewImage(photosOf(context.env), version.data) : null;
  if (bytes === null) {
    // KV shows a write elsewhere only up to a minute later, and a picture replaced is deleted: a robot gets the picture of every group, which no
    // cache keeps, rather than a preview without a picture. The assets answer the app's page to a file they lack: only a PNG is passed on.
    const common = await context.env.ASSETS?.fetch(new URL('/apercu.png', context.req.url));
    return common?.ok === true && common.headers.get('Content-Type') === 'image/png'
      ? new Response(common.body, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
      : apiError(context, 'preview_not_found', 404);
  }
  return context.body(bytes, 200, {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
});

// Types of tag and tags of the group (`tags.ts`), in D1 alone: open on an instance without photos. Neither a change of them nor a deletion notifies
// anyone, and a deletion writes no revision of the operations that name them.
const tagErrorStatus = {
  tag_type_not_found: 404,
  tag_not_found: 404,
  tag_type_name_taken: 409,
  tag_name_taken: 409,
  tag_type_unavailable: 409,
  too_many_tag_types: 409,
  too_many_tags: 409,
} as const;
type TagError = keyof typeof tagErrorStatus;
const isTagError = (outcome: string): outcome is TagError => outcome in tagErrorStatus;

// Answers a change of the tags with the whole group, as the other routes that edit it do.
async function answerTagChange(
  context: AppContext,
  groupId: GroupId,
  outcome: 'created' | 'replayed' | 'updated' | 'deleted' | TagError,
): Promise<Response> {
  if (isTagError(outcome)) {
    return apiError(context, outcome, tagErrorStatus[outcome]);
  }
  return context.json(await readGroup(context.env, groupId), outcome === 'created' ? 201 : 200);
}

app.post('/api/groups/:token/tag-types', async (context) => {
  const type = newTagTypeSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!type.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerTagChange(context, groupId, await createTagType(context.env.DB, groupId, type.data));
});

app.patch('/api/groups/:token/tag-types/:id', async (context) => {
  const typeId = tagTypeIdSchema.safeParse(context.req.param('id'));
  const update = tagTypeUpdateSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!typeId.success || !update.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerTagChange(context, groupId, await updateTagType(context.env.DB, groupId, typeId.data, update.data));
});

app.delete('/api/groups/:token/tag-types/:id', async (context) => {
  const typeId = tagTypeIdSchema.safeParse(context.req.param('id'));
  if (!typeId.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerTagChange(context, groupId, await deleteTagType(context.env.DB, groupId, typeId.data));
});

app.post('/api/groups/:token/tags', async (context) => {
  const tag = newTagSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!tag.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerTagChange(context, groupId, await createTag(context.env.DB, groupId, tag.data));
});

app.patch('/api/groups/:token/tags/:id', async (context) => {
  const tagId = tagIdSchema.safeParse(context.req.param('id'));
  const update = tagUpdateSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!tagId.success || !update.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerTagChange(context, groupId, await updateTag(context.env.DB, groupId, tagId.data, update.data));
});

app.delete('/api/groups/:token/tags/:id', async (context) => {
  const tagId = tagIdSchema.safeParse(context.req.param('id'));
  if (!tagId.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  return answerTagChange(context, groupId, await deleteTag(context.env.DB, groupId, tagId.data));
});

// Captures of a receipt: values in the same KV as the photos (`captures.ts`), named by the revisions of the expense, under the same rules as the
// photos' routes. Sent before the revision that names them, so that the operation may not exist yet: the server checks only the group.
app.use('/api/groups/:token/operations/:id/captures/*', photoRoutes);

// The phone sends the value it encoded (`encodeStoredCapture`) as is, under the version it drew from it: a value the server would not keep, or
// another version, only comes from a bug or a forged client.
app.put('/api/groups/:token/operations/:id/captures/:version', bodyLimit({ maxSize: MAX_STORED_CAPTURE_BYTES, ...invalidBody }), async (context) => {
  const operationId = operationIdSchema.safeParse(context.req.param('id'));
  const version = captureVersionSchema.safeParse(context.req.param('version'));
  const type = context.req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  if (!operationId.success || !version.success || type !== 'application/octet-stream') {
    return apiError(context, 'invalid_request', 400);
  }
  const value = new Uint8Array(await context.req.arrayBuffer());
  if (decodeStoredCapture(value) === undefined || (await captureVersion(value)) !== version.data) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const outcome = await storeCapture(photosOf(context.env), groupId, operationId.data, version.data, value);
  return outcome === 'photos_unavailable' ? apiError(context, outcome, 503) : context.body(null, 204);
});

// As a photo: the address names the version, whose bytes never change. The image and the reading have each their address, the screens showing
// the image alone, and a capture added later reading the readings alone.
const servedCapture = async (context: AppContext, part: 'jpeg' | 'reading'): Promise<Response> => {
  const operationId = operationIdSchema.safeParse(context.req.param('id'));
  const version = captureVersionSchema.safeParse(context.req.param('version'));
  if (!operationId.success || !version.success) {
    return apiError(context, 'capture_not_found', 404);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const capture = await readCapture(photosOf(context.env), groupId, operationId.data, version.data);
  if (capture === null) {
    return apiError(context, 'capture_not_found', 404);
  }
  return context.body(capture[part], 200, {
    'Content-Type': part === 'jpeg' ? 'image/jpeg' : 'application/json',
    'Cache-Control': 'private, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
};
app.get('/api/groups/:token/operations/:id/captures/:version', (context) => servedCapture(context, 'jpeg'));
app.get('/api/groups/:token/operations/:id/captures/:version/reading', (context) => servedCapture(context, 'reading'));

app.get('/api/groups/:token/changes', async (context) => {
  const query = changesQuerySchema.safeParse(context.req.query());
  if (!query.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const db = drizzle(context.env.DB);
  const { since, revision, limit } = query.data;
  if (revision !== undefined) {
    // After a restore, the seq of the cursor may be gone, or given again to another revision.
    const [atCursor] = await db
      .select({ seq: revisions.seq })
      .from(revisions)
      .where(and(eq(revisions.seq, since), eq(revisions.revisionId, revision), eq(revisions.groupId, groupId)));
    if (atCursor === undefined) {
      return apiError(context, 'unknown_cursor', 409);
    }
  }
  // Every revision, not only the current one: the phone keeps the history of each operation.
  // One row more than asked tells whether another page is waiting.
  const rows = await db
    .select({ seq: revisions.seq, createdSeq: operations.createdSeq, content: revisions.content })
    .from(revisions)
    .innerJoin(operations, and(eq(operations.id, revisions.operationId), eq(operations.groupId, revisions.groupId)))
    .where(and(eq(revisions.groupId, groupId), gt(revisions.seq, since)))
    .orderBy(asc(revisions.seq))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const response = {
    // Content written by the server after `operationSchema`: read back as is.
    changes: page.map((row) => ({ ...(JSON.parse(row.content) as object), seq: row.seq, createdSeq: row.createdSeq })),
    cursor: page.at(-1)?.seq ?? since,
    hasMore: rows.length > limit,
  };
  return context.json(response as ChangesResponse);
});

app.post('/api/groups/:token/operations', async (context) => {
  const body: unknown = await context.req.json().catch(() => undefined);
  const envelope = batchEnvelopeSchema.safeParse(body);
  if (!envelope.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const { written, results } = await applyBatch(
    context.env.DB,
    groupId,
    envelope.data.operations.map((raw) => ({ revisionId: raw.revisionId, raw })),
  );
  const notifier = notifierOf(context.env);
  if (notifier !== undefined && written.length > 0) {
    // After the answer: a notification never delays nor fails the write. Before a `busy` too: the resend does not write these again, so would never tell them.
    context.executionCtx.waitUntil(
      queueNotifications(notifier, groupId, written, new URL(context.req.url).origin).catch((error: unknown) => {
        log({ notification: 'not_queued', group: groupId, error: String(error) });
      }),
    );
  }
  return results === undefined ? apiError(context, 'busy', 503) : context.json({ results: [...results] } satisfies OperationBatchResponse);
});

app.get('/api/notifications/key', (context) => {
  const notifier = notifierOf(context.env);
  if (notifier === undefined) {
    return apiError(context, 'notifications_disabled', 404);
  }
  return context.json({ publicKey: notifier.publicKey } satisfies PushKeyResponse);
});

app.put('/api/groups/:token/subscription', async (context) => {
  const request = subscribeRequestSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!request.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  if (notifierOf(context.env) === undefined) {
    return apiError(context, 'notifications_disabled', 404);
  }
  const saved = await saveSubscription(context.env.DB, groupId, request.data, new URL(context.req.url).origin);
  if (saved === 'unknown_member') {
    return apiError(context, 'invalid_request', 400);
  }
  return saved === 'full' ? apiError(context, 'too_many_subscriptions', 409) : context.json({ groupId } satisfies SubscribeResponse);
});

// Open even when the instance has no notifications: a phone can always stop a subscription it holds.
app.delete('/api/groups/:token/subscription', async (context) => {
  const request = endpointRequestSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!request.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  await deleteSubscription(context.env.DB, groupId, request.data.endpoint);
  return context.body(null, 204);
});

app.post('/api/groups/:token/subscription/test', async (context) => {
  const request = endpointRequestSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!request.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const notifier = notifierOf(context.env);
  if (notifier === undefined) {
    return apiError(context, 'notifications_disabled', 404);
  }
  const queued = await queueTest(notifier, groupId, request.data.endpoint, new URL(context.req.url).origin);
  return queued ? context.body(null, 202) : apiError(context, 'subscription_not_found', 404);
});

// Reminder of those who miss something in an expense to complete, asked by any member. What it answers, and whether someone has notifications, is said in
// numbers only, never by name. Computed from the version of the server, the phone's may be behind.
async function askedReminder(context: AppContext, asked: unknown): Promise<Response | Parameters<typeof remindersOf>> {
  const operationId = operationIdSchema.safeParse(context.req.param('id'));
  const request = reminderRequestSchema.safeParse(asked);
  if (!operationId.success || !request.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const notifier = notifierOf(context.env);
  if (notifier === undefined) {
    return apiError(context, 'notifications_disabled', 404);
  }
  if (!(await hasMember(notifier.db, groupId, request.data.member))) {
    return apiError(context, 'invalid_request', 400);
  }
  return [
    notifier,
    { groupId, operationId: operationId.data, member: request.data.member, origin: new URL(context.req.url).origin, now: Date.now() },
  ];
}

app.get('/api/groups/:token/operations/:id/reminders', async (context) => {
  context.header('Cache-Control', 'no-store');
  const asked = await askedReminder(context, { member: context.req.query('member') });
  if (asked instanceof Response) {
    return asked;
  }
  const state = await remindersOf(...asked);
  return state === undefined ? apiError(context, 'operation_not_waiting', 409) : context.json(state satisfies RemindersResponse);
});

app.post('/api/groups/:token/operations/:id/reminders', async (context) => {
  const asked = await askedReminder(context, await context.req.json().catch(() => undefined));
  if (asked instanceof Response) {
    return asked;
  }
  const reminded = await remindMissing(...asked);
  if (reminded === undefined) {
    return apiError(context, 'operation_not_waiting', 409);
  }
  return reminded === 'unavailable' ? apiError(context, 'notifications_unavailable', 503) : context.json(reminded satisfies RemindedResponse);
});

// Refund requests of a member to those who owe them, the amounts computed from the version of the server, the phone's may be behind.
async function askedRefunds(context: AppContext, creditor: MemberId): Promise<Response | [Notifier, AskedRefunds]> {
  const groupId = await findGroup(context);
  if (groupId === undefined) {
    return apiError(context, 'group_not_found', 404);
  }
  const notifier = notifierOf(context.env);
  if (notifier === undefined) {
    return apiError(context, 'notifications_disabled', 404);
  }
  return [notifier, { groupId, creditor, origin: new URL(context.req.url).origin, now: Date.now() }];
}

app.get('/api/groups/:token/refund-requests', async (context) => {
  context.header('Cache-Control', 'no-store');
  const query = refundRequestsQuerySchema.safeParse({ member: context.req.query('member') });
  if (!query.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const asked = await askedRefunds(context, query.data.member);
  if (asked instanceof Response) {
    return asked;
  }
  const requests = await refundRequestsOf(...asked);
  return requests === 'unknown_member' ? apiError(context, 'invalid_request', 400) : context.json(requests satisfies RefundRequestsResponse);
});

app.post('/api/groups/:token/refund-requests', async (context) => {
  const request = refundRequestSchema.safeParse(await context.req.json().catch(() => undefined));
  if (!request.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const asked = await askedRefunds(context, request.data.creditor);
  if (asked instanceof Response) {
    return asked;
  }
  const [notifier, refunds] = asked;
  const requested = await requestRefund(notifier, { ...refunds, debtor: request.data.debtor });
  switch (requested) {
    case 'unknown_member':
      return apiError(context, 'invalid_request', 400);
    case 'refund_not_owed':
      return apiError(context, 'refund_not_owed', 409);
    case 'unavailable':
      return apiError(context, 'notifications_unavailable', 503);
    default:
      return context.json(requested satisfies RefundRequestedResponse);
  }
});

app.put('/api/admin/groups/:id', async (context) => {
  const expected = context.env.ADMIN_TOKEN;
  const given = context.req.header('Authorization')?.replace(/^Bearer /, '');
  // Hashes compared rather than the secrets, so that the comparison time tells nothing about the token.
  if (expected === undefined || expected === '' || given === undefined || (await sha256(given)) !== (await sha256(expected))) {
    return apiError(context, 'unauthorized', 401);
  }
  const groupId = groupIdSchema.safeParse(context.req.param('id'));
  const body: unknown = await context.req.json().catch(() => undefined);
  const group = adminGroupSchema.safeParse(body);
  if (!groupId.success || !group.success) {
    return apiError(context, 'invalid_request', 400);
  }
  const db = drizzle(context.env.DB);
  const id = groupId.data;
  const existing = await db.select({ id: members.id, position: members.position }).from(members).where(eq(members.groupId, id));
  const positions = new Map(existing.map((row) => [row.id, row.position]));
  let next = Math.max(-1, ...positions.values()) + 1;
  const tokenHash = await sha256(group.data.token);
  const [holder] = await db.select({ id: groups.id }).from(groups).where(eq(groups.tokenHash, tokenHash));
  if (holder !== undefined && holder.id !== id) {
    return apiError(context, 'token_in_use', 409);
  }
  await db.batch([
    db
      .insert(groups)
      .values({ id, tokenHash, title: group.data.title })
      .onConflictDoUpdate({ target: groups.id, set: { tokenHash, title: group.data.title } }),
    ...group.data.members.map((member) =>
      db
        .insert(members)
        .values({ groupId: id, id: member.id, name: member.name, position: positions.get(member.id) ?? next++ })
        .onConflictDoUpdate({ target: [members.groupId, members.id], set: { name: member.name } }),
    ),
  ]);
  return context.json(await readGroup(context.env, id));
});

// A page of a group (`run_worker_first` of the config): the app's page, which a phone that already opened the app takes from its service worker
// instead, with the tags of the link previews naming the group. Any token that names no group gets the page as the assets serve it.
app.get('/g/*', async (context) => {
  const assets = context.env.ASSETS;
  if (assets === undefined) {
    return context.notFound();
  }
  const page = await assets.fetch(new URL('/', context.req.url));
  // `/g/<token>/<route of the app>`; `/g/` alone, which names no token, gets the page too.
  const token = groupTokenSchema.safeParse(context.req.path.split('/')[2]);
  if (!token.success || !page.ok) {
    return page;
  }
  // The app first: a failed read of D1 only costs the preview.
  const group = await drizzle(context.env.DB)
    .select({ title: groups.title, preview: groups.preview })
    .from(groups)
    .where(eq(groups.tokenHash, await sha256(token.data)))
    .get()
    .catch((error: unknown) => {
      log({ preview: 'not_read', error: String(error) });
      return undefined;
    });
  if (group === undefined) {
    return page;
  }
  // The group's picture where the instance keeps one, else the picture of every group.
  const picture = context.env.PHOTOS === undefined ? undefined : readPreview(group.preview)?.version;
  const tags = previewTags(group.title, new URL(context.req.url).origin, picture === undefined ? undefined : `/api/previews/${picture}`);
  const named = new HTMLRewriter()
    .on('head', {
      element: (head) => {
        head.append(tags, { html: true });
      },
    })
    .transform(page);
  // The tag of the assets' page would also name this page, whose tags change with the group's title.
  named.headers.delete('ETag');
  return named;
});

export default {
  fetch: app.fetch,
  // Called by the `triggers` of the config. The time planned rather than the clock, so that a local run can play another day.
  scheduled: async (controller, env) => {
    const notifier = notifierOf(env);
    // The relaunch of the refunds is queued even when the reminders fail, whose error still marks the run as failed.
    try {
      await remindAutomatically(notifier, controller.scheduledTime);
    } finally {
      await queueRefundPasses(notifier, controller.scheduledTime);
    }
  },
  queue: (batch, env) => consumeBatch(batch, env, (endpoint, init) => fetch(endpoint, init)),
} satisfies ExportedHandler<Env>;
