import { revisionIdSchema } from '@la-pince/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { queueErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { isWaiting, type ShownOperation } from '../model/group.ts';
import { deletionOf } from '../model/operationForm.ts';
import { refundedTotal, refundsOf } from '../model/refund.ts';
import type { QueueError } from '../sync/groupStore.ts';
import { holdUpdate } from '../update/appUpdate.ts';
import confirm from './ConfirmSheet.module.css';
import { ConfirmButtons, ConfirmSheet } from './ConfirmSheet.tsx';
import sheet from './Me.module.css';
import { type GroupView, refundedText } from './view.ts';

/**
 * « Supprimer « titre » ? », opened as it mounts: the deletion asks once more, since it reaches every phone of the group; the queue's refusal said
 * in it. It deletes the operation as it stands when confirmed, a change from another phone included.
 */
export function DeleteSheet({
  view,
  operation,
  onRefund,
  onClosed,
  onDeleted,
}: {
  readonly view: GroupView;
  readonly operation: ShownOperation;
  /** On an expense with something left to give back: opens the sheet that says it was, in place of this one. */
  readonly onRefund?: () => void;
  readonly onClosed: () => void;
  readonly onDeleted: () => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  // The incomes given back on an expense go with it (decision `docs/decisions/revenus.md`).
  const refunds = refundsOf(view.alive, operation.id);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<QueueError>();
  // A state is read at the next render: a second touch in the same frame would get through it.
  const working = useRef(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const remove = async () => {
    if (working.current) {
      return;
    }
    working.current = true;
    setSending(true);
    setError(undefined);
    const release = holdUpdate();
    const result = await view
      .enqueue(deletionOf(operation, { revisionId: revisionIdSchema.parse(crypto.randomUUID()), author: view.me }))
      .finally(release);
    working.current = false;
    setSending(false);
    if (result.ok) {
      onDeleted();
    } else {
      setError(result.error);
    }
  };
  return (
    <ConfirmSheet dialog={dialog} title={m.operation_delete_title({ title: operation.title })} busy={sending} onClosed={onClosed}>
      <p className={confirm.text}>
        {(isWaiting(operation)
          ? { expense: m.operation_delete_text_waiting_expense, income: m.operation_delete_text_waiting_income }[
              operation.kind === 'income' ? 'income' : 'expense'
            ]
          : {
              expense: m.operation_delete_text_expense,
              reimbursement: m.operation_delete_text_reimbursement,
              income: m.operation_delete_text_income,
            }[operation.kind])()}
        {refunds.length === 0
          ? onRefund === undefined
            ? null
            : ` ${m.operation_delete_if_refunded()}`
          : ` ${refundedText(refundedTotal(refunds), refunds.length, {
              one: m.operation_delete_refund_one,
              many: m.operation_delete_refund,
              oneTimes: m.operation_delete_refunds_one,
              manyTimes: m.operation_delete_refunds,
            })}`}
      </p>
      {error === undefined ? null : (
        <p className={sheet.error} role="alert">
          {queueErrorMessage(error)}
        </p>
      )}
      <ConfirmButtons
        submit={sending ? m.operation_deleting() : m.operation_delete_submit()}
        busy={sending}
        onSubmit={() => void remove()}
        {...(onRefund === undefined
          ? {}
          : {
              other: {
                label: m.operation_delete_refund_instead(),
                onClick: () => {
                  // Closed first, so that the focus is back on the link of the detail, where the next sheet gives it back.
                  dialog.current?.close();
                  onRefund();
                },
              },
            })}
        onCancel={() => {
          dialog.current?.close();
        }}
      />
    </ConfirmSheet>
  );
}
