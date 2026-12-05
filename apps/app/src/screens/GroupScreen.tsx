import { type GroupEmojiId, type GroupResponse, groupTokenSchema, type MemberId, type PhotoChangeResponse } from '@la-pince/core';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'wouter';

import { loadErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { summaryOf } from '../model/groupSummary.ts';
import { openGroupDb } from '../storage/groupDb.ts';
import { groupEmojiPreloader, keepSentEmoji } from '../storage/groupEmojiCache.ts';
import { recordOpening, updateSummary } from '../storage/phoneGroups.ts';
import { keepSentPhoto, preloadPhotos } from '../storage/photoCache.ts';
import { pendingRemovals } from '../storage/removalJournal.ts';
import { type ApiResult, type EmojiError, type EmojiImageChange, groupEmojiImageUrl, type PhotoError, photoUrl } from '../sync/client.ts';
import { useApiClient } from '../sync/context.ts';
import { createGroupStore } from '../sync/groupStore.ts';
import { settleRemoval } from '../sync/removeGroup.ts';
import { afterNextPaint, type AfterPaint } from './afterNextPaint.ts';
import { GroupHome } from './GroupHome.tsx';
import { InstallOffer } from './InstallOffer.tsx';
import layout from './Layout.module.css';
import { Layout } from './Layout.tsx';
import type { GroupEdit, PhotoResult } from './view.ts';

/** Screen of a group link (`/g/:token` and below): checks the token, reads the group from the server, then hands it to the group's home. */
export function GroupScreen({ token }: { readonly token: string }): ReactNode {
  if (!groupTokenSchema.safeParse(token).success) {
    return (
      <Layout>
        <p className={layout.error}>{m.link_invalid()}</p>
        <OtherLink />
      </Layout>
    );
  }
  return <GroupLoader key={token} token={token} />;
}

function GroupLoader({ token }: { readonly token: string }) {
  const client = useApiClient();
  // A removal of this link left halfway ends first: the group opened again starts from an empty copy. Without one, the copy opens as it always did,
  // with no wait added before the first read.
  const [store] = useState(() =>
    createGroupStore(client, token, () =>
      pendingRemovals().includes(token)
        ? settleRemoval(token)
            .catch(() => undefined)
            .then(() => openGroupDb(token))
        : openGroupDb(token),
    ),
  );
  // Each edit answers the whole group, shown at once. A refusal or a lost answer reads the group again: the edit may have gone through, or another
  // phone made the same one, and the next try would be judged on a stale list.
  const [edits] = useState((): Omit<GroupEdit, 'online' | 'photos'> => {
    const shown = <E extends string>(result: ApiResult<GroupResponse, E>): { readonly ok: true } | { readonly ok: false; readonly error: E } => {
      if (!result.ok) {
        void store.reread();
        return result;
      }
      store.applyGroup(result.value);
      return { ok: true };
    };
    // `sent`: the photo this phone sent, kept under its address before the group shows it. Its version is the one its undo names: the group
    // answered is read after the change, and may already carry a photo another phone set in between.
    const photoShown = async (result: ApiResult<PhotoChangeResponse, PhotoError>, id: MemberId, sent?: Blob): Promise<PhotoResult> => {
      if (!result.ok) {
        void store.reread();
        return result;
      }
      const { undo, ...group } = result.value;
      const version = undo?.version;
      if (sent !== undefined && version !== undefined && version !== null) {
        await keepSentPhoto(photoUrl(token, id, version), sent).catch(() => undefined);
      }
      store.applyGroup(group);
      return undo === undefined ? { ok: true } : { ok: true, undo };
    };
    // The image just sent, kept under its address before the group shows it, so that the one who sends it sees it without waiting for the
    // server's store; only under the version the answer says this request wrote, the group answered possibly showing another phone's image.
    const imageShown = async (result: ApiResult<EmojiImageChange, EmojiError>, id: GroupEmojiId, sent: Blob) => {
      if (result.ok && result.value.written !== undefined) {
        await keepSentEmoji(groupEmojiImageUrl(token, id, result.value.written), sent).catch(() => undefined);
      }
      return shown(result.ok ? { ok: true, value: result.value.group } : result);
    };
    return {
      renameGroup: async (title) => shown(await client.renameGroup(token, title)),
      setIcon: async (icon) => shown(await client.setIcon(token, icon)),
      addMember: async (member) => shown(await client.addMember(token, member)),
      renameMember: async (id, name) => shown(await client.renameMember(token, id, name)),
      setPhoto: async (id, photo) => photoShown(await client.setPhoto(token, id, photo), id, photo),
      removePhoto: async (id) => photoShown(await client.removePhoto(token, id), id),
      undoPhoto: async (id, undo) => photoShown(await client.undoPhoto(token, id, undo), id),
      createEmoji: async (emoji, image) => imageShown(await client.createEmoji(token, emoji, image), emoji.id, image),
      replaceEmojiImage: async (id, image) => imageShown(await client.replaceEmojiImage(token, id, image), id, image),
      updateEmoji: async (id, update) => shown(await client.updateEmoji(token, id, update)),
      deleteEmoji: async (id, replacement) => shown(await client.deleteEmoji(token, id, replacement)),
    };
  });
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const ready = state.status === 'ready';
  // After each read or edit, the photos this phone lacks, so that they show offline (docs/decisions/photos-stockage.md).
  const group = ready ? state.group : undefined;
  const readAt = ready ? state.readAt : undefined;
  useEffect(() => {
    if (group?.photos === true) {
      const urls = group.members.flatMap((member) => (member.photo === undefined ? [] : [photoUrl(token, member.id, member.photo)]));
      void preloadPhotos(urls, (request) => fetch(request)).catch(() => undefined);
    }
  }, [group, readAt, token]);
  // The images of the group's emoji likewise; the preloader touches no state of React, so that no render falls during typing.
  const [preloadEmoji] = useState(() => groupEmojiPreloader((request) => fetch(request)));
  useEffect(() => {
    if (group !== undefined) {
      const urls = (group.emoji ?? []).flatMap((emoji) => (emoji.image === undefined ? [] : [groupEmojiImageUrl(token, emoji.id, emoji.image)]));
      void preloadEmoji(token, urls);
    }
  }, [group, readAt, token, preloadEmoji]);

  useEffect(() => store.start(), [store]);
  // What the list of this phone's groups shows of this one, computed again at each publication: the copy only changes while its group is open. After
  // the frame that shows the publication, not in its render: my balance runs over the whole copy, and an entry made here shows without waiting for it.
  const changes = ready ? state.changes : undefined;
  const outbox = ready ? state.outbox : undefined;
  const currentMember = ready ? state.currentMember : undefined;
  const notFound = state.status === 'error' ? state.error === 'group_not_found' : ready && state.readError === 'group_not_found';
  // A copy shown before the server answered says nothing of the link: only a read ended since this screen opened clears `notFound`.
  const [openedAt] = useState(Date.now);
  const linkWorks = ready && state.readError === undefined && state.readAt >= openedAt;
  // Once per opening, not at each sync: a group open in the background does not come first in the list.
  const recorded = useRef(false);
  const pendingSummary = useRef<AfterPaint | undefined>(undefined);
  useEffect(() => {
    if (group === undefined || changes === undefined || outbox === undefined) {
      return;
    }
    pendingSummary.current?.cancel();
    pendingSummary.current = afterNextPaint(() => {
      const summary = summaryOf(group, changes, outbox, currentMember);
      if (!recorded.current) {
        recorded.current = true;
        recordOpening(token, summary, Date.now());
      }
      updateSummary(token, { summary });
    });
  }, [group, changes, outbox, currentMember, token]);
  // A screen left before that paint keeps its last publication all the same: an entry made just before going back to the list shows there.
  useEffect(
    () => () => {
      pendingSummary.current?.flush();
    },
    [],
  );
  // Apart, and again at each read: a summary changed here (who I am, an entry) must not set back an answer that another window got since.
  useEffect(() => {
    updateSummary(token, { notFound: notFound ? true : linkWorks ? false : undefined });
  }, [notFound, linkWorks, readAt, token]);

  switch (state.status) {
    case 'loading':
      return (
        <Layout>
          <p className={layout.muted} role="status">
            {m.group_loading()}
          </p>
        </Layout>
      );
    case 'error':
      return (
        <Layout>
          <p className={layout.error} role="alert">
            {loadErrorMessage(state.error)}
          </p>
          {state.error === 'group_not_found' ? (
            <OtherLink />
          ) : (
            <button
              className={layout.button}
              type="button"
              onClick={() => {
                void store.load();
              }}
            >
              {m.group_retry()}
            </button>
          )}
        </Layout>
      );
    case 'ready':
      return (
        <>
          <GroupHome
            token={token}
            group={state.group}
            changes={state.changes}
            outbox={state.outbox}
            readAt={state.readAt}
            currentMember={state.currentMember}
            onChooseMember={store.chooseMember}
            readError={state.readError}
            onRetry={() => void store.sync()}
            enqueue={store.enqueue}
            edits={edits}
          />
          {/* Offered once who I am is told, the group behind: a member remembered but gone from the group is asked again first. */}
          {state.group.members.some((member) => member.id === state.currentMember) ? <InstallOffer title={state.group.title} /> : null}
        </>
      );
  }
}

function OtherLink() {
  return (
    // `~` leaves the group's nested routes.
    <Link className={layout.link} href="~/lien">
      {m.group_other_link()}
    </Link>
  );
}
