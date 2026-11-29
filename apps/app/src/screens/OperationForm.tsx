import type { Member, MemberId } from '@la-pince/core';
import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation, useSearch } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { localDay, shortDay } from '../model/dates.ts';
import { selectionOrder } from '../model/members.ts';
import { centsToInput, formatCents } from '../model/money.ts';
import { eachShare, type FormAction, type FormErrors, type FormState, isCustomized, onlySplitErrors, typedSum } from '../model/operationForm.ts';
import { amountError, Box, Case, DateInput, FormBar, type FormSteps, labelled, QueueErrorLine, splitError, useOperationForm } from './FormFrame.tsx';
import layout from './Layout.module.css';
import sheet from './Me.module.css';
import { MemberGrid } from './MemberGrid.tsx';
import styles from './OperationForm.module.css';
import { SplitCard, SplitStep } from './SplitStep.tsx';
import { useBackdropClose } from './useBackdropClose.ts';
import type { GroupView } from './view.ts';

interface OperationFormProps {
  readonly view: GroupView;
  readonly initial: FormState;
  /** Whether the expense is already saved: the title, the button and the way back change. */
  readonly editing: boolean;
}

// The split's step is an entry of the history on the form's own address: the browser's back, the gesture of a phone and the arrow lead back to
// the expense's step with what was typed, the form staying mounted.
const SPLIT_STEP = 'etape=repartition';

/** What the entry of the split's step keeps in the history: the form's address, which a reload on that step goes back to. */
interface SplitEntry {
  readonly splitFrom: string;
}

function isSplitEntryOf(value: unknown, path: string): boolean {
  return typeof value === 'object' && value !== null && (value as Partial<SplitEntry>).splitFrom === path;
}

/** Goes back one entry of the history, once the browser has. */
function historyBack(): Promise<void> {
  return new Promise((resolve) => {
    window.addEventListener(
      'popstate',
      () => {
        resolve();
      },
      { once: true },
    );
    window.history.back();
  });
}

/**
 * Form of an expense, new or to modify, on the whole screen, in two steps: the expense and who shares it, saved at once in equal shares; then, if
 * asked, the split in amounts or in shares. Saved, it opens the expense's detail.
 */
export function OperationForm({ view, initial, editing }: OperationFormProps): ReactNode {
  const formRef = useRef<HTMLFormElement>(null);
  const [path, navigate] = useLocation();
  const splitStep = new URLSearchParams(useSearch()).get('etape') === 'repartition';
  const openSplitStep = () => {
    navigate(`${path}?${SPLIT_STEP}`, { state: { splitFrom: path } satisfies SplitEntry });
  };
  const steps: FormSteps = {
    show: async (errors) => {
      if (splitStep && !onlySplitErrors(errors)) {
        await historyBack();
      } else if (!splitStep && onlySplitErrors(errors)) {
        openSplitStep();
      }
    },
    leave: () => (splitStep ? historyBack() : Promise.resolve()),
  };
  const frame = useOperationForm(view, initial, editing ? `/operations/${initial.id}` : '/', formRef, steps);
  const { state, dispatch, errors } = frame;
  // The day against which the date box says “aujourd’hui” or “hier”.
  const [today] = useState(() => localDay(new Date()));
  // Mounted on the split's step, by a reload or a copied link, the form has lost what was typed: it shows the expense's step, and leaves the split's
  // address for the form's entry before it when there is one, so that the history holds the form once.
  const [reloaded, setReloaded] = useState(splitStep);
  if (reloaded && !splitStep) {
    setReloaded(false);
  }
  useEffect(() => {
    if (reloaded) {
      if (isSplitEntryOf(window.history.state, path)) {
        window.history.back();
      } else {
        navigate(path, { replace: true });
      }
    }
  }, [reloaded, navigate, path]);
  // The split's step reached again by the browser's forward, after « Remettre à parts égales » or on a form mounted anew, opens on its first tab:
  // lines shown in amounts must be saved in amounts.
  if (splitStep && !reloaded && state.mode === 'equal') {
    dispatch({ type: 'tab', mode: 'amounts' });
  }

  const members = useMemo(() => selectionOrder(view.members, view.me, view.operations), [view.members, view.me, view.operations]);
  // Who I am is “Moi” in the narrow places of the form, a member's full name being in the labels.
  const shortName = (id: MemberId) => (id === view.me ? m.form_you() : (view.members.find((member) => member.id === id)?.name ?? id));
  const action = editing ? m.form_save() : m.form_add();

  if (splitStep && !reloaded) {
    return (
      <>
        <FormBar
          frame={frame}
          heading={m.form_split_title()}
          action={action}
          back={{ label: m.form_back_to_expense(), onClick: () => void historyBack() }}
        />
        <form id={frame.formId} ref={formRef} className={styles.form} onSubmit={frame.save} noValidate>
          <SplitStep
            view={view}
            members={members}
            state={state}
            errors={errors}
            dispatch={dispatch}
            shortName={shortName}
            today={today}
            onBack={() => void historyBack()}
          />
          <QueueErrorLine error={frame.queueError} />
        </form>
      </>
    );
  }

  const customized = isCustomized(state);
  return (
    <ExpenseStep
      view={view}
      frame={frame}
      formRef={formRef}
      members={members}
      shortName={shortName}
      today={today}
      heading={editing ? m.form_edit_expense() : m.form_new_expense()}
      submit={customized || editing ? action : m.form_add_equal()}
      onSplit={openSplitStep}
    />
  );
}

interface ExpenseStepProps {
  readonly view: GroupView;
  readonly frame: ReturnType<typeof useOperationForm>;
  readonly formRef: RefObject<HTMLFormElement | null>;
  readonly members: readonly Member[];
  readonly shortName: (id: MemberId) => string;
  readonly today: string;
  readonly heading: string;
  /** The label of the button that saves the expense. */
  readonly submit: string;
  /** Opens the split's step. */
  readonly onSplit: () => void;
}

/** The expense's step: what, how much, who paid, when and who shares it; a customized split shows in a card, and the buttons stay at the bottom. */
function ExpenseStep({ view, frame, formRef, members, shortName, today, heading, submit, onSplit }: ExpenseStepProps) {
  const { state, dispatch, errors } = frame;
  const ids = { title: useId(), amount: useId(), date: useId(), payer: useId(), split: useId() };
  const dateError = errors.date === undefined ? undefined : m.form_error_date_invalid();
  const customized = isCustomized(state);
  const payerSheet = useRef<HTMLDialogElement>(null);
  const payerOpener = useRef<HTMLButtonElement>(null);

  return (
    <>
      <FormBar frame={frame} heading={heading} />
      <form id={frame.formId} ref={formRef} className={`${styles.form ?? ''} ${styles.withActions ?? ''}`} onSubmit={frame.save} noValidate>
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
                placeholder={customized && state.mode === 'amounts' ? centsToInput(typedSum(state)) : '0,00'}
                value={state.amount}
                {...labelled(ids.amount, amountError(errors))}
                onChange={(event) => {
                  dispatch({ type: 'amount', value: event.target.value });
                }}
              />
              <span aria-hidden="true">€</span>
            </span>
          </Box>
        </div>
        <div className={styles.cases}>
          <Case id={ids.payer} label={m.form_payer()} value={state.payer === undefined ? m.form_choose() : shortName(state.payer)}>
            <button
              ref={payerOpener}
              className={styles.overlay}
              type="button"
              aria-haspopup="dialog"
              aria-labelledby={`${ids.payer}-label ${ids.payer}-value`}
              onClick={() => {
                payerSheet.current?.showModal();
              }}
            />
          </Case>
          <Case id={ids.date} label={m.form_date()} value={state.date === '' ? m.form_choose() : shortDay(state.date, today)} error={dateError}>
            <DateInput id={ids.date} value={state.date} error={dateError} dispatch={dispatch} />
          </Case>
        </div>
        <Split view={view} members={members} state={state} errors={errors} shortName={shortName} dispatch={dispatch} splitId={ids.split} />
        <SplitCard members={members} state={state} dispatch={dispatch} shortName={shortName} />
        <QueueErrorLine error={frame.queueError} />
        <div className={styles.actions}>
          <button className={styles.primary} type="submit" aria-disabled={!frame.valid} disabled={frame.sending}>
            {frame.sending ? m.form_saving() : submit}
          </button>
          {/* Grey under two members, without moving: a split of one member has nothing to precise. */}
          <button className={styles.secondary} type="button" disabled={frame.sending || (!customized && state.checked.length < 2)} onClick={onSplit}>
            {customized ? m.form_modify_split() : m.form_precise()}
          </button>
        </div>
      </form>
      {/* Outside the form: its buttons are not the form's own, and those who look for the avatars of « Pour qui » in the form find them alone. */}
      <PayerSheet
        dialog={payerSheet}
        opener={payerOpener}
        view={view}
        members={members}
        payer={state.payer}
        shortName={shortName}
        onPick={(member) => {
          dispatch({ type: 'payer', member });
        }}
      />
    </>
  );
}

interface SplitProps {
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly shortName: (id: MemberId) => string;
  readonly dispatch: (action: FormAction) => void;
  readonly splitId: string;
}

/** Who shares an expense: a grid of avatars to check, each equal share beside. */
function Split({ view, members, state, errors, shortName, dispatch, splitId }: SplitProps) {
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

interface PayerSheetProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly opener: RefObject<HTMLButtonElement | null>;
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly payer: MemberId | undefined;
  readonly shortName: (id: MemberId) => string;
  readonly onPick: (member: MemberId) => void;
}

/** Who paid, a sheet from the bottom over the form, a native modal dialog: a touch on an avatar picks them and closes it; « OK », Escape or a touch on the backdrop leave the payer as it was. */
function PayerSheet({ dialog, opener, view, members, payer, shortName, onPick }: PayerSheetProps) {
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const close = () => {
    dialog.current?.close();
  };
  return (
    <dialog
      ref={dialog}
      className={sheet.sheet}
      aria-labelledby={titleId}
      onClose={() => {
        // Browsers give the focus back to the case by themselves; a test environment may not.
        opener.current?.focus();
      }}
      {...backdrop}
    >
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <div className={sheet.sheetHead}>
          <h2 id={titleId} className={sheet.sheetTitle}>
            {m.form_payer()}
          </h2>
          <button className={styles.sheetDone} type="button" onClick={close}>
            {m.form_payer_done()}
          </button>
        </div>
        <MemberGrid
          view={view}
          members={members}
          checked={payer === undefined ? [] : [payer]}
          shortName={shortName}
          onToggle={(member) => {
            onPick(member);
            close();
          }}
        />
      </div>
    </dialog>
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
