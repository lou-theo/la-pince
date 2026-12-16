import { type ReactNode, useEffect, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import confirm from './ConfirmSheet.module.css';
import { ConfirmButtons, ConfirmSheet } from './ConfirmSheet.tsx';

/** « Passer en remboursement ? », opened as it mounts: asks before a new expense is left for the page of a reimbursement, with what that page keeps. */
export function ReimbursementSheet({
  keepsAmount,
  sending,
  onConfirm,
  onClosed,
}: {
  readonly keepsAmount: boolean;
  /** Whether the expense is being saved: nothing leaves it then. */
  readonly sending: boolean;
  readonly onConfirm: () => void;
  readonly onClosed: () => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <ConfirmSheet dialog={dialog} title={m.form_to_reimbursement_title()} busy={sending} onClosed={onClosed}>
      <p className={confirm.text}>{keepsAmount ? m.form_to_reimbursement_amount_kept() : m.form_to_reimbursement_nothing_kept()}</p>
      <ConfirmButtons
        submit={m.form_to_reimbursement_submit()}
        tone="accent"
        cancel={m.form_to_reimbursement_cancel()}
        busy={sending}
        onSubmit={onConfirm}
        onCancel={() => {
          dialog.current?.close();
        }}
      />
    </ConfirmSheet>
  );
}
