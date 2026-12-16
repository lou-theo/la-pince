import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { centsToInput } from '../model/money.ts';
import { type FormAction, type FormErrors, type FormState, isCustomized, typedSum } from '../model/operationForm.ts';
import { amountError, Box, labelled } from './FormFrame.tsx';
import styles from './OperationForm.module.css';

/** The top of the form: what and how much on one line, `children` on the row under the amount. */
export function FormTop({
  ids,
  state,
  errors,
  dispatch,
  children,
}: {
  readonly ids: { readonly title: string; readonly amount: string };
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly dispatch: (action: FormAction) => void;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <div className={styles.top}>
      <Box id={ids.title} label={m.form_title()} error={titleError(errors)}>
        <input
          id={ids.title}
          className={styles.input}
          type="text"
          autoComplete="off"
          maxLength={100}
          value={state.title}
          {...labelled(ids.title, titleError(errors))}
          onChange={(event) => {
            dispatch({ type: 'title', value: event.target.value });
          }}
        />
      </Box>
      <Box id={ids.amount} label={m.form_amount()} error={amountError(errors)} money>
        <span className={styles.moneyLine}>
          <input
            id={ids.amount}
            className={`${styles.input ?? ''} ${styles.money ?? ''}`}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            // Every amount typed without a total: they make it, shown as it will be saved.
            placeholder={isCustomized(state) && state.mode === 'amounts' ? centsToInput(typedSum(state)) : '0,00'}
            value={state.amount}
            {...labelled(ids.amount, amountError(errors))}
            onChange={(event) => {
              dispatch({ type: 'amount', value: event.target.value });
            }}
          />
          <span aria-hidden="true">€</span>
        </span>
      </Box>
      {children}
    </div>
  );
}

// Records keyed by every error code: a new code cannot go without its message.
const titleMessages: Record<NonNullable<FormErrors['title']>, () => string> = {
  required: m.form_error_title_required,
  too_long: m.form_error_title_too_long,
};

function titleError(errors: FormErrors): string | undefined {
  return errors.title === undefined ? undefined : titleMessages[errors.title]();
}
