import { type ReactNode, type RefObject, useEffect, useId, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import styles from './ConfirmSheet.module.css';
import sheet from './Me.module.css';
import { useBackdropClose } from './useBackdropClose.ts';

/** As long as the buttons of the sheet stay untouchable (`ConfirmSheet.module.css`). */
const DOUBLE_TOUCH_MS = 400;

/**
 * The sheet that asks before something is taken away or given up (decision `docs/decisions/principes-d-interface.md`), a modal dialog at the bottom of the
 * screen that its caller opens: its title, then what the caller says in it (`children`) and its buttons. It stays open while `busy`. The sheets of the money
 * given back on an expense take its frame.
 */
export function ConfirmSheet({
  dialog,
  title,
  image,
  question = false,
  busy,
  onClosed,
  children,
}: {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly title: string;
  /** What the sheet is about, shown before its title: the emoji to delete. */
  readonly image?: ReactNode;
  /**
   * A question opened as the sheet mounts, whose every button answers: the title takes the focus, Enter held on what opened the sheet touching the
   * first button otherwise, and the second touch of a double touch does not close it by its backdrop.
   */
  readonly question?: boolean;
  readonly busy: boolean;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed?: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const mountedAt = useRef(0);
  useEffect(() => {
    mountedAt.current = performance.now();
  }, []);
  // Judged as the press begins: released later, it is still the second touch.
  const doubleTouch = useRef(false);
  return (
    <dialog
      ref={dialog}
      className={sheet.sheet}
      aria-labelledby={titleId}
      onClose={(event) => {
        // A sheet opened from this one closes within it: its close is its own.
        if (event.target === event.currentTarget) {
          onClosed?.();
        }
      }}
      onCancel={(event) => {
        if (busy) {
          event.preventDefault();
        }
      }}
      onPointerDown={(event) => {
        doubleTouch.current = question && performance.now() - mountedAt.current < DOUBLE_TOUCH_MS;
        backdrop.onPointerDown(event);
      }}
      onClick={(event) => {
        if (!busy && !doubleTouch.current) {
          backdrop.onClick(event);
        }
      }}
    >
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        {image === undefined ? (
          <SheetTitle id={titleId} title={title} question={question} />
        ) : (
          <div className={styles.head}>
            <span className={styles.image}>{image}</span>
            <SheetTitle id={titleId} title={title} question={question} />
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}

function SheetTitle({ id, title, question }: { readonly id: string; readonly title: string; readonly question: boolean }) {
  return (
    <h2 id={id} className={`${sheet.sheetTitle ?? ''} ${styles.title ?? ''}`} {...(question ? { ref: focusedOnOpening, tabIndex: -1 } : {})}>
      {title}
    </h2>
  );
}

/** The focus `showModal` gives on opening: to « Annuler », or the title, so that Enter held on the button that opens the sheet does not answer it. */
const focusedOnOpening = (element: HTMLElement | null) => {
  // React turns `autoFocus` into a call to `focus()` as the element mounts, which `showModal` then ignores.
  element?.setAttribute('autofocus', '');
};

/**
 * The button that does what the sheet asks, red, or `accent` when nothing saved is lost, greyed while `blocked` (`describedBy` says why); `other`,
 * what may be done instead; then « Annuler », or `cancel`.
 */
export function ConfirmButtons({
  submit,
  tone = 'danger',
  blocked = false,
  describedBy,
  other,
  cancel,
  busy,
  onSubmit,
  onCancel,
}: {
  readonly submit: string;
  readonly tone?: 'danger' | 'accent';
  readonly blocked?: boolean;
  readonly describedBy?: string | undefined;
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
        aria-disabled={busy || blocked}
        aria-describedby={describedBy}
        onClick={() => {
          if (!busy && !blocked) {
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
