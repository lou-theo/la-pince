import { type ReactNode, type RefObject, useId } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import styles from './ConfirmSheet.module.css';
import sheet from './Me.module.css';
import { useBackdropClose } from './useBackdropClose.ts';

/**
 * The sheet that asks before something is taken away (decision `docs/decisions/principes-d-interface.md`), a modal dialog at the bottom of the
 * screen that its caller opens: its title, then what the caller says in it (`children`) and its buttons. It stays open while `busy`.
 */
export function ConfirmSheet({
  dialog,
  title,
  busy,
  onClosed,
  children,
}: {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly title: string;
  readonly busy: boolean;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed?: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  return (
    <dialog
      ref={dialog}
      className={sheet.sheet}
      aria-labelledby={titleId}
      onClose={onClosed}
      onCancel={(event) => {
        if (busy) {
          event.preventDefault();
        }
      }}
      onPointerDown={backdrop.onPointerDown}
      onClick={(event) => {
        if (!busy) {
          backdrop.onClick(event);
        }
      }}
    >
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <h2 id={titleId} className={sheet.sheetTitle}>
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}

/** The red button that does what the sheet asks, then « Annuler ». */
export function ConfirmButtons({
  submit,
  busy,
  onSubmit,
  onCancel,
}: {
  readonly submit: string;
  readonly busy: boolean;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  return (
    <>
      <button
        className={`${sheet.submit ?? ''} ${styles.danger ?? ''}`}
        type="button"
        aria-disabled={busy}
        onClick={(event) => {
          // The sheet opens over the button that asks for it: the second touch of a double touch there lands here, and must not answer.
          if (!busy && event.detail < 2) {
            onSubmit();
          }
        }}
      >
        {submit}
      </button>
      <button className={styles.cancel} type="button" disabled={busy} onClick={onCancel}>
        {m.remove_cancel()}
      </button>
    </>
  );
}
