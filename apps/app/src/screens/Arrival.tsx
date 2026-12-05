import type { Member } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import styles from './Arrival.module.css';
import { Avatar, type AvatarView } from './Avatar.tsx';
import { Layout } from './Layout.tsx';
import { Steps } from './Steps.tsx';

interface WhoAmIProps {
  readonly title: string;
  /** The icon of the group in the band. */
  readonly icon: ReactNode;
  /** The members and their photos; nobody has the accent of who I am there. */
  readonly view: AvatarView;
  /** Who I am until now, when asked again from my page: marked in the grid. */
  readonly currentMember: Member | undefined;
  readonly onChoose: (member: Member) => void;
}

/**
 * « Qui es-tu ? », the step of an arrival in a group that every phone sees (decision `docs/decisions/plusieurs-groupes.md`, point k): the band of the
 * group, without its actions nor the sheet of my groups, and a grid of avatars in the order the members were added.
 */
export function WhoAmI({ title, icon, view, currentMember, onChoose }: WhoAmIProps): ReactNode {
  return (
    <Layout title={title} icon={icon}>
      <div className={styles.stack}>
        {/* The grid is the only step of an arrival for now: no points for a single one. */}
        <Steps step={1} count={1} />
        <div className={styles.hero}>
          <h2 className={styles.title}>{m.who_am_i_title()}</h2>
          <p className={styles.explanation}>{m.who_am_i_explanation()}</p>
        </div>
        <ul className={styles.grid}>
          {view.members.map((member) => (
            <li key={member.id}>
              <button
                className={styles.cell}
                type="button"
                aria-pressed={member.id === currentMember?.id}
                // The exact name, the one under the avatar being cut when too long.
                aria-label={member.name}
                onClick={() => {
                  onChoose(member);
                }}
              >
                <span className={styles.avatar}>
                  <Avatar member={member} view={view} />
                </span>
                <span className={styles.name} aria-hidden="true">
                  {member.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Layout>
  );
}
