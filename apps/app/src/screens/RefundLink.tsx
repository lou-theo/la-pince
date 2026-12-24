import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { m } from '../i18n/paraglide/messages.js';
import { compactDay } from '../model/dates.ts';
import { iconOf } from '../model/emojiDisplay.ts';
import { isToComplete, type OperationView } from '../model/group.ts';
import { deletionsIn } from '../model/history.ts';
import { normalized } from '../model/listFilter.ts';
import { formatCents } from '../model/money.ts';
import type { FormState } from '../model/operationForm.ts';
import type { RefundableExpense } from '../model/refund.ts';
import sheet from '../styles/sheet.module.css';
import { OperationEmoji } from './EmojiGlyph.tsx';
import picker from './EmojiPicker.module.css';
import { SearchIcon } from './EmojiPicker.tsx';
import { CloseIcon } from './FormFrame.tsx';
import layout from './Layout.module.css';
import { SheetHead } from './MethodSheet.tsx';
import styles from './RefundLink.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import type { GroupView } from './view.ts';

interface RefundLinkProps {
  readonly view: GroupView;
  readonly state: FormState;
  /** The expenses of the group, the newest first. */
  readonly expenses: readonly RefundableExpense[];
  /** Those the title of the income looks like. */
  readonly offers: readonly RefundableExpense[];
  readonly today: string;
  readonly onLink: (expense: OperationView) => void;
  readonly onUnlink: () => void;
}

/**
 * The expense an income gives money back on, under its title (decision `docs/decisions/revenus.md`): those that look like it, a touch away, and the way
 * to the others; once chosen, one line that names it, says what is left to give back and takes it off. Nothing on a group without an expense.
 */
export function RefundLink({ view, state, expenses, offers, today, onLink, onUnlink }: RefundLinkProps): ReactNode {
  const titleId = useId();
  const [searching, setSearching] = useState(false);
  const section = useRef<HTMLElement>(null);
  // The control touched goes away with the choice: the focus goes to what takes its place.
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) {
      moved.current = false;
      section.current?.querySelector<HTMLElement>('[tabindex], button')?.focus();
    }
  }, [state.refundOf]);
  const link = (expense: OperationView) => {
    moved.current = true;
    onLink(expense);
  };
  if (state.refundOf !== undefined) {
    return (
      <section ref={section} className={styles.chosen}>
        <Chosen view={view} state={state} chosen={expenses.find(({ expense }) => expense.id === state.refundOf)} />
        <button
          className={layout.iconButton}
          type="button"
          aria-label={m.form_refund_remove()}
          onClick={() => {
            moved.current = true;
            onUnlink();
          }}
        >
          <CloseIcon />
        </button>
      </section>
    );
  }
  if (expenses.length === 0) {
    return null;
  }
  const icon = iconOf(view.icon, view.groupEmoji);
  return (
    <section ref={section} className={styles.link} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.question}>
        {m.form_refund_title()}
      </h2>
      <div className={styles.offers}>
        {offers.map(({ expense, title }) => {
          const amount = formatCents(expense.effect.total);
          const twin = offers.some((other) => other.expense.id !== expense.id && other.title === title);
          return (
            <button
              key={expense.id}
              className={styles.offer}
              type="button"
              onClick={() => {
                link(expense);
              }}
            >
              <span className={styles.offerEmoji}>
                <OperationEmoji operation={expense} view={view} icon={icon} />
              </span>
              <span className={styles.offerText}>
                {twin ? m.form_refund_offer_day({ title, day: compactDay(expense.date, today), amount }) : m.form_refund_offer({ title, amount })}
              </span>
            </button>
          );
        })}
        <button
          className={styles.offer}
          type="button"
          aria-haspopup="dialog"
          onClick={() => {
            setSearching(true);
          }}
        >
          <SearchIcon />
          {offers.length === 0 ? m.form_refund_choose() : m.form_refund_other()}
        </button>
      </div>
      {searching ? (
        <ExpenseSheet
          view={view}
          expenses={expenses}
          today={today}
          onChoose={link}
          onClosed={() => {
            setSearching(false);
          }}
        />
      ) : null}
    </section>
  );
}

/** « Pour « Chalet », reste 120,00 € », or what became of an expense the phone does not know, that is to complete, or that left while the form was open. */
function Chosen({ view, state, chosen }: { readonly view: GroupView; readonly state: FormState; readonly chosen: RefundableExpense | undefined }) {
  const deletion = chosen === undefined && state.refundOf !== undefined ? deletionsIn(view.history, view.outbox)(state.refundOf) : undefined;
  const waiting = view.alive.filter(isToComplete).find((expense) => expense.id === state.refundOf);
  const title = chosen?.title ?? waiting?.title ?? deletion?.title ?? state.income?.expense?.title;
  const expense = chosen?.expense ?? waiting;
  if (title === undefined) {
    return (
      <p className={styles.chosenText} tabIndex={-1}>
        {m.operation_refund_of_unknown()}
      </p>
    );
  }
  return (
    <>
      {expense === undefined ? null : (
        <span className={styles.chosenEmoji}>
          <OperationEmoji operation={expense} view={view} icon={iconOf(view.icon, view.groupEmoji)} />
        </span>
      )}
      <p className={styles.chosenText} tabIndex={-1}>
        <strong>{m.form_refund_chosen({ title })}</strong>
        {chosen === undefined
          ? (waiting === undefined ? m.form_refund_gone : m.form_refund_waiting)()
          : chosen.left === 0
            ? m.form_refund_chosen_wholly()
            : m.form_refund_left({ amount: formatCents(chosen.left) })}
        {waiting === undefined ? null : <span className={styles.gone}>{m.form_refund_waiting_text()}</span>}
        {deletion === undefined ? null : <span className={styles.gone}>{m.form_refund_gone_text()}</span>}
      </p>
    </>
  );
}

/**
 * Every expense of the group, the newest first, to choose the one an income gives money back on, found by its title. One wholly given back is greyed and
 * says so, and may still be chosen: more than its amount may come back. A native modal dialog opened as it mounts, outside the form.
 */
function ExpenseSheet({
  view,
  expenses,
  today,
  onChoose,
  onClosed,
}: {
  readonly view: GroupView;
  readonly expenses: readonly RefundableExpense[];
  readonly today: string;
  readonly onChoose: (expense: OperationView) => void;
  readonly onClosed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = { title: useId(), search: useId() };
  const backdrop = useBackdropClose(dialog);
  const [query, setQuery] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => {
    dialog.current?.close();
  };
  const search = normalized(query);
  const found = expenses.filter(({ title }) => normalized(title).includes(search));
  const icon = iconOf(view.icon, view.groupEmoji);
  return createPortal(
    <dialog ref={dialog} className={`${sheet.sheet ?? ''} ${picker.sheet ?? ''}`} aria-labelledby={ids.title} onClose={onClosed} {...backdrop}>
      <div className={picker.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <SheetHead id={ids.title} onClose={close}>
          {m.form_refund_title()}
        </SheetHead>
        <div className={picker.search}>
          <SearchIcon />
          <label className={layout.visuallyHidden} htmlFor={ids.search}>
            {m.form_refund_search()}
          </label>
          <input
            id={ids.search}
            className={picker.searchInput}
            type="search"
            autoComplete="off"
            enterKeyHint="search"
            placeholder={m.form_refund_search()}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </div>
        {found.length === 0 ? (
          <p className={layout.muted}>{m.form_refund_search_none()}</p>
        ) : (
          <ul className={`${picker.list ?? ''} ${styles.expenses ?? ''}`}>
            {found.map(({ expense, title, left }) => (
              <li key={expense.id}>
                <button
                  className={styles.expense}
                  type="button"
                  data-refunded={left === 0}
                  onClick={() => {
                    onChoose(expense);
                    close();
                  }}
                >
                  <span className={styles.expenseEmoji}>
                    <OperationEmoji operation={expense} view={view} icon={icon} />
                  </span>
                  <span className={styles.expenseText}>
                    <span className={styles.expenseTitle}>{title}</span>
                    <span className={styles.expenseDay}>
                      {compactDay(expense.date, today)}
                      {left === 0 ? (
                        <>
                          {' · '}
                          <span className={styles.refunded}>{m.form_refund_wholly()}</span>
                        </>
                      ) : null}
                    </span>
                  </span>
                  <span className={styles.expenseAmount}>{formatCents(expense.effect.total)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </dialog>,
    document.body,
  );
}
