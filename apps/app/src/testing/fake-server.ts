import {
  type ApiError,
  captureVersion,
  captureVersionSchema,
  type Change,
  changeSchema,
  changesQuerySchema,
  changesResponseSchema,
  decodeStoredCapture,
  DEFAULT_TAG_TYPE,
  type Emoji,
  EMOJI_IMAGE_VERSION_HEADER,
  type EmojiImageVersion,
  emojiImageVersionSchema,
  type GroupEmoji,
  groupEmojiDeletionSchema,
  groupEmojiIdSchema,
  groupEmojiUpdateSchema,
  type GroupResponse,
  groupResponseSchema,
  groupTokenSchema,
  groupUpdateSchema,
  isAcceptedEmojiImage,
  isAcceptedPhoto,
  isAcceptedPreview,
  type Kind,
  MAX_GROUP_EMOJI,
  MAX_GROUP_MEMBERS,
  MAX_TAG_TYPES,
  MAX_TAGS,
  type MemberId,
  memberNameKey,
  memberUpdateSchema,
  type Merge,
  mergeRevision,
  newGroupEmojiSchema,
  newGroupSchema,
  newMemberSchema,
  newTagSchema,
  newTagTypeSchema,
  type Operation,
  operationBatchResponseSchema,
  operationBatchSchema,
  pendingOf,
  type PhotoChangeResponse,
  type PhotoUndo,
  photoUndoSchema,
  type PhotoVersion,
  photoVersionSchema,
  previewSourceSchema,
  previewVersionSchema,
  type RefundRequestedResponse,
  refundRequestSchema,
  refundRequestsQuerySchema,
  refundRequestsResponseSchema,
  type RemindedResponse,
  reminderRequestSchema,
  remindersResponseSchema,
  requestedRefunds,
  type RevisionResult,
  settlesWithRefusal,
  splitStoredCapture,
  type Tag,
  tagIdSchema,
  type TagType,
  tagTypeIdSchema,
  tagTypeUpdateSchema,
  tagUpdateSchema,
  unknownMembers,
  writtenRevision,
} from '@la-pince/core';
import catalog from '@la-pince/core/emoji-catalog.json';
import emojiCatalogUrl from '@la-pince/core/emoji-catalog.json?url';

import type { Fetch } from '../sync/client.ts';

// Test helpers: a fake transport answering as `apps/server` does, every answer built through the schemas of the core.

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export interface FakeServer {
  readonly fetch: Fetch;
  /** URLs asked, in order. */
  readonly calls: string[];
  /** The group as served now, photos included. */
  readonly group: () => GroupResponse;
  /** Members who had a reminder today. */
  readonly reminded: Set<string>;
  /** Refund requests sent today, `<creditor>><debtor>`. */
  readonly refundRequested: Set<string>;
  /** The values of the captures kept, by `<operation>/<version>`, in the order they were first sent. */
  readonly captures: () => ReadonlyMap<string, Uint8Array>;
}

/** Version of a photo as the server draws it: the first 16 bytes of the SHA-256 of its bytes, in base64url. */
export async function photoVersionOf(bytes: Uint8Array<ArrayBuffer>): Promise<PhotoVersion> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes), 0, 16);
  return photoVersionSchema.parse(
    btoa(String.fromCharCode(...digest))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, ''),
  );
}

/** Version of an image of an emoji of the group as the server draws it: 16 random bytes in base64url, new at each image sent. */
export function drawEmojiImageVersion(): EmojiImageVersion {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return emojiImageVersionSchema.parse(
    btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, ''),
  );
}

type ServedMember = GroupResponse['members'][number];

/** The member with fields changed, a field set to `undefined` left out as the server leaves it out. */
function memberWith(member: ServedMember, fields: { readonly [K in keyof ServedMember]?: ServedMember[K] | undefined }): ServedMember {
  return Object.fromEntries(Object.entries({ ...member, ...fields }).filter(([, value]) => value !== undefined)) as ServedMember;
}

/**
 * Serves one group under its token, its changes by pages of `pageSize` (`unknown_cursor` when no change has the revision named at the cursor), and writes the revisions sent into `changes` (a resent revision is a
 * duplicate, one naming a stranger is rejected, one that names its start is added to the current one or refused with its conflict, as the server does); renames the group or changes its icon or its threshold of relaunch, adds its members and changes their name, payment methods and who they settle with (`settlesWithRefusal`), sets, removes and undoes their photos as the
 * server does (`photos_disabled` unless the group says `photos`), imports, changes and deletes its emoji as the server does, creates, changes and deletes its types of tag and tags as the server does (« Catégorie » given at the first write to a group served without the lists), keeps the captures of a receipt sent before their revision and serves their image and reading as the server does (`photos_disabled` unless the group says `photos`), and the catalog of emoji; reminds those who miss something in an expense once a day as the server does, asks a debtor to pay back once a day as the server does, `notified` naming the members with notifications (`notifications_disabled` without it); `answer` may replace the answer to a URL (failure, odd page).
 */
export function fakeServer({
  token,
  group,
  changes = [],
  pageSize = 500,
  notified,
  answer,
}: {
  token: string;
  group: GroupResponse;
  changes?: Change[];
  pageSize?: number;
  notified?: readonly string[];
  answer?: (url: string) => Promise<Response> | undefined;
}): FakeServer {
  const calls: string[] = [];
  const base = `/api/groups/${token}`;
  let served = group;
  const bodyOf = (init: RequestInit | undefined): unknown => JSON.parse(typeof init?.body === 'string' ? init.body : 'null');
  const error = (code: ApiError['error'], status: number) => Promise.resolve(json({ error: code } satisfies ApiError, status));
  const nameTaken = (name: string, self: string) =>
    served.members.some((member) => member.id !== self && memberNameKey(member.name) === memberNameKey(name));
  // `written`: the version of the image the request wrote, named by its header as the server does.
  const answerGroup = (status = 200, written?: EmojiImageVersion) => {
    const response = json(groupResponseSchema.parse(served), status);
    if (written !== undefined) {
      response.headers.set(EMOJI_IMAGE_VERSION_HEADER, written);
    }
    return Promise.resolve(response);
  };
  // Versions each member points to, the photo and the one before it, and the bytes of each version kept, by member and version.
  const previous = new Map<string, PhotoVersion | null>();
  const bytes = new Map<string, Uint8Array<ArrayBuffer>>();
  const photoOf = (id: string): PhotoVersion | null => served.members.find((member) => member.id === id)?.photo ?? null;
  const point = (id: string, photo: PhotoVersion | null, before: PhotoVersion | null) => {
    previous.set(id, before);
    served = {
      ...served,
      members: served.members.map((member) => {
        if (member.id !== id) {
          return member;
        }
        return memberWith(member, { photo: photo ?? undefined });
      }),
    };
  };
  const answerPhoto = (undo: PhotoUndo | undefined) =>
    Promise.resolve(json({ ...groupResponseSchema.parse(served), ...(undo === undefined ? {} : { undo }) } satisfies PhotoChangeResponse));
  // Images of the group's emoji by emoji and version.
  const emojiImages = new Map<string, Uint8Array<ArrayBuffer>>();
  const liveEmoji = () => (served.emoji ?? []).filter((emoji) => emoji.deleted !== true);
  const emojiNameTaken = (name: string, self: string) =>
    liveEmoji().some((emoji) => emoji.id !== self && memberNameKey(emoji.name) === memberNameKey(name));
  const setEmoji = (emoji: readonly GroupEmoji[]) => {
    const rest = { ...served };
    delete rest.emoji;
    served = emoji.length === 0 ? rest : { ...rest, emoji: [...emoji] };
  };
  const pngOf = async (body: unknown): Promise<Uint8Array<ArrayBuffer> | undefined> => {
    if (!(body instanceof Blob) || body.type !== 'image/png') {
      return undefined;
    }
    const read = new Uint8Array(await body.arrayBuffer());
    return isAcceptedEmojiImage(read) ? read : undefined;
  };
  const keepImage = (id: string, png: Uint8Array<ArrayBuffer>) => {
    const version = drawEmojiImageVersion();
    emojiImages.set(`${id}/${version}`, png);
    return version;
  };
  const emojiError = (code: ApiError['error'], status: number) => json({ error: code } satisfies ApiError, status);
  const parsed = (text: FormDataEntryValue | null | undefined): unknown => {
    try {
      return typeof text === 'string' ? (JSON.parse(text) as unknown) : undefined;
    } catch {
      return undefined;
    }
  };
  const importEmoji = async (form: FormData | undefined): Promise<Response> => {
    const fields = newGroupEmojiSchema.safeParse({ id: form?.get('id'), name: form?.get('name'), keywords: parsed(form?.get('keywords')) });
    const png = await pngOf(form?.get('image'));
    if (!fields.success || png === undefined) {
      return emojiError('invalid_request', 400);
    }
    if ((served.emoji ?? []).some((emoji) => emoji.id === fields.data.id)) {
      return answerGroup();
    }
    if (liveEmoji().length >= MAX_GROUP_EMOJI) {
      return emojiError('too_many_emoji', 409);
    }
    if (emojiNameTaken(fields.data.name, fields.data.id)) {
      return emojiError('emoji_name_taken', 409);
    }
    const written = keepImage(fields.data.id, png);
    setEmoji([...(served.emoji ?? []), { ...fields.data, image: written }]);
    return answerGroup(201, written);
  };
  // The emoji deleted, `next` replacing it, and the lines that named it as their replacement naming `next` too, as the server rewrites them.
  const deleteEmoji = (id: string, next: Emoji | null) => {
    const deleted = (emoji: GroupEmoji): GroupEmoji => {
      return { id: emoji.id, name: emoji.name, keywords: emoji.keywords, deleted: true, ...(next === null ? {} : { replacement: next }) };
    };
    const pointsHere = (emoji: GroupEmoji) => typeof emoji.replacement === 'object' && emoji.replacement.group === id;
    setEmoji((served.emoji ?? []).map((emoji) => (emoji.id === id || pointsHere(emoji) ? deleted(emoji) : emoji)));
  };
  const emojiRoute = async (url: string, init: RequestInit | undefined): Promise<Response> => {
    if (served.photos !== true) {
      return emojiError('photos_disabled', 404);
    }
    const [, rawId = '', rest = ''] = /^\/emoji(?:\/([^/]+))?(?:\/(.*))?$/.exec(url.slice(base.length)) ?? [];
    const id = decodeURIComponent(rawId);
    if (id === '' && init?.method === 'POST') {
      return importEmoji(init.body instanceof FormData ? init.body : undefined);
    }
    if (rest.startsWith('images/')) {
      const kept = emojiImages.get(`${id}/${rest.slice('images/'.length)}`);
      return kept === undefined ? emojiError('emoji_not_found', 404) : new Response(kept.slice(), { headers: { 'Content-Type': 'image/png' } });
    }
    const valid = groupEmojiIdSchema.safeParse(id).success;
    const current = liveEmoji().find((emoji) => emoji.id === id);
    const replace = (changed: GroupEmoji) => {
      setEmoji((served.emoji ?? []).map((emoji) => (emoji.id === id ? changed : emoji)));
    };
    if (rest === 'image' && init?.method === 'PUT') {
      const png = await pngOf(init.body);
      if (!valid || png === undefined) {
        return emojiError('invalid_request', 400);
      }
      if (current === undefined) {
        return emojiError('emoji_not_found', 404);
      }
      const written = keepImage(id, png);
      replace({ ...current, image: written });
      return answerGroup(200, written);
    }
    if (rest === '' && init?.method === 'PATCH') {
      const update = groupEmojiUpdateSchema.safeParse(bodyOf(init));
      if (!valid || !update.success) {
        return emojiError('invalid_request', 400);
      }
      if (current === undefined) {
        return emojiError('emoji_not_found', 404);
      }
      const { name = current.name, keywords = current.keywords } = update.data;
      if (emojiNameTaken(name, id)) {
        return emojiError('emoji_name_taken', 409);
      }
      replace({ ...current, name, keywords });
      return answerGroup();
    }
    const deletion = groupEmojiDeletionSchema.safeParse(bodyOf(init));
    if (rest !== '' || init?.method !== 'DELETE' || !valid || !deletion.success) {
      return emojiError('invalid_request', 400);
    }
    // A deletion sent again is a replay, whatever replacement it asks, as the server answers it.
    if ((served.emoji ?? []).some((emoji) => emoji.id === id && emoji.deleted === true)) {
      return answerGroup();
    }
    if (current === undefined) {
      return emojiError('emoji_not_found', 404);
    }
    const { replacement } = deletion.data;
    if (
      typeof replacement === 'object' &&
      replacement !== null &&
      (replacement.group === id || !liveEmoji().some((emoji) => emoji.id === replacement.group))
    ) {
      return emojiError('replacement_unavailable', 409);
    }
    deleteEmoji(id, replacement);
    return answerGroup();
  };
  // Ids of the types and tags deleted, which the group no longer gives: a creation under one of them, or a deletion sent again, is a replay.
  const deletedTypes = new Set<string>();
  const deletedTags = new Set<string>();
  const setTags = (tagTypes: readonly TagType[], tags: readonly Tag[]) => {
    // In the order of their ids, as the server reads them.
    served = { ...served, tagTypes: [...tagTypes], tags: tags.toSorted((a, b) => (a.id < b.id ? -1 : 1)) };
  };
  const tagRoute = (url: string, init: RequestInit | undefined): Promise<Response> => {
    // A group served without the lists is one from before the tags: a write gives it « Catégorie » first, as the server does at its first read.
    if (served.tagTypes === undefined) {
      setTags([DEFAULT_TAG_TYPE], served.tags ?? []);
    }
    const types = served.tagTypes ?? [];
    const tags = served.tags ?? [];
    const [, kind = '', rawId = ''] = /^\/(tag-types|tags)(?:\/([^/]+))?$/.exec(url.slice(base.length)) ?? [];
    const id = decodeURIComponent(rawId);
    const sameName = (name: string) => (other: { readonly id: string; readonly name: string }) =>
      other.id !== id && memberNameKey(other.name) === memberNameKey(name);
    if (kind === 'tag-types' && id === '' && init?.method === 'POST') {
      const created = newTagTypeSchema.safeParse(bodyOf(init));
      if (!created.success) {
        return error('invalid_request', 400);
      }
      if (deletedTypes.has(created.data.id) || types.some((type) => type.id === created.data.id)) {
        return answerGroup();
      }
      if (types.length >= MAX_TAG_TYPES) {
        return error('too_many_tag_types', 409);
      }
      if (types.some((type) => memberNameKey(type.name) === memberNameKey(created.data.name))) {
        return error('tag_type_name_taken', 409);
      }
      setTags([...types, created.data], tags);
      return answerGroup(201);
    }
    if (kind === 'tags' && id === '' && init?.method === 'POST') {
      const created = newTagSchema.safeParse(bodyOf(init));
      if (!created.success) {
        return error('invalid_request', 400);
      }
      const { keywords = [], ...fields } = created.data;
      if (deletedTags.has(fields.id) || tags.some((tag) => tag.id === fields.id)) {
        return answerGroup();
      }
      if (!types.some((type) => type.id === fields.type)) {
        return error('tag_type_unavailable', 409);
      }
      if (tags.length >= MAX_TAGS) {
        return error('too_many_tags', 409);
      }
      if (tags.some((tag) => tag.type === fields.type && memberNameKey(tag.name) === memberNameKey(fields.name))) {
        return error('tag_name_taken', 409);
      }
      setTags(types, [...tags, { ...fields, keywords, archived: false }]);
      return answerGroup(201);
    }
    if (kind === 'tag-types') {
      const typeId = tagTypeIdSchema.safeParse(id);
      const current = types.find((type) => type.id === id);
      if (init?.method === 'PATCH') {
        const update = tagTypeUpdateSchema.safeParse(bodyOf(init));
        if (!typeId.success || !update.success) {
          return error('invalid_request', 400);
        }
        if (current === undefined) {
          return error('tag_type_not_found', 404);
        }
        const { name = current.name, hue = current.hue } = update.data;
        if (types.some(sameName(name))) {
          return error('tag_type_name_taken', 409);
        }
        setTags(
          types.map((type) => (type.id === id ? { ...type, name, hue } : type)),
          tags,
        );
        return answerGroup();
      }
      if (init?.method !== 'DELETE' || !typeId.success) {
        return error('invalid_request', 400);
      }
      if (current === undefined) {
        return deletedTypes.has(id) ? answerGroup() : error('tag_type_not_found', 404);
      }
      // The type takes every tag of it along, archived ones included.
      deletedTypes.add(id);
      tags.filter((tag) => tag.type === id).forEach((tag) => deletedTags.add(tag.id));
      setTags(
        types.filter((type) => type.id !== id),
        tags.filter((tag) => tag.type !== id),
      );
      return answerGroup();
    }
    const tagId = tagIdSchema.safeParse(id);
    const current = tags.find((tag) => tag.id === id);
    if (kind === 'tags' && init?.method === 'PATCH') {
      const update = tagUpdateSchema.safeParse(bodyOf(init));
      if (!tagId.success || !update.success) {
        return error('invalid_request', 400);
      }
      if (current === undefined) {
        return error('tag_not_found', 404);
      }
      const { name = current.name, keywords = current.keywords, archived = current.archived } = update.data;
      if (tags.some((tag) => tag.type === current.type && sameName(name)(tag))) {
        return error('tag_name_taken', 409);
      }
      setTags(
        types,
        tags.map((tag) => (tag.id === id ? { ...tag, name, keywords, archived } : tag)),
      );
      return answerGroup();
    }
    if (kind !== 'tags' || init?.method !== 'DELETE' || !tagId.success) {
      return error('invalid_request', 400);
    }
    if (current === undefined) {
      return deletedTags.has(id) ? answerGroup() : error('tag_not_found', 404);
    }
    deletedTags.add(id);
    setTags(
      types,
      tags.filter((tag) => tag.id !== id),
    );
    return answerGroup();
  };
  // As the server: the picture checked, kept under a version drawn at random, the group answered naming it.
  const previewRoute = async (url: string, init: RequestInit | undefined): Promise<Response> => {
    if (served.photos !== true) {
      return json({ error: 'photos_disabled' } satisfies ApiError, 404);
    }
    const source = previewSourceSchema.safeParse(Object.fromEntries(new URL(url, 'http://localhost').searchParams));
    const picture = new Uint8Array(init?.body instanceof Blob ? await init.body.arrayBuffer() : new ArrayBuffer(0));
    if (init?.method !== 'PUT' || new Headers(init.headers).get('Content-Type') !== 'image/png' || !source.success || !isAcceptedPreview(picture)) {
      return json({ error: 'invalid_request' } satisfies ApiError, 400);
    }
    const version = previewVersionSchema.parse(crypto.randomUUID().replaceAll('-', '').slice(0, 22));
    served = { ...served, preview: { ...source.data, version } };
    return answerGroup();
  };
  const keptCaptures = new Map<string, Uint8Array>();
  // As the server: the value checked and its version drawn again, kept once under the operation, which may not exist yet; a replay answers the same.
  // Read back, the image or the reading cut out of the value.
  const captureRoute = async (url: string, init: RequestInit | undefined): Promise<Response> => {
    if (served.photos !== true) {
      return json({ error: 'photos_disabled' } satisfies ApiError, 404);
    }
    const [, operation = '', rawVersion = '', reading] = /^\/operations\/([^/]+)\/captures\/([^/]+)(\/reading)?$/.exec(url.slice(base.length)) ?? [];
    const version = captureVersionSchema.safeParse(rawVersion);
    if ((init?.method ?? 'GET') === 'GET') {
      const parts = version.success
        ? splitStoredCapture(keptCaptures.get(`${decodeURIComponent(operation)}/${version.data}`) ?? new Uint8Array())
        : undefined;
      return parts === undefined
        ? json({ error: 'capture_not_found' } satisfies ApiError, 404)
        : new Response((reading === undefined ? parts.jpeg : parts.reading).slice(), {
            headers: { 'Content-Type': reading === undefined ? 'image/jpeg' : 'application/json' },
          });
    }
    const value = init?.body instanceof Uint8Array ? init.body : new Uint8Array();
    const contentType = new Headers(init?.headers).get('Content-Type');
    if (
      init?.method !== 'PUT' ||
      reading !== undefined ||
      contentType !== 'application/octet-stream' ||
      !version.success ||
      decodeStoredCapture(value) === undefined ||
      (await captureVersion(value)) !== version.data
    ) {
      return json({ error: 'invalid_request' } satisfies ApiError, 400);
    }
    keptCaptures.set(`${decodeURIComponent(operation)}/${version.data}`, value);
    return new Response(null, { status: 204 });
  };
  const photoRoute = async (url: string, init: RequestInit | undefined): Promise<Response> => {
    const [, id = '', rest = ''] = /^\/members\/([^/]+)\/(.*)$/.exec(url.slice(base.length)) ?? [];
    const member = decodeURIComponent(id);
    if (served.photos !== true) {
      return json({ error: 'photos_disabled' } satisfies ApiError, 404);
    }
    if (rest.startsWith('photos/')) {
      const kept = bytes.get(`${member}/${rest.slice('photos/'.length)}`);
      return kept === undefined
        ? json({ error: 'photo_not_found' } satisfies ApiError, 404)
        : new Response(kept.slice(), { headers: { 'Content-Type': 'image/jpeg' } });
    }
    if (!served.members.some((candidate) => candidate.id === member)) {
      return json({ error: 'member_not_found' } satisfies ApiError, 404);
    }
    const now = photoOf(member);
    const before = previous.get(member) ?? null;
    if (rest === 'photo' && init?.method === 'PUT') {
      const body = new Uint8Array(init.body instanceof Blob ? await init.body.arrayBuffer() : new ArrayBuffer(0));
      if (!isAcceptedPhoto(body)) {
        return json({ error: 'invalid_request' } satisfies ApiError, 400);
      }
      const version = await photoVersionOf(body);
      bytes.set(`${member}/${version}`, body);
      if (now === version) {
        return answerPhoto({ version, previous: before });
      }
      point(member, version, now);
      return answerPhoto({ version, previous: now });
    }
    if (rest === 'photo' && init?.method === 'DELETE') {
      if (now === null) {
        return answerPhoto(before === null ? undefined : { version: null, previous: before });
      }
      point(member, null, now);
      return answerPhoto({ version: null, previous: now });
    }
    const undo = photoUndoSchema.safeParse(bodyOf(init));
    if (rest !== 'photo/undo' || !undo.success) {
      return json({ error: 'invalid_request' } satisfies ApiError, 400);
    }
    if (now === undo.data.version && before === undo.data.previous) {
      point(member, undo.data.previous, undo.data.version);
      return answerPhoto({ version: undo.data.previous, previous: undo.data.version });
    }
    return now === undo.data.previous ? answerPhoto(undefined) : json({ error: 'photo_changed' } satisfies ApiError, 409);
  };
  // The revisions as the phones sent them, an answer being written with those of others.
  const received = new Map<string, Operation>();
  const added = (operation: Operation, refused: ReadonlyMap<string, Operation>): Merge | { readonly ok: true; readonly operation: Operation } => {
    if (!('entry' in operation) || operation.basedOn === undefined) {
      return { ok: true, operation: writtenRevision(operation) };
    }
    const { revision, as } = operation.basedOn;
    const written = changes.find((candidate) => candidate.revisionId === revision);
    const from = as === 'written' ? written : (received.get(revision) ?? written ?? refused.get(revision));
    const current = changes
      .filter((candidate) => candidate.id === operation.id)
      .toSorted((a, b) => a.seq - b.seq)
      .at(-1);
    return from !== undefined && 'entry' in from && from.id === operation.id && current !== undefined
      ? mergeRevision(from, current, operation)
      : { ok: false, conflict: { kind: 'unknown_base' } };
  };
  const remindedToday = new Set<string>();
  const reminderRoute = (url: string, init: RequestInit | undefined): Promise<Response> => {
    const [path = '', search] = url.slice(base.length).split('?');
    const sends = init?.method === 'POST';
    const asked = reminderRequestSchema.safeParse(sends ? bodyOf(init) : Object.fromEntries(new URLSearchParams(search)));
    if (notified === undefined) {
      return error('notifications_disabled', 404);
    }
    if (!asked.success || !served.members.some((member) => member.id === asked.data.member)) {
      return error('invalid_request', 400);
    }
    const id = decodeURIComponent(path.split('/')[2] ?? '');
    const current = changes
      .filter((candidate) => candidate.id === id)
      .toSorted((a, b) => a.seq - b.seq)
      .at(-1);
    const missing = pendingOf(current)?.missing ?? [];
    if (missing.length === 0) {
      return error('operation_not_waiting', 409);
    }
    const others = missing.filter((member) => member !== asked.data.member);
    const reachable = others.filter((member) => notified.includes(member));
    const toRemind = sends ? reachable.filter((member) => !remindedToday.has(member)) : [];
    toRemind.forEach((member) => remindedToday.add(member));
    const state = remindersResponseSchema.parse({
      reachable: reachable.length,
      remindedToday: reachable.filter((member) => remindedToday.has(member)).length,
      withoutNotifications: others.length - reachable.length,
    });
    return Promise.resolve(json(sends ? ({ ...state, sent: toRemind.length } satisfies RemindedResponse) : state));
  };
  const requestedToday = new Set<string>();
  const refundRoute = (url: string, init: RequestInit | undefined): Promise<Response> => {
    const sends = init?.method === 'POST';
    const search = url.split('?')[1] ?? '';
    const asked = sends
      ? refundRequestSchema.safeParse(bodyOf(init))
      : refundRequestsQuerySchema.safeParse(Object.fromEntries(new URLSearchParams(search)));
    if (notified === undefined) {
      return error('notifications_disabled', 404);
    }
    const creditor = asked.success ? ('creditor' in asked.data ? asked.data.creditor : asked.data.member) : undefined;
    if (creditor === undefined || !served.members.some((member) => member.id === creditor)) {
      return error('invalid_request', 400);
    }
    const latest = new Map(changes.toSorted((a, b) => a.seq - b.seq).map((one) => [one.id, one]));
    if (sends && !served.members.some((member) => asked.success && 'debtor' in asked.data && member.id === asked.data.debtor)) {
      return error('invalid_request', 400);
    }
    const owed = requestedRefunds({ members: served.members, operations: latest.values() }, creditor);
    const lineOf = (debtor: MemberId, amount: number) => ({
      debtor,
      amount,
      reachable: notified.includes(debtor),
      requestedToday: requestedToday.has(`${creditor}>${debtor}`),
    });
    if (!sends) {
      return Promise.resolve(json(refundRequestsResponseSchema.parse({ debtors: [...owed].map(([debtor, amount]) => lineOf(debtor, amount)) })));
    }
    const debtor = asked.success && 'debtor' in asked.data ? asked.data.debtor : undefined;
    const amount = debtor === undefined ? undefined : owed.get(debtor);
    if (debtor === undefined || amount === undefined) {
      return error('refund_not_owed', 409);
    }
    const before = lineOf(debtor, amount);
    const sent = before.reachable && !before.requestedToday;
    if (sent) {
      requestedToday.add(`${creditor}>${debtor}`);
    }
    return Promise.resolve(json({ ...lineOf(debtor, amount), sent } satisfies RefundRequestedResponse));
  };
  return {
    calls,
    reminded: remindedToday,
    refundRequested: requestedToday,
    group: () => served,
    captures: () => keptCaptures,
    fetch: (url, init) => {
      calls.push(url);
      const replaced = answer?.(url);
      if (replaced !== undefined) {
        return replaced;
      }
      // Served with the app, not by the API.
      if (url === emojiCatalogUrl) {
        return Promise.resolve(json(catalog));
      }
      if (url.startsWith(base) && /^\/members\/[^/]+\/photos?(\/|$)/.test(url.slice(base.length))) {
        return photoRoute(url, init);
      }
      if (url.startsWith(base) && /^\/emoji(\/|$)/.test(url.slice(base.length))) {
        return emojiRoute(url, init);
      }
      if (url.startsWith(base) && /^\/(tag-types|tags)(\/|$)/.test(url.slice(base.length))) {
        return tagRoute(url, init);
      }
      if (url.startsWith(base) && /^\/preview(\?|$)/.test(url.slice(base.length))) {
        return previewRoute(url, init);
      }
      if (url.startsWith(base) && /^\/operations\/[^/]+\/captures\//.test(url.slice(base.length))) {
        return captureRoute(url, init);
      }
      if (url.startsWith(base) && /^\/operations\/[^/]+\/reminders(\?|$)/.test(url.slice(base.length))) {
        return reminderRoute(url, init);
      }
      if (url.startsWith(base) && /^\/refund-requests(\?|$)/.test(url.slice(base.length))) {
        return refundRoute(url, init);
      }
      if (url === base && init?.method === 'PATCH') {
        const update = groupUpdateSchema.safeParse(bodyOf(init));
        if (!update.success) {
          return error('invalid_request', 400);
        }
        const { title = served.title, icon, refundThreshold } = update.data;
        const { icon: kept, ...rest } = served;
        const next = icon === undefined ? kept : (icon ?? undefined);
        served = { ...rest, title, ...(next === undefined ? {} : { icon: next }), ...(refundThreshold === undefined ? {} : { refundThreshold }) };
        return answerGroup();
      }
      if (url === base) {
        return answerGroup();
      }
      if (url === `${base}/members` && init?.method === 'POST') {
        const member = newMemberSchema.safeParse(bodyOf(init));
        if (!member.success) {
          return error('invalid_request', 400);
        }
        if (served.members.some(({ id }) => id === member.data.id)) {
          return answerGroup();
        }
        if (served.members.length >= MAX_GROUP_MEMBERS) {
          return error('too_many_members', 409);
        }
        if (nameTaken(member.data.name, member.data.id)) {
          return error('member_name_taken', 409);
        }
        served = { ...served, members: [...served.members, member.data] };
        return answerGroup(201);
      }
      if (url.startsWith(`${base}/members/`) && init?.method === 'PATCH') {
        const id = decodeURIComponent(url.slice(`${base}/members/`.length));
        const update = memberUpdateSchema.safeParse(bodyOf(init));
        if (!update.success) {
          return error('invalid_request', 400);
        }
        const edited = served.members.find((member) => member.id === id);
        if (edited === undefined) {
          return error('member_not_found', 404);
        }
        const { name, paymentMethods, settlesWith } = update.data;
        if (name !== undefined && nameTaken(name, id)) {
          return error('member_name_taken', 409);
        }
        const refusal = settlesWith === undefined ? undefined : settlesWithRefusal(served.members, edited.id, settlesWith);
        if (refusal !== undefined) {
          return refusal === 'self' ? error('invalid_request', 400) : error('settles_with_refused', 409);
        }
        served = {
          ...served,
          members: served.members.map((member) => {
            if (member.id !== id) {
              return member;
            }
            const methods = paymentMethods ?? member.paymentMethods ?? [];
            // As the server: no list for no method.
            return memberWith(member, {
              name: name ?? member.name,
              paymentMethods: methods.length === 0 ? undefined : methods,
              // As the server: settling with the group is stored as nothing.
              settlesWith: settlesWith === undefined ? member.settlesWith : (settlesWith ?? undefined),
            });
          }),
        };
        return answerGroup();
      }
      if (url === `${base}/operations` && init?.method === 'POST') {
        const batch = operationBatchSchema.parse(JSON.parse(typeof init.body === 'string' ? init.body : ''));
        const members = new Set(served.members.map((member) => member.id));
        const refused = new Map<string, Operation>();
        const results = batch.operations.map((operation): RevisionResult => {
          if (changes.some((current) => current.revisionId === operation.revisionId)) {
            return { revisionId: operation.revisionId, status: 'duplicate' };
          }
          if (unknownMembers(operation, members).length > 0) {
            return { revisionId: operation.revisionId, status: 'rejected', reason: 'unknown_member' };
          }
          const merge = added(operation, refused);
          if (!merge.ok) {
            refused.set(operation.revisionId, operation);
            return { revisionId: operation.revisionId, status: 'rejected', reason: 'not_added', conflict: merge.conflict };
          }
          seq += 1;
          const createdSeq = changes.find((current) => current.id === operation.id)?.createdSeq ?? seq;
          received.set(operation.revisionId, operation);
          changes.push(changeSchema.parse({ ...merge.operation, seq, createdSeq }));
          return { revisionId: operation.revisionId, status: 'written', seq };
        });
        return Promise.resolve(json(operationBatchResponseSchema.parse({ results })));
      }
      const [path, search = ''] = url.split('?');
      if (path !== `${base}/changes`) {
        return Promise.resolve(json({ error: 'group_not_found' } satisfies ApiError, 404));
      }
      const query = changesQuerySchema.safeParse(Object.fromEntries(new URLSearchParams(search)));
      if (!query.success) {
        return Promise.resolve(json({ error: 'invalid_request' } satisfies ApiError, 400));
      }
      const { since, revision } = query.data;
      if (revision !== undefined && !changes.some((candidate) => candidate.seq === since && candidate.revisionId === revision)) {
        return Promise.resolve(json({ error: 'unknown_cursor' } satisfies ApiError, 409));
      }
      const after = changes.filter((candidate) => candidate.seq > since).toSorted((a, b) => a.seq - b.seq);
      const page = after.slice(0, pageSize);
      return Promise.resolve(
        json(changesResponseSchema.parse({ changes: page, cursor: page.at(-1)?.seq ?? since, hasMore: after.length > pageSize })),
      );
    },
  };
}

export interface FakeInstance {
  readonly fetch: Fetch;
  /** URLs asked, in order. */
  readonly calls: string[];
  /** The groups served now, by token. */
  readonly groups: () => ReadonlyMap<string, GroupResponse>;
}

/**
 * An instance serving several groups, each as `fakeServer` does, and creating one by `PUT /api/groups/:token` as the server does: 201 and the group,
 * 200 for a request sent again (a group under that token holding the first member sent), `token_in_use` for another body under a token taken;
 * `answer` may replace the answer to a URL.
 */
export function fakeInstance({
  groups = {},
  answer,
}: {
  groups?: Readonly<Record<string, GroupResponse>>;
  answer?: (url: string, init: RequestInit | undefined) => Promise<Response> | undefined;
} = {}): FakeInstance {
  const calls: string[] = [];
  const servers = new Map(Object.entries(groups).map(([token, group]) => [token, fakeServer({ token, group })]));
  const respond = (body: unknown, status: number) => Promise.resolve(json(body, status));
  return {
    calls,
    groups: () => new Map([...servers].map(([token, server]) => [token, server.group()])),
    fetch: (url, init) => {
      calls.push(url);
      const replaced = answer?.(url, init);
      if (replaced !== undefined) {
        return replaced;
      }
      const token = /^\/api\/groups\/([^/?]+)/.exec(url)?.[1];
      const known = token === undefined ? undefined : servers.get(decodeURIComponent(token));
      if (token !== undefined && init?.method === 'PUT' && url === `/api/groups/${token}`) {
        const group = newGroupSchema.safeParse(JSON.parse(typeof init.body === 'string' ? init.body : 'null'));
        if (!group.success || !groupTokenSchema.safeParse(decodeURIComponent(token)).success) {
          return respond({ error: 'invalid_request' } satisfies ApiError, 400);
        }
        if (known !== undefined) {
          const creator = group.data.members[0]?.id;
          return known.group().members.some((member) => member.id === creator)
            ? respond(known.group(), 200)
            : respond({ error: 'token_in_use' } satisfies ApiError, 409);
        }
        const { title, icon, members } = group.data;
        // With « Catégorie », which the server creates at the read of the group its creation answers.
        const created = fakeServer({
          token: decodeURIComponent(token),
          group: { title, ...(icon === undefined ? {} : { icon }), members, tagTypes: [DEFAULT_TAG_TYPE], tags: [] },
        });
        servers.set(decodeURIComponent(token), created);
        return respond(created.group(), 201);
      }
      if (known !== undefined) {
        return known.fetch(url, init);
      }
      if (url === emojiCatalogUrl) {
        return Promise.resolve(json(catalog));
      }
      return respond({ error: 'group_not_found' } satisfies ApiError, 404);
    },
  };
}

let seq = 0;

/**
 * A change of the fake server: an expense paid by `payer` with fixed amounts, a reimbursement, an income `payer` received, of the expense `refundOf`
 * or not, a deletion, or the `entry` given as it is (a version 2), `emoji` and `tags` read as the app reads them; seqs grow with each call.
 */
export function change(fields: {
  id: string;
  date: string;
  title?: string;
  createdSeq?: number;
  payer?: string;
  lines?: readonly (readonly [string, number])[];
  kind?: Kind;
  refundOf?: string;
  author?: string;
  recordedAt?: string;
  deleted?: boolean;
  entry?: object;
  emoji?: unknown;
  tags?: unknown;
  captures?: readonly object[];
}): Change {
  seq += 1;
  const base = {
    id: fields.id,
    revisionId: `rev-${String(seq)}`,
    title: fields.title ?? `Opération ${fields.id}`,
    date: fields.date,
    seq,
    createdSeq: fields.createdSeq ?? seq,
    ...(fields.author === undefined ? {} : { author: fields.author }),
    ...(fields.recordedAt === undefined ? {} : { recordedAt: fields.recordedAt }),
    ...(fields.emoji === undefined ? {} : { emoji: fields.emoji }),
    ...(fields.tags === undefined ? {} : { tags: fields.tags }),
    ...(fields.captures === undefined ? {} : { captures: fields.captures }),
    ...(fields.refundOf === undefined ? {} : { refundOf: fields.refundOf }),
  };
  if (fields.deleted === true) {
    return changeSchema.parse({ ...base, deleted: true });
  }
  if (fields.entry !== undefined) {
    return changeSchema.parse({ ...base, entry: fields.entry });
  }
  const lines = (fields.lines ?? [['m1', 1_000]]).map(([member, amount]) => ({ member, amount }));
  return changeSchema.parse({ ...base, entry: { version: 1, kind: fields.kind ?? 'expense', payer: fields.payer ?? 'm1', lines } });
}
