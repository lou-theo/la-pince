import {
  type Change,
  type Emoji,
  type GroupEmoji,
  type GroupResponse,
  type Member,
  type MemberId,
  type Operation,
  type OperationId,
  operationIdSchema,
  type Tag,
  type TagType,
  type TagTypeId,
} from '@la-pince/core';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, Redirect, Route, Switch, useLocation } from 'wouter';

import { loadErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { type CurveSlots, NO_CURVES, withoutCurve } from '../model/balanceCurves.ts';
import { iconOf } from '../model/emojiDisplay.ts';
import type { GroupTotals } from '../model/group.ts';
import { type DeletedOperation, deletedOperations } from '../model/history.ts';
import { withKnownTags } from '../model/listFilter.ts';
import { isBlankProfile } from '../model/members.ts';
import { thresholdOf } from '../model/refundThreshold.ts';
import { loadCapture } from '../sync/captureLoader.ts';
import { groupEmojiImageUrl, type LoadError, photoUrl } from '../sync/client.ts';
import type { CapturesNotKept, GroupStore, RefusedAnswer } from '../sync/groupStore.ts';
import { ArchivedBanner, ArchiveGroup } from './Archive.tsx';
import { ARRIVAL_STEPS, WhoAmI } from './Arrival.tsx';
import { Avatar } from './Avatar.tsx';
import { Balances } from './Balances.tsx';
import { BottomNav, chromeOf } from './BottomNav.tsx';
import { CapturesNotKeptBand } from './CapturesNotKeptBand.tsx';
import { EmojiGlyph, type EmojiView } from './EmojiGlyph.tsx';
import { EditOperation, NewExpense, NewIncome, NewReimbursement } from './Forms.tsx';
import { GroupEmojiDetail } from './GroupEmojiDetail.tsx';
import { GroupEmojiImport } from './GroupEmojiImport.tsx';
import { GroupEmojiList } from './GroupEmojiList.tsx';
import styles from './GroupHome.module.css';
import { GroupsSheet } from './GroupsSheet.tsx';
import { GroupTagDetail } from './GroupTagDetail.tsx';
import { GroupTags } from './GroupTags.tsx';
import { GroupTagType, NewTagType } from './GroupTagType.tsx';
import { InAppBanner } from './InAppBanner.tsx';
import { BlankProfile, JoinGroup } from './JoinProfile.tsx';
import layout from './Layout.module.css';
import { Layout, Logo } from './Layout.tsx';
import { useListFilter } from './listFilterMemory.ts';
import { ListFilterBar } from './ListFilters.tsx';
import { GroupMembers, InstallEntry, OnThisPhone, You } from './Me.tsx';
import { MemberBalance } from './MemberBalance.tsx';
import { Notifications, NotificationsLine } from './Notifications.tsx';
import { type ArrivalNotifications, NotificationsStep } from './NotificationsStep.tsx';
import { OperationDetail } from './OperationDetail.tsx';
import { OperationHistory } from './OperationHistory.tsx';
import { OperationList } from './OperationList.tsx';
import { OperationVersion } from './OperationVersion.tsx';
import { RemoveGroup } from './RemoveGroup.tsx';
import type { Restored } from './RestoreSheet.tsx';
import { ShareLink } from './ShareLink.tsx';
import { Statistics, StatsPerson } from './Statistics.tsx';
import { Transfers } from './Transfers.tsx';
import { useGroupNotifications } from './useGroupNotifications.ts';
import { useOnline } from './useOnline.ts';
import { type GroupEdit, type GroupRefundRequests, type GroupReminders, type GroupView, isMember } from './view.ts';

// The same empty list at each render: what the form's suggestion reads stays the same until the group changes.
const NO_EMOJI: readonly GroupEmoji[] = [];
const NO_TAG_TYPES: readonly TagType[] = [];
const NO_TAGS: readonly Tag[] = [];
const NO_DELETED: readonly DeletedOperation[] = [];

interface GroupHomeProps {
  /** Token of the group's link, which the members pass on to each other. */
  readonly token: string;
  readonly group: GroupResponse;
  /** Its operations and balances, outbox counted, computed once by its screen for the group's screens and its summary in the list. */
  readonly totals: GroupTotals;
  /** Every version of each operation (`GroupState.history`), whether it holds them all yet, and the versions not sent yet, for the history. */
  readonly history: ReadonlyMap<OperationId, readonly Change[]>;
  readonly historyComplete: boolean;
  readonly outbox: readonly Operation[];
  readonly readAt: number;
  /** Who I am, as remembered on this phone, possibly a member who left the group. */
  readonly currentMember: MemberId | undefined;
  readonly onChooseMember: (member: MemberId) => void;
  /** Why the last read failed, the group shown being the last one read in full. */
  readonly readError: LoadError | undefined;
  readonly onRetry: () => void;
  readonly enqueue: GroupStore['enqueue'];
  /** Captures of a receipt not kept, told once by a band (`GroupStore.capturesNotKept`), then dismissed by `onCapturesNotKeptShown`. */
  readonly capturesNotKept: readonly CapturesNotKept[];
  readonly onCapturesNotKeptShown: () => void;
  /** My answers the server did not add (`GroupStore.refusedAnswers`), said by the detail of their expense, and which of them still matter. */
  readonly refusedAnswers: readonly RefusedAnswer[];
  readonly onKeepAnswersOf: GroupStore['keepAnswersOf'];
  /** Edits of the group, the network and the photos aside, which this screen tells. */
  readonly edits: Omit<GroupEdit, 'online' | 'photos'>;
  readonly reminders: GroupReminders;
  readonly refundRequests: GroupRefundRequests;
  /** « Recevoir les notifications ? », the last step of an arrival where it asks. */
  readonly notifications: ArrivalNotifications;
  /** The group was just created by this phone: who I am is known, and the arrival is « Recevoir les notifications ? » alone, when it asks. */
  readonly created: boolean;
  /** « Recevoir les notifications ? » left: « Invite les autres » follows for a group just created. */
  readonly onNotificationsDone: () => void;
}

/**
 * Home of a group: asks “who I am” until this phone knows it, with the screens that follow at an arrival (« Ajoute-toi au groupe », « Salut
 * <prénom> ! », « Recevoir les notifications ? »), then shows the group as that member, its operations and its balances.
 */
export function GroupHome({
  token,
  group,
  totals,
  history,
  historyComplete,
  outbox,
  readAt,
  currentMember: remembered,
  onChooseMember,
  readError,
  onRetry,
  enqueue,
  capturesNotKept,
  onCapturesNotKeptShown,
  refusedAnswers,
  onKeepAnswersOf,
  edits,
  reminders,
  refundRequests,
  notifications,
  created,
  onNotificationsDone,
}: GroupHomeProps): ReactNode {
  // A remembered member who left the group is asked again.
  const currentMember = group.members.find((member) => member.id === remembered);
  // Read when an activation started on the step of the notifications saves its subscription: another member chosen meanwhile from my page wins.
  const rememberedNow = useRef(remembered);
  useEffect(() => {
    rememberedNow.current = remembered;
  });
  const asks = notifications.asks;
  // The screen of an arrival shown over the group: the grid, « Ajoute-toi au groupe », « Salut <prénom> ! » or « Recevoir les notifications ? ».
  // The grid shows anyway while the phone does not know who I am. None of these screens has an address: a reload opens the group, or the grid.
  const [screen, setScreen] = useState<'grid' | 'join' | 'profile' | 'notifications' | undefined>(() =>
    created && asks === true ? 'notifications' : undefined,
  );
  // The points of an arrival, counted once at its first screen so that none appears or goes on the way: the step of the notifications counts
  // while the phone still checks whether it shows, left unreached if it does not. A group just created counts it alone, which shows no points.
  const [steps] = useState(() => (created ? 1 : ARRIVAL_STEPS + (asks === false ? 0 : 1)));
  // The screens of the arrival done while the phone still checks the notifications: the last of them stays until it knows.
  const [waiting, setWaiting] = useState(false);
  if (waiting && asks !== undefined) {
    setWaiting(false);
    setScreen(asks ? 'notifications' : undefined);
  }
  // Asked again from my page (« Ce n'est pas moi »), which is not an arrival: no points, no blank profile, no notifications.
  const [again, setAgain] = useState(false);
  // Where the sheet of my groups was opened. A dialog taken out of the page tells no `close`: once its screen is left (back gesture) or « who I am »
  // asked again, the sheet is forgotten, so that it does not open again on coming back.
  const [groupsAt, setGroupsAt] = useState<string>();
  // A restoration made on the screen of a version, said by the band of the history it leads back to. A ref and not the navigation state, which
  // a reload or a return to the history would read again.
  const restoredRef = useRef<Restored>(undefined);
  const [location] = useLocation();
  if (groupsAt !== undefined && (groupsAt !== location || currentMember === undefined || screen !== undefined)) {
    setGroupsAt(undefined);
  }
  const chrome = chromeOf(location);
  // An answer refused is told on the detail of its expense alone: left, or its form opened again, it says nothing more.
  const onDetail = operationIdSchema.safeParse(/^\/operations\/([^/]+)$/.exec(location)?.[1]).data;
  useEffect(() => {
    onKeepAnswersOf(onDetail);
  }, [onDetail, onKeepAnswersOf]);
  const online = useOnline();
  // The notifications of the group on this phone, for the line of my page and its screen: checked once the group shows (an arrival's step has its
  // own), the subscription saved again at each opening as who I am.
  const phoneNotifications = useGroupNotifications({
    token,
    as: currentMember === undefined ? undefined : { title: group.title, member: currentMember.id },
    active: currentMember !== undefined && screen === undefined,
  });
  // Kept while the group's screens change, an operation opened from the list included (docs/decisions/filtres-de-la-liste.md).
  const [savedFilter, setFilter] = useListFilter(token);
  const toCompletePill = useRef<HTMLButtonElement>(null);
  const filtersOpener = useRef<HTMLButtonElement>(null);
  // Whose statistics show, me when unset: kept from tab to tab like the filter, back to me with another group or when the app opens again.
  const [statsPerson, setStatsPerson] = useState<MemberId | undefined>(undefined);
  // The type of the block « Par étiquette », kept the same way; the first type with a tag in the filters when unset or no longer in the group.
  const [statsTagType, setStatsTagType] = useState<TagTypeId | undefined>(undefined);
  // The members added to the curves of the balances, kept the same way.
  const [statsCurves, setStatsCurves] = useState<CurveSlots>(NO_CURVES);
  const photoOf = (member: Member) => (group.photos === true && member.photo !== undefined ? photoUrl(token, member.id, member.photo) : undefined);
  const groupEmoji = group.emoji ?? NO_EMOJI;
  // Absent from a copy saved before the tags, until the next read.
  const tagTypes = group.tagTypes ?? NO_TAG_TYPES;
  const tags = group.tags ?? NO_TAGS;
  // The one source of the filter for the list, its band and the statistics: a tag or type deleted from another phone leaves it.
  const filter = useMemo(() => withKnownTags(savedFilter, { tagTypes, tags }), [savedFilter, tagTypes, tags]);
  // Read through every operation's versions only when the list shows deleted operations.
  const showsDeleted = filter.deleted !== 'hidden' && chrome.filters === 'list';
  const deleted = useMemo(
    () => (showsDeleted ? deletedOperations(history, outbox, groupEmoji, { tagTypes, tags }) : NO_DELETED),
    [showsDeleted, history, outbox, groupEmoji, tagTypes, tags],
  );
  const emojiImageOf = (emoji: GroupEmoji) => (emoji.image === undefined ? undefined : groupEmojiImageUrl(token, emoji.id, emoji.image));
  const icon = <GroupIcon icon={group.icon} view={{ groupEmoji, emojiImageOf, readAt }} />;
  // Who has no network cannot edit: a read that failed for that says so, and so does the browser.
  const edit: GroupEdit = { ...edits, online: online && readError !== 'network', photos: group.photos === true };
  const arriving = !again;
  const toGroup = () => {
    setAgain(false);
    if (!arriving || asks === false) {
      setScreen(undefined);
    } else if (asks) {
      setScreen('notifications');
    } else {
      setWaiting(true);
      // The grid has no screen of its own until who I am is known: kept by its name meanwhile.
      setScreen((shown) => shown ?? 'grid');
    }
  };
  const toGrid = () => {
    setWaiting(false);
    setScreen('grid');
  };
  if (screen === 'join') {
    return (
      <JoinGroup
        title={group.title}
        steps={arriving ? steps : undefined}
        members={group.members}
        edit={edit}
        onJoined={onChooseMember}
        onDone={toGroup}
        onBack={toGrid}
      />
    );
  }
  if (currentMember === undefined || screen === 'grid') {
    return (
      <WhoAmI
        title={group.title}
        icon={icon}
        view={{ members: group.members, me: undefined, photoOf, readAt }}
        currentMember={currentMember}
        steps={arriving ? steps : undefined}
        onChoose={(member) => {
          onChooseMember(member.id);
          // Once, at the arrival, for a member with nothing to recognise them by; never on an instance that keeps no photos.
          if (arriving && edit.photos && isBlankProfile(member)) {
            setWaiting(false);
            setScreen('profile');
          } else {
            toGroup();
          }
        }}
        onMissing={() => {
          setWaiting(false);
          setScreen('join');
        }}
      />
    );
  }
  const view: GroupView = {
    ...totals,
    history,
    historyComplete,
    outbox,
    me: currentMember.id,
    // Who I am is named “(moi)” wherever a member is named.
    nameOf: (id: MemberId) => {
      const name = group.members.find((member) => member.id === id)?.name ?? id;
      return id === currentMember.id ? `${name} (${m.you()})` : name;
    },
    members: group.members,
    photoOf,
    groupEmoji,
    emojiImageOf,
    tagTypes,
    tags,
    enqueue,
    readAt,
    title: group.title,
    icon: group.icon,
    refundThreshold: thresholdOf(group),
    edit,
    reminders,
    refundRequests,
    loadCapture: (capture) => loadCapture({ token, photos: group.photos, ...capture }),
  };
  if (screen === 'profile') {
    return <BlankProfile view={view} steps={steps} onDone={toGroup} onBack={toGrid} />;
  }
  if (screen === 'notifications') {
    return (
      <NotificationsStep
        title={group.title}
        icon={icon}
        step={steps}
        member={currentMember.id}
        stillMe={(member) => rememberedNow.current === member}
        notifications={notifications.notifications}
        onDone={() => {
          setScreen(undefined);
          onNotificationsDone();
        }}
      />
    );
  }
  // A member who left the group gives me back.
  const person = statsPerson !== undefined && isMember(view, statsPerson) ? statsPerson : view.me;
  return (
    <Layout
      title={group.title}
      icon={icon}
      onTitle={() => {
        setGroupsAt(location);
      }}
      actions={
        <>
          <ShareLink token={token} title={group.title} />
          <Link className={layout.iconButton} href="/moi">
            <Avatar member={currentMember} view={view} />
            <span className={layout.visuallyHidden}>{m.group_you_are({ name: currentMember.name })}</span>
          </Link>
        </>
      }
      below={
        chrome.filters === undefined ? undefined : (
          <ListFilterBar
            view={view}
            filter={filter}
            onChange={setFilter}
            deleted={deleted}
            variant={chrome.filters}
            toCompletePill={toCompletePill}
            opener={filtersOpener}
            lead={
              chrome.filters === 'stats' ? (
                <StatsPerson
                  view={view}
                  person={person}
                  onChoose={(member) => {
                    setStatsPerson(member === view.me ? undefined : member);
                    // The person shown leaves the curves added, freeing their color.
                    setStatsCurves((curves) => withoutCurve(curves, member));
                  }}
                />
              ) : undefined
            }
          />
        )
      }
      nav={chrome.nav ? <BottomNav section={chrome.section} /> : undefined}
      screenBar={chrome.screenBar}
    >
      {groupsAt === undefined ? null : (
        <GroupsSheet
          current={token}
          onClosed={() => {
            setGroupsAt(undefined);
          }}
        />
      )}
      {/* On the screens of the menu only: the forms and my page keep the whole screen. */}
      {chrome.nav ? (
        <>
          <InAppBanner token={token} />
          {/* The list puts it among the cards over its lines. */}
          {chrome.filters === 'list' ? null : <ArchivedBanner token={token} />}
        </>
      ) : null}
      {readError === 'network' ? (
        // Without network the app keeps working: the outbox leaves on its own once the server answers.
        <div className={styles.offline} role="status">
          <p>{totals.pendingCount > 0 ? m.group_offline_pending() : m.group_offline()}</p>
          <button className={layout.link} type="button" onClick={onRetry}>
            {m.group_retry()}
          </button>
        </div>
      ) : readError === undefined ? null : (
        <div className={styles.readError} role="alert">
          <p>
            {m.group_read_failed()} {loadErrorMessage(readError)}
          </p>
          <button className={layout.link} type="button" onClick={onRetry}>
            {m.group_retry()}
          </button>
        </div>
      )}
      <Switch>
        <Route path="/">
          <OperationList
            token={token}
            view={view}
            filter={filter}
            deleted={deleted}
            onComplete={() => {
              setFilter({ ...filter, involvesMe: true, toComplete: true });
              // The banner touched leaves: the focus goes to the pill that brings it back.
              toCompletePill.current?.focus();
            }}
            onShowAll={() => {
              setFilter({ ...filter, period: { kind: 'all' } });
            }}
          />
        </Route>
        <Route path="/nouvelle-depense">
          <NewExpense view={view} />
        </Route>
        <Route path="/nouveau-revenu">
          <NewIncome view={view} />
        </Route>
        <Route path="/nouveau-remboursement">
          <NewReimbursement view={view} />
        </Route>
        <Route path="/operations/:id/modifier">{({ id }) => <EditOperation view={view} id={id} />}</Route>
        <Route path="/operations/:id/historique">{({ id }) => <OperationHistory view={view} id={id} handoffRef={restoredRef} />}</Route>
        <Route path="/operations/:id/versions/:revision">
          {({ id, revision }) => <OperationVersion view={view} id={id} revision={revision} handoffRef={restoredRef} />}
        </Route>
        <Route path="/operations/:id">
          {({ id }) => (
            <OperationDetail
              view={view}
              id={id}
              refused={refusedAnswers.find((answer) => answer.operation === id)?.conflict}
              onRefusedClosed={() => {
                onKeepAnswersOf(undefined);
              }}
            />
          )}
        </Route>
        <Route path="/soldes">
          <Balances view={view} />
        </Route>
        <Route path="/statistiques">
          <Statistics
            view={view}
            filter={filter}
            person={person}
            tagType={statsTagType}
            onTagType={setStatsTagType}
            onWithoutToComplete={() => {
              // The button touched leaves: the focus goes to the one that opens the filters, which the same render may replace.
              flushSync(() => {
                setFilter({ ...filter, toComplete: false });
              });
              filtersOpener.current?.focus();
            }}
            onLink={setFilter}
            curves={statsCurves}
            onCurves={setStatsCurves}
          />
        </Route>
        <Route path="/soldes/remboursements">
          <Transfers view={view} />
        </Route>
        {/* Former addresses, which older links may still name. */}
        <Route path="/soldes/virements">
          <Redirect to="/soldes/remboursements" replace />
        </Route>
        <Route path="/soldes/membres/:id">{({ id }) => <Redirect to={`/membres/${encodeURIComponent(id)}`} replace />}</Route>
        <Route path="/membres/:id">{({ id }) => <MemberBalance view={view} id={id} />}</Route>
        <Route path="/moi">
          <You view={view} />
        </Route>
        <Route path="/moi/notifications">
          <Notifications title={group.title} threshold={view.refundThreshold} notifications={phoneNotifications} />
        </Route>
        <Route path="/moi/groupe">
          <GroupMembers view={view} />
        </Route>
        {/* An instance without images has no emoji of the group: their screens show as an unknown path. */}
        {view.edit.photos ? (
          <Route path="/moi/groupe/emoji">
            <GroupEmojiList view={view} />
          </Route>
        ) : null}
        {view.edit.photos ? (
          <Route path="/moi/groupe/emoji/nouveau">
            <GroupEmojiImport view={view} />
          </Route>
        ) : null}
        {view.edit.photos ? <Route path="/moi/groupe/emoji/:id">{({ id }) => <GroupEmojiDetail view={view} id={id} />}</Route> : null}
        <Route path="/moi/groupe/etiquettes">
          <GroupTags view={view} />
        </Route>
        <Route path="/moi/groupe/etiquettes/:id">{({ id }) => <GroupTagDetail view={view} id={id} />}</Route>
        <Route path="/moi/groupe/etiquettes/types/nouveau">
          <NewTagType view={view} />
        </Route>
        <Route path="/moi/groupe/etiquettes/types/:id">{({ id }) => <GroupTagType view={view} id={id} />}</Route>
        <Route>
          <p className={layout.muted}>{m.not_found()}</p>
        </Route>
      </Switch>
      {/* Below my sheet on the tab “Moi”; mounted on every screen of the group, at the same place. */}
      <div hidden={chrome.section !== 'me'}>
        <OnThisPhone
          install={<InstallEntry title={group.title} />}
          notifications={<NotificationsLine notifications={phoneNotifications} />}
          onChangeMember={() => {
            setAgain(true);
            setScreen('grid');
          }}
          archive={<ArchiveGroup token={token} />}
          remove={<RemoveGroup token={token} pending={totals.pendingCount} online={view.edit.online} />}
        />
      </div>
      <CapturesNotKeptBand reports={capturesNotKept} onShown={onCapturesNotKeptShown} shown={chrome.section !== 'form'} nav={chrome.nav} />
    </Layout>
  );
}

/**
 * The icon of the group in the band, alone before its name (decision `docs/decisions/emoji.md`, point 8): the mascot for a group without one, and
 * while the image of its emoji of the group is missing.
 */
function GroupIcon({ icon, view }: { readonly icon: Emoji | undefined; readonly view: EmojiView }) {
  const shown = iconOf(icon, view.groupEmoji);
  return shown === undefined ? <Logo /> : <EmojiGlyph emoji={shown} view={view} fallback={<Logo />} />;
}
