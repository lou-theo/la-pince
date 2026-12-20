import { operationIdSchema } from '@la-pince/core';
import { type ReactNode, useState } from 'react';
import { Link, useSearch } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { backOf, carriedBack, linkedAmount } from '../model/back.ts';
import { localDay } from '../model/dates.ts';
import type { ShownOperation } from '../model/group.ts';
import { editIncome, newIncome, readCarried, withCarried } from '../model/incomeForm.ts';
import { editExpense, editForm, newExpense, newReimbursement } from '../model/operationForm.ts';
import { refundedTotal, refundsOf } from '../model/refund.ts';
import { CloseIcon } from './FormFrame.tsx';
import { IncomeForm } from './IncomeForm.tsx';
import layout from './Layout.module.css';
import { ScreenBar } from './Layout.tsx';
import styles from './OperationForm.module.css';
import { OperationForm } from './OperationForm.tsx';
import { ReimbursementForm } from './ReimbursementForm.tsx';
import type { GroupView } from './view.ts';

// A new operation gets its identifier once, when its form opens: the preview's leftover cent depends on it.
const newId = () => operationIdSchema.parse(crypto.randomUUID());

export function NewExpense({ view }: { readonly view: GroupView }): ReactNode {
  const [opened] = useState(() => newExpense({ id: newId(), me: view.me, today: localDay(new Date()) }));
  const [initial] = useState(() => withCarried(opened, carried()));
  const [back] = useState(typeBack);
  return <OperationForm view={view} initial={initial} opened={opened} editing={false} back={back} />;
}

/** What the form of another type passed with its place in the history (`carriedFields`), kept by a reload. */
const carried = () => readCarried(window.history.state);
/** The screen the form of another type opened from, passed the same way. */
const typeBack = () => carriedBack(window.history.state);

export function NewIncome({ view }: { readonly view: GroupView }): ReactNode {
  const [fields] = useState(() => ({ id: newId(), me: view.me, today: localDay(new Date()) }));
  const [from] = useState(carried);
  const [initial] = useState(() => newIncome(fields, from, view.operations));
  const [origin] = useState(typeBack);
  // Opened from the sheet of an expense, it closes back to it.
  const back = from?.refund === undefined ? origin : `/operations/${from.refund.expense}`;
  return <IncomeForm view={view} initial={initial} opened={newIncome(fields)} back={back} origin={origin} />;
}

/**
 * A new reimbursement, given by who I am unless `?de=` or `?a=` names a member of the group: `?a=` alone leaves who gives it to choose. `?montant=` is
 * the amount typed in the expense it was first entered as (`linkedAmount`), `?retour=` where closing it leads (`backOf`).
 */
export function NewReimbursement({ view }: { readonly view: GroupView }): ReactNode {
  const search = new URLSearchParams(useSearch());
  const member = (key: string) => view.members.find((candidate) => candidate.id === search.get(key))?.id;
  const [initial] = useState(() => {
    const to = member('a');
    return newReimbursement({
      id: newId(),
      title: m.operation_reimbursement(),
      today: localDay(new Date()),
      from: member('de') ?? (to === undefined ? view.me : undefined),
      to,
      amount: linkedAmount(search.get('montant')),
    });
  });
  // The amount of the link counts as typed: closing the page asks before it goes.
  return <ReimbursementForm view={view} initial={initial} opened={{ ...initial, amount: '' }} back={backOf('reimbursement', search.get('retour'))} />;
}

export function EditOperation({ view, id }: { readonly view: GroupView; readonly id: string }): ReactNode {
  const operation = view.alive.find((candidate) => candidate.id === id);
  if (operation === undefined) {
    return (
      <>
        <CloseBar href="/" heading={m.form_edit_expense()} />
        <p className={layout.muted}>{m.operation_not_found()}</p>
        <Link className={layout.link} href="/">
          {m.operation_back()}
        </Link>
      </>
    );
  }
  // First, so that the form stays mounted when the expense comes to miss nothing, or something again.
  if (operation.kind === 'expense') {
    return <EditExpense view={view} expense={operation} />;
  }
  if (operation.kind === 'reimbursement') {
    // The page gives a reimbursement a single receiver: saving one to several would move the money of the others.
    // One back to who gives it, written by an import or the API, would open on an error that only another receiver lifts, which changes it.
    const self = operation.effect.shares.some((share) => share.member === operation.entry.payer);
    if (operation.effect.shares.length > 1 || self) {
      return (
        <>
          <CloseBar href={`/operations/${operation.id}`} heading={m.operation_reimbursement()} />
          <p className={layout.muted}>{self ? m.form_reimbursement_self() : m.form_reimbursement_several()}</p>
        </>
      );
    }
    return <ReimbursementForm view={view} initial={editForm(operation)} back={`/operations/${operation.id}`} />;
  }
  return <IncomeForm view={view} initial={editIncome(operation, view.operations, view.me)} back={`/operations/${operation.id}`} />;
}

/** The form of an expense, to complete or not: one component for both, so that what was typed stays when another phone completes the expense meanwhile. */
export function EditExpense({ view, expense }: { readonly view: GroupView; readonly expense: ShownOperation }): ReactNode {
  return (
    <OperationForm
      view={view}
      initial={editExpense(expense)}
      // An income given back on an expense to complete waits with it.
      refunded={refundedTotal(refundsOf(view.alive, expense.id))}
      editing
    />
  );
}

/** The band of a form that cannot open: the way back and the title, without a button to save. */
function CloseBar({ href, heading }: { readonly href: string; readonly heading: string }) {
  return (
    <ScreenBar>
      <Link className={layout.iconButton} href={href} aria-label={m.form_close()}>
        <CloseIcon />
      </Link>
      <h1 className={`${layout.name ?? ''} ${styles.heading ?? ''}`}>{heading}</h1>
    </ScreenBar>
  );
}
