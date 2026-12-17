import { type ReactNode, type RefObject, useId } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import styles from './ConfirmSheet.module.css';
import sheet from './Me.module.css';
import { useBackdropClose } from './useBackdropClose.ts';

/**
 * The sheet that asks before something is taken away or given up (decision `docs/decisions/principes-d-interface.md`), a modal dialog at the bottom of the
 * screen that its caller opens: its title, then what the caller says in it (`children`) and its buttons. It stays open while `busy`. The sheets of the money
 * given back on an expense take its frame.
 */
export function ConfirmSheet({
  dialog,
  title,
  focusTitle = false,
  busy,
  onClosed,
  children,
}: {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly title: string;
  /** Gives the focus to the title on opening, when every button answers: Enter held on what opened the sheet would touch the first. */
  readonly focusTitle?: boolean;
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
        <h2
          id={titleId}
          className={`${sheet.sheetTitle ?? ''} ${styles.title ?? ''}`}
          {...(focusTitle ? { ref: focusedOnOpening, tabIndex: -1 } : {})}
        >
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}

/** The focus `showModal` gives on opening: to « Annuler », or the title, so that Enter held on the button that opens the sheet does not answer it. */
const focusedOnOpening = (element: HTMLElement | null) => {
  // React turns `autoFocus` into a call to `focus()` as the element mounts, which `showModal` then ignores.
  element?.setAttribute('autofocus', '');
};

/** The button that does what the sheet asks, red, or `accent` when nothing saved is lost; `other`, what may be done instead; then « Annuler », or `cancel`. */
export function ConfirmButtons({
  submit,
  tone = 'danger',
  other,
  cancel,
  busy,
  onSubmit,
  onCancel,
}: {
  readonly submit: string;
  readonly tone?: 'danger' | 'accent';
  readonly other?: { readonly label: string; readonly onClick: () => void };
  readonly cancel?: string;
  readonly busy: boolean;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  return (
    <>
      <button
        className={`${sheet.submit ?? ''} ${styles.submit ?? ''} ${tone === 'danger' ? (styles.danger ?? '') : ''}`}
        type="button"
        aria-disabled={busy}
        onClick={() => {
          if (!busy) {
            onSubmit();
          }
        }}
      >
        {submit}
      </button>
      {other === undefined ? null : (
        <button className={`${styles.other ?? ''} ${styles.submit ?? ''}`} type="button" disabled={busy} onClick={other.onClick}>
          {other.label}
        </button>
      )}
      <button ref={focusedOnOpening} className={styles.cancel} type="button" disabled={busy} onClick={onCancel}>
        {cancel ?? m.remove_cancel()}
      </button>
    </>
  );
}
