import { type ReactNode, useEffect, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import styles from './TypeTabs.module.css';

/** The types of a new operation, each entered on its own page. */
export type OperationType = 'expense' | 'reimbursement' | 'income';

const TYPES: readonly OperationType[] = ['expense', 'reimbursement', 'income'];

const labels: Record<OperationType, () => string> = {
  expense: m.form_type_expense,
  reimbursement: m.form_type_reimbursement,
  income: m.form_type_income,
};

/** What a change of type writes with the new form's place in the history, so that its tab takes the focus the one touched had. */
export const FROM_TAB = { fromTab: true } as const;

/**
 * The types of a new operation, in the band of its form in place of its title, that of the form current: touched, another one leaves for its form,
 * which may ask first; the current one does nothing, so that the second touch of a double touch, on the same place of the next form, does nothing either.
 * Buttons, not links: a change of type may ask before it leaves, and passes what was typed with the history.
 */
export function TypeTabs({
  current,
  disabled,
  onChoose,
}: {
  readonly current: OperationType;
  /** While the operation is being saved: nothing leaves it then. */
  readonly disabled: boolean;
  readonly onChoose: (type: OperationType) => void;
}): ReactNode {
  const currentTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Reached from a tab, the focus would fall on the page: it stays on the tabs, on the one that now applies. Once only: the tabs mount again on
    // the way back from the split's step, where the focus is not theirs to take.
    const state: unknown = window.history.state;
    if (fromTab(state)) {
      currentTab.current?.focus();
      const { fromTab: _taken, ...rest } = state;
      window.history.replaceState(rest, '');
    }
  }, []);
  return (
    <nav className={styles.tabs} aria-label={m.form_type_title()}>
      {TYPES.map((type) => (
        <button
          key={type}
          ref={type === current ? currentTab : undefined}
          className={styles.tab}
          type="button"
          aria-current={type === current ? 'page' : undefined}
          disabled={disabled}
          onClick={() => {
            if (type !== current) {
              onChoose(type);
            }
          }}
        >
          {labels[type]()}
        </button>
      ))}
    </nav>
  );
}

const fromTab = (state: unknown): state is { readonly fromTab: true } =>
  typeof state === 'object' && state !== null && 'fromTab' in state && state.fromTab === true;
