import type { PaymentMethod, SuggestedTransfer } from '@la-pince/core';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { centsToInput, formatCents } from '../model/money.ts';
import sheet from '../styles/sheet.module.css';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { SheetHead } from './MethodSheet.tsx';
import { CopyButton, CopyFallback, PayerMethods, useCopy } from './PayerMethods.tsx';
import styles from './PaymentMethods.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import type { Settle } from './useSettle.ts';

interface PaySheetProps {
  /** My suggested transfer to the creditor, as the group computed it when the sheet opened. */
  readonly transfer: SuggestedTransfer;
  /** The creditor's name, in the title. */
  readonly name: string;
  /** The creditor's payment methods, in order of preference, never empty. */
  readonly methods: readonly PaymentMethod[];
  readonly settle: Settle;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
}

/**
 * « Rembourser Gaspard », a native modal dialog opened as it mounts from my line to pay: what I owe and its copy (« 91,31 »), the creditor's methods
 * as the payer reads them, the PayPal.Me link filled with that amount, then « C'est payé », which closes the sheet and records the transfer as the
 * line does (docs/decisions/moyens-de-remboursement.md, point 14). It reads the group's copy on the phone only, offline too.
 */
export function PaySheet({ transfer: given, name, methods, settle, onClosed }: PaySheetProps): ReactNode {
  // The amount of the opening, which may have been paid elsewhere meanwhile: a sync that changes the suggestion must not change what « C'est payé »
  // records, what is left showing on the line once it is.
  const [transfer] = useState(given);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const copy = useCopy();
  // Back from the app of the payment, a new version must not reload the page under the sheet.
  useHoldUpdate(true);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => {
    dialog.current?.close();
  };
  return (
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
      <div className={`${sheet.sheetContent ?? ''} ${styles.paySheet ?? ''}`}>
        <span className={sheet.handle} aria-hidden="true" />
        <SheetHead id={titleId} onClose={close}>
          {m.pay_sheet_title({ name })}
        </SheetHead>
        <div className={styles.owed}>
          <span>{m.part_owe()}</span>
          <strong className={styles.owedAmount}>{formatCents(transfer.amount)}</strong>
          <CopyButton copy={copy} id="amount" value={centsToInput(transfer.amount)} label={m.copy_amount()} />
        </div>
        <CopyFallback copy={copy} id="amount" />
        <PayerMethods methods={methods} amount={transfer.amount} />
        <button
          className={styles.submit}
          type="button"
          disabled={settle.busy !== undefined}
          onClick={() => {
            close();
            settle.pay(transfer);
          }}
        >
          {m.transfer_pay()}
        </button>
      </div>
    </dialog>
  );
}
