import type { ReactNode } from 'react';

import styles from './Switch.module.css';

interface SwitchProps {
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}

/**
 * An on/off switch, to place in the label that names it: a checkbox with the role of a switch, drawn as nothing over the track so that the label
 * takes the touch and the switch its focus ring.
 */
export function Switch({ checked, disabled = false, onChange }: SwitchProps): ReactNode {
  return (
    <span className={styles.switch}>
      <input
        className={styles.input}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className={styles.track} aria-hidden="true" />
    </span>
  );
}
