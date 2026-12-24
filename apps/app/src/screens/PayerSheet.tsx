import type { Member, MemberId } from '@la-pince/core';
import { type ReactNode, type RefObject, useId, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { centsToInput, formatCents } from '../model/money.ts';
import {
  type CoPayerError,
  type FormAction,
  type FormErrors,
  type FormState,
  paidDiscounts,
  payerRest,
  payersOf,
  payersTotal,
  reachedByDiscounts,
} from '../model/operationForm.ts';
import sheet from '../styles/sheet.module.css';
import { Avatar } from './Avatar.tsx';
import { Case, CloseIcon, invalid } from './FormFrame.tsx';
import layout from './Layout.module.css';
import { MemberGrid } from './MemberGrid.tsx';
import styles from './OperationForm.module.css';
import split from './SplitStep.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { type GroupView, memberOf, payerNames } from './view.ts';

/** What the form says of who paid an expense, or of who received an income. */
const payerWords = ({ kind }: FormState) => (kind === 'income' ? RECEIVER_WORDS : PAYER_WORDS);
const PAYER_WORDS = {
  title: m.form_payer,
  several: m.form_several_payers,
  whoWhat: m.form_who_paid_what,
  rest: m.form_payer_rest,
  remove: m.form_payer_remove,
  amountOf: m.form_paid_by_amount,
  required: m.form_error_payer_required,
  makeTotal: m.form_error_copayers_total,
  over: m.form_error_copayers_over,
  makePaid: m.form_error_copayers_paid,
  overPaid: m.form_error_copayers_over_paid,
};
type PayerWords = typeof PAYER_WORDS;
const RECEIVER_WORDS: PayerWords = {
  title: m.form_receiver,
  several: m.form_several_receivers,
  whoWhat: m.form_who_received_what,
  rest: m.form_receiver_rest,
  remove: m.form_receiver_remove,
  amountOf: m.form_received_by_amount,
  required: m.form_error_receiver_required,
  makeTotal: m.form_error_receivers_total,
  over: m.form_error_receivers_over,
  makePaid: m.form_error_receivers_paid,
  overPaid: m.form_error_receivers_over_paid,
};

/** « Payé par », or « Reçu par » of an income, in its box, which opens the sheet (`PayerSheet`), with the errors of the payers. */
export function PayerCase({
  id,
  view,
  state,
  errors,
  opener,
  onOpen,
}: {
  readonly id: string;
  readonly view: GroupView;
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly opener: RefObject<HTMLButtonElement | null>;
  readonly onOpen: () => void;
}): ReactNode {
  const payers = payersOf(state);
  const message = payerError(errors, state, view);
  return (
    <Case id={id} label={payerWords(state).title()} value={payers.length === 0 ? m.form_choose() : payerNames(view, payers)} error={message}>
      <button
        ref={opener}
        className={styles.overlay}
        type="button"
        aria-haspopup="dialog"
        aria-labelledby={`${id}-label ${id}-value`}
        {...invalid(id, message)}
        onClick={onOpen}
      />
    </Case>
  );
}

interface PayerSheetProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly opener: RefObject<HTMLButtonElement | null>;
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly shortName: (id: MemberId) => string;
  readonly dispatch: (action: FormAction) => void;
  /** Whether several payers are chosen: avatars toggle, and each payer has a line of amount. */
  readonly multiple: boolean;
  readonly onMultiple: () => void;
}

/**
 * Who paid, a sheet from the bottom over the form, a native modal dialog: a touch on an avatar picks them and closes it; « OK », Escape or a touch
 * on the backdrop leave the payer as it was. « Plusieurs payeurs » turns it to several: each touch adds or takes away a payer, the first paying what
 * the amounts typed for the others leave of the total.
 */
export function PayerSheet({ dialog, opener, view, members, state, errors, shortName, dispatch, multiple, onMultiple }: PayerSheetProps): ReactNode {
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const done = useRef<HTMLButtonElement>(null);
  const payers = payersOf(state);
  const words = payerWords(state);
  const close = () => {
    dialog.current?.close();
  };
  return (
    <dialog
      ref={dialog}
      className={sheet.sheet}
      aria-labelledby={titleId}
      onClose={() => {
        // Browsers give the focus back to the case by themselves; a test environment may not.
        opener.current?.focus();
      }}
      {...backdrop}
    >
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <div className={sheet.sheetHead}>
          <h2 id={titleId} className={sheet.sheetTitle}>
            {words.title()}
          </h2>
          <button ref={done} className={styles.sheetDone} type="button" onClick={close}>
            {m.form_payer_done()}
          </button>
        </div>
        <MemberGrid
          view={view}
          members={members}
          checked={payers}
          shortName={shortName}
          onToggle={(member) => {
            if (multiple) {
              dispatch({ type: 'togglePayer', member });
            } else {
              dispatch({ type: 'payer', member });
              close();
            }
          }}
        />
        {multiple ? (
          <PayerLines view={view} state={state} errors={errors} shortName={shortName} dispatch={dispatch} />
        ) : (
          <button
            className={styles.morePayers}
            type="button"
            onClick={() => {
              onMultiple();
              // The link goes away: the focus stays in the sheet.
              done.current?.focus();
            }}
          >
            {words.several()}
          </button>
        )}
      </div>
    </dialog>
  );
}

/** Who paid what: the first payer pays the rest of the total, shown grey and never typed; each other payer types their amount. */
function PayerLines({
  view,
  state,
  errors,
  shortName,
  dispatch,
}: {
  readonly view: GroupView;
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly shortName: (id: MemberId) => string;
  readonly dispatch: (action: FormAction) => void;
}) {
  const ids = { rest: useId() };
  const words = payerWords(state);
  const total = payersTotal(state);
  const rest = payerRest(state);
  // The others pay the whole total or more: the first would pay nothing, which an entry refuses; said at once, as an amount above the total is.
  // Discounts that take the whole amount are told on the split's step: what the co-payers pay of a paid amount at 0 or below says nothing.
  const over = state.coPayers.length > 0 && rest !== undefined && rest <= 0 && reachedByDiscounts(state) === undefined;
  const restMessage = over ? othersMessage(rest, state) : undefined;
  return (
    <>
      <div className={styles.payersHead}>
        <h3 className={styles.payersTitle}>{words.whoWhat()}</h3>
        {total === undefined ? null : <span>{m.form_payers_total({ amount: formatCents(total) })}</span>}
      </div>
      <ul className={`${split.lines ?? ''} ${styles.payerLines ?? ''}`}>
        {state.payer === undefined ? null : (
          <li className={split.line}>
            <Avatar member={memberOf(view, state.payer)} view={view} />
            <span className={split.name}>{shortName(state.payer)}</span>
            <output
              className={`${split.amount ?? ''} ${styles.rest ?? ''}`}
              aria-label={words.rest({ name: view.nameOf(state.payer) })}
              data-over={over}
              {...(restMessage === undefined ? {} : { 'aria-describedby': `${ids.rest}-error` })}
            >
              {rest === undefined ? '' : centsToInput(Math.max(0, rest))}
            </output>
            {restMessage === undefined ? null : (
              <p id={`${ids.rest}-error`} className={`${layout.error ?? ''} ${split.lineError ?? ''}`}>
                {restMessage}
              </p>
            )}
          </li>
        )}
        {state.coPayers.map((coPayer) => (
          <CoPayerLine
            key={coPayer.member}
            view={view}
            member={coPayer.member}
            amount={coPayer.amount}
            words={words}
            error={errors.coPayers?.[coPayer.member]}
            shortName={shortName}
            dispatch={dispatch}
          />
        ))}
      </ul>
    </>
  );
}

function CoPayerLine({
  view,
  member,
  amount,
  words,
  error,
  shortName,
  dispatch,
}: {
  readonly view: GroupView;
  readonly member: MemberId;
  readonly amount: string;
  readonly words: PayerWords;
  readonly error: CoPayerError | undefined;
  readonly shortName: (id: MemberId) => string;
  readonly dispatch: (action: FormAction) => void;
}) {
  const inputId = useId();
  const name = view.nameOf(member);
  const message = error === undefined ? undefined : coPayerLineMessages[error]();
  return (
    <li className={split.line}>
      <Avatar member={memberOf(view, member)} view={view} />
      <span className={split.name}>{shortName(member)}</span>
      <button
        className={layout.iconButton}
        type="button"
        aria-label={words.remove({ name })}
        onClick={() => {
          dispatch({ type: 'togglePayer', member });
        }}
      >
        <CloseIcon />
      </button>
      <input
        id={inputId}
        className={split.amount}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        aria-label={words.amountOf({ name })}
        value={amount}
        data-fixed={amount.trim() !== ''}
        {...invalid(inputId, message)}
        onChange={(event) => {
          dispatch({ type: 'coPayerAmount', member, value: event.target.value });
        }}
      />
      {message === undefined ? null : (
        <p id={`${inputId}-error`} className={`${layout.error ?? ''} ${split.lineError ?? ''}`}>
          {message}
        </p>
      )}
    </li>
  );
}

/**
 * What the others' amounts do to the first payer's: they make the total, or go over it by `-rest`; beside discounts, what was paid, which a discount
 * typed on the split's step may have brought under the co-payers' amounts.
 */
function othersMessage(rest: number, state: FormState): string {
  const words = payerWords(state);
  const paid = paidDiscounts(state) > 0 ? payersTotal(state) : undefined;
  if (paid !== undefined && paid > 0) {
    return rest < 0 ? words.overPaid({ amount: formatCents(-rest), paid: formatCents(paid) }) : words.makePaid({ paid: formatCents(paid) });
  }
  return rest < 0 ? words.over({ amount: formatCents(-rest) }) : words.makeTotal();
}

const coPayerCaseMessages: Record<CoPayerError, (inputs: { name: string }) => string> = {
  missing: m.form_error_copayer_missing,
  invalid: m.form_error_copayer_invalid,
  zero: m.form_error_copayer_zero,
};

const coPayerLineMessages: Record<CoPayerError, () => string> = {
  missing: m.form_error_member_missing,
  invalid: m.form_error_member_amount,
  zero: m.form_error_copayer_line_zero,
};

/** What the case « Payé par » says of its errors: nobody chosen, the amount of a co-payer, or co-payers who pay the whole total. */
function payerError(errors: FormErrors, state: FormState, view: GroupView): string | undefined {
  if (errors.payer === 'required') {
    return payerWords(state).required();
  }
  for (const { member } of state.coPayers) {
    const code = errors.coPayers?.[member];
    if (code !== undefined) {
      return coPayerCaseMessages[code]({ name: view.nameOf(member) });
    }
  }
  const rest = payerRest(state);
  return errors.payer === 'nothing_left' && rest !== undefined ? othersMessage(rest, state) : undefined;
}
