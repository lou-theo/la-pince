import { type CaptureVersion, type Emoji, revisionIdSchema, type RevisionTags } from '@la-pince/core';
import { type ReactNode, type RefObject, type SubmitEvent, useId, useReducer, useRef, useState } from 'react';
import { useLocation } from 'wouter';

import { queueErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { shortDay } from '../model/dates.ts';
import { type OperationFormAction, operationFormReducer } from '../model/incomeForm.ts';
import { withoutCapture } from '../model/keptCaptures.ts';
import { type FormAction, type FormErrors, type FormState, hasChanged, readForm } from '../model/operationForm.ts';
import type { RestQuestion } from '../model/restQuestion.ts';
import type { CaptureToKeep } from '../sync/captures.ts';
import type { QueueError } from '../sync/groupStore.ts';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { DiscardSheet } from './DiscardSheet.tsx';
import layout from './Layout.module.css';
import { ScreenBar } from './Layout.tsx';
import styles from './OperationForm.module.css';
import { type OperationType, TypeTabs } from './TypeTabs.tsx';
import { useMounted } from './useMounted.ts';
import type { GroupView } from './view.ts';

// Reads made only for their errors: this identifier is never sent.
const draft = revisionIdSchema.parse('draft');

/** What the form of an operation shares with every form: its state, its errors once a save was tried, saving and leaving. */
export interface OperationFormFrame {
  readonly state: FormState;
  /** What saving from the step shown writes (`OperationFormOptions.saves`). */
  readonly saved: FormState;
  /** The form the `errors` are those of: `saved`, or the whole one once another step sent back here. */
  readonly judged: FormState;
  readonly dispatch: (action: OperationFormAction) => void;
  /** Whether the form reads as an operation, which greys the button while it does not. */
  readonly valid: boolean;
  readonly errors: FormErrors;
  readonly formId: string;
  readonly save: (event: SubmitEvent<HTMLFormElement>) => void;
  /** Whether the operation is being saved: the form is inert then, a change would miss the version already read. */
  readonly sending: boolean;
  readonly queueError: QueueError | undefined;
  readonly close: () => void;
  /** Whether the person is asked to discard what they typed, and the answers. */
  readonly closing: boolean;
  /** Whether captures of a receipt would be lost with it, which the question says. */
  readonly withCaptures: boolean;
  readonly discard: () => void;
  readonly keep: () => void;
  /** What is asked before saving, once the form was touched to save and reads (`OperationFormOptions.asks`). */
  readonly asked: RestQuestion | undefined;
  readonly answer: (answer: 'shared' | 'waiting') => void;
  /** Closes the question, the form as it was. */
  readonly unask: () => void;
}

/** What a form in several steps does around a save: show the step of the first error before it takes the focus, leave its steps before the detail opens. */
export interface FormSteps {
  readonly show: (errors: FormErrors) => Promise<void>;
  readonly leave: () => Promise<void>;
}

interface OperationFormOptions {
  /** The form a change is judged against, when `initial` already holds something typed on another screen; `initial` otherwise. */
  readonly opened?: FormState;
  /** The form as it shows and saves, when a part of it is worked out from the group (`resolveIncome`); the state held otherwise. */
  readonly resolve?: (state: FormState) => FormState;
  /** What the step shown saves, when it is not the whole form (`addedEqually`): the form keeps the rest, for a save that fails or a step gone back to. */
  readonly saves?: ((state: FormState) => FormState) | undefined;
  /** The steps of a form in several. */
  readonly steps?: FormSteps;
  /** What to ask before the form is saved, `step` being the one it is asked on: another one shown takes the question away. */
  readonly asks?: { readonly question: (state: FormState) => RestQuestion | undefined; readonly step: string };
  /** What follows a save, in place of opening the detail of the operation. */
  readonly onSaved?: () => void;
  /** The emoji written with the operation, the one chosen or else the one suggested, as the form shows it selected. */
  readonly savedEmoji?: (state: FormState) => Emoji | undefined;
  /** The tags written with the expense, those chosen and those preselected, as the form shows them. */
  readonly savedTags?: (state: FormState) => RevisionTags;
  /** Captures of a receipt held in the page's memory: lost on leaving, they count as a change. */
  readonly captures?: boolean;
  /**
   * The captures of a receipt to keep with the operation, made at its saving, and the number of those that could not be: they are sent with it
   * (`GroupStore.enqueue`); `leaving`, captures a saved expense kept that bring nothing the others do not, which the version no longer cites.
   */
  readonly keptCaptures?:
    (() => Promise<{ readonly captures: readonly CaptureToKeep[]; readonly lost: number; readonly leaving?: readonly CaptureVersion[] }>) | undefined;
  /** A reading of captures under way, or stopped before every capture is read: nothing saves until it is over. */
  readonly waiting?: boolean;
}

/**
 * The state of an operation's form, saved as a new revision by who I am, then the operation's detail; `back` is where closing it leads, `formRef`
 * the form whose first field in error takes the focus.
 */
export function useOperationForm(
  view: GroupView,
  initial: FormState,
  back: string,
  formRef: RefObject<HTMLFormElement | null>,
  {
    opened: openedAs,
    resolve,
    saves,
    steps,
    asks,
    onSaved,
    savedEmoji,
    savedTags,
    captures = false,
    keptCaptures,
    waiting = false,
  }: OperationFormOptions = {},
): OperationFormFrame {
  // The reducer of an import, of an expense saved with its captures and of an income does what `formReducer` does on any other form.
  const [held, dispatch] = useReducer(operationFormReducer, initial);
  const state = resolve === undefined ? held : resolve(held);
  // As opened: a parent may pass a new `initial` when the group is read again, which is not a change made here.
  const [opened] = useState(openedAs ?? initial);
  // The last save tried, and the form it wrote when that was the whole one: the errors shown are those of that form, on whatever step they send back
  // to, until it is corrected there.
  const [tried, setTried] = useState<{ readonly whole?: FormState }>();
  const [sending, setSending] = useState(false);
  // A state is read at the next render: a second save in the same frame would get through it.
  const working = useRef(false);
  const [closing, setClosing] = useState(false);
  const [queueError, setQueueError] = useState<QueueError>();
  const [, navigate] = useLocation();
  const mounted = useMounted();
  const formId = useId();

  const asSaved = (current: FormState): FormState => {
    const emoji = savedEmoji?.(current);
    const tags = savedTags?.(current);
    return { ...current, ...(emoji === undefined ? {} : { emoji }), ...(tags === undefined ? {} : { tags }) };
  };
  const [askedOn, setAskedOn] = useState<string>();
  if (askedOn !== undefined && askedOn !== asks?.step) {
    setAskedOn(undefined);
  }
  const saved = saves?.(state) ?? state;
  // Judged as its answers save it: what is left to nobody is asked, the other errors are told first.
  const question = asks?.question(saved);
  const readAs = (form: FormState, asked = asks?.question(form)) =>
    readForm(asSaved(asked?.waiting ?? asked?.shared ?? form), { revisionId: draft, author: view.me });
  const read = readAs(saved, question);
  // A new version waits for what was typed to be saved or given up; a form opened and left as it was reloads as it was.
  const changed = captures || hasChanged(opened, state);
  useHoldUpdate(sending || changed);

  const save = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (waiting) {
      return;
    }
    setTried(saves === undefined ? { whole: held } : {});
    if (!read.ok) {
      await steps?.show(read.errors);
      // The messages appear under their fields, maybe out of sight on a phone: the first field in error takes the focus.
      requestAnimationFrame(() => {
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], fieldset[aria-describedby]')?.focus();
      });
      return;
    }
    if (question !== undefined) {
      setAskedOn(asks?.step);
      return;
    }
    await send(saved);
  };

  const send = async (form: FormState) => {
    // Each send is a new revision, its identifier drawn here.
    const operation = readForm(asSaved(form), { revisionId: revisionIdSchema.parse(crypto.randomUUID()), author: view.me });
    if (working.current || !operation.ok) {
      return;
    }
    working.current = true;
    setAskedOn(undefined);
    setSending(true);
    setQueueError(undefined);
    // Made before the expense is queued, which cites them: a form left meanwhile still saves what it was asked to.
    const kept = await keptCaptures?.();
    // Queued on the phone and shown at once; the outbox sends it whenever the server answers.
    const cited = (kept?.leaving ?? []).reduce(withoutCapture, operation.value);
    const result = await view.enqueue(cited, kept?.captures, kept?.lost);
    if (!mounted.current) {
      return;
    }
    if (result.ok) {
      // Still sending while the history goes back from the split's step, so that the button cannot queue the expense twice; the detail then takes
      // the place of the form in the history, so that going back from it does not open the form again.
      await steps?.leave();
      if (onSaved === undefined) {
        navigate(`/operations/${state.id}`, { replace: true });
      } else {
        onSaved();
      }
    } else {
      working.current = false;
      setSending(false);
      setQueueError(result.error);
    }
  };

  // Errors wait for a first attempt to save, so that an empty form does not open in red.
  const judged = tried?.whole === held ? state : saved;
  const told = tried === undefined ? undefined : judged === saved ? read : readAs(judged);

  return {
    state,
    saved,
    judged,
    dispatch,
    valid: read.ok && !waiting,
    errors: told === undefined || told.ok ? {} : told.errors,
    formId,
    save: (event) => void save(event),
    sending,
    queueError,
    close: () => {
      // What was typed is lost on leaving: asked first, as a deletion is. The browser's back is not held back.
      if (changed) {
        setClosing(true);
      } else {
        navigate(back);
      }
    },
    closing,
    withCaptures: captures,
    discard: () => {
      navigate(back);
    },
    keep: () => {
      setClosing(false);
    },
    asked: askedOn === undefined || sending ? undefined : question,
    answer: (answer) => {
      const form = question?.[answer];
      if (form !== undefined) {
        void send(form);
      }
    },
    unask: () => {
      setAskedOn(undefined);
    },
  };
}

/**
 * The band of a form: the cross that closes it, or an arrow back to its previous step; its title, or on a new operation the tabs of its type, the
 * title then kept for screen readers; and the button that saves it, if any, out of the form and tied to it by `form`.
 */
export function FormBar({
  frame,
  heading,
  type,
  action,
  back,
}: {
  readonly frame: OperationFormFrame;
  readonly heading: string;
  readonly type?: { readonly current: OperationType; readonly onChoose: (type: OperationType) => void };
  readonly action?: string;
  readonly back?: { readonly label: string; readonly onClick: () => void };
}): ReactNode {
  return (
    <>
      <ScreenBar>
        {back === undefined ? (
          <button className={layout.barButton} type="button" aria-label={m.form_close()} disabled={frame.sending} onClick={frame.close}>
            <CloseIcon />
          </button>
        ) : (
          <button className={layout.barButton} type="button" aria-label={back.label} disabled={frame.sending} onClick={back.onClick}>
            <BackIcon />
          </button>
        )}
        {type === undefined ? (
          <h1 className={`${layout.name ?? ''} ${styles.heading ?? ''}`} title={heading}>
            {heading}
          </h1>
        ) : (
          <>
            <h1 className={layout.visuallyHidden}>{heading}</h1>
            <TypeTabs current={type.current} disabled={frame.sending} onChoose={type.onChoose} />
          </>
        )}
        {action === undefined ? null : (
          <button className={styles.save} type="submit" form={frame.formId} aria-disabled={!frame.valid} disabled={frame.sending}>
            {frame.sending ? m.form_saving() : action}
          </button>
        )}
      </ScreenBar>
      {frame.closing && !frame.sending ? (
        <DiscardSheet {...(frame.withCaptures ? { text: m.form_discard_captures() } : {})} onDiscard={frame.discard} onKeep={frame.keep} />
      ) : null}
    </>
  );
}

/** Why the outbox did not take the operation, under the form. */
export function QueueErrorLine({ error }: { readonly error: QueueError | undefined }): ReactNode {
  return error === undefined ? null : (
    <p className={layout.error} role="alert">
      {queueErrorMessage(error)}
    </p>
  );
}

/** A field in its box, the label small above it, its error under the box. */
export function Box({
  id,
  label,
  error,
  money = false,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly error: string | undefined;
  readonly money?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className={styles.field}>
      <div className={`${styles.box ?? ''} ${money ? (styles.moneyBox ?? '') : ''}`} data-invalid={error !== undefined}>
        <span id={`${id}-label`} className={styles.label}>
          {label}
        </span>
        {children}
      </div>
      <FieldError id={id} error={error} />
    </div>
  );
}

export function FieldError({ id, error }: { readonly id: string; readonly error: string | undefined }): ReactNode {
  return error === undefined ? null : (
    <p id={`${id}-error`} className={`${layout.error ?? ''} ${styles.fieldError ?? ''}`}>
      {error}
    </p>
  );
}

function BackIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

export function CloseIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/** Names a control by its box's label, and ties it to its message under the box. */
export function labelled(id: string, error: string | undefined): { 'aria-labelledby': string; 'aria-invalid'?: true; 'aria-describedby'?: string } {
  return { 'aria-labelledby': `${id}-label`, ...invalid(id, error) };
}

/** Marks a field invalid and ties it to its message, rendered under the id `<id>-error`. */
export function invalid(id: string, error: string | undefined): { 'aria-invalid'?: true; 'aria-describedby'?: string } {
  return error === undefined ? {} : { 'aria-invalid': true, 'aria-describedby': `${id}-error` };
}

/** The day of an operation in its box, its native field laid over it. */
export function DayCase({
  id,
  state,
  errors,
  today,
  dispatch,
}: {
  readonly id: string;
  readonly state: FormState;
  readonly errors: FormErrors;
  /** The day against which the box says « aujourd’hui » or « hier ». */
  readonly today: string;
  readonly dispatch: (action: FormAction) => void;
}): ReactNode {
  const error = errors.date === undefined ? undefined : m.form_error_date_invalid();
  return (
    <Case id={id} label={m.form_date()} value={state.date === '' ? m.form_choose() : shortDay(state.date, today)} error={error}>
      <DateInput id={id} value={state.date} error={error} dispatch={dispatch} />
    </Case>
  );
}

function DateInput({
  id,
  value,
  error,
  dispatch,
}: {
  readonly id: string;
  readonly value: string;
  readonly error: string | undefined;
  readonly dispatch: (action: FormAction) => void;
}): ReactNode {
  return (
    <input
      id={id}
      className={styles.overlay}
      type="date"
      value={value}
      {...labelled(id, error)}
      onClick={(event) => {
        // On a computer, a click on the hidden field selects a part of the date instead of opening the calendar.
        try {
          event.currentTarget.showPicker();
        } catch {
          // Thrown without a user gesture or by a browser that lacks it: the field keeps its native behaviour.
        }
      }}
      onChange={(event) => {
        dispatch({ type: 'date', value: event.target.value });
      }}
    />
  );
}

/**
 * A box of fixed width showing a choice, its control laid over it, invisible: the phone's own picker, or a button that opens a sheet. A long name is cut
 * in the box, whole in the control.
 */
export function Case({
  id,
  label,
  value,
  error,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly error?: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className={styles.field}>
      <div className={`${styles.box ?? ''} ${styles.case ?? ''}`} data-invalid={error !== undefined}>
        <span id={`${id}-label`} className={styles.label}>
          {label}
        </span>
        <span id={`${id}-value`} className={styles.caseValue} aria-hidden="true">
          {value}
        </span>
        {children}
      </div>
      <FieldError id={id} error={error} />
    </div>
  );
}

// Records keyed by every error code: a new code cannot go without its message.
export function amountError(errors: FormErrors): string | undefined {
  const messages: Record<NonNullable<FormErrors['amount']>, () => string> = {
    required: m.form_error_amount_required,
    invalid: m.form_error_amount_invalid,
    zero: m.form_error_amount_zero,
  };
  return errors.amount === undefined ? undefined : messages[errors.amount]();
}

/** The message of an error of the whole split under « Pour qui »; those of the split's step are said there, above its lines. */
export function splitError(errors: FormErrors, state: FormState): string | undefined {
  const messages: Record<NonNullable<FormErrors['split']>, () => string | undefined> = {
    none_checked: state.kind === 'reimbursement' ? m.form_error_no_receiver : m.form_error_none_checked,
    same_member: m.form_error_same_member,
    too_large: m.form_error_too_large,
    several_receivers: m.form_reimbursement_several,
    over: () => undefined,
    unassigned: () => undefined,
    discounts_reach_total: () => undefined,
    too_many_items: () => undefined,
  };
  return errors.split === undefined ? undefined : messages[errors.split]();
}
