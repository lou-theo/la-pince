import type { ComponentProps, ReactNode } from 'react';

import styles from './BandRename.module.css';
import { RenameField } from './RenameField.tsx';

/** The pencil at the end of the band that renames what the screen shows, its title saying the name: the field opens in the band, on a row of its own. */
export function BandRename<E extends string>(props: Omit<ComponentProps<typeof RenameField<E>>, 'children' | 'centered'>): ReactNode {
  return (
    <div className={styles.rename}>
      <RenameField {...props}>{null}</RenameField>
    </div>
  );
}
