import { type ReactNode, useId, useRef, useState } from 'react';

import { editErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { centsToInput, formatCents } from '../model/money.ts';
import { readThreshold } from '../model/refundThreshold.ts';
import sheet from '../styles/sheet.module.css';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { Chevron } from './Chevron.tsx';
import { amountError, Box, CloseIcon, labelled } from './FormFrame.tsx';
import styles from './Me.module.css';
import form from './OperationForm.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useMounted } from './useMounted.ts';
import type { GroupView } from './view.ts';

/**
 * The line « Relancer qui doit plus de » of the tab « Le groupe » and its sheet, the amount box of the forms and « Enregistrer ». An unchanged
 * threshold closes the sheet without a request: the one saved by a try whose answer was lost reads back unchanged once the group is read again.
 */
export function RefundThresholdLine({ view }: { readonly view: GroupView }): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const valueId = useId();
  const amountId = useId();
  const offlineId = useId();
  // The opening of the sheet now: an answer for one closed meanwhile (Escape pressed twice in Chrome) must not close, nor unblock, the next one.
  const opening = useRef(0);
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
    if (busy || !online) {
      return;
    }
    setTried(true);
    if (!read.ok) {
      return;
    }
    if (read.cents === view.refundThreshold) {
      close();
      return;
    }
    setBusy(true);
    const sent = opening.current;
    const result = await view.edit.setRefundThreshold(read.cents);
    if (!mounted.current || opening.current !== sent) {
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
        // `iconRow`: the arrow aligned with those of the lines above.
        className={`${styles.card ?? ''} ${styles.rowButton ?? ''} ${styles.iconRow ?? ''}`}
        type="button"
        aria-label={m.refund_threshold_line()}
        aria-describedby={valueId}
        aria-haspopup="dialog"
        disabled={!online}
        onClick={() => {
          opening.current += 1;
          setBusy(false);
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
        className={sheet.sheet}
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
          className={sheet.sheetContent}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <span className={sheet.handle} aria-hidden="true" />
          <div className={sheet.sheetHead}>
            <h2 id={titleId} className={sheet.sheetTitle}>
              {m.refund_threshold_title()}
            </h2>
            <button className={sheet.close} type="button" aria-label={m.form_close()} disabled={busy} onClick={close}>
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
                {...labelled(amountId, refused ?? error)}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setError(undefined);
                }}
              />
              <span aria-hidden="true">€</span>
            </span>
          </Box>
          {/* Under the id the field names (`labelled`), as the box's own message: a new keystroke takes it away. */}
          {error === undefined || refused !== undefined ? null : (
            <p id={`${amountId}-error`} className={styles.error} role="alert">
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
