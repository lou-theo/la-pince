import type { Change, GroupEmoji, GroupResponse, Member, MemberId, Operation, OperationId } from '@la-pince/core';
import { type ReactNode, useState } from 'react';
import { Link, Redirect, Route, Switch, useLocation } from 'wouter';

import { loadErrorMessage } from '../i18n/errors.ts';
import { formatMoment } from '../i18n/moment.ts';
import { m } from '../i18n/paraglide/messages.js';
import { iconOf } from '../model/emojiDisplay.ts';
import type { GroupTotals } from '../model/group.ts';
import { paidByMe } from '../model/listFilter.ts';
import { groupEmojiImageUrl, type LoadError, photoUrl } from '../sync/client.ts';
import type { QueueResult } from '../sync/groupStore.ts';
import { ArchivedBanner, ArchiveGroup } from './Archive.tsx';
import { Avatar } from './Avatar.tsx';
import { Balances } from './Balances.tsx';
import { BottomNav, chromeOf } from './BottomNav.tsx';
import { EmojiGlyph } from './EmojiGlyph.tsx';
import { EditOperation, NewExpense, NewReimbursement } from './Forms.tsx';
import { GroupEmojiDetail } from './GroupEmojiDetail.tsx';
import { GroupEmojiImport } from './GroupEmojiImport.tsx';
import { GroupEmojiList } from './GroupEmojiList.tsx';
import styles from './GroupHome.module.css';
import { GroupsSheet } from './GroupsSheet.tsx';
import { InAppBanner } from './InAppBanner.tsx';
import layout from './Layout.module.css';
import { Layout, Logo } from './Layout.tsx';
import { useListFilter } from './listFilterMemory.ts';
import { ListFilterBar } from './ListFilters.tsx';
import { GroupMembers, InstallEntry, OnThisPhone, You } from './Me.tsx';
import { MemberBalance } from './MemberBalance.tsx';
import { Notifications } from './Notifications.tsx';
import { OperationDetail } from './OperationDetail.tsx';
import { OperationHistory } from './OperationHistory.tsx';
import { OperationList } from './OperationList.tsx';
import { RemoveGroup } from './RemoveGroup.tsx';
import { ShareLink } from './ShareLink.tsx';
import { Statistics, StatsPerson } from './Statistics.tsx';
import { Transfers } from './Transfers.tsx';
import { useOnline } from './useOnline.ts';
import { type GroupEdit, type GroupView, isMember } from './view.ts';

// The same empty list at each render: what the form's suggestion reads stays the same until the group changes.
const NO_EMOJI: readonly GroupEmoji[] = [];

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
  readonly enqueue: (operation: Operation) => Promise<QueueResult>;
  /** Edits of the group, the network and the photos aside, which this screen tells. */
  readonly edits: Omit<GroupEdit, 'online' | 'photos'>;
}

/** Home of a group: asks “who I am” until this phone knows it, then shows the group as that member, its operations and its balances. */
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
  edits,
}: GroupHomeProps): ReactNode {
  // A remembered member who left the group is asked again.
  const currentMember = group.members.find((member) => member.id === remembered);
  const [choosing, setChoosing] = useState(false);
  // Where the sheet of my groups was opened. A dialog taken out of the page tells no `close`: once its screen is left (back gesture) or « who I am »
  // asked again, the sheet is forgotten, so that it does not open again on coming back.
  const [groupsAt, setGroupsAt] = useState<string>();
  const [location] = useLocation();
  if (groupsAt !== undefined && (groupsAt !== location || currentMember === undefined || choosing)) {
    setGroupsAt(undefined);
  }
  const chrome = chromeOf(location);
  const online = useOnline();
  // Kept while the group's screens change, an operation opened from the list included (docs/decisions/filtres-de-la-liste.md).
  const [filter, setFilter] = useListFilter(token);
  // Whose statistics show, me when unset: kept from tab to tab like the filter, back to me with another group or when the app opens again.
  const [statsPerson, setStatsPerson] = useState<MemberId | undefined>(undefined);
  if (currentMember === undefined || choosing) {
    return (
      <WhoAmI
        title={group.title}
        members={group.members}
        currentMember={currentMember}
        onChoose={(member) => {
          // « Payé par moi » names whoever I am now, not the member I was when I pressed it.
          if (remembered !== undefined && paidByMe(filter, remembered)) {
            setFilter({ ...filter, payers: [member.id] });
          }
          onChooseMember(member.id);
          setChoosing(false);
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
    photoOf: (member) => (group.photos === true && member.photo !== undefined ? photoUrl(token, member.id, member.photo) : undefined),
    groupEmoji: group.emoji ?? NO_EMOJI,
    emojiImageOf: (emoji) => (emoji.image === undefined ? undefined : groupEmojiImageUrl(token, emoji.id, emoji.image)),
    enqueue,
    readAt,
    title: group.title,
    icon: group.icon,
    // Who has no network cannot edit: a read that failed for that says so, and so does the browser.
    edit: { ...edits, online: online && readError !== 'network', photos: group.photos === true },
  };
  // A member who left the group gives me back.
  const person = statsPerson !== undefined && isMember(view, statsPerson) ? statsPerson : view.me;
  return (
    <Layout
      title={group.title}
      icon={<GroupIcon view={view} />}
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
            variant={chrome.filters}
            lead={
              chrome.filters === 'stats' ? (
                <StatsPerson
                  view={view}
                  person={person}
                  onChoose={(member) => {
                    setStatsPerson(member === view.me ? undefined : member);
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
          <ArchivedBanner token={token} />
        </>
      ) : null}
      {readError === 'network' ? (
        // Without network the app keeps working: the outbox leaves on its own once the server answers.
        <div className={styles.offline} role="status">
          <p>{(totals.pendingCount > 0 ? m.group_offline_pending : m.group_offline)({ when: formatMoment(readAt) })}</p>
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
          <OperationList view={view} filter={filter} />
        </Route>
        <Route path="/nouvelle-depense">
          <NewExpense view={view} />
        </Route>
        <Route path="/nouveau-remboursement">
          <NewReimbursement view={view} />
        </Route>
        <Route path="/operations/:id/modifier">{({ id }) => <EditOperation view={view} id={id} />}</Route>
        <Route path="/operations/:id/historique">{({ id }) => <OperationHistory view={view} id={id} />}</Route>
        <Route path="/operations/:id">{({ id }) => <OperationDetail view={view} id={id} />}</Route>
        <Route path="/soldes">
          <Balances view={view} />
        </Route>
        <Route path="/statistiques">
          <Statistics view={view} filter={filter} person={person} />
        </Route>
        <Route path="/soldes/virements">
          <Transfers view={view} />
        </Route>
        {/* The sheet's former address, which older links may still name. */}
        <Route path="/soldes/membres/:id">{({ id }) => <Redirect to={`/membres/${encodeURIComponent(id)}`} replace />}</Route>
        <Route path="/membres/:id">{({ id }) => <MemberBalance view={view} id={id} />}</Route>
        <Route path="/moi">
          <You view={view} />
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
        <Route>
          <p className={layout.muted}>{m.not_found()}</p>
        </Route>
      </Switch>
      {/* Below my sheet on the tab “Moi”; mounted on every screen of the group, at the same place, so that each opening saves the subscription again. */}
      <div hidden={chrome.section !== 'me'}>
        <OnThisPhone
          install={<InstallEntry title={group.title} />}
          notifications={<Notifications token={token} title={group.title} member={currentMember.id} />}
          onChangeMember={() => {
            setChoosing(true);
          }}
          archive={<ArchiveGroup token={token} />}
          remove={<RemoveGroup token={token} pending={totals.pendingCount} online={view.edit.online} />}
        />
      </div>
    </Layout>
  );
}

/**
 * The icon of the group in the band, alone before its name (decision `docs/decisions/emoji.md`, point 8): the mascot for a group without one, and
 * while the image of its emoji of the group is missing.
 */
function GroupIcon({ view }: { readonly view: GroupView }) {
  const icon = iconOf(view.icon, view.groupEmoji);
  return icon === undefined ? <Logo /> : <EmojiGlyph emoji={icon} view={view} fallback={<Logo />} />;
}

interface WhoAmIProps {
  readonly title: string;
  readonly members: readonly Member[];
  readonly currentMember: Member | undefined;
  readonly onChoose: (member: Member) => void;
}

/** “Who I am”: one button per member, in the order they were added to the group. */
function WhoAmI({ title, members, currentMember, onChoose }: WhoAmIProps) {
  return (
    <Layout>
      <p className={layout.muted}>{title}</p>
      <h1 className={layout.title}>{m.who_am_i_title()}</h1>
      <p className={layout.muted}>{m.who_am_i_explanation()}</p>
      <ul className={styles.members}>
        {members.map((member) => (
          <li key={member.id}>
            <button
              className={styles.member}
              type="button"
              aria-pressed={member.id === currentMember?.id}
              onClick={() => {
                onChoose(member);
              }}
            >
              {member.name}
            </button>
          </li>
        ))}
      </ul>
    </Layout>
  );
}
