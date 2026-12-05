import { type ReactNode, useSyncExternalStore } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { listPhoneGroups, setArchived, subscribePhoneGroups } from '../storage/phoneGroups.ts';
import styles from './Archive.module.css';
import meStyles from './Me.module.css';

/** Whether the list of this phone's groups holds the group of `token` archived, in this window or another one. */
function useArchived(token: string): boolean {
  const groups = useSyncExternalStore(subscribePhoneGroups, listPhoneGroups);
  return groups.some((group) => group.token === token && group.archived);
}

/**
 * « Archiver ce groupe » in « Sur ce téléphone », « Désarchiver ce groupe » for a group archived (decision `docs/decisions/plusieurs-groupes.md`,
 * point g): no confirmation, the phone's list only, offline too; the group stays on screen, its band saying it.
 */
export function ArchiveGroup({ token }: { readonly token: string }): ReactNode {
  const archived = useArchived(token);
  return (
    <button
      className={`${meStyles.card ?? ''} ${meStyles.rowButton ?? ''}`}
      type="button"
      onClick={() => {
        setArchived(token, !archived);
      }}
    >
      <span className={meStyles.rowText}>{archived ? m.unarchive_group() : m.archive_group()}</span>
    </button>
  );
}

/** « Ce groupe est archivé · Désarchiver », above the screens of the menu of a group archived; nothing for the others. */
export function ArchivedBanner({ token }: { readonly token: string }): ReactNode {
  const archived = useArchived(token);
  if (!archived) {
    return null;
  }
  return (
    <div className={styles.banner}>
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
