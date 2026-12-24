import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { Chevron } from './Chevron.tsx';
import styles from './ToCompleteLine.module.css';

interface ToCompleteLineProps {
  /** How many expenses expect me; nothing shows without any. */
  readonly count: number;
  readonly onClick: () => void;
}

/** Under my balance: how many expenses I have to complete, a touch showing them. */
export function ToCompleteLine({ count, onClick }: ToCompleteLineProps): ReactNode {
  if (count === 0) {
    return null;
  }
  return (
    <button className={styles.line} type="button" onClick={onClick}>
      {count === 1 ? m.list_to_complete_one() : m.list_to_complete({ count: String(count) })}
      <Chevron />
    </button>
  );
}
