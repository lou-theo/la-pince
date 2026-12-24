import { type GroupEmojiId, type GroupResponse, groupTokenSchema, type MemberId, type PhotoChangeResponse } from '@la-pince/core';
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'wouter';

import { loadErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { browserInstallPlatform } from '../install/platform.ts';
import { capturesOnPhone } from '../model/capturesOnPhone.ts';
import { groupTotals } from '../model/group.ts';
import { summaryOf } from '../model/groupSummary.ts';
import { asksNotificationsAtArrival, detectInstallContext } from '../model/install.ts';
import { capturePreloader, MAX_CAPTURES } from '../storage/captureCache.ts';
import { openGroupDb } from '../storage/groupDb.ts';
import { groupEmojiPreloader, keepSentEmoji } from '../storage/groupEmojiCache.ts';
import { listPhoneGroups, recordOpening, subscribePhoneGroups, updateSummary } from '../storage/phoneGroups.ts';
import { keepSentPhoto, preloadPhotos } from '../storage/photoCache.ts';
import { pendingRemovals } from '../storage/removalJournal.ts';
import {
  type ApiResult,
  captureReadingUrl,
  captureUrl,
  type EmojiError,
  type EmojiImageChange,
  groupEmojiImageUrl,
  type PhotoError,
  photoUrl,
  type RefundRequestError,
  type ReminderError,
} from '../sync/client.ts';
import { useApiClient } from '../sync/context.ts';
import { createGroupStore } from '../sync/groupStore.ts';
import { settleRemoval } from '../sync/removeGroup.ts';
import { useArrival } from './arrivals.ts';
import { GroupHome } from './GroupHome.tsx';
import styles from './GroupScreen.module.css';
import { GroupsSheet } from './GroupsSheet.tsx';
import { InstallOffer } from './InstallOffer.tsx';
import { InviteSheet } from './InviteSheet.tsx';
import layout from './Layout.module.css';
import { Layout, Logo } from './Layout.tsx';
import { RemoveGroup } from './RemoveGroup.tsx';
import { pushPlatform, useGroupNotifications } from './useGroupNotifications.ts';
import { useGroupPreview } from './useGroupPreview.ts';
import { useOnline } from './useOnline.ts';
import type { GroupEdit, GroupRefundRequests, GroupReminders, PhotoResult } from './view.ts';

/** Screen of a group link (`/g/:token` and below): checks the token, reads the group from the server, then hands it to the group's home. */
export function GroupScreen({ token }: { readonly token: string }): ReactNode {
  if (!groupTokenSchema.safeParse(token).success) {
    return (
      <Layout>
        <DeadLink>{m.link_invalid()}</DeadLink>
        <div className={styles.actions}>
          <OtherLink />
        </div>
      </Layout>
    );
  }
  return <GroupLoader key={token} token={token} />;
}

function GroupLoader({ token }: { readonly token: string }) {
  const client = useApiClient();
  // The group this phone just created: who I am is its creator before anything shows, then « Recevoir les notifications ? » where it asks, then
  // « Invite les autres » over the group (the place of the steps of an arrival, decision `docs/decisions/plusieurs-groupes.md`, points j, k and m).
  const arrival = useArrival(token);
  const [creation, setCreation] = useState<'notifications' | 'inviting' | undefined>(arrival === undefined ? undefined : 'notifications');
  // The group left before the sheet is closed: the hold on a new version of the app ends with it.
  useEffect(() => () => arrival?.release(), [arrival]);
  // Whether an arrival asks for the notifications: where they work and are not refused, checked from the opening of the screen, while the group is
  // read, so that the answer is there once who I am is chosen; fixed once known, activating them on its screen not taking it away. What the phone
  // knows at once (context, Push API, a refusal) settles it before the first screen, whose points then leave the step out. Checked at each opening:
  // whether it is an arrival is known only once the group is read.
  const [mayAsk] = useState(() => {
    const push = pushPlatform();
    return (
      asksNotificationsAtArrival(detectInstallContext(browserInstallPlatform().environment())) &&
      push.support === 'ready' &&
      push.permission() !== 'denied'
    );
  });
  const notifications = useGroupNotifications({ token, active: mayAsk });
  const [asks, setAsks] = useState<boolean | undefined>(mayAsk ? undefined : false);
  if (asks === undefined && notifications.status !== 'checking') {
    // Off: not subscribed yet. On, an instance without notifications or out of reach, or a permission refused: nothing to ask.
    setAsks(notifications.status === 'off' && !notifications.offline);
  }
  if (creation === 'notifications' && asks === false) {
    setCreation('inviting');
  }
  // A removal of this link left halfway ends first: the group opened again starts from an empty copy. Without one, the copy opens as it always did,
  // with no wait added before the first read.
  const [store] = useState(() => {
    const created = createGroupStore(client, token, () =>
      pendingRemovals().includes(token)
        ? settleRemoval(token)
            .catch(() => undefined)
            .then(() => openGroupDb(token))
        : openGroupDb(token),
    );
    if (arrival !== undefined) {
      created.chooseMember(arrival.member);
    }
    return created;
  });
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
    // The edits of the tags, one at a time, each answer applied before the next is sent: two edits of a tag from its screen (archived while a
    // keyword is saved) would otherwise answer in either order, the later group shown first then undone by the earlier one, and the next list
    // of keywords sent from it would drop the one saved in between.
    let tagEdits: Promise<unknown> = Promise.resolve();
    // `readFirst`: refusals answered once the group is read again, the screen judging them from the group as it is now (a name taken finds its tag).
    const tagShown = <E extends string>(send: () => Promise<ApiResult<GroupResponse, E>>, readFirst: readonly E[] = []) => {
      const next = tagEdits.then(async () => {
        const result = await send();
        if (!result.ok && readFirst.includes(result.error)) {
          await store.reread();
          return result;
        }
        return shown(result);
      });
      tagEdits = next.catch(() => undefined);
      return next;
    };
    return {
      renameGroup: async (title) => shown(await client.renameGroup(token, title)),
      setIcon: async (icon) => shown(await client.setIcon(token, icon)),
      setRefundThreshold: async (cents) => shown(await client.setRefundThreshold(token, cents)),
      addMember: async (member) => shown(await client.addMember(token, member)),
      updateMember: async (id, update) => {
        const result = await client.updateMember(token, id, update);
        if (!result.ok && result.error === 'settles_with_refused') {
          // Answered once read again, the sheet saying why from the members as they are now.
          await store.reread();
          return result;
        }
        return shown(result);
      },
      setPhoto: async (id, photo) => photoShown(await client.setPhoto(token, id, photo), id, photo),
      removePhoto: async (id) => photoShown(await client.removePhoto(token, id), id),
      undoPhoto: async (id, undo) => photoShown(await client.undoPhoto(token, id, undo), id),
      createEmoji: async (emoji, image) => imageShown(await client.createEmoji(token, emoji, image), emoji.id, image),
      replaceEmojiImage: async (id, image) => imageShown(await client.replaceEmojiImage(token, id, image), id, image),
      updateEmoji: async (id, update) => shown(await client.updateEmoji(token, id, update)),
      deleteEmoji: async (id, replacement) => shown(await client.deleteEmoji(token, id, replacement)),
      createTagType: (type) => tagShown(() => client.createTagType(token, type)),
      updateTagType: (id, update) => tagShown(() => client.updateTagType(token, id, update)),
      deleteTagType: (id) => tagShown(() => client.deleteTagType(token, id)),
      createTag: (tag) => tagShown(() => client.createTag(token, tag), ['tag_name_taken', 'tag_type_unavailable']),
      updateTag: (id, update) => tagShown(() => client.updateTag(token, id, update)),
      deleteTag: (id) => tagShown(() => client.deleteTag(token, id)),
    };
  });
  const [reminders] = useState((): GroupReminders => {
    // The expense changed on the server since this phone read it: read again, the screen shows it as it is.
    const followed = <T,>(result: ApiResult<T, ReminderError>) => {
      if (!result.ok && (result.error === 'operation_not_waiting' || result.error === 'group_not_found')) {
        void store.reread();
      }
      return result;
    };
    return {
      read: async (operation, me) => followed(await client.fetchReminders(token, operation, me)),
      send: async (operation, me) => {
        const result = followed(await client.remind(token, operation, me));
        if (result.ok) {
          // The server reminded those its own version waits for, maybe not those this phone shows.
          void store.reread();
        }
        return result;
      },
    };
  });
  const [refundRequests] = useState((): GroupRefundRequests => {
    // The debtor owes me nothing by the server's suggestions: the group read again shows why, without a message.
    const followed = <T,>(result: ApiResult<T, RefundRequestError>) => {
      if (!result.ok && (result.error === 'refund_not_owed' || result.error === 'group_not_found')) {
        void store.reread();
      }
      return result;
    };
    return {
      read: async (me) => followed(await client.fetchRefundRequests(token, me)),
      send: async (me, debtor) => followed(await client.requestRefund(token, me, debtor)),
    };
  });
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const capturesNotKept = useSyncExternalStore(store.subscribe, store.capturesNotKept);
  const refusedAnswers = useSyncExternalStore(store.subscribe, store.refusedAnswers);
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
  // One pass over the operations for the group's screens and its summary: an entry's publication is shown after it (budget « saisie visible »).
  const members = group?.members;
  const changes = ready ? state.changes : undefined;
  const outbox = ready ? state.outbox : undefined;
  const tagTypes = group?.tagTypes;
  const tags = group?.tags;
  const totals = useMemo(
    () =>
      members === undefined || changes === undefined || outbox === undefined ? undefined : groupTotals(members, changes, outbox, { tagTypes, tags }),
    [members, changes, outbox, tagTypes, tags],
  );
  const currentMember = ready ? state.currentMember : undefined;
  // What the list of this phone's groups shows of this one, computed at each publication: the copy only changes while its group is open.
  const summary = useMemo(
    () => (group === undefined || totals === undefined ? undefined : summaryOf(group, totals.balances, currentMember)),
    [group, totals, currentMember],
  );
  const notFound = state.status === 'error' ? state.error === 'group_not_found' : ready && state.readError === 'group_not_found';
  // A copy shown before the server answered says nothing of the link: only a read ended since this screen opened clears `notFound`.
  const [openedAt] = useState(Date.now);
  const linkWorks = ready && state.readError === undefined && state.readAt >= openedAt;
  // The picture of the link's preview, drawn again from a group read since the screen opened, never from the copy shown before.
  useGroupPreview({ token, group, fresh: readAt !== undefined && readAt >= openedAt, client, apply: store.applyGroup });
  // The captures the current revisions cite, readings first, then images, in the background, once a read made since this
  // screen opened has ended, never over the copy shown before it: the group's data come first.
  const [preloadCaptures] = useState(() => capturePreloader((request) => fetch(request)));
  useEffect(() => {
    if (group?.photos === true && changes !== undefined && outbox !== undefined && readAt !== undefined && readAt >= openedAt) {
      const captures = capturesOnPhone(changes, outbox, MAX_CAPTURES);
      const urls = [
        ...captures.map(({ operation, version }) => captureReadingUrl(token, operation, version)),
        ...captures.map(({ operation, version }) => captureUrl(token, operation, version)),
      ];
      void preloadCaptures(token, urls);
    }
  }, [group, changes, outbox, readAt, openedAt, token, preloadCaptures]);
  // Once per opening, not at each sync: a group open in the background does not come first in the list.
  const recorded = useRef(false);
  useEffect(() => {
    if (summary !== undefined && !recorded.current) {
      recorded.current = true;
      recordOpening(token, summary, Date.now());
    }
  }, [summary, token]);
  useEffect(() => {
    updateSummary(token, { summary });
  }, [summary, token]);
  // Apart, and again at each read: a summary changed here (who I am, an entry) must not set back an answer that another window got since.
  useEffect(() => {
    updateSummary(token, { notFound: notFound ? true : linkWorks ? false : undefined });
  }, [notFound, linkWorks, readAt, token]);

  // A link found dead stays shown while the store reads it again (each 30 seconds, back to the foreground): a sheet open on it is not closed.
  const [gone, setGone] = useState(false);
  const nowGone = state.status === 'error' ? state.error === 'group_not_found' : state.status === 'loading' && gone;
  if (nowGone !== gone) {
    setGone(nowGone);
  }

  switch (state.status) {
    case 'loading':
      return nowGone ? (
        <GroupNotFound token={token} />
      ) : (
        <Layout>
          <p className={layout.muted} role="status">
            {m.group_loading()}
          </p>
        </Layout>
      );
    case 'error':
      return state.error === 'group_not_found' ? (
        <GroupNotFound token={token} />
      ) : (
        <Layout>
          <p className={layout.error} role="alert">
            {loadErrorMessage(state.error)}
          </p>
          <button
            className={layout.button}
            type="button"
            onClick={() => {
              void store.load();
            }}
          >
            {m.group_retry()}
          </button>
        </Layout>
      );
    case 'ready':
      // A group just created opens on « Recevoir les notifications ? » or on the group: the loading stays until the phone knows which.
      if (creation === 'notifications' && asks === undefined) {
        return (
          <Layout>
            <p className={layout.muted} role="status">
              {m.group_loading()}
            </p>
          </Layout>
        );
      }
      // Always computed once ready; the check only tells the type so.
      return totals === undefined ? null : (
        <>
          <GroupHome
            token={token}
            group={state.group}
            totals={totals}
            history={state.history}
            historyComplete={state.historyComplete}
            outbox={state.outbox}
            readAt={state.readAt}
            currentMember={state.currentMember}
            onChooseMember={store.chooseMember}
            readError={state.readError}
            onRetry={() => void store.sync()}
            enqueue={store.enqueue}
            capturesNotKept={capturesNotKept}
            onCapturesNotKeptShown={store.dismissCapturesNotKept}
            refusedAnswers={refusedAnswers}
            onKeepAnswersOf={store.keepAnswersOf}
            edits={edits}
            reminders={reminders}
            refundRequests={refundRequests}
            notifications={{ asks, notifications }}
            created={creation === 'notifications'}
            onNotificationsDone={() => {
              setCreation((step) => (step === 'notifications' ? 'inviting' : step));
            }}
          />
          {creation === 'inviting' ? (
            <InviteSheet
              token={token}
              title={state.group.title}
              onClosed={() => {
                setCreation(undefined);
                arrival?.release();
              }}
            />
          ) : creation === undefined ? (
            // First at an arrival, over « Qui es-tu ? » (decision `docs/decisions/plusieurs-groupes.md`, point k); after « Invite les autres » for
            // the group just created, never two sheets one over the other.
            <InstallOffer title={state.group.title} />
          ) : null}
        </>
      );
  }
}

/**
 * A link that no longer works, without a copy to show. For a group of the phone, its name, and the ways to « Mes groupes » and to its removal: without
 * them, `/` would keep opening it (decision `docs/decisions/plusieurs-groupes.md`, point h).
 */
function GroupNotFound({ token }: { readonly token: string }) {
  const groups = useSyncExternalStore(subscribePhoneGroups, listPhoneGroups);
  const online = useOnline();
  const [sheet, setSheet] = useState(false);
  const entry = groups.find((group) => group.token === token);
  return (
    <Layout {...(entry?.title === undefined ? {} : { title: entry.title })}>
      <DeadLink>{loadErrorMessage('group_not_found')}</DeadLink>
      <div className={styles.actions}>
        <OtherLink />
        {entry === undefined ? null : (
          <>
            <button
              className={styles.other}
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                setSheet(true);
              }}
            >
              {m.groups_title()}
            </button>
            <div className={styles.removal}>
              {/* No entries on this screen: the removal counts those of the outbox itself. */}
              <RemoveGroup token={token} pending={0} online={online} />
            </div>
          </>
        )}
      </div>
      {sheet ? (
        <GroupsSheet
          current={token}
          onClosed={() => {
            setSheet(false);
          }}
        />
      ) : null}
    </Layout>
  );
}

/** Why a link opens nothing, under the mascot. */
function DeadLink({ children }: { readonly children: string }) {
  return (
    <div className={styles.dead}>
      <span className={styles.mascot}>
        <Logo />
      </span>
      <p role="alert">{children}</p>
    </div>
  );
}

function OtherLink() {
  return (
    // `~` leaves the group's nested routes.
    <Link className={styles.open} href="~/lien">
      {m.group_other_link()}
    </Link>
  );
}
