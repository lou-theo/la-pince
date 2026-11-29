import type { Member, MemberId } from '@la-pince/core';
import { type ReactNode, useId } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { shortDay } from '../model/dates.ts';
import { centsToInput, formatCents } from '../model/money.ts';
import {
  type FormAction,
  type FormErrors,
  type FormState,
  type LineError,
  previewEffect,
  provisionalEffect,
  shareOf,
  typedOf,
  typedSum,
  typedTotal,
  weightOf,
} from '../model/operationForm.ts';
import { type SplitHeading, splitHeading, splitSummary } from '../model/split.ts';
import { Avatar } from './Avatar.tsx';
import { CloseIcon, invalid } from './FormFrame.tsx';
import layout from './Layout.module.css';
import styles from './SplitStep.module.css';
import type { GroupView } from './view.ts';

interface SplitStepProps {
  readonly view: GroupView;
  /** Members of the group in the order of « Pour qui »; the step shows those checked. */
  readonly members: readonly Member[];
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly dispatch: (action: FormAction) => void;
  readonly shortName: (id: MemberId) => string;
  /** The day against which the reminder says « aujourd’hui ». */
  readonly today: string;
  /** Back to the expense's step, as the arrow of the band. */
  readonly onBack: () => void;
}

// Avatars shown in the reminder before « +n ».
const REMINDER_AVATARS = 4;

/**
 * The split's step: a reminder of the expense that leads back to it, then a tab of amounts (typed amounts fixed, the others' share computed as a
 * placeholder) and a tab of shares (a number of shares for each member, their amount beside), only the active one being saved.
 */
export function SplitStep({ view, members, state, errors, dispatch, shortName, today, onBack }: SplitStepProps): ReactNode {
  const ids = { tabs: useId(), panel: useId(), heading: useId() };
  const chosen = members.filter((member) => state.checked.includes(member.id));
  const weights = state.mode === 'weights';
  const effect = provisionalEffect(state);
  const heading = splitHeading(state);
  const lineErrors = errors.lines ?? {};
  // A whole-split error, or a share at 0 without a field to mark, is told above the lines, which the focus reaches.
  const describe = errors.split === 'over' || errors.split === 'unassigned' || (weights && Object.keys(lineErrors).length > 0);
  // Without a total typed, the amounts typed make it; a total in error is told on the expense's step, and not replaced here by their sum.
  const total = state.amount.trim() === '' ? typedSum(state) : typedTotal(state);
  const payer = state.payer === undefined ? undefined : state.payer === view.me ? m.you() : view.nameOf(state.payer);

  return (
    <div className={styles.step}>
      <button className={styles.reminder} type="button" onClick={onBack}>
        <span className={styles.reminderText}>
          <span className={styles.reminderTitle}>
            {state.title.trim() === '' ? m.form_untitled() : state.title.trim()}
            {total === undefined ? null : ` · ${formatCents(total)}`}
          </span>
          {payer === undefined ? null : (
            <span className={styles.reminderMeta}>{m.form_reminder_paid({ name: payer, day: shortDay(state.date, today) })}</span>
          )}
        </span>
        <span className={styles.stack} aria-hidden="true">
          {chosen.slice(0, REMINDER_AVATARS).map((member) => (
            <Avatar key={member.id} member={member} view={view} />
          ))}
          {chosen.length > REMINDER_AVATARS ? <span className={styles.more}>+{chosen.length - REMINDER_AVATARS}</span> : null}
        </span>
      </button>
      <div className={styles.tabs} role="tablist" id={ids.tabs}>
        {(['amounts', 'weights'] as const).map((mode) => (
          <button
            key={mode}
            className={styles.tab}
            type="button"
            role="tab"
            aria-selected={state.mode === mode}
            aria-controls={ids.panel}
            onClick={() => {
              dispatch({ type: 'tab', mode });
            }}
          >
            {mode === 'amounts' ? m.form_tab_amounts() : m.form_tab_weights()}
          </button>
        ))}
      </div>
      <fieldset id={ids.panel} className={styles.panel} role="tabpanel" {...(describe ? { 'aria-describedby': ids.heading, tabIndex: -1 } : {})}>
        <legend className={layout.visuallyHidden}>{m.form_split_title()}</legend>
        <Heading id={ids.heading} heading={heading} />
        {weights && Object.keys(lineErrors).length > 0 ? (
          <p className={`${layout.error ?? ''} ${styles.panelError ?? ''}`}>{m.form_error_line_zero()}</p>
        ) : null}
        <ul className={styles.lines}>
          {chosen.map((member) => {
            const share = shareOf(effect, member.id);
            const name = view.nameOf(member.id);
            const lineError = lineMessage(lineErrors[member.id]);
            return weights ? (
              <li key={member.id} className={styles.line}>
                <Avatar member={member} view={view} />
                <span className={styles.name}>{shortName(member.id)}</span>
                <button
                  className={styles.stepper}
                  type="button"
                  aria-label={m.form_weight_less({ name })}
                  disabled={weightOf(state, member.id) <= 1}
                  onClick={() => {
                    dispatch({ type: 'weight', member: member.id, step: -1 });
                  }}
                >
                  −
                </button>
                <output className={styles.weight} aria-label={m.form_weight_of({ name })} data-invalid={lineError !== undefined}>
                  {weightOf(state, member.id)}
                </output>
                <button
                  className={styles.stepper}
                  type="button"
                  aria-label={m.form_weight_more({ name })}
                  onClick={() => {
                    dispatch({ type: 'weight', member: member.id, step: 1 });
                  }}
                >
                  +
                </button>
                <span className={styles.share} aria-label={m.form_share_of({ name })}>
                  {share === undefined ? '' : centsToInput(share)}
                </span>
              </li>
            ) : (
              <AmountLine
                key={member.id}
                view={view}
                member={member}
                state={state}
                shortName={shortName}
                share={share}
                over={heading?.kind === 'over'}
                error={lineError}
                dispatch={dispatch}
              />
            );
          })}
        </ul>
      </fieldset>
    </div>
  );
}

function AmountLine({
  view,
  member,
  state,
  shortName,
  share,
  over,
  error,
  dispatch,
}: {
  readonly view: GroupView;
  readonly member: Member;
  readonly state: FormState;
  readonly shortName: (id: MemberId) => string;
  /** The member's share in the split as it stands, shown as a placeholder until an amount is typed. */
  readonly share: number | undefined;
  /** Whether the typed amounts go over the total, which marks them. */
  readonly over: boolean;
  readonly error: string | undefined;
  readonly dispatch: (action: FormAction) => void;
}) {
  const inputId = useId();
  const name = view.nameOf(member.id);
  const typed = typedOf(state, member.id) !== '';
  return (
    <li className={styles.line}>
      <Avatar member={member} view={view} />
      <span className={styles.name}>{shortName(member.id)}</span>
      {typed ? (
        <button
          className={layout.iconButton}
          type="button"
          aria-label={m.form_release({ name })}
          onClick={() => {
            dispatch({ type: 'release', member: member.id });
          }}
        >
          <CloseIcon />
        </button>
      ) : null}
      <input
        id={inputId}
        className={styles.amount}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        // The share computed for a line left empty, grey: what is saved unless an amount is typed; 0 when the typed amounts leave nothing.
        placeholder={share === undefined ? (typedTotal(state) === undefined ? '' : centsToInput(0)) : centsToInput(share)}
        aria-label={m.form_amount_of({ name })}
        value={state.amounts[member.id] ?? ''}
        data-fixed={typed}
        data-over={typed && over}
        {...invalid(inputId, error)}
        onChange={(event) => {
          dispatch({ type: 'memberAmount', member: member.id, value: event.target.value });
        }}
      />
      {error === undefined ? null : (
        <p id={`${inputId}-error`} className={`${layout.error ?? ''} ${styles.lineError ?? ''}`}>
          {error}
        </p>
      )}
    </li>
  );
}

/** Above the lines: what the split says, in bold its main part. */
function Heading({ id, heading }: { readonly id: string; readonly heading: SplitHeading | undefined }) {
  let strong = '';
  let rest = '';
  let tone: string | undefined;
  switch (heading?.kind) {
    case 'typeEach':
      strong = m.form_type_each();
      break;
    case 'equalForNow':
      strong = m.form_equal_for_now();
      rest = m.form_type_to_fix();
      break;
    case 'left':
      strong = m.form_rest({ amount: formatCents(heading.amount), count: String(heading.count) });
      break;
    case 'over':
      strong = m.form_over_total({ amount: formatCents(heading.amount) });
      tone = styles.over;
      break;
    case 'matches':
      strong = m.form_amounts_make_total();
      break;
    case 'weights':
      strong = m.form_weights_count({ count: String(heading.weights) });
      rest = heading.perShare === undefined ? '' : m.form_per_share({ amount: formatCents(heading.perShare) });
      break;
    case 'unassigned': {
      const amount = formatCents(heading.amount);
      const [before = '', after = ''] = m.form_unassigned({ amount }).split(amount);
      return (
        <p id={id} className={styles.unassigned} aria-live="polite">
          {before}
          <strong>{amount}</strong>
          {after}
        </p>
      );
    }
    case undefined:
      break;
  }
  return (
    <p id={id} className={`${styles.heading ?? ''} ${heading?.kind === 'weights' ? (styles.spread ?? '') : ''} ${tone ?? ''}`} aria-live="polite">
      <strong>{strong}</strong> {rest === '' ? null : <span className={styles.headingRest}>{rest}</span>}
    </p>
  );
}

function lineMessage(error: LineError | undefined): string | undefined {
  const messages: Record<LineError, () => string> = {
    missing: m.form_error_member_missing,
    invalid: m.form_error_member_amount,
    zero: m.form_error_line_zero,
  };
  return error === undefined ? undefined : messages[error]();
}

interface SplitCardProps {
  readonly members: readonly Member[];
  readonly state: FormState;
  readonly dispatch: (action: FormAction) => void;
  readonly shortName: (id: MemberId) => string;
}

/** On the expense's step, a customized split: what it says and each share, with the way back to equal shares. */
export function SplitCard({ members, state, dispatch, shortName }: SplitCardProps): ReactNode {
  const titleId = useId();
  const summary = splitSummary(state);
  if (summary === undefined) {
    return null;
  }
  const shares = previewEffect(state)?.shares;
  const text =
    summary.kind === 'weights'
      ? m.form_summary_weights({ count: String(summary.weights) })
      : !summary.rest
        ? m.form_summary_amounts()
        : summary.typed === 1
          ? m.form_summary_one_amount()
          : m.form_summary_some_amounts({ count: String(summary.typed) });
  return (
    <section className={styles.card} aria-labelledby={titleId}>
      <div className={styles.cardHead}>
        <h2 id={titleId} className={styles.cardTitle}>
          {m.form_split_precised()}
        </h2>
        <button
          className={styles.equalize}
          type="button"
          onClick={() => {
            dispatch({ type: 'equalize' });
          }}
        >
          {m.form_equalize()}
        </button>
      </div>
      <p className={styles.cardText}>{text}</p>
      {shares === undefined ? null : (
        <ul className={styles.cardShares}>
          {members.flatMap((member) => {
            const share = shares.find((candidate) => candidate.member === member.id);
            return share === undefined
              ? []
              : [
                  <li key={member.id}>
                    <span>{shortName(member.id)}</span> <strong>{centsToInput(share.amount)}</strong>
                  </li>,
                ];
          })}
        </ul>
      )}
    </section>
  );
}
