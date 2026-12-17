import { operationIdSchema } from '@la-pince/core';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { localDay } from '../model/dates.ts';
import type { OperationView } from '../model/group.ts';
import { chosenExpense, newIncome, type OperationFormAction, refundFields, resolveRefund } from '../model/incomeForm.ts';
import { selectionOrder } from '../model/members.ts';
import { formatCents } from '../model/money.ts';
import { eachShare, type FormState, typedTotal } from '../model/operationForm.ts';
import { leftToRefund, refundedTotal, refundsOf } from '../model/refund.ts';
import confirm from './ConfirmSheet.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import { amountError, Box, DayCase, labelled, QueueErrorLine, useOperationForm } from './FormFrame.tsx';
import sheet from './Me.module.css';
import form from './OperationForm.module.css';
import { PayerCase, PayerSheet } from './PayerSheet.tsx';
import split from './SplitStep.module.css';
import { type GroupView, inGroupOrder, joinNames, meLast, shortName } from './view.ts';

/**
 * « Chalet : combien a été rendu ? », opened as it mounts: all that is left to give back on an expense, or a part of it, who received it and when,
 * saved as an income split as the expense (decision `docs/decisions/revenus.md`). It follows the expense and its incomes read meanwhile: what it
 * says is what it saves. « Répartir autrement » passes what it holds to the form of an income.
 */
export function RefundSheet({
  view,
  expense,
  onClosed,
}: {
  readonly view: GroupView;
  readonly expense: OperationView;
  /** Called once the sheet has closed, with whether an income was saved. */
  readonly onClosed: (saved: boolean) => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const payerSheet = useRef<HTMLDialogElement>(null);
  const payerOpener = useRef<HTMLButtonElement>(null);
  const saved = useRef(false);
  const [, navigate] = useLocation();
  const [today] = useState(() => localDay(new Date()));
  const [initial] = useState(() => newIncome({ id: operationIdSchema.parse(crypto.randomUUID()), me: view.me, today }));
  const [whole, setWhole] = useState(true);
  const [multiple, setMultiple] = useState(false);
  const ids = { amount: useId(), payer: useId(), date: useId() };
  const frame = useOperationForm(view, initial, '/', formRef, {
    resolve: (held) => resolveRefund(held, view.operations, { expense, me: view.me, whole }),
    onSaved: () => {
      saved.current = true;
      dialog.current?.close();
    },
  });
  const { state, errors } = frame;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const dispatch = (action: OperationFormAction) => {
    // From what the sheet shows: who received it may have changed with the expense since the last touch.
    frame.dispatch({ type: 'link', expense: chosenExpense(view.operations, expense, state.id, view.me) });
    frame.dispatch(action);
  };
  const members = useMemo(() => selectionOrder(view.members, view.me, view.operations), [view.members, view.me, view.operations]);
  // The income being saved is already one of the group's before the sheet closes.
  const others = refundsOf(view.operations, expense.id, state.id);
  const left = leftToRefund(expense, refundedTotal(others));
  const amount = typedTotal(state);
  return (
    <>
      <ConfirmSheet
        dialog={dialog}
        title={m.refund_title({ title: expense.title })}
        busy={frame.sending}
        onClosed={() => {
          onClosed(saved.current);
        }}
      >
        <form ref={formRef} className={form.form} onSubmit={frame.save} noValidate inert={frame.sending}>
          <div className={split.tabs} role="group" aria-label={m.refund_how_much()}>
            {[true, false].map((all) => (
              <button
                key={String(all)}
                className={split.tab}
                type="button"
                aria-pressed={whole === all}
                onClick={() => {
                  setWhole(all);
                }}
              >
                {!all
                  ? m.refund_part()
                  : left === 0
                    ? m.refund_all_none()
                    : (others.length === 0 ? m.refund_all : m.refund_all_left)({ amount: formatCents(left) })}
              </button>
            ))}
          </div>
          {whole ? null : (
            <Box id={ids.amount} label={m.refund_amount()} error={amountError(errors)}>
              <span className={form.moneyLine}>
                <input
                  id={ids.amount}
                  className={form.input}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  // Mounted by the touch on « Une partie », whose next step is to type it.
                  autoFocus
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
          )}
          <div className={form.cases}>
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
          <p className={form.note}>
            {whole && left === 0
              ? m.refund_nothing_left()
              : (others.length === 0 ? m.refund_as_expense : m.refund_as_left)({ split: splitText(view, state) })}
          </p>
          <QueueErrorLine error={frame.queueError} />
          <button
            className={`${sheet.submit ?? ''} ${confirm.submit ?? ''}`}
            type="submit"
            aria-disabled={!frame.valid || frame.sending}
            disabled={frame.sending}
          >
            {frame.sending ? m.form_saving() : amount === undefined ? m.refund_submit() : m.refund_submit_amount({ amount: formatCents(amount) })}
          </button>
          <button
            className={`${confirm.cancel ?? ''} ${confirm.submit ?? ''} ${confirm.otherwise ?? ''}`}
            type="button"
            onClick={() => {
              navigate('/nouveau-revenu', { state: { carried: refundFields(state, expense.id, view.me) } });
            }}
          >
            {m.refund_otherwise()}
          </button>
        </form>
      </ConfirmSheet>
      <PayerSheet
        dialog={payerSheet}
        opener={payerOpener}
        view={view}
        members={members}
        state={state}
        errors={errors}
        shortName={(id) => shortName(view, id)}
        dispatch={dispatch}
        multiple={multiple}
        onMultiple={() => {
          setMultiple(true);
        }}
      />
    </>
  );
}

/** Who gets back what: « 30,00 € chacun pour Basile, Gaspard et moi », or each with their own share; their names alone until the amount reads. */
function splitText(view: GroupView, state: FormState): string {
  const { checked, shares } = state;
  const ordered = meLast(
    view,
    inGroupOrder(view, checked, (member) => member),
  );
  const name = (member: (typeof checked)[number]) => shortName(view, member, 'object');
  const each = eachShare(state);
  if (shares !== undefined && each === undefined) {
    return joinNames(
      ordered.flatMap((member) => {
        const share = shares.find((candidate) => candidate.member === member);
        return share === undefined ? [] : [m.refund_split_member({ name: name(member), amount: formatCents(share.amount) })];
      }),
    );
  }
  const names = joinNames(ordered.map(name));
  if (each === undefined) {
    return names;
  }
  const high = formatCents(each.high);
  const amount = each.low === each.high ? high : m.form_each_range({ low: formatCents(each.low), high });
  return m.refund_split_for({ each: ordered.length === 1 ? amount : m.form_each({ amount }), names });
}
