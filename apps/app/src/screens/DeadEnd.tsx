import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { listPhoneGroups, subscribePhoneGroups } from '../storage/phoneGroups.ts';
import styles from './DeadEnd.module.css';
import { GroupsSheet } from './GroupsSheet.tsx';
import { Layout, Logo } from './Layout.tsx';

interface DeadEndProps {
  /** Why the address opens nothing. */
  readonly message: string;
  /** Token of the group the address names, when this phone has it: its name in the band, and checked in « Mes groupes ». */
  readonly current?: string;
  /** One more way out, under the others. */
  readonly children?: ReactNode;
}

/**
 * An address that opens nothing (unknown page, invalid link, group gone): why, under the mascot, and the ways out at the bottom of the screen, the
 * installed app having no address bar: another link, and « Mes groupes » on a phone that has some.
 */
export function DeadEnd({ message, current, children }: DeadEndProps): ReactNode {
  const groups = useSyncExternalStore(subscribePhoneGroups, listPhoneGroups);
  const [sheet, setSheet] = useState(false);
  const title = groups.find((group) => group.token === current)?.title;
  return (
    <Layout {...(title === undefined ? {} : { title })}>
      <div className={styles.dead}>
        <span className={styles.mascot}>
          <Logo />
        </span>
        <p role="alert">{message}</p>
      </div>
      <div className={styles.actions}>
        {/* `~` leaves the group's nested routes. */}
        <Link className={styles.open} href="~/lien">
          {m.group_other_link()}
        </Link>
        {groups.length === 0 ? null : (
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
        )}
        {children === undefined ? null : <div className={styles.removal}>{children}</div>}
      </div>
      {sheet ? (
        <GroupsSheet
          {...(current === undefined ? {} : { current })}
          onClosed={() => {
            setSheet(false);
          }}
        />
      ) : null}
    </Layout>
  );
}
