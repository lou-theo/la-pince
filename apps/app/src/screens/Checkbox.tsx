import type { ReactNode } from 'react';

import styles from './Checkbox.module.css';

interface CheckboxProps {
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}

/** A box to tick, to place in the label that names it: a checkbox drawn as nothing over its box, the box taking its focus ring. */
export function Checkbox({ checked, disabled = false, onChange }: CheckboxProps): ReactNode {
  return (
    <span className={styles.checkbox}>
      <input
        className={styles.input}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className={styles.box} aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
    </span>
  );
}
