import { type ReactNode, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

import { m } from '../i18n/paraglide/messages.js';
import sheet from './Me.module.css';
import { SheetHead } from './MethodSheet.tsx';
import styles from './TypeSheet.module.css';
import { useBackdropClose } from './useBackdropClose.ts';

/** The type of a new expense: a plain one, or one whose details are read on the captures of its receipt. */
export type ExpenseType = 'expense' | 'receipt';

/** What the sheet offers: a type of expense, or a reimbursement or an income, each entered on its own page. */
export type ChosenType = ExpenseType | 'reimbursement' | 'income';

interface TypeSheetProps {
  readonly type: ExpenseType | 'income';
  /** A type touched, other than the one of the form: « Dépense avec ticket » opens the gallery, in the gesture that touched it. */
  readonly onChoose: (type: ChosenType) => void;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
}

/**
 * The types of a new operation, from the title of its form (decision `docs/decisions/import-de-ticket.md`), that of the form checked: « Dépense »,
 * « Dépense avec ticket », « Remboursement » and « Revenu ». The form of an income leaves out the one with a receipt: the gallery only opens in the
 * gesture that asks for it, which changing page ends. A native modal dialog opened as it mounts, outside the form, which keeps what was typed.
 */
export function TypeSheet({ type, onChoose, onClosed }: TypeSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => {
    dialog.current?.close();
  };
  const choose = (chosen: ChosenType) => {
    if (chosen !== type) {
      onChoose(chosen);
    }
    close();
  };
  return createPortal(
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <SheetHead id={titleId} onClose={close}>
          {m.form_type_title()}
        </SheetHead>
        <ul className={styles.list}>
          <Type
            name={m.form_type_expense()}
            current={type === 'expense'}
            onClick={() => {
              choose('expense');
            }}
          >
            <path d="M4 7h16v12H4z" />
            <path d="M4 11h16" />
            <path d="M8 15h3" />
          </Type>
          {type === 'income' ? null : (
            <Type
              name={m.form_type_receipt()}
              hint={m.form_type_receipt_hint()}
              current={type === 'receipt'}
              onClick={() => {
                choose('receipt');
              }}
            >
              <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
              <path d="M9 8h6M9 12h6" />
            </Type>
          )}
          <Type
            name={m.form_type_reimbursement()}
            current={false}
            onClick={() => {
              choose('reimbursement');
            }}
          >
            <path d="M4 9h13l-3-3M20 15H7l3 3" />
          </Type>
          <Type
            name={m.form_type_income()}
            current={type === 'income'}
            onClick={() => {
              choose('income');
            }}
          >
            <circle cx="12" cy="12" r="8.5" />
            <path d="M15 8.9a4 4 0 1 0 0 6.2M7.8 11h4.4M7.8 13.2h4.4" />
          </Type>
        </ul>
      </div>
    </dialog>,
    document.body,
  );
}

/** A type to choose, checked when it is the form's. */
function Type({
  name,
  hint,
  current,
  onClick,
  children,
}: {
  readonly name: string;
  readonly hint?: string;
  readonly current: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <li>
      <button className={styles.row} type="button" {...(current ? { 'aria-current': true } : {})} onClick={onClick}>
        <TypeIcon>{children}</TypeIcon>
        <span className={styles.text}>
          <span className={styles.name}>{name}</span>
          {hint === undefined ? null : <span className={styles.hint}>{hint}</span>}
        </span>
        {current ? (
          <svg
            className={styles.check}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        ) : null}
      </button>
    </li>
  );
}

function TypeIcon({ children }: { readonly children: ReactNode }) {
  return (
    <span className={styles.icon} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </svg>
    </span>
  );
}
