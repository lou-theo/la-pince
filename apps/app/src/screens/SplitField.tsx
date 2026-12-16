import type { Member, MemberId } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { centsToInput, formatCents } from '../model/money.ts';
import { eachShare, type FormAction, type FormErrors, type FormState } from '../model/operationForm.ts';
import { splitError } from './FormFrame.tsx';
import layout from './Layout.module.css';
import { MemberGrid } from './MemberGrid.tsx';
import styles from './OperationForm.module.css';
import type { GroupView } from './view.ts';

interface SplitFieldProps {
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly shortName: (id: MemberId) => string;
  readonly dispatch: (action: FormAction) => void;
  readonly splitId: string;
}

/** Who shares an expense: a grid of avatars to check, each equal share beside. */
export function SplitField({ view, members, state, errors, shortName, dispatch, splitId }: SplitFieldProps): ReactNode {
  const error = splitError(errors, state);
  const errorId = `${splitId}-error`;
  return (
    <fieldset className={styles.split} {...(error === undefined ? {} : { 'aria-describedby': errorId, tabIndex: -1 })}>
      <legend className={layout.visuallyHidden}>{m.form_for_whom()}</legend>
      <div className={styles.splitHead}>
        <span className={styles.forWhom}>{m.form_for_whom_count({ checked: String(state.checked.length), members: String(members.length) })}</span>
        <button
          className={styles.quick}
          type="button"
          onClick={() => {
            dispatch({ type: 'checkAll', members: members.map((member) => member.id) });
          }}
        >
          {m.form_check_all()}
        </button>
        <button
          className={styles.quick}
          type="button"
          onClick={() => {
            dispatch({ type: 'uncheckAll' });
          }}
        >
          {m.form_uncheck_all()}
        </button>
        <Status state={state} />
      </div>
      <MemberGrid
        view={view}
        members={members}
        checked={state.checked}
        shortName={shortName}
        onToggle={(member) => {
          dispatch({ type: 'toggle', member });
        }}
      />
      {error === undefined ? null : (
        <p id={errorId} className={layout.error}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Next to “For whom”: each equal share; a customized split says its shares in its card. */
function Status({ state }: { readonly state: FormState }) {
  const each = eachShare(state);
  const text =
    each === undefined
      ? ''
      : each.low === each.high
        ? m.form_each({ amount: formatCents(each.low) })
        : m.form_each_range({ low: centsToInput(each.low), high: formatCents(each.high) });
  return (
    <span className={styles.status} aria-live="polite">
      {text}
    </span>
  );
}
