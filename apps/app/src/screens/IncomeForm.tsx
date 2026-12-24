import type { MemberId } from '@la-pince/core';
import { type ReactNode, useId, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { reimbursementHref } from '../model/back.ts';
import { localDay } from '../model/dates.ts';
import {
  addedEqually,
  carriedFields,
  chosenExpense,
  incomeActions,
  losesByCarrying,
  type OperationFormAction,
  receivedAmount,
  resolveIncome,
  splitStepState,
} from '../model/incomeForm.ts';
import { selectionOrder } from '../model/members.ts';
import { centsToInput, formatCents } from '../model/money.ts';
import { eachShare, type FormState, hasChanged, typedTotal } from '../model/operationForm.ts';
import { refundableExpenses, refundOffers } from '../model/refund.ts';
import { splitGap } from '../model/split.ts';
import { ChangeTypeSheet, reimbursementQuestion, type TypeQuestion } from './ChangeTypeSheet.tsx';
import { DayCase, FormBar, QueueErrorLine, useOperationForm } from './FormFrame.tsx';
import { FormTop } from './FormTop.tsx';
import layout from './Layout.module.css';
import styles from './OperationForm.module.css';
import { PayerCase, PayerSheet } from './PayerSheet.tsx';
import { RefundLink } from './RefundLink.tsx';
import { SplitField } from './SplitField.tsx';
import { SplitStep } from './SplitStep.tsx';
import { StepActions } from './StepActions.tsx';
import { FROM_TAB } from './TypeTabs.tsx';
import { useSplitStep } from './useSplitStep.ts';
import type { GroupView } from './view.ts';

interface IncomeFormProps {
  readonly view: GroupView;
  readonly initial: FormState;
  /** The form before anything was typed, on a new income: `initial` may hold what was typed in the form of an expense. Absent, the income is saved. */
  readonly opened?: FormState;
  /** Where closing the form leads. */
  readonly back: string;
  /** On a new income, where the form of another type it changes to closes back to: the screen its first form opened from. */
  readonly origin?: string;
}

/**
 * Form of an income, new or to modify, in the two steps of an expense (`OperationForm`), without what it has not: emoji, tags, receipt. The expense it
 * gives money back on, chosen under its title, fills what is left untouched, and gives its split until that is touched too
 * (decision `docs/decisions/revenus.md`).
 */
export function IncomeForm({ view, initial, opened, back, origin = '/' }: IncomeFormProps): ReactNode {
  const formRef = useRef<HTMLFormElement>(null);
  const [, navigate] = useLocation();
  const split = useSplitStep();
  const [today] = useState(() => localDay(new Date()));
  const frame = useOperationForm(view, initial, back, formRef, {
    ...(opened === undefined ? {} : { opened }),
    saves: opened === undefined || split.shown ? undefined : addedEqually,
    steps: split.steps,
    resolve: (held) => resolveIncome(held, view.operations),
  });
  const { state, saved, judged, errors } = frame;
  const dispatch = (action: OperationFormAction) => {
    incomeActions(state, action).forEach(frame.dispatch);
  };
  const follows = state.income?.follows === true;
  // Of the expense still: its shares may have changed while the form is open, those of the income not.
  const same = follows && state.income.apart !== true;
  // Its step reached again by the browser's forward opens on its first tab, as for an expense; a split that follows its expense shows there as typed.
  if (split.shown && state.mode === 'equal' && !follows) {
    frame.dispatch({ type: 'tab', mode: 'amounts' });
  }

  const members = useMemo(() => selectionOrder(view.members, view.me, view.operations), [view.members, view.me, view.operations]);
  const shortName = (id: MemberId) => (id === view.me ? m.form_you() : (view.members.find((member) => member.id === id)?.name ?? id));
  const expenses = useMemo(() => refundableExpenses(view.operations, initial.id), [view.operations, initial.id]);
  const offersOf = useMemo(() => refundOffers(expenses), [expenses]);
  const ids = { title: useId(), amount: useId(), date: useId(), payer: useId(), split: useId() };
  const payerSheet = useRef<HTMLDialogElement>(null);
  const payerOpener = useRef<HTMLButtonElement>(null);
  const [multiple, setMultiple] = useState(false);
  const [asked, setAsked] = useState<'reimbursement' | 'expense'>();
  // The browser's forward to the split's step takes the sheet away without closing it: it would open again on the way back.
  if (split.open && asked !== undefined) {
    setAsked(undefined);
  }

  const amount = typedTotal({ ...state, amount: receivedAmount(state) });
  const toReimbursement = () => {
    navigate(reimbursementHref({ ...(amount === undefined ? {} : { amount }), back: origin }), { replace: true, state: FROM_TAB });
  };
  const toExpense = () => {
    navigate('/nouvelle-depense', { replace: true, state: { carried: carriedFields(state), retour: origin, ...FROM_TAB } });
  };
  const changeType = (type: 'reimbursement' | 'expense') => {
    if (frame.sending || opened === undefined) {
      return;
    }
    // A reimbursement takes the amount alone, an expense every field both have.
    const loses =
      type === 'expense' ? losesByCarrying(state, opened) : hasChanged(opened, amount === undefined ? state : { ...state, amount: opened.amount });
    if (loses) {
      setAsked(type);
    } else if (type === 'expense') {
      toExpense();
    } else {
      toReimbursement();
    }
  };

  const heading = opened === undefined ? m.form_edit_income() : m.form_new_income();
  if (split.shown) {
    return (
      <>
        <FormBar
          frame={frame}
          heading={m.form_split_title()}
          action={opened === undefined ? m.form_save() : m.form_add()}
          back={{ label: m.form_back_to_income(), onClick: split.back }}
        />
        <form id={frame.formId} ref={formRef} className={styles.form} onSubmit={frame.save} noValidate inert={frame.sending}>
          <SplitStep
            view={view}
            members={members}
            state={splitStepState(state)}
            errors={errors}
            dispatch={dispatch}
            shortName={shortName}
            today={today}
            onBack={split.back}
          />
          <QueueErrorLine error={frame.queueError} />
        </form>
      </>
    );
  }

  const linked = view.operations.find((operation) => operation.id === state.refundOf);
  const gap = opened === undefined ? splitGap(state) : undefined;
  return (
    <>
      <FormBar
        frame={frame}
        heading={heading}
        {...(opened === undefined
          ? {}
          : {
              type: {
                current: 'income',
                onChoose: (type) => {
                  changeType(type === 'reimbursement' ? 'reimbursement' : 'expense');
                },
              },
            })}
      />
      <form
        id={frame.formId}
        ref={formRef}
        className={`${styles.form ?? ''} ${styles.withActions ?? ''}`}
        data-gap={gap !== undefined}
        onSubmit={frame.save}
        noValidate
        inert={frame.sending}
      >
        <FormTop ids={ids} state={state} errors={errors} dispatch={dispatch} />
        <RefundLink
          view={view}
          state={state}
          expenses={expenses}
          offers={offersOf(state.title)}
          today={today}
          onLink={(expense) => {
            dispatch({ type: 'link', expense: chosenExpense(view.operations, expense, state.id, view.me) });
          }}
          onUnlink={() => {
            dispatch({ type: 'unlink' });
          }}
        />
        <div className={styles.cases}>
          <PayerCase
            id={ids.payer}
            view={view}
            state={judged}
            errors={errors}
            opener={payerOpener}
            onOpen={() => {
              setMultiple(state.coPayers.length > 0);
              payerSheet.current?.showModal();
            }}
          />
          <DayCase id={ids.date} state={state} errors={errors} today={today} dispatch={dispatch} />
        </div>
        <SplitField view={view} members={members} state={state} errors={errors} shortName={shortName} dispatch={dispatch} splitId={ids.split} />
        {linked === undefined || same || state.income?.expense === undefined ? null : (
          <button
            className={`${layout.link ?? ''} ${styles.follow ?? ''}`}
            type="button"
            onClick={() => {
              dispatch({ type: 'follow' });
            }}
          >
            {m.form_split_follow({ title: linked.title })}
          </button>
        )}
        <QueueErrorLine error={frame.queueError} />
        <StepActions
          state={state}
          submit={opened === undefined ? m.form_save() : addLabel(saved)}
          valid={frame.valid}
          sending={frame.sending}
          {...(gap === undefined ? {} : { gap })}
          onEqualize={() => {
            dispatch({ type: 'equalize' });
          }}
          // The split of the expense has no amount to show there until that of the income reads.
          splitClosed={follows && state.shares === undefined}
          onSplit={split.start}
        />
      </form>
      <PayerSheet
        dialog={payerSheet}
        opener={payerOpener}
        view={view}
        members={members}
        state={judged}
        errors={errors}
        shortName={shortName}
        dispatch={dispatch}
        multiple={multiple}
        onMultiple={() => {
          setMultiple(true);
        }}
      />
      {asked === undefined ? null : (
        <ChangeTypeSheet
          question={asked === 'expense' ? expenseQuestion() : reimbursementQuestion('income', amount !== undefined)}
          sending={frame.sending}
          onConfirm={asked === 'expense' ? toExpense : toReimbursement}
          onClosed={() => {
            setAsked(undefined);
          }}
        />
      )}
    </>
  );
}

/** « Ajouter le revenu · 20,00 € chacun », as an expense says it; the words only for the uneven shares of the expense it follows. */
function addLabel(saved: FormState): string {
  const each = saved.checked.length === 1 ? undefined : eachShare(saved);
  return each === undefined
    ? m.form_add_income()
    : each.low === each.high
      ? m.form_add_income_each({ amount: formatCents(each.low) })
      : m.form_add_income_each_range({ low: centsToInput(each.low), high: formatCents(each.high) });
}

const expenseQuestion = (): TypeQuestion => ({
  title: m.form_to_expense_title(),
  text: m.form_to_expense_text(),
  submit: m.form_to_expense_submit(),
  cancel: m.form_keep_income(),
});
