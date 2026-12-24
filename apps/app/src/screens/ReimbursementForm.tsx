import type { Member, MemberId } from '@la-pince/core';
import { type ReactNode, useId, useRef, useState } from 'react';
import { useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { myBalanceSentence, standing } from '../model/balances.ts';
import { localDay } from '../model/dates.ts';
import { amountCarried } from '../model/incomeForm.ts';
import { formatCents } from '../model/money.ts';
import { type FormErrors, type FormState, hasChanged, typedTotal } from '../model/operationForm.ts';
import { balanceContext, candidates } from '../model/settle.ts';
import { Avatar } from './Avatar.tsx';
import { ChangeTypeSheet, fromReimbursementQuestion } from './ChangeTypeSheet.tsx';
import { amountError, Box, DayCase, FormBar, invalid, labelled, QueueErrorLine, splitError, useOperationForm } from './FormFrame.tsx';
import layout from './Layout.module.css';
import formStyles from './OperationForm.module.css';
import styles from './ReimbursementForm.module.css';
import { FROM_TAB, type OperationType } from './TypeTabs.tsx';
import { type GroupView, memberOf, shortName } from './view.ts';

type Side = 'from' | 'to';

interface ReimbursementFormProps {
  readonly view: GroupView;
  readonly initial: FormState;
  /** The form before anything was typed, when `initial` holds an amount typed before the page opened. Absent, the reimbursement is saved. */
  readonly opened?: FormState;
  /** Where closing the page leads: the screen it opened from. */
  readonly back: string;
}

/**
 * The page of a reimbursement, new or to modify: where its giver stands, the amount and the day, then who gives it and who receives it, each changed
 * by touching its box, which opens the grid of the members below. The title of the operation is not shown: “Remboursement” for a new one, kept as it was for one modified. A
 * new one changes to an expense or an income from the tabs of its band, the amount alone passing.
 */
export function ReimbursementForm({ view, initial, opened, back }: ReimbursementFormProps): ReactNode {
  const formRef = useRef<HTMLFormElement>(null);
  const frame = useOperationForm(view, initial, back, formRef, opened === undefined ? {} : { opened });
  const { state, dispatch, errors } = frame;
  const receiver = state.checked[0];
  // The empty side first; none once both are filled, the grid then hidden until a box is touched.
  const [active, setActive] = useState<Side | undefined>(() =>
    initial.payer === undefined ? 'from' : initial.checked[0] === undefined ? 'to' : undefined,
  );
  const [today] = useState(() => localDay(new Date()));
  const ids = { amount: useId(), date: useId(), sides: useId() };
  const [, navigate] = useLocation();
  const [asked, setAsked] = useState<'expense' | 'income'>();
  const amount = typedTotal(state);
  // The other form takes this page's place in the history, as on any change of type: going back does not open an emptied one, and closing it leads
  // where closing this page does.
  const toType = (type: 'expense' | 'income') => {
    const carried = amountCarried(state, { me: view.me, today });
    navigate(type === 'expense' ? '/nouvelle-depense' : '/nouveau-revenu', { replace: true, state: { carried, retour: back, ...FROM_TAB } });
  };
  // Asked first when anything but the amount was touched: who gives it, who receives it and the day are lost, those the page opened with included.
  const changeType = (type: OperationType) => {
    if (frame.sending || opened === undefined || type === 'reimbursement') {
      return;
    }
    if (hasChanged(opened, amount === undefined ? state : { ...state, amount: opened.amount })) {
      setAsked(type);
    } else {
      toType(type);
    }
  };

  const pick = (side: Side, member: MemberId) => {
    dispatch(side === 'from' ? { type: 'payer', member } : { type: 'receiver', member });
    const otherEmpty = side === 'from' ? receiver === undefined : state.payer === undefined;
    setActive(otherEmpty ? (side === 'from' ? 'to' : 'from') : undefined);
  };
  const sideError = sidesError(errors, state);
  const context = balanceContext(state.payer, receiver, view.balances);

  return (
    <>
      <FormBar
        frame={frame}
        heading={opened === undefined ? m.operation_reimbursement() : m.form_new_reimbursement()}
        {...(opened === undefined ? {} : { type: { current: 'reimbursement', onChoose: changeType } })}
      />
      <form
        id={frame.formId}
        ref={formRef}
        className={`${formStyles.form ?? ''} ${formStyles.withActions ?? ''}`}
        onSubmit={frame.save}
        noValidate
        inert={frame.sending}
      >
        {context === undefined ? null : (
          <p
            className={[styles.context, styles[standing(context.balance)], context.member.id === view.me ? undefined : styles.another]
              .filter((name) => name !== undefined)
              .join(' ')}
          >
            {contextText(view, context.member.id, context.balance)}
          </p>
        )}
        <div className={styles.row}>
          <Box id={ids.amount} label={m.form_amount()} error={amountError(errors)}>
            <span className={formStyles.moneyLine}>
              <input
                id={ids.amount}
                className={`${formStyles.input ?? ''} ${styles.amount ?? ''}`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0,00"
                value={state.amount}
                {...labelled(ids.amount, amountError(errors))}
                onChange={(event) => {
                  dispatch({ type: 'amount', value: event.target.value });
                }}
              />
              <span aria-hidden="true">€</span>
            </span>
          </Box>
          <DayCase id={ids.date} state={state} errors={errors} today={today} dispatch={dispatch} />
        </div>
        <div className={styles.sides} data-invalid={sideError !== undefined}>
          <SideBox
            view={view}
            label={m.form_from()}
            member={state.payer}
            active={active === 'from'}
            error={errors.payer === undefined ? undefined : sideError}
            errorId={ids.sides}
            onTouch={() => {
              setActive('from');
            }}
          />
          <svg
            className={styles.arrow}
            viewBox="0 0 40 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M2 12h34M28 4l8 8-8 8" />
          </svg>
          <SideBox
            view={view}
            label={m.form_to()}
            member={receiver}
            active={active === 'to'}
            error={errors.payer === undefined && errors.split !== undefined ? sideError : undefined}
            errorId={ids.sides}
            onTouch={() => {
              setActive('to');
            }}
          />
        </div>
        {sideError === undefined ? null : (
          <p id={`${ids.sides}-error`} className={`${layout.error ?? ''} ${formStyles.fieldError ?? ''}`}>
            {sideError}
          </p>
        )}
        {active === undefined ? null : (
          <section className={styles.pick} aria-labelledby={`${ids.sides}-grid`}>
            <h2 id={`${ids.sides}-grid`} className={styles.gridTitle}>
              {active === 'from' ? m.reimbursement_from_whom() : m.reimbursement_to_whom()}
            </h2>
            <MemberGrid
              view={view}
              members={candidates(view.balances, view.members, active === 'from' ? receiver : state.payer)}
              chosen={active === 'from' ? state.payer : receiver}
              onPick={(member) => {
                pick(active, member);
              }}
            />
          </section>
        )}
        <QueueErrorLine error={frame.queueError} />
        <div className={formStyles.actions}>
          <button className={formStyles.primary} type="submit" aria-disabled={!frame.valid} disabled={frame.sending}>
            {frame.sending ? m.form_saving() : opened === undefined ? m.form_save() : m.form_add_reimbursement()}
          </button>
        </div>
      </form>
      {asked === undefined ? null : (
        <ChangeTypeSheet
          question={fromReimbursementQuestion(asked, amount !== undefined)}
          sending={frame.sending}
          onConfirm={() => {
            toType(asked);
          }}
          onClosed={() => {
            setAsked(undefined);
          }}
        />
      )}
    </>
  );
}

interface SideBoxProps {
  readonly view: GroupView;
  readonly label: string;
  readonly member: MemberId | undefined;
  readonly active: boolean;
  /** The message under both sides, when it is about this one. */
  readonly error: string | undefined;
  readonly errorId: string;
  readonly onTouch: () => void;
}

/** One side of the reimbursement: the member and “changer”, or “à choisir”; pressed while the grid below chooses it. */
function SideBox({ view, label, member, active, error, errorId, onTouch }: SideBoxProps) {
  const name = member === undefined ? m.reimbursement_to_choose() : shortName(view, member);
  return (
    <button
      className={styles.side}
      type="button"
      aria-pressed={active}
      aria-label={m.reimbursement_side({ side: label, name: member === undefined ? name : view.nameOf(member) })}
      {...invalid(errorId, error)}
      onClick={onTouch}
    >
      <span className={styles.sideLabel}>{label}</span>
      {member === undefined ? (
        <span className={styles.empty} aria-hidden="true">
          ?
        </span>
      ) : (
        <Avatar member={memberOf(view, member)} view={view} />
      )}
      <span className={member === undefined ? `${styles.sideName ?? ''} ${styles.toChoose ?? ''}` : styles.sideName}>{name}</span>
      <span className={styles.hint}>{member === undefined || active ? ' ' : m.reimbursement_change()}</span>
    </button>
  );
}

/** The members to choose from, as round avatars; the one of the side being chosen is marked. */
function MemberGrid({
  view,
  members,
  chosen,
  onPick,
}: {
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly chosen: MemberId | undefined;
  readonly onPick: (member: MemberId) => void;
}) {
  return (
    <ul className={styles.grid}>
      {members.map((member) => (
        <li key={member.id}>
          <button
            className={styles.cell}
            type="button"
            aria-pressed={member.id === chosen}
            aria-label={view.nameOf(member.id)}
            title={view.nameOf(member.id)}
            onClick={() => {
              onPick(member.id);
            }}
          >
            <Avatar member={member} view={view} />
            <span className={styles.cellName}>{shortName(view, member.id)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Where the member stands, at the head of the page: « Je dois 99,10 € », « Gaspard est en positif de 139,23 € ». */
function contextText(view: GroupView, member: MemberId, balance: number): string {
  if (member === view.me) {
    return myBalanceSentence(balance);
  }
  const name = memberOf(view, member).name;
  const amount = formatCents(Math.abs(balance));
  switch (standing(balance)) {
    case 'owes':
      return m.reimbursement_owes({ name, amount });
    case 'ahead':
      return m.reimbursement_ahead({ name, amount });
    case 'settled':
      return m.reimbursement_settled({ name });
  }
}

/** Who is missing on either side, or the same member on both. */
function sidesError(errors: FormErrors, state: FormState): string | undefined {
  return errors.payer === undefined ? splitError(errors, state) : m.form_error_no_payer();
}
