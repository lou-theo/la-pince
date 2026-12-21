import { type Emoji, MAX_GROUP_TITLE_LENGTH, type MemberId, memberNameKey, type SuggestionSources } from '@la-pince/core';
import { type ReactNode, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'wouter';

import { editErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { sheetHref } from '../model/back.ts';
import { iconOf } from '../model/emojiDisplay.ts';
import { historyOf } from '../model/emojiPicker.ts';
import { aliveByName } from '../model/groupEmoji.ts';
import { liveCount, typeNames } from '../model/tags.ts';
import type { ThemeChoice } from '../storage/device.ts';
import { AddMember } from './AddMember.tsx';
import { Avatar } from './Avatar.tsx';
import { Chevron } from './Chevron.tsx';
import { EditOffline } from './EditOffline.tsx';
import { EmojiGlyph, Mascot } from './EmojiGlyph.tsx';
import { EmojiSheet } from './EmojiPicker.tsx';
import installStyles from './Install.module.css';
import { InstallGuideLink } from './InstallOffer.tsx';
import { BackBar } from './Layout.tsx';
import styles from './Me.module.css';
import { MemberSheet } from './MemberBalance.tsx';
import { RefundThresholdLine } from './RefundThreshold.tsx';
import { RenameField } from './RenameField.tsx';
import { chooseTheme, currentTheme, subscribeTheme } from './theme.ts';
import { useEmojiCatalog } from './useEmojiCatalog.ts';
import { useMounted } from './useMounted.ts';
import type { GroupView } from './view.ts';

/**
 * The bar of my page: the way back to the expenses, the group's title, and its two tabs, links in the address (`/moi`, `/moi/groupe`) shown as a
 * segmented control.
 */
function MeBar({ view, tab }: { readonly view: GroupView; readonly tab: 'you' | 'group' }) {
  return (
    <BackBar href="/" label={m.me_back()} title={view.title}>
      <nav className={styles.tabs} aria-label={m.me_tabs_label()}>
        <Link className={styles.tab} href="/moi" aria-current={tab === 'you' ? 'page' : undefined}>
          {m.me_tab_you()}
        </Link>
        <Link className={styles.tab} href="/moi/groupe" aria-current={tab === 'group' ? 'page' : undefined}>
          {m.me_tab_group()}
        </Link>
      </nav>
    </BackBar>
  );
}

/** The tab “Moi” of my page: my sheet, then what is set on this phone, which the group's home shows below (`OnThisPhone`). */
export function You({ view }: { readonly view: GroupView }): ReactNode {
  return (
    <>
      <MeBar view={view} tab="you" />
      <MemberSheet view={view} id={view.me} here="/moi" you />
    </>
  );
}

/**
 * The tab “Le groupe” of my page: its name to rename, its icon, its emoji and tags, the threshold of the relaunch of its refunds, its members, each
 * opening their sheet, and a way to add one.
 */
export function GroupMembers({ view }: { readonly view: GroupView }): ReactNode {
  const count = useId();
  const taken = (text: string, self?: MemberId) =>
    view.members.some((member) => member.id !== self && memberNameKey(member.name) === memberNameKey(text));
  return (
    <>
      <MeBar view={view} tab="group" />
      {view.edit.online ? null : <EditOffline />}
      <div className={styles.card}>
        <div className={styles.titleRow}>
          <span className={styles.titleLabel}>{m.members_title()}</span>
          <RenameField
            value={view.title}
            maxLength={MAX_GROUP_TITLE_LENGTH}
            label={m.rename_group()}
            field={m.members_title()}
            online={view.edit.online}
            onSave={view.edit.renameGroup}
            errorMessage={editErrorMessage}
          >
            <span className={styles.groupTitle}>{view.title}</span>
          </RenameField>
        </div>
      </div>
      <IconChoice view={view} />
      {view.edit.photos ? <GroupEmojiLine view={view} /> : null}
      <GroupTagsLine view={view} />
      <RefundThresholdLine view={view} />
      <section className={styles.section} aria-labelledby={count}>
        <h2 id={count} className={styles.sectionTitle}>
          {view.members.length === 1 ? m.members_count_one() : m.members_count({ count: String(view.members.length) })}
        </h2>
        <ul className={styles.card}>
          {view.members.map((member) => (
            <li key={member.id}>
              <Link className={styles.member} href={sheetHref(member.id, '/moi/groupe')} aria-label={view.nameOf(member.id)}>
                <Avatar member={member} view={view} />
                <span className={styles.memberName}>{member.name}</span>
                {member.id === view.me ? <span className={styles.youTag}>{m.you()}</span> : null}
                <Chevron />
              </Link>
            </li>
          ))}
          <li>
            <AddMember online={view.edit.online} taken={taken} onAdd={view.edit.addMember} photos={view.edit.photos} onPhoto={view.edit.setPhoto} />
          </li>
        </ul>
      </section>
    </>
  );
}

/**
 * The line of the icon of the group (decision `docs/decisions/emoji.md`, points 8 and 13), which opens the picker straight away: what the group's name
 * suggests first, and a choice of no icon once there is one. A touch on an emoji sends it at once and closes the sheet; the catalog of Unicode is
 * read at the first opening, not with the tab, where the group is renamed.
 */
function IconChoice({ view }: { readonly view: GroupView }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const hint = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mounted = useMounted();
  const catalogLoad = useEmojiCatalog(open);
  const { catalog } = catalogLoad;
  const sources = useMemo(
    (): SuggestionSources => ({ history: historyOf(view.operations), groupEmoji: view.groupEmoji, catalog }),
    [view.operations, view.groupEmoji, catalog],
  );
  const icon = iconOf(view.icon, view.groupEmoji);
  const choose = async (chosen: Emoji | null) => {
    dialog.current?.close();
    setBusy(true);
    setError(undefined);
    const result = await view.edit.setIcon(chosen);
    if (!mounted.current) {
      return;
    }
    setBusy(false);
    if (!result.ok) {
      setError(editErrorMessage(result.error));
    }
  };
  return (
    <div className={styles.iconChoice}>
      <button
        ref={opener}
        className={`${styles.card ?? ''} ${styles.rowButton ?? ''} ${styles.iconRow ?? ''}`}
        type="button"
        aria-label={m.group_icon()}
        aria-describedby={hint}
        aria-haspopup="dialog"
        disabled={!view.edit.online}
        // Not disabled while the icon is sent: the focus, given back to the line when the sheet closes, would fall to the page.
        aria-disabled={busy}
        onClick={() => {
          if (busy) {
            return;
          }
          setOpen(true);
          setError(undefined);
          dialog.current?.showModal();
          if (catalogLoad.failed) {
            catalogLoad.retry();
          }
        }}
      >
        <span className={styles.rowText}>
          <span className={styles.titleLabel}>{m.group_icon()}</span>
          <span id={hint} className={styles.iconHint}>
            {busy ? m.edit_sending() : m.group_icon_hint()}
          </span>
        </span>
        <span className={styles.iconPreview}>{icon === undefined ? <Mascot /> : <EmojiGlyph emoji={icon} view={view} fallback={<Mascot />} />}</span>
        <Chevron />
      </button>
      {error === undefined ? null : (
        <p className={styles.iconError} role="alert">
          {error}
        </p>
      )}
      <EmojiSheet
        dialog={dialog}
        open={open}
        onClosed={() => {
          setOpen(false);
          // Browsers give the focus back to the button by themselves; a test environment may not.
          opener.current?.focus();
        }}
        view={view}
        sources={sources}
        loadFailed={catalogLoad.failed}
        onRetry={catalogLoad.retry}
        selected={icon}
        onPick={(emoji) => void choose(emoji)}
        {...(icon === undefined ? {} : { none: { label: m.group_icon_none(), onPick: () => void choose(null) } })}
      />
    </div>
  );
}

// Images shown on the line of the emoji of the group, overlapping.
const PREVIEWED = 4;

/**
 * The line of the emoji of the group (decision `docs/decisions/emoji.md`, point 10), on an instance that keeps images only: how many are alive, the
 * first few, and the way to their screen, open offline too, where only importing needs the network.
 */
function GroupEmojiLine({ view }: { readonly view: GroupView }) {
  const hint = useId();
  const alive = useMemo(() => aliveByName(view.groupEmoji), [view.groupEmoji]);
  return (
    <Link
      className={`${styles.card ?? ''} ${styles.rowButton ?? ''} ${styles.iconRow ?? ''} ${styles.emojiLine ?? ''}`}
      href="/moi/groupe/emoji"
      aria-label={m.emoji_group()}
      aria-describedby={hint}
    >
      <span className={styles.rowText}>
        <span className={styles.emojiLineTitle}>{m.group_emoji_line({ count: String(alive.length) })}</span>
        <span id={hint} className={styles.iconHint}>
          {m.group_emoji_hint()}
        </span>
      </span>
      {alive.length === 0 ? null : (
        <span className={styles.emojiStack}>
          {alive.slice(0, PREVIEWED).map((emoji) => (
            <span key={emoji.id} className={styles.emojiStacked}>
              <EmojiGlyph emoji={{ group: emoji.id }} view={view} />
            </span>
          ))}
        </span>
      )}
      <Chevron />
    </Link>
  );
}

/**
 * The line of the group's tags (decision `docs/decisions/etiquettes.md`, point 17): how many it offers, archived ones aside, the names of its types,
 * and the way to their screen, open offline too; on every instance, photos or not, the tags living in the database rather than the image store.
 */
function GroupTagsLine({ view }: { readonly view: GroupView }) {
  const hint = useId();
  return (
    <Link
      className={`${styles.card ?? ''} ${styles.rowButton ?? ''} ${styles.iconRow ?? ''} ${styles.emojiLine ?? ''}`}
      href="/moi/groupe/etiquettes"
      aria-label={m.group_tags()}
      aria-describedby={hint}
    >
      <span className={styles.rowText}>
        <span className={styles.emojiLineTitle}>{m.group_tags_line({ count: String(liveCount(view.tags)) })}</span>
        <span id={hint} className={styles.iconHint}>
          {view.tagTypes.length === 0 ? m.group_tags_no_type() : typeNames(view.tagTypes)}
        </span>
      </span>
      <Chevron />
    </Link>
  );
}

/** The way to the guide of this browser on my page, La Pince peeking: on a phone outside of the installed app only (`InstallGuideLink`). */
export function InstallEntry({ title }: { readonly title: string }): ReactNode {
  return (
    <InstallGuideLink title={title} className={`${styles.card ?? ''} ${styles.rowButton ?? ''} ${styles.installRow ?? ''}`}>
      <img className={installStyles.peek} src="/logo.svg" alt="" />
      <span className={`${styles.rowText ?? ''} ${styles.installText ?? ''}`}>{m.install_entry()}</span>
      <Chevron />
    </InstallGuideLink>
  );
}

/**
 * What my page sets on this phone, below my sheet: the install of the app, the line of the notifications of the group, the theme, who I am, the
 * archiving of the group and its removal from the phone.
 */
export function OnThisPhone({
  install,
  notifications,
  onChangeMember,
  archive,
  remove,
}: {
  /** The way to the guide, shown on a phone outside of the installed app only. */
  readonly install: ReactNode;
  readonly notifications: ReactNode;
  readonly onChangeMember: () => void;
  readonly archive: ReactNode;
  readonly remove: ReactNode;
}): ReactNode {
  const title = useId();
  const hint = useId();
  return (
    <section className={styles.section} aria-labelledby={title}>
      <h2 id={title} className={styles.sectionTitle}>
        {m.me_on_this_phone()}
      </h2>
      {install}
      {notifications}
      <ThemePicker />
      <button
        className={`${styles.card ?? ''} ${styles.rowButton ?? ''}`}
        type="button"
        aria-label={m.group_change_member()}
        aria-describedby={hint}
        onClick={onChangeMember}
      >
        <span className={styles.rowText}>{m.group_change_member()}</span>
        <span id={hint} className={styles.rowHint}>
          {m.me_change_hint()}
        </span>
      </button>
      {archive}
      {remove}
    </section>
  );
}

const themes: readonly (readonly [ThemeChoice, () => string])[] = [
  ['system', m.theme_system],
  ['light', m.theme_light],
  ['dark', m.theme_dark],
];

/** The theme of the app on this phone, for all its groups: the phone's, light or dark, as a segmented control. */
function ThemePicker() {
  const choice = useSyncExternalStore(subscribeTheme, currentTheme);
  const title = useId();
  const name = useId();
  return (
    <div className={`${styles.card ?? ''} ${styles.theme ?? ''}`}>
      <span id={title} className={styles.rowText}>
        {m.theme_title()}
      </span>
      <div className={styles.themeOptions} role="radiogroup" aria-labelledby={title}>
        {themes.map(([value, label]) => (
          <label key={value} className={`${styles.themeOption ?? ''} ${choice === value ? (styles.themeChosen ?? '') : ''}`}>
            <input
              type="radio"
              name={name}
              value={value}
              checked={choice === value}
              onChange={() => {
                chooseTheme(value);
              }}
            />
            {label()}
          </label>
        ))}
      </div>
    </div>
  );
}
