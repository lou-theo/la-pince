import {
  apiErrorSchema,
  type CaptureVersion,
  type ChangesResponse,
  changesResponseSchema,
  type Cursor,
  type Emoji,
  EMOJI_IMAGE_VERSION_HEADER,
  type EmojiCatalog,
  emojiCatalogSchema,
  type EmojiImageVersion,
  emojiImageVersionSchema,
  type GroupEmojiId,
  type GroupEmojiUpdate,
  type GroupId,
  type GroupResponse,
  groupResponseSchema,
  MAX_CHANGES,
  type MemberId,
  type MemberUpdate,
  type NewGroup,
  type NewGroupEmoji,
  type NewMember,
  type NewTag,
  type NewTagType,
  type Operation,
  operationBatchResponseSchema,
  type OperationId,
  pageFollowsQuery,
  type PhotoChangeResponse,
  photoChangeResponseSchema,
  type PhotoUndo,
  type PhotoVersion,
  type PreviewSource,
  pushKeyResponseSchema,
  type RefundRequestedResponse,
  refundRequestedResponseSchema,
  type RefundRequestsResponse,
  refundRequestsResponseSchema,
  type RemindedResponse,
  remindedResponseSchema,
  type RemindersResponse,
  remindersResponseSchema,
  type RevisionId,
  type RevisionResult,
  type SubscribeRequest,
  subscribeResponseSchema,
  type TagId,
  type TagTypeId,
  type TagTypeUpdate,
  type TagUpdate,
} from '@la-pince/core';
// The catalog of Unicode's emoji, written by `pnpm generate`: a file of its own, out of the JS of the shell, fetched when a form opens and kept by the
// service worker at the first read.
import emojiCatalogUrl from '@la-pince/core/emoji-catalog.json?url';

/** The part of `fetch` the client uses, so that tests hand it a fake transport. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Why a read failed, as the screens tell it: unknown link, no answer from the server, or an answer outside the contract. */
export type LoadError = 'group_not_found' | 'network' | 'unexpected';

export type ApiResult<T, E extends string = LoadError> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

/** `unknown_cursor`: the server no longer has the revision at the cursor (database restored), the reader starts again from 0. */
export type ChangesError = LoadError | 'unknown_cursor';

/**
 * Why a request about notifications failed: `notifications_disabled`, the instance has not set them up; `too_many_subscriptions`, the group holds the
 * most; `invalid_request`, the server refused the phone's push service or the member.
 */
export type NotificationError = LoadError | 'notifications_disabled' | 'too_many_subscriptions' | 'invalid_request';

/**
 * Why a reminder of those who miss something in an expense, or the read of where they stand, failed: `operation_not_waiting`, nobody misses in it any
 * more; `notifications_unavailable`, the instance could not send to everyone, to try again later; `notifications_disabled`, it has not set them up;
 * `invalid_request`, it does not know who asks.
 */
export type ReminderError = LoadError | 'operation_not_waiting' | 'notifications_unavailable' | 'notifications_disabled' | 'invalid_request';

/**
 * Why a refund request to a debtor, or the read of where my requests stand, failed: `refund_not_owed`, the debtor owes me nothing by the server's
 * suggested transfers; the others as for a reminder.
 */
export type RefundRequestError = LoadError | 'refund_not_owed' | 'notifications_unavailable' | 'notifications_disabled' | 'invalid_request';

/**
 * Why an edit of the group failed: `invalid_request`, the server refused the text; `member_not_found`, no such member in the group;
 * `too_many_members`, the group is full; `member_name_taken`, another member already has the name; `settles_with_refused`, the member to settle with
 * is a guest, or another member already settles with the one edited (`settlesWithRefusal`).
 */
export type GroupEditError = LoadError | 'invalid_request' | 'member_not_found' | 'too_many_members' | 'member_name_taken' | 'settles_with_refused';

/**
 * Why the creation of a group failed: `invalid_request`, the server refused the fields; `token_in_use`, another group has the token, which only a bug
 * or a forged client makes happen, the app then drawing another.
 */
export type CreateGroupError = 'network' | 'unexpected' | 'invalid_request' | 'token_in_use';

/**
 * Why a change of a member's photo failed: `photos_disabled`, the instance keeps no photos; `photo_changed`, another phone changed the photo since,
 * which an undo never overwrites; `photos_unavailable`, the instance could not store it (daily quota, outage), to try again later;
 * `invalid_request`, the server refused the picture; `member_not_found`, no such member in the group.
 */
export type PhotoError = LoadError | 'photos_disabled' | 'photo_changed' | 'photos_unavailable' | 'invalid_request' | 'member_not_found';

/**
 * Why a capture of a receipt was not kept: `photos_disabled`, the instance keeps no images; `photos_unavailable`, it could not store it (daily
 * quota, outage); `invalid_request`, it refused the value or its version.
 */
export type CaptureError = LoadError | 'photos_disabled' | 'photos_unavailable' | 'invalid_request';

/**
 * Why the picture of the group's preview was not kept: `photos_disabled`, the instance keeps no images; `photos_unavailable`, it could not store it
 * (daily quota, outage), to try again later; `invalid_request`, the server refused it.
 */
export type PreviewError = LoadError | 'photos_disabled' | 'photos_unavailable' | 'invalid_request';

/**
 * Why a change of an emoji of the group failed: `photos_disabled`, the instance keeps no images; `photos_unavailable`, it could not store the image
 * (daily quota, outage), to try again later; `invalid_request`, the server refused the fields or the image; `emoji_not_found`, no such emoji alive;
 * `emoji_name_taken`, another emoji alive has the name; `too_many_emoji`, the group holds the most; `replacement_unavailable`, the replacement of a
 * deletion is deleted or unknown.
 */
export type EmojiError =
  | LoadError
  | 'photos_disabled'
  | 'photos_unavailable'
  | 'invalid_request'
  | 'emoji_not_found'
  | 'emoji_name_taken'
  | 'too_many_emoji'
  | 'replacement_unavailable';

/**
 * Why a change of the group's types of tag or tags failed: `invalid_request`, the server refused the fields; `tag_type_not_found` and
 * `tag_not_found`, no such type or tag alive; `tag_type_name_taken`, another type alive has the name; `tag_name_taken`, another tag alive of the same
 * type has it, an archived one included; `tag_type_unavailable`, the type of a new tag is unknown or was deleted; `too_many_tag_types` and
 * `too_many_tags`, the group holds the most.
 */
export type TagError =
  | LoadError
  | 'invalid_request'
  | 'tag_type_not_found'
  | 'tag_not_found'
  | 'tag_type_name_taken'
  | 'tag_name_taken'
  | 'tag_type_unavailable'
  | 'too_many_tag_types'
  | 'too_many_tags';

/** Address of a version of a member's photo, whose bytes never change: browsers and the service worker keep it as long as they like. */
export function photoUrl(token: string, member: MemberId, version: PhotoVersion): string {
  return `/api/groups/${encodeURIComponent(token)}/members/${encodeURIComponent(member)}/photos/${version}`;
}

/** Address of the image of a capture of a receipt kept with an expense, whose bytes never change, its version naming them all. */
export function captureUrl(token: string, operation: OperationId, version: CaptureVersion): string {
  return `/api/groups/${encodeURIComponent(token)}/operations/${encodeURIComponent(operation)}/captures/${version}`;
}

/** Address of the reading of a capture of a receipt, beside its image. */
export function captureReadingUrl(token: string, operation: OperationId, version: CaptureVersion): string {
  return `${captureUrl(token, operation, version)}/reading`;
}

/** Address of a version of the image of an emoji of the group, whose bytes never change. */
export function groupEmojiImageUrl(token: string, emoji: GroupEmojiId, version: EmojiImageVersion): string {
  return `/api/groups/${encodeURIComponent(token)}/emoji/${encodeURIComponent(emoji)}/images/${version}`;
}

/**
 * The group answered to an import or a replacement of an image, and the version of the image that request wrote, absent when it wrote none (a replay):
 * the group, read after the write, may show the image another phone sent in between.
 */
export interface EmojiImageChange {
  readonly group: GroupResponse;
  readonly written?: EmojiImageVersion;
}

export interface ApiClient {
  /** The catalog of Unicode's emoji, in French and in English, served with the app. */
  readonly fetchEmojiCatalog: () => Promise<ApiResult<EmojiCatalog, 'network' | 'unexpected'>>;
  readonly fetchGroup: (token: string) => Promise<ApiResult<GroupResponse>>;
  /** One page of the changes since the cursor, given with the revision received at it past 0, checked to answer that very query. */
  readonly fetchChanges: (token: string, since: Cursor, revision: RevisionId | undefined) => Promise<ApiResult<ChangesResponse, ChangesError>>;
  /** Sends revisions in one batch; the result of each, in the order sent. */
  readonly sendOperations: (token: string, operations: readonly Operation[]) => Promise<ApiResult<RevisionResult[]>>;
  /** Sends the stored value of a capture of a receipt (`encodeStoredCapture`) under its version, before the revision of `operation` that cites it. */
  readonly sendCapture: (
    token: string,
    operation: OperationId,
    version: CaptureVersion,
    value: Uint8Array<ArrayBuffer>,
  ) => Promise<ApiResult<undefined, CaptureError>>;
  /** Sends the picture of the group's link preview, a PNG drawn by the phone, with what it was drawn from; gives the whole group. */
  readonly sendPreview: (token: string, image: Blob, source: PreviewSource) => Promise<ApiResult<GroupResponse, PreviewError>>;
  /** Whether the server answers, whatever it answers. */
  readonly reachable: () => Promise<boolean>;
  /** The instance's public push key, which the phone gives its push service when it subscribes. */
  readonly fetchPushKey: () => Promise<ApiResult<string, NotificationError>>;
  /** Subscribes this phone to the group's notifications as a member, or moves it to that member; gives the group's id, which push messages carry. */
  readonly subscribe: (token: string, request: SubscribeRequest) => Promise<ApiResult<GroupId, NotificationError>>;
  readonly unsubscribe: (token: string, endpoint: string) => Promise<ApiResult<undefined, NotificationError>>;
  /** Where those who miss something in an expense stand today, `member`, who asks, left out. */
  readonly fetchReminders: (token: string, operation: OperationId, member: MemberId) => Promise<ApiResult<RemindersResponse, ReminderError>>;
  /** Reminds those of them who had no reminder today; a second try reminds nobody twice. */
  readonly remind: (token: string, operation: OperationId, member: MemberId) => Promise<ApiResult<RemindedResponse, ReminderError>>;
  /** Where the requests of `creditor` stand today, one line for each member who owes them by the server's suggested transfers. */
  readonly fetchRefundRequests: (token: string, creditor: MemberId) => Promise<ApiResult<RefundRequestsResponse, RefundRequestError>>;
  /** Asks `debtor` to pay `creditor` back, once a day at most; the amount is the server's. */
  readonly requestRefund: (token: string, creditor: MemberId, debtor: MemberId) => Promise<ApiResult<RefundRequestedResponse, RefundRequestError>>;
  /**
   * Creates a group under the token of its link, both drawn by the phone; gives the whole group. Token and ids are drawn once, when the screen to
   * create opens, and sent again with each try: a request whose answer was lost then finds the group it created instead of making a second one.
   */
  readonly createGroup: (token: string, group: NewGroup) => Promise<ApiResult<GroupResponse, CreateGroupError>>;
  /** Renames the group; gives the whole group as the server holds it. */
  readonly renameGroup: (token: string, title: string) => Promise<ApiResult<GroupResponse, GroupEditError>>;
  /** Sets the icon of the group, `null` removing it; gives the whole group. */
  readonly setIcon: (token: string, icon: Emoji | null) => Promise<ApiResult<GroupResponse, GroupEditError>>;
  /** Sets the threshold of the relaunch of the refunds, in cents; gives the whole group. */
  readonly setRefundThreshold: (token: string, refundThreshold: number) => Promise<ApiResult<GroupResponse, GroupEditError>>;
  /**
   * Adds a member at the end of the list; gives the whole group. The id is drawn once, when the sheet to add a member opens, and sent again with each
   * new try: a request whose answer was lost then finds the member it created instead of adding a second one.
   */
  readonly addMember: (token: string, member: NewMember) => Promise<ApiResult<GroupResponse, GroupEditError>>;
  /** Changes fields of a member (name, payment methods); gives the whole group. */
  readonly updateMember: (token: string, id: MemberId, update: MemberUpdate) => Promise<ApiResult<GroupResponse, GroupEditError>>;
  /** Sets a member's photo, a JPEG the phone reduced; gives the whole group and the undo of the change, absent when there is nothing to put back. */
  readonly setPhoto: (token: string, id: MemberId, photo: Blob) => Promise<ApiResult<PhotoChangeResponse, PhotoError>>;
  /** Takes a member's photo away, their initial showing again; gives the whole group and the undo of the removal. */
  readonly removePhoto: (token: string, id: MemberId) => Promise<ApiResult<PhotoChangeResponse, PhotoError>>;
  /** Undoes a change of photo by the undo its answer gave, as is: only the server knows which version the change replaced. */
  readonly undoPhoto: (token: string, id: MemberId, undo: PhotoUndo) => Promise<ApiResult<PhotoChangeResponse, PhotoError>>;
  /**
   * Imports an emoji of the group, its fields and its PNG in one form; gives the whole group. The id is drawn once, when the screen to import opens,
   * and sent again with each try: a request whose answer was lost then finds the emoji it created instead of adding a second one.
   */
  readonly createEmoji: (token: string, emoji: NewGroupEmoji, image: Blob) => Promise<ApiResult<EmojiImageChange, EmojiError>>;
  /** Replaces the image of an emoji of the group by a PNG the phone reduced; gives the whole group. */
  readonly replaceEmojiImage: (token: string, id: GroupEmojiId, image: Blob) => Promise<ApiResult<EmojiImageChange, EmojiError>>;
  /** Renames an emoji of the group or changes its keywords; gives the whole group. */
  readonly updateEmoji: (token: string, id: GroupEmojiId, update: GroupEmojiUpdate) => Promise<ApiResult<GroupResponse, EmojiError>>;
  /** Deletes an emoji of the group, `replacement` shown where it was used, `null` for none; gives the whole group. */
  readonly deleteEmoji: (token: string, id: GroupEmojiId, replacement: Emoji | null) => Promise<ApiResult<GroupResponse, EmojiError>>;
  /**
   * Creates a type of tag after the others; gives the whole group. The id is drawn once, when the screen to create opens, and sent again with each
   * try: a request whose answer was lost then finds the type it created instead of adding a second one.
   */
  readonly createTagType: (token: string, type: NewTagType) => Promise<ApiResult<GroupResponse, TagError>>;
  /** Renames a type of tag or changes its hue; gives the whole group. */
  readonly updateTagType: (token: string, id: TagTypeId, update: TagTypeUpdate) => Promise<ApiResult<GroupResponse, TagError>>;
  /** Deletes a type of tag and every tag of it; gives the whole group. */
  readonly deleteTagType: (token: string, id: TagTypeId) => Promise<ApiResult<GroupResponse, TagError>>;
  /** Creates a tag in a type alive, its id drawn once as for a type; gives the whole group. */
  readonly createTag: (token: string, tag: NewTag) => Promise<ApiResult<GroupResponse, TagError>>;
  /** Renames a tag, replaces its keywords, archives it or brings it back; gives the whole group. */
  readonly updateTag: (token: string, id: TagId, update: TagUpdate) => Promise<ApiResult<GroupResponse, TagError>>;
  /** Deletes a tag; gives the whole group. */
  readonly deleteTag: (token: string, id: TagId) => Promise<ApiResult<GroupResponse, TagError>>;
}

// A request still pending past this is given up as a network failure: an answer that never ends would otherwise hold the outbox lock forever.
const REQUEST_TIMEOUT = 30_000;

interface Schema<T> {
  safeParse(data: unknown): { success: true; data: T } | { success: false };
}

// Answers without a body (204, 202).
const noBody: Schema<undefined> = { safeParse: () => ({ success: true, data: undefined }) };

const EDIT_ERRORS = [
  'group_not_found',
  'invalid_request',
  'member_not_found',
  'too_many_members',
  'member_name_taken',
  'settles_with_refused',
] as const;

const PHOTO_ERRORS = ['group_not_found', 'photos_disabled', 'photo_changed', 'photos_unavailable', 'invalid_request', 'member_not_found'] as const;

const CAPTURE_ERRORS = ['group_not_found', 'photos_disabled', 'photos_unavailable', 'invalid_request'] as const;

const PREVIEW_ERRORS = ['group_not_found', 'photos_disabled', 'photos_unavailable', 'invalid_request'] as const;

const EMOJI_ERRORS = [
  'group_not_found',
  'photos_disabled',
  'photos_unavailable',
  'invalid_request',
  'emoji_not_found',
  'emoji_name_taken',
  'too_many_emoji',
  'replacement_unavailable',
] as const;

const TAG_ERRORS = [
  'group_not_found',
  'invalid_request',
  'tag_type_not_found',
  'tag_not_found',
  'tag_type_name_taken',
  'tag_name_taken',
  'tag_type_unavailable',
  'too_many_tag_types',
  'too_many_tags',
] as const;

const NOTIFICATION_ERRORS = ['group_not_found', 'notifications_disabled', 'too_many_subscriptions', 'invalid_request'] as const;

const REFUND_REQUEST_ERRORS = [
  'group_not_found',
  'refund_not_owed',
  'notifications_unavailable',
  'notifications_disabled',
  'invalid_request',
] as const;

const REMINDER_ERRORS = [
  'group_not_found',
  'operation_not_waiting',
  'notifications_unavailable',
  'notifications_disabled',
  'invalid_request',
] as const;

/** Client of the API of `apps/server`; every answer goes through the schemas of the core before the app reads it. */
export function createApiClient(fetchFn: Fetch): ApiClient {
  // `known`: the error codes the route may answer; any other is outside the contract. `headers`: those of an answer read.
  async function send<T, E extends string>(
    url: string,
    schema: Schema<T>,
    known: readonly E[],
    init?: RequestInit,
  ): Promise<ApiResult<{ readonly body: T; readonly headers: Headers }, E | 'network' | 'unexpected'>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
    }, REQUEST_TIMEOUT);
    let response: Response;
    let body: unknown;
    try {
      response = await fetchFn(url, { ...init, signal: controller.signal });
      body = await response.json().catch(() => undefined);
    } catch {
      return { ok: false, error: 'network' };
    } finally {
      clearTimeout(timeout);
    }
    if (controller.signal.aborted) {
      return { ok: false, error: 'network' };
    }
    if (response.ok) {
      const parsed = schema.safeParse(body);
      return parsed.success ? { ok: true, value: { body: parsed.data, headers: response.headers } } : { ok: false, error: 'unexpected' };
    }
    const error = apiErrorSchema.safeParse(body);
    const code = known.find((candidate) => error.success && candidate === error.data.error);
    return { ok: false, error: code ?? 'unexpected' };
  }

  async function read<T, E extends string>(
    url: string,
    schema: Schema<T>,
    known: readonly E[],
    init?: RequestInit,
  ): Promise<ApiResult<T, E | 'network' | 'unexpected'>> {
    const result = await send(url, schema, known, init);
    return result.ok ? { ok: true, value: result.value.body } : result;
  }

  // The version the request wrote, from its header: only it proves which image the bytes sent became.
  async function readImageChange(url: string, init: RequestInit): Promise<ApiResult<EmojiImageChange, EmojiError>> {
    const result = await send(url, groupResponseSchema, EMOJI_ERRORS, init);
    if (!result.ok) {
      return result;
    }
    const written = emojiImageVersionSchema.safeParse(result.value.headers.get(EMOJI_IMAGE_VERSION_HEADER));
    return { ok: true, value: { group: result.value.body, ...(written.success ? { written: written.data } : {}) } };
  }

  const groupUrl = (token: string) => `/api/groups/${encodeURIComponent(token)}`;
  const emojiUrl = (token: string, id: GroupEmojiId) => `${groupUrl(token)}/emoji/${encodeURIComponent(id)}`;
  const remindersUrl = (token: string, operation: OperationId) => `${groupUrl(token)}/operations/${encodeURIComponent(operation)}/reminders`;
  const refundRequestsUrl = (token: string) => `${groupUrl(token)}/refund-requests`;
  const tagTypeUrl = (token: string, id: TagTypeId) => `${groupUrl(token)}/tag-types/${encodeURIComponent(id)}`;
  const tagUrl = (token: string, id: TagId) => `${groupUrl(token)}/tags/${encodeURIComponent(id)}`;
  const sendJson = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  return {
    async fetchEmojiCatalog() {
      return read(emojiCatalogUrl, emojiCatalogSchema, []);
    },
    async fetchGroup(token) {
      return read(groupUrl(token), groupResponseSchema, ['group_not_found']);
    },
    async fetchChanges(token, since, revision) {
      const query = new URLSearchParams({ since: String(since), ...(revision === undefined ? {} : { revision }) });
      const result = await read(`${groupUrl(token)}/changes?${query.toString()}`, changesResponseSchema, ['group_not_found', 'unknown_cursor']);
      if (result.ok && !pageFollowsQuery({ since, limit: MAX_CHANGES }, result.value)) {
        return { ok: false, error: 'unexpected' };
      }
      return result;
    },
    async sendOperations(token, operations) {
      const result = await read(`${groupUrl(token)}/operations`, operationBatchResponseSchema, ['group_not_found'], sendJson('POST', { operations }));
      if (!result.ok) {
        return result;
      }
      const { results } = result.value;
      const answersEach =
        results.length === operations.length && results.every((answer, index) => answer.revisionId === operations[index]?.revisionId);
      return answersEach ? { ok: true, value: results } : { ok: false, error: 'unexpected' };
    },
    async sendCapture(token, operation, version, value) {
      return read(`${groupUrl(token)}/operations/${encodeURIComponent(operation)}/captures/${version}`, noBody, CAPTURE_ERRORS, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: value,
      });
    },
    async sendPreview(token, image, { drawing, source }) {
      const query = new URLSearchParams({ drawing: String(drawing), source }).toString();
      return read(`${groupUrl(token)}/preview?${query}`, groupResponseSchema, PREVIEW_ERRORS, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: image,
      });
    },
    async reachable() {
      // The lightest route, without the database: any answer, an error included, says the server is reached.
      const result = await read('/api/notifications/key', pushKeyResponseSchema, ['notifications_disabled']);
      return result.ok || result.error !== 'network';
    },
    async fetchPushKey() {
      const result = await read('/api/notifications/key', pushKeyResponseSchema, ['notifications_disabled']);
      return result.ok ? { ok: true, value: result.value.publicKey } : result;
    },
    async subscribe(token, request) {
      const result = await read(`${groupUrl(token)}/subscription`, subscribeResponseSchema, NOTIFICATION_ERRORS, sendJson('PUT', request));
      return result.ok ? { ok: true, value: result.value.groupId } : result;
    },
    async unsubscribe(token, endpoint) {
      return read(`${groupUrl(token)}/subscription`, noBody, NOTIFICATION_ERRORS, sendJson('DELETE', { endpoint }));
    },
    async fetchReminders(token, operation, member) {
      return read(`${remindersUrl(token, operation)}?${new URLSearchParams({ member }).toString()}`, remindersResponseSchema, REMINDER_ERRORS);
    },
    async remind(token, operation, member) {
      return read(remindersUrl(token, operation), remindedResponseSchema, REMINDER_ERRORS, sendJson('POST', { member }));
    },
    async fetchRefundRequests(token, creditor) {
      const query = new URLSearchParams({ member: creditor }).toString();
      return read(`${refundRequestsUrl(token)}?${query}`, refundRequestsResponseSchema, REFUND_REQUEST_ERRORS);
    },
    async requestRefund(token, creditor, debtor) {
      return read(refundRequestsUrl(token), refundRequestedResponseSchema, REFUND_REQUEST_ERRORS, sendJson('POST', { creditor, debtor }));
    },
    async createGroup(token, group) {
      const result = await read(groupUrl(token), groupResponseSchema, ['invalid_request', 'token_in_use'], sendJson('PUT', group));
      // The group this request made holds the one who creates it: any other answer is outside the contract.
      const creator = group.members[0]?.id;
      return result.ok && !result.value.members.some((member) => member.id === creator) ? { ok: false, error: 'unexpected' } : result;
    },
    async renameGroup(token, title) {
      return read(groupUrl(token), groupResponseSchema, EDIT_ERRORS, sendJson('PATCH', { title }));
    },
    async setIcon(token, icon) {
      return read(groupUrl(token), groupResponseSchema, EDIT_ERRORS, sendJson('PATCH', { icon }));
    },
    async setRefundThreshold(token, refundThreshold) {
      return read(groupUrl(token), groupResponseSchema, EDIT_ERRORS, sendJson('PATCH', { refundThreshold }));
    },
    async addMember(token, member) {
      return read(`${groupUrl(token)}/members`, groupResponseSchema, EDIT_ERRORS, sendJson('POST', member));
    },
    async updateMember(token, id, update) {
      return read(`${groupUrl(token)}/members/${encodeURIComponent(id)}`, groupResponseSchema, EDIT_ERRORS, sendJson('PATCH', update));
    },
    async setPhoto(token, id, photo) {
      return read(`${groupUrl(token)}/members/${encodeURIComponent(id)}/photo`, photoChangeResponseSchema, PHOTO_ERRORS, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: photo,
      });
    },
    async removePhoto(token, id) {
      return read(`${groupUrl(token)}/members/${encodeURIComponent(id)}/photo`, photoChangeResponseSchema, PHOTO_ERRORS, { method: 'DELETE' });
    },
    async undoPhoto(token, id, undo) {
      return read(`${groupUrl(token)}/members/${encodeURIComponent(id)}/photo/undo`, photoChangeResponseSchema, PHOTO_ERRORS, sendJson('POST', undo));
    },
    async createEmoji(token, emoji, image) {
      const form = new FormData();
      form.append('id', emoji.id);
      form.append('name', emoji.name);
      form.append('keywords', JSON.stringify(emoji.keywords));
      form.append('image', image, 'emoji.png');
      // Without a Content-Type of its own: the browser writes the multipart boundary in it.
      return readImageChange(`${groupUrl(token)}/emoji`, { method: 'POST', body: form });
    },
    async replaceEmojiImage(token, id, image) {
      return readImageChange(`${emojiUrl(token, id)}/image`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: image,
      });
    },
    async updateEmoji(token, id, update) {
      return read(emojiUrl(token, id), groupResponseSchema, EMOJI_ERRORS, sendJson('PATCH', update));
    },
    async deleteEmoji(token, id, replacement) {
      return read(emojiUrl(token, id), groupResponseSchema, EMOJI_ERRORS, sendJson('DELETE', { replacement }));
    },
    async createTagType(token, type) {
      return read(`${groupUrl(token)}/tag-types`, groupResponseSchema, TAG_ERRORS, sendJson('POST', type));
    },
    async updateTagType(token, id, update) {
      return read(tagTypeUrl(token, id), groupResponseSchema, TAG_ERRORS, sendJson('PATCH', update));
    },
    async deleteTagType(token, id) {
      return read(tagTypeUrl(token, id), groupResponseSchema, TAG_ERRORS, { method: 'DELETE' });
    },
    async createTag(token, tag) {
      return read(`${groupUrl(token)}/tags`, groupResponseSchema, TAG_ERRORS, sendJson('POST', tag));
    },
    async updateTag(token, id, update) {
      return read(tagUrl(token, id), groupResponseSchema, TAG_ERRORS, sendJson('PATCH', update));
    },
    async deleteTag(token, id) {
      return read(tagUrl(token, id), groupResponseSchema, TAG_ERRORS, { method: 'DELETE' });
    },
  };
}
