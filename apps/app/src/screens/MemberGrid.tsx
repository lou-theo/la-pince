import type { Member, MemberId } from '@la-pince/core';
import type { ReactNode } from 'react';

import { Avatar } from './Avatar.tsx';
import styles from './MemberGrid.module.css';
import type { GroupView } from './view.ts';

interface MemberGridProps {
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly checked: readonly MemberId[];
  readonly shortName: (id: MemberId) => string;
  readonly onToggle: (member: MemberId) => void;
  /** Members that cannot be touched, such as those beyond a limit. */
  readonly disabled?: readonly MemberId[];
  /** The title of the grid when it is one section of the members. */
  readonly labelledBy?: string;
}

const NONE: readonly MemberId[] = [];

/**
 * Members as round avatars to touch, those checked bright and ticked, in the order of docs/decisions/ordre-des-membres.md whatever is checked, so
 * that nobody moves under the finger.
 */
export function MemberGrid({ view, members, checked, shortName, onToggle, disabled = NONE, labelledBy }: MemberGridProps): ReactNode {
  return (
    <ul className={styles.grid} aria-labelledby={labelledBy}>
      {members.map((member) => {
        const pressed = checked.includes(member.id);
        return (
          <li key={member.id}>
            <button
              className={styles.cell}
              type="button"
              aria-pressed={pressed}
              disabled={disabled.includes(member.id)}
              aria-label={view.nameOf(member.id)}
              title={view.nameOf(member.id)}
              onClick={() => {
                onToggle(member.id);
              }}
            >
              <span className={styles.avatar}>
                <Avatar member={member} view={view} />
                {pressed ? <CheckIcon /> : null}
              </span>
              <span className={styles.cellName}>{shortName(member.id)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The tick of what is chosen, over the corner of its button. */
export function CheckIcon(): ReactNode {
  return (
    <svg className={styles.check} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" />
      <path d="M7 12.5l3.2 3.2L17 9" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
