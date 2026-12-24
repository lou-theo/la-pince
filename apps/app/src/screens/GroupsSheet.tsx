import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { standing } from '../model/balances.ts';
import type { SummaryIcon } from '../model/groupSummary.ts';
import { formatCents } from '../model/money.ts';
import { listPhoneGroups, type PhoneGroup, subscribePhoneGroups } from '../storage/phoneGroups.ts';
import sheet from '../styles/sheet.module.css';
import { groupEmojiImageUrl } from '../sync/client.ts';
import glyph from './EmojiGlyph.module.css';
import { Mascot } from './EmojiGlyph.tsx';
import { CloseIcon } from './FormFrame.tsx';
import styles from './GroupsSheet.module.css';
import { useBackdropClose } from './useBackdropClose.ts';

interface GroupsSheetProps {
  /** Token of the group shown, checked in the list. */
  readonly current: string;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
}

/**
 * « Mes groupes », from the title of the band (decision `docs/decisions/plusieurs-groupes.md`): the groups of this phone, the last opened first, each
 * with its icon, its name and my balance in it as the list of the phone keeps them, without opening any copy; the archived ones folded under their
 * count, unfolded when the group shown is one of them; and the way to join or create another group. A native modal dialog opened as it mounts.
 */
export function GroupsSheet({ current, onClosed }: GroupsSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const archivedId = useId();
  const backdrop = useBackdropClose(dialog);
  const groups = useSyncExternalStore(subscribePhoneGroups, listPhoneGroups);
  const active = groups.filter((group) => !group.archived);
  const archived = groups.filter((group) => group.archived);
  const [unfolded, setUnfolded] = useState(() => archived.some((group) => group.token === current));
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => {
    dialog.current?.close();
  };
  const rows = (list: readonly PhoneGroup[]) =>
    list.map((group) => (
      <li key={group.token}>
        <GroupRow group={group} current={group.token === current} onCurrent={close} />
      </li>
    ));
  return createPortal(
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <div className={sheet.sheetHead}>
          <h2 id={titleId} className={sheet.sheetTitle}>
            {m.groups_title()}
          </h2>
          <button className={sheet.close} type="button" aria-label={m.form_close()} onClick={close}>
            <CloseIcon />
          </button>
        </div>
        {active.length === 0 ? null : <ul className={styles.list}>{rows(active)}</ul>}
        {archived.length === 0 ? null : (
          <>
            <button
              className={styles.fold}
              type="button"
              aria-expanded={unfolded}
              aria-controls={archivedId}
              onClick={() => {
                setUnfolded(!unfolded);
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9 6l6 6-6 6" />
              </svg>
              {m.groups_archived({ count: String(archived.length) })}
            </button>
            <ul id={archivedId} className={`${styles.list ?? ''} ${styles.archived ?? ''}`} hidden={!unfolded}>
              {rows(archived)}
            </ul>
          </>
        )}
        {/* `~` leaves the group's nested routes. */}
        <Link className={styles.add} href="~/lien">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          {m.groups_add()}
        </Link>
      </div>
    </dialog>,
    document.body,
  );
}

/** A group of the list: a touch opens it, or only closes the sheet for the group shown, checked. */
function GroupRow({ group, current, onCurrent }: { readonly group: PhoneGroup; readonly current: boolean; readonly onCurrent: () => void }) {
  return (
    <Link
      className={styles.row}
      href={`~/g/${group.token}`}
      aria-current={current ? 'true' : undefined}
      onClick={(event) => {
        if (current) {
          event.preventDefault();
          onCurrent();
        }
      }}
    >
      <span className={styles.icon} aria-hidden="true">
        <GroupIcon token={group.token} icon={group.icon} />
      </span>
      <span className={styles.text}>
        <span className={styles.name}>{group.title ?? m.groups_untitled()}</span>
        <Standing group={group} />
      </span>
      {current ? (
        <svg
          className={styles.check}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      ) : null}
    </Link>
  );
}

/** The second line: a link that no longer works, else my balance in the group; nothing while this phone does not know who I am in it. */
function Standing({ group }: { readonly group: PhoneGroup }) {
  if (group.notFound === true) {
    return <span className={styles.sub}>{m.groups_not_found()}</span>;
  }
  if (group.balance === undefined) {
    return null;
  }
  const { cents } = group.balance;
  const amount = formatCents(Math.abs(cents));
  switch (standing(cents)) {
    case 'owes':
      return <span className={`${styles.sub ?? ''} ${styles.owes ?? ''}`}>{m.groups_owes({ amount })}</span>;
    case 'ahead':
      return <span className={`${styles.sub ?? ''} ${styles.ahead ?? ''}`}>{m.groups_ahead({ amount })}</span>;
    case 'settled':
      return <span className={styles.sub}>{m.groups_settled()}</span>;
  }
}

/** The icon of a group as the list keeps it: an emoji's characters, or the image of an emoji of the group, kept by the phone; the mascot for none and while an image fails. */
function GroupIcon({ token, icon }: { readonly token: string; readonly icon: SummaryIcon | undefined }) {
  const [failed, setFailed] = useState<string>();
  if (icon === undefined) {
    return <Mascot />;
  }
  if (typeof icon === 'string') {
    return <span className={glyph.glyph}>{icon}</span>;
  }
  const url = groupEmojiImageUrl(token, icon.emoji, icon.image);
  return failed === url ? (
    <Mascot />
  ) : (
    <img
      className={glyph.image}
      src={url}
      alt=""
      decoding="async"
      onError={() => {
        setFailed(url);
      }}
    />
  );
}
