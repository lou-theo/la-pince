import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { type FormState, isCustomized } from '../model/operationForm.ts';
import type { SplitGap } from '../model/split.ts';
import layout from './Layout.module.css';
import styles from './OperationForm.module.css';

interface StepActionsProps {
  readonly state: FormState;
  /** The label of the button that saves. */
  readonly submit: string;
  readonly valid: boolean;
  readonly sending: boolean;
  /** What keeps the split of a saved operation from being saved once its amount changed: correcting it then takes the place of saving. */
  readonly gap?: SplitGap;
  /** « Remettre à parts égales », beside a `gap`. */
  readonly onEqualize: () => void;
  /** The split has nothing to show yet: its step stays closed. */
  readonly splitClosed?: boolean;
  /** Opens the split's step. */
  readonly onSplit: () => void;
}

/** The two buttons at the bottom of the first step of an expense or an income: save, or open the split's step. */
export function StepActions({ state, submit, valid, sending, gap, onEqualize, splitClosed = false, onSplit }: StepActionsProps): ReactNode {
  // There before it says anything, so that a screen reader tells what comes in it.
  const status = (
    <p className={gap === undefined ? layout.visuallyHidden : styles.gap} data-over={gap?.kind === 'over'} role="status">
      {gap === undefined ? '' : (gap.kind === 'over' ? m.form_over_total : m.form_unassigned)({ amount: formatCents(gap.amount) })}
    </p>
  );
  if (gap !== undefined) {
    return (
      <div className={styles.actions}>
        {status}
        <button className={styles.primary} type="button" disabled={sending} onClick={onSplit}>
          {m.form_modify_split()}
        </button>
        <button className={styles.secondary} type="button" disabled={sending} onClick={onEqualize}>
          {m.form_equalize()}
        </button>
      </div>
    );
  }
  return (
    <div className={styles.actions}>
      {status}
      <button className={styles.primary} type="submit" aria-disabled={!valid} disabled={sending}>
        {sending ? m.form_saving() : submit}
      </button>
      {/* Grey under two members, without moving: a split of one member has nothing to change. */}
      <button
        className={styles.secondary}
        type="button"
        disabled={sending || splitClosed || (!isCustomized(state) && state.checked.length < 2)}
        onClick={onSplit}
      >
        {m.form_modify_split()}
      </button>
    </div>
  );
}
