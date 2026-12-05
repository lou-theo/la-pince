import type { Member } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import styles from './Arrival.module.css';
import { Avatar, type AvatarView } from './Avatar.tsx';
import layout from './Layout.module.css';
import { Layout } from './Layout.tsx';
import { Steps } from './Steps.tsx';

/**
 * Screens an arrival in a group counts in its points: « Qui es-tu ? », then « Salut <prénom> ! » or « Ajoute-toi au groupe ». The second is not known
 * when the grid shows (it depends on the member chosen, or on « Je ne suis pas dans la liste »), so the count stays the same from the first screen
 * to the last: an arrival that ends at the grid leaves its second point unreached rather than a point that appears on the way. The offer to install
 * the app is a sheet over these screens, not one of them.
 */
export const ARRIVAL_STEPS = 2;

interface WhoAmIProps {
  readonly title: string;
  /** The icon of the group in the band. */
  readonly icon: ReactNode;
  /** The members and their photos; nobody has the accent of who I am there. */
  readonly view: AvatarView;
  /** Who I am until now, when asked again from my page: marked in the grid. */
  readonly currentMember: Member | undefined;
  /** Whether this is the arrival in the group, which shows its points: not when asked again from my page. */
  readonly arriving: boolean;
  readonly onChoose: (member: Member) => void;
  /** « Je ne suis pas dans la liste », to « Ajoute-toi au groupe ». */
  readonly onMissing: () => void;
}

/**
 * « Qui es-tu ? », the step of an arrival in a group that every phone sees (decision `docs/decisions/plusieurs-groupes.md`, point k): the band of the
 * group, without its actions nor the sheet of my groups, a grid of avatars in the order the members were added, and « Je ne suis pas dans la liste »,
 * offered offline too: the screen it opens keeps what is typed until the network is back.
 */
export function WhoAmI({ title, icon, view, currentMember, arriving, onChoose, onMissing }: WhoAmIProps): ReactNode {
  return (
    <Layout title={title} icon={icon}>
      <div className={styles.stack}>
        {arriving ? <Steps step={1} count={ARRIVAL_STEPS} /> : null}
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
        <button className={`${layout.link ?? ''} ${styles.missing ?? ''}`} type="button" onClick={onMissing}>
          {m.who_am_i_missing()}
        </button>
      </div>
    </Layout>
  );
}
