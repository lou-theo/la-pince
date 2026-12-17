import type { MemberId } from '@la-pince/core';
import { type ReactNode, useId, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { reimbursementHref } from '../model/back.ts';
import { localDay } from '../model/dates.ts';
import {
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
import { eachShare, type FormState, hasChanged, isCustomized, typedTotal } from '../model/operationForm.ts';
import { refundableExpenses, refundOffers } from '../model/refund.ts';
import { ChangeTypeSheet, reimbursementQuestion, type TypeQuestion } from './ChangeTypeSheet.tsx';
import { DayCase, FormBar, QueueErrorLine, useOperationForm } from './FormFrame.tsx';
import { FormTop } from './FormTop.tsx';
import layout from './Layout.module.css';
import styles from './OperationForm.module.css';
import { PayerCase, PayerSheet } from './PayerSheet.tsx';
import { RefundLink } from './RefundLink.tsx';
import { SplitField } from './SplitField.tsx';
import { SharesCard, SplitCard, SplitStep } from './SplitStep.tsx';
import { TypeSheet } from './TypeSheet.tsx';
import { useSplitStep } from './useSplitStep.ts';
import type { GroupView } from './view.ts';

interface IncomeFormProps {
  readonly view: GroupView;
  readonly initial: FormState;
  /** The form before anything was typed, on a new income: `initial` may hold what was typed in the form of an expense. Absent, the income is saved. */
  readonly opened?: FormState;
  /** Where closing the form leads. */
  readonly back: string;
}

/**
 * Form of an income, new or to modify, in the two steps of an expense (`OperationForm`), without what it has not: emoji, tags, receipt. The expense it
 * gives money back on, chosen under its title, fills what is left untouched, and gives its split until that is touched too
 * (decision `docs/decisions/revenus.md`).
 */
export function IncomeForm({ view, initial, opened, back }: IncomeFormProps): ReactNode {
  const formRef = useRef<HTMLFormElement>(null);
  const [, navigate] = useLocation();
  const split = useSplitStep();
  const [today] = useState(() => localDay(new Date()));
  const frame = useOperationForm(view, initial, back, formRef, {
    ...(opened === undefined ? {} : { opened }),
    steps: split.steps,
    resolve: (held) => resolveIncome(held, view.operations),
  });
  const { state, errors } = frame;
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
  const [types, setTypes] = useState(false);
  const [asked, setAsked] = useState<'reimbursement' | 'expense'>();
  // The browser's forward to the split's step takes the sheet away without closing it: it would open again on the way back.
  if (split.open && asked !== undefined) {
    setAsked(undefined);
  }

  const amount = typedTotal({ ...state, amount: receivedAmount(state) });
  const toReimbursement = () => {
    navigate(reimbursementHref({ ...(amount === undefined ? {} : { amount }), back: '/' }), { replace: true });
  };
  const toExpense = () => {
    navigate('/nouvelle-depense', { replace: true, state: { carried: carriedFields(state) } });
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
  const action = opened === undefined ? m.form_save() : m.form_add_income();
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
  const uneven = follows && state.shares !== undefined && eachShare(state) === undefined;
  const customized = isCustomized(state) || uneven;
  return (
    <>
      <FormBar
        frame={frame}
        heading={heading}
        {...(opened === undefined
          ? {}
          : {
              onHeading: {
                label: m.form_type_open({ title: heading }),
                onClick: () => {
                  setTypes(true);
                },
              },
            })}
      />
      <form
        id={frame.formId}
        ref={formRef}
        className={`${styles.form ?? ''} ${styles.withActions ?? ''}`}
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
            state={state}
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
        {uneven ? (
          <SharesCard
            title={same ? m.form_split_follows({ title: linked?.title ?? state.income.expense?.title ?? '' }) : m.form_split_precised()}
            members={members}
            state={state}
            dispatch={dispatch}
            shortName={shortName}
          />
        ) : (
          <SplitCard view={view} members={members} state={state} dispatch={dispatch} shortName={shortName} />
        )}
        <QueueErrorLine error={frame.queueError} />
        <div className={styles.actions}>
          <button className={styles.primary} type="submit" aria-disabled={!frame.valid} disabled={frame.sending}>
            {frame.sending ? m.form_saving() : action}
          </button>
          <button
            className={styles.secondary}
            type="button"
            // The split of the expense has no amount to show there until that of the income reads.
            disabled={frame.sending || (follows ? state.shares === undefined : !customized && state.checked.length < 2)}
            onClick={split.start}
          >
            {customized ? m.form_modify_split() : m.form_precise()}
          </button>
        </div>
      </form>
      <PayerSheet
        dialog={payerSheet}
        opener={payerOpener}
        view={view}
        members={members}
        state={state}
        errors={errors}
        shortName={shortName}
        dispatch={dispatch}
        multiple={multiple}
        onMultiple={() => {
          setMultiple(true);
        }}
      />
      {types ? (
        <TypeSheet
          type="income"
          onChoose={(type) => {
            changeType(type === 'reimbursement' ? 'reimbursement' : 'expense');
          }}
          onClosed={() => {
            setTypes(false);
          }}
        />
      ) : null}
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

const expenseQuestion = (): TypeQuestion => ({
  title: m.form_to_expense_title(),
  text: m.form_to_expense_text(),
  submit: m.form_to_expense_submit(),
  cancel: m.form_keep_income(),
});
