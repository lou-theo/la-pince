import { type ReactNode, useId, useRef, useState } from 'react';

import { editErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { centsToInput, formatCents } from '../model/money.ts';
import { readThreshold } from '../model/refundThreshold.ts';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { Chevron } from './Chevron.tsx';
import { amountError, Box, CloseIcon, labelled } from './FormFrame.tsx';
import styles from './Me.module.css';
import form from './OperationForm.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useMounted } from './useMounted.ts';
import type { GroupView } from './view.ts';

/**
 * The line « Relancer qui doit plus de » of the tab « Le groupe » and the sheet it opens, a native modal dialog: the amount box of the forms, prefilled
 * with the threshold, and « Enregistrer ». An empty, unreadable or zero amount is refused on the phone, said once « Enregistrer » is touched, then as
 * the person types; an unchanged one closes without a request. Like the other edits of the group, it needs the network, and a failure keeps what was
 * typed, said below it.
 */
export function RefundThresholdLine({ view }: { readonly view: GroupView }): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const valueId = useId();
  const amountId = useId();
  const offlineId = useId();
  const backdrop = useBackdropClose(dialog);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();
  const { online } = view.edit;
  useHoldUpdate(open);

  const read = readThreshold(draft);
  const refused = tried && !read.ok ? amountError({ amount: read.error }) : undefined;
  const close = () => {
    dialog.current?.close();
  };
  const save = async () => {
    setTried(true);
    if (busy || !online || !read.ok) {
      return;
    }
    if (read.cents === view.refundThreshold) {
      close();
      return;
    }
    setBusy(true);
    const result = await view.edit.setRefundThreshold(read.cents);
    if (!mounted.current) {
      return;
    }
    setBusy(false);
    if (result.ok) {
      close();
    } else {
      setError(editErrorMessage(result.error));
    }
  };

  return (
    <>
      <button
        ref={opener}
        // The arrow at the place of those of the lines above it.
        className={`${styles.card ?? ''} ${styles.rowButton ?? ''} ${styles.iconRow ?? ''}`}
        type="button"
        aria-label={m.refund_threshold_line()}
        aria-describedby={valueId}
        aria-haspopup="dialog"
        disabled={!online}
        onClick={() => {
          setDraft(centsToInput(view.refundThreshold));
          setTried(false);
          setError(undefined);
          setOpen(true);
          dialog.current?.showModal();
          field.current?.focus();
        }}
      >
        <span className={styles.rowText}>{m.refund_threshold_line()}</span>
        <span id={valueId} className={styles.rowHint}>
          {formatCents(view.refundThreshold)}
        </span>
        <Chevron />
      </button>
      <dialog
        ref={dialog}
        className={styles.sheet}
        aria-labelledby={titleId}
        onCancel={(event) => {
          // Once sent, the change goes through whatever the person does: closing then would look like cancelling it.
          if (busy) {
            event.preventDefault();
          }
        }}
        onClose={() => {
          setOpen(false);
          // Browsers give the focus back to the button by themselves; a test environment may not.
          opener.current?.focus();
        }}
        onPointerDown={backdrop.onPointerDown}
        onClick={(event) => {
          if (!busy) {
            backdrop.onClick(event);
          }
        }}
      >
        <form
          className={styles.sheetContent}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <span className={styles.handle} aria-hidden="true" />
          <div className={styles.sheetHead}>
            <h2 id={titleId} className={styles.sheetTitle}>
              {m.refund_threshold_title()}
            </h2>
            <button className={styles.close} type="button" aria-label={m.form_close()} disabled={busy} onClick={close}>
              <CloseIcon />
            </button>
          </div>
          <Box id={amountId} label={m.refund_threshold_line()} error={refused}>
            <span className={form.moneyLine}>
              <input
                ref={field}
                id={amountId}
                className={form.input}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0,00"
                value={draft}
                {...labelled(amountId, refused)}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setError(undefined);
                }}
              />
              <span aria-hidden="true">€</span>
            </span>
          </Box>
          {error === undefined ? null : (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          {online || !open ? null : (
            <p id={offlineId} className={styles.error} role="status">
              {m.edit_offline()}
            </p>
          )}
          <button className={styles.submit} type="submit" aria-disabled={busy || !online} aria-describedby={online ? undefined : offlineId}>
            {busy ? m.edit_sending() : m.refund_threshold_submit()}
          </button>
        </form>
      </dialog>
    </>
  );
}
