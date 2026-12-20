import type { Member, MemberId } from '@la-pince/core';
import { type ReactNode, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { keptSections, type ProbableMembers } from '../model/members.ts';
import { centsToInput, formatCents } from '../model/money.ts';
import { eachShare, type FormAction, type FormErrors, type FormState } from '../model/operationForm.ts';
import { splitError } from './FormFrame.tsx';
import layout from './Layout.module.css';
import grids from './MemberGrid.module.css';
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
  /** The members cut in two sections, the probable ones first (`probableMembers`); none keeps a single grid. */
  readonly probable?: ProbableMembers;
}

/**
 * Who shares an expense: a grid of avatars to check, each equal share beside. Cut in two sections, they are kept as they stand at the first touch
 * of « Pour qui », so that a date or a tag changed afterwards moves nobody under the finger.
 */
export function SplitField({ view, members, state, errors, shortName, dispatch, splitId, probable }: SplitFieldProps): ReactNode {
  const error = splitError(errors, state);
  const errorId = `${splitId}-error`;
  const [kept, setKept] = useState<readonly MemberId[]>();
  const sections = probable === undefined ? undefined : kept === undefined ? probable : keptSections(members, kept);
  const touch = () => {
    if (kept === undefined && probable !== undefined) {
      setKept(probable.probable.map((member) => member.id));
    }
  };
  const titleIds = { probable: `${splitId}-probable`, others: `${splitId}-others` };
  const grid = (shown: readonly Member[], labelledBy?: string) => (
    <MemberGrid
      view={view}
      members={shown}
      checked={state.checked}
      shortName={shortName}
      onToggle={(member) => {
        touch();
        dispatch({ type: 'toggle', member });
      }}
      {...(labelledBy === undefined ? {} : { labelledBy })}
    />
  );
  return (
    <fieldset className={styles.split} {...(error === undefined ? {} : { 'aria-describedby': errorId, tabIndex: -1 })}>
      <legend className={layout.visuallyHidden}>{m.form_for_whom()}</legend>
      <div className={styles.splitHead}>
        <span className={styles.forWhom}>{m.form_for_whom_count({ checked: String(state.checked.length), members: String(members.length) })}</span>
        <button
          className={styles.quick}
          type="button"
          onClick={() => {
            touch();
            dispatch({ type: 'checkAll', members: members.map((member) => member.id) });
          }}
        >
          {m.form_check_all()}
        </button>
        <button
          className={styles.quick}
          type="button"
          onClick={() => {
            touch();
            dispatch({ type: 'uncheckAll' });
          }}
        >
          {m.form_uncheck_all()}
        </button>
        <Status state={state} />
      </div>
      {sections === undefined ? (
        grid(members)
      ) : (
        <>
          <p id={titleIds.probable} className={grids.sectionTitle}>
            {m.form_probable_members()}
          </p>
          {grid(sections.probable, titleIds.probable)}
          <p id={titleIds.others} className={grids.sectionTitle}>
            {m.form_other_members()}
          </p>
          {grid(sections.others, titleIds.others)}
        </>
      )}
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
