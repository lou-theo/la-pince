import { type ReactNode, useSyncExternalStore } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { listPhoneGroups, setArchived, subscribePhoneGroups } from '../storage/phoneGroups.ts';
import styles from './Archive.module.css';
import meStyles from './Me.module.css';
import { ArchiveIcon } from './TagChip.tsx';

/** Whether the group of `token` is archived in the list of this phone's groups, in this window or another one; undefined while not in it. */
function useArchived(token: string): boolean | undefined {
  const groups = useSyncExternalStore(subscribePhoneGroups, listPhoneGroups);
  return groups.find((group) => group.token === token)?.archived;
}

/**
 * « Archiver ce groupe » in « Sur ce téléphone », « Désarchiver ce groupe » for a group archived (decision `docs/decisions/plusieurs-groupes.md`,
 * point g): no confirmation, the phone's list only, offline too; the group stays on screen, its band saying it.
 */
export function ArchiveGroup({ token }: { readonly token: string }): ReactNode {
  const archived = useArchived(token);
  // Out of the list (removed by another window), there is nothing to archive.
  if (archived === undefined) {
    return null;
  }
  return (
    <button
      className={meStyles.action}
      type="button"
      onClick={() => {
        setArchived(token, !archived);
      }}
    >
      <ArchiveIcon className={meStyles.actionIcon} />
      {archived ? m.unarchive_group() : m.archive_group()}
    </button>
  );
}

/** « Ce groupe est archivé · Désarchiver », a line of the cards over the list; nothing for a group that is not. */
export function ArchivedLine({ token }: { readonly token: string }): ReactNode {
  const archived = useArchived(token);
  if (archived !== true) {
    return null;
  }
  return (
    <div className={styles.line}>
      <p className={styles.text}>{m.archived_banner()}</p>
      <button
        className={styles.unarchive}
        type="button"
        onClick={() => {
          setArchived(token, false);
        }}
      >
        {m.archived_unarchive()}
      </button>
    </div>
  );
}

/** The same line alone, above the other screens of the menu. */
export function ArchivedBanner({ token }: { readonly token: string }): ReactNode {
  return (
    <div className={styles.banner}>
      <ArchivedLine token={token} />
    </div>
  );
}
