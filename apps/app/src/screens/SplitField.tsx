import type { Member, MemberId } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { groupChoice, type ProbableMembers } from '../model/members.ts';
import type { FormAction, FormErrors, FormState } from '../model/operationForm.ts';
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
  readonly sections?: ProbableMembers;
  /** Called at each touch of the grid or of its quick choices, so that the form keeps the sections as they stand. */
  readonly onTouch?: () => void;
}

/** Who shares an expense: a grid of avatars to check, or two sections of them, one button for each checking or clearing its members. */
export function SplitField({ view, members, state, errors, shortName, dispatch, splitId, sections, onTouch }: SplitFieldProps): ReactNode {
  const error = splitError(errors, state);
  const errorId = `${splitId}-error`;
  const touch = () => {
    onTouch?.();
  };
  const titleIds = { probable: `${splitId}-probable`, others: `${splitId}-others` };
  const choice = (shown: readonly Member[], labelledBy?: string) => (
    <GroupChoice
      view={view}
      members={shown}
      checked={state.checked}
      onChoose={(action) => {
        touch();
        dispatch(action);
      }}
      {...(labelledBy === undefined ? {} : { labelledBy })}
    />
  );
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
        {sections === undefined ? choice(members) : null}
      </div>
      {sections === undefined ? (
        grid(members)
      ) : (
        <>
          <div className={styles.sectionHead}>
            <p id={titleIds.probable} className={grids.sectionTitle}>
              {m.form_probable_members()}
            </p>
            {choice(sections.probable, titleIds.probable)}
          </div>
          {grid(sections.probable, titleIds.probable)}
          <div className={styles.sectionHead}>
            <p id={titleIds.others} className={grids.sectionTitle}>
              {m.form_other_members()}
            </p>
            {choice(sections.others, titleIds.others)}
          </div>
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

/** The one button of a group of members, « Tous » or « Effacer » (`groupChoice`); `labelledBy`, the title of the group, which describes it. */
export function GroupChoice({
  view,
  members,
  checked,
  onChoose,
  labelledBy,
}: {
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly checked: readonly MemberId[];
  readonly onChoose: (choice: ReturnType<typeof groupChoice>) => void;
  readonly labelledBy?: string;
}): ReactNode {
  const choice = groupChoice(
    members.map((member) => member.id),
    checked,
    view.me,
  );
  return (
    <button
      className={styles.quick}
      type="button"
      {...(labelledBy === undefined ? {} : { 'aria-describedby': labelledBy })}
      onClick={() => {
        onChoose(choice);
      }}
    >
      {choice.type === 'checkAll' ? m.form_check_all() : m.form_uncheck_all()}
    </button>
  );
}
