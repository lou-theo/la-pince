import type { Member } from '@la-pince/core';
import type { ReactNode } from 'react';

import { Avatar } from './Avatar.tsx';
import styles from './AvatarStack.module.css';
import type { GroupView } from './view.ts';

// Avatars shown before « +n ».
const SHOWN = 4;

/** In place of the avatars of an amount nobody took yet: a question mark; decorative, « à attribuer » being said next to it. */
export function UnknownMember(): ReactNode {
  return (
    <span className={styles.unknown} aria-hidden="true">
      ?
    </span>
  );
}

/** The avatars of some members, overlapping, the first four and « +n » for the others; decorative, their names being said next to them. */
export function AvatarStack({
  members,
  view,
}: {
  readonly members: readonly Member[];
  readonly view: Pick<GroupView, 'members' | 'me' | 'photoOf' | 'readAt'>;
}): ReactNode {
  return (
    <span className={styles.stack} aria-hidden="true">
      {members.slice(0, SHOWN).map((member) => (
        <Avatar key={member.id} member={member} view={view} />
      ))}
      {members.length > SHOWN ? <span className={styles.more}>+{members.length - SHOWN}</span> : null}
    </span>
  );
}
