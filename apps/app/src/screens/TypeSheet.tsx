import { type ReactNode, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

import { m } from '../i18n/paraglide/messages.js';
import sheet from './Me.module.css';
import { SheetHead } from './MethodSheet.tsx';
import styles from './TypeSheet.module.css';
import { useBackdropClose } from './useBackdropClose.ts';

/** What the sheet offers: an expense, a reimbursement or an income, each entered on its own page. */
export type ChosenType = 'expense' | 'reimbursement' | 'income';

interface TypeSheetProps {
  readonly type: 'expense' | 'income';
  /** A type touched, other than the one of the form. */
  readonly onChoose: (type: ChosenType) => void;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
}

/**
 * The types of a new operation, from the title of its form, that of the form checked: « Dépense », « Remboursement » and « Revenu ». A receipt is
 * not a type but a way to fill an expense, from the card at the top of its form (decision `docs/decisions/import-de-ticket.md`). A native modal
 * dialog opened as it mounts, outside the form, which keeps what was typed.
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
  current,
  onClick,
  children,
}: {
  readonly name: string;
  readonly current: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <li>
      <button className={styles.row} type="button" {...(current ? { 'aria-current': true } : {})} onClick={onClick}>
        <TypeIcon>{children}</TypeIcon>
        <span className={styles.name}>{name}</span>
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
