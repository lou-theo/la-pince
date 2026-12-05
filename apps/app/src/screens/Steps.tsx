import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import layout from './Layout.module.css';
import styles from './Steps.module.css';

/**
 * Points of progress of an arrival in a group, those reached in the accent. `count` is the number of steps announced, fixed for an arrival
 * (`ARRIVAL_STEPS`) even when it ends before the last; nothing shows below two (decision `docs/decisions/plusieurs-groupes.md`, point k).
 */
export function Steps({ step, count }: { readonly step: number; readonly count: number }): ReactNode {
  if (count < 2) {
    return null;
  }
  return (
    <div className={styles.steps}>
      <span className={layout.visuallyHidden}>{m.arrival_steps({ step: String(step), count: String(count) })}</span>
      {Array.from({ length: count }, (_, index) => (
        <span key={index} className={index < step ? styles.reached : styles.todo} aria-hidden="true" />
      ))}
    </div>
  );
}
