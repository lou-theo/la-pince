import { type ReactNode, useEffect, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import confirm from './ConfirmSheet.module.css';
import { ConfirmButtons, ConfirmSheet } from './ConfirmSheet.tsx';

/** A question about changing the type of a new operation: its title, what the other form keeps, and its two answers. */
export interface TypeQuestion {
  readonly title: string;
  readonly text: string;
  readonly submit: string;
  readonly cancel: string;
}

/** « Passer en remboursement ? », with what its page keeps of the form left, `from`. */
export const reimbursementQuestion = (from: 'expense' | 'income', keepsAmount: boolean): TypeQuestion => ({
  title: m.form_to_reimbursement_title(),
  text: keepsAmount
    ? m.form_to_reimbursement_amount_kept()
    : from === 'income'
      ? m.form_to_reimbursement_income_lost()
      : m.form_to_reimbursement_nothing_kept(),
  submit: m.form_to_reimbursement_submit(),
  cancel: from === 'income' ? m.form_keep_income() : m.form_to_reimbursement_cancel(),
});

/** « Passer en dépense ? » or « Passer en revenu ? » from a reimbursement, whose amount alone passes. */
export const fromReimbursementQuestion = (to: 'expense' | 'income', keepsAmount: boolean): TypeQuestion => ({
  title: to === 'expense' ? m.form_to_expense_title() : m.form_to_income_title(),
  text: keepsAmount ? m.form_to_reimbursement_amount_kept() : m.form_reimbursement_nothing_kept(),
  submit: to === 'expense' ? m.form_to_expense_submit() : m.form_to_income_submit(),
  cancel: m.form_keep_reimbursement(),
});

/**
 * Asks before the form of a new operation is left for that of another type which keeps only a part of it. Opened as it mounts, a `question` of
 * `ConfirmSheet`: the second touch of a double touch on a tab lands on its backdrop and must not close it.
 */
export function ChangeTypeSheet({
  question,
  sending,
  onConfirm,
  onClosed,
}: {
  readonly question: TypeQuestion;
  /** Whether the operation is being saved: nothing leaves it then. */
  readonly sending: boolean;
  readonly onConfirm: () => void;
  readonly onClosed: () => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <ConfirmSheet dialog={dialog} title={question.title} question busy={sending} onClosed={onClosed}>
      <p className={confirm.text}>{question.text}</p>
      <ConfirmButtons
        submit={question.submit}
        tone="accent"
        cancel={question.cancel}
        busy={sending}
        onSubmit={onConfirm}
        onCancel={() => {
          dialog.current?.close();
        }}
      />
    </ConfirmSheet>
  );
}
