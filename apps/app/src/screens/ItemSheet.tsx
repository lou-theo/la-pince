import { MAX_ITEM_DESCRIPTION_LENGTH, type Member, type MemberId } from '@la-pince/core';
import { type ReactNode, type SubmitEvent, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { type ItemDraft, typedCents } from '../model/operationForm.ts';
import { itemEach } from '../model/split.ts';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { Box, FieldError } from './FormFrame.tsx';
import sheet from './Me.module.css';
import { MemberGrid } from './MemberGrid.tsx';
import formStyles from './OperationForm.module.css';
import styles from './SplitStep.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { type GroupView, shortName as nameOf } from './view.ts';

interface ItemSheetProps {
  readonly view: GroupView;
  /** The members checked, the only ones a separate amount can be for. */
  readonly members: readonly Member[];
  readonly shortName: (id: MemberId) => string;
  /** What the sheet opens with: empty and for nobody for a new separate amount, as saved for one touched again. */
  readonly initial: ItemDraft;
  /** A new separate amount, whose members follow the switch until one is chosen; one touched again keeps its own, even none. */
  readonly isNew: boolean;
  /** On an expense to complete: it may be for nobody, left for someone to take. */
  readonly forNobody?: boolean;
  /** The amount entered when the discounts, this one as the sheet holds it included, reach it (`reachedByDiscounts`); none otherwise. */
  readonly reached: (item: ItemDraft) => number | undefined;
  /** A read line: where it was read (« Lu sur la capture 2 »); its label retouched, the sheet says the capture keeps the name read. */
  readonly read?: ReactNode;
  /** During an import: what the amount being typed makes of the total (« Avec 15,50 € : les lignes font le total. »), when it tells something. */
  readonly check?: (item: ItemDraft) => string | undefined;
  readonly onDone: (item: ItemDraft) => void;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
}

/**
 * A separate amount, in a sheet from the bottom, a native modal dialog opened as it mounts: an amount to pay or a discount, what it is (optional),
 * its amount, what it holds beyond its label (optional) and who shares it, among the members checked. « OK » keeps it, greyed until an amount above 0 reads, someone is chosen (unless it may be `forNobody`) and the
 * discounts stay under the amount entered; Escape or the backdrop leave it as it was. Rendered outside the form of the expense, so that Enter in its
 * fields validates the sheet, not the expense.
 */
export function ItemSheet({
  view,
  members,
  shortName,
  initial,
  isNew,
  forNobody = false,
  reached,
  read,
  check,
  onDone,
  onClosed,
}: ItemSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = { title: useId(), label: useId(), description: useId(), amount: useId() };
  const backdrop = useBackdropClose(dialog);
  const [draft, setDraft] = useState(initial);
  // Until a member is chosen by hand, a new discount is for every member checked and a new amount to pay for nobody (decision Import de ticket).
  const [chosen, setChosen] = useState(!isNew);
  const discount = draft.discount === true;
  // What the sheet holds reaches the form only at « OK »: a new version must not reload the page meanwhile.
  useHoldUpdate(true);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const cents = typedCents(draft.amount);
  // Only a discount is told here: an amount to pay changes the amount entered only when it is left empty, and the split's step tells it then.
  const total = discount ? reached(draft) : undefined;
  const ready = cents !== undefined && cents > 0 && (forNobody || draft.members.length > 0) && total === undefined;
  const unreadable = draft.amount.trim() !== '' && cents === undefined ? m.form_error_amount_invalid() : undefined;
  // Told under both fields, wider than the amount's own box.
  const reachError = unreadable !== undefined || total === undefined ? undefined : m.form_error_discounts({ amount: formatCents(total) });
  const amountError = unreadable ?? reachError;
  const each = eachText(view, draft);
  const said = check?.(draft);
  const choose = (picked: readonly MemberId[]) => {
    setChosen(true);
    setDraft({ ...draft, members: picked });
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // React carries an event out of a portal to the components around it: unstopped, this submit would save the expense.
    event.stopPropagation();
    if (ready) {
      onDone(draft);
      dialog.current?.close();
    }
  };
  return createPortal(
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={ids.title} onClose={onClosed} {...backdrop}>
      <form className={sheet.sheetContent} onSubmit={submit} noValidate>
        <span className={sheet.handle} aria-hidden="true" />
        <div className={sheet.sheetHead}>
          <h2 id={ids.title} className={sheet.sheetTitle}>
            {(discount ? m.form_discount_title : m.form_item_title)()}
          </h2>
          <button className={formStyles.sheetDone} type="submit" aria-disabled={!ready}>
            {m.form_payer_done()}
          </button>
        </div>
        <div className={styles.tabs} role="group" aria-label={m.form_item_kind()}>
          {([false, true] as const).map((value) => (
            <button
              key={String(value)}
              className={styles.tab}
              type="button"
              aria-pressed={discount === value}
              onClick={() => {
                setDraft({
                  ...(draft.id === undefined ? {} : { id: draft.id }),
                  ...(draft.common === undefined ? {} : { common: draft.common }),
                  label: draft.label,
                  ...(draft.description === undefined ? {} : { description: draft.description }),
                  amount: draft.amount,
                  members: chosen ? draft.members : value ? members.map((member) => member.id) : [],
                  ...(value ? { discount: true } : {}),
                  ...(draft.read === undefined ? {} : { read: draft.read }),
                });
              }}
            >
              {value ? m.form_item_discount() : m.form_item_to_pay()}
            </button>
          ))}
        </div>
        <div className={formStyles.top}>
          <Box id={ids.label} label={m.form_item_label()} error={undefined}>
            <input
              id={ids.label}
              className={formStyles.input}
              type="text"
              autoComplete="off"
              maxLength={100}
              value={draft.label}
              aria-labelledby={`${ids.label}-label`}
              onChange={(event) => {
                setDraft({ ...draft, label: event.target.value });
              }}
            />
          </Box>
          <Box id={ids.amount} label={m.form_amount()} error={unreadable} money>
            <input
              id={ids.amount}
              className={`${formStyles.input ?? ''} ${formStyles.money ?? ''} ${discount ? (styles.discountAmount ?? '') : ''}`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,00"
              value={draft.amount}
              aria-labelledby={`${ids.amount}-label`}
              {...(amountError === undefined ? {} : { 'aria-invalid': true, 'aria-describedby': `${ids.amount}-error` })}
              onChange={(event) => {
                setDraft({ ...draft, amount: event.target.value });
              }}
            />
          </Box>
        </div>
        <FieldError id={ids.amount} error={reachError} />
        <Box id={ids.description} label={m.form_item_description()} error={undefined}>
          <input
            id={ids.description}
            className={formStyles.input}
            type="text"
            autoComplete="off"
            maxLength={MAX_ITEM_DESCRIPTION_LENGTH}
            value={draft.description ?? ''}
            aria-labelledby={`${ids.description}-label`}
            onChange={(event) => {
              setDraft({ ...draft, description: event.target.value });
            }}
          />
        </Box>
        {read}
        {read !== undefined && draft.label.trim() !== initial.label.trim() ? (
          <p className={styles.discountHint}>{m.ticket_label_retouched()}</p>
        ) : null}
        {check === undefined ? null : (
          <p className={styles.sheetCheck} aria-live="polite">
            {said}
          </p>
        )}
        {discount ? <p className={styles.discountHint}>{m.form_discount_hint()}</p> : null}
        <div className={formStyles.splitHead}>
          <span className={formStyles.forWhom}>{m.form_item_for_whom({ count: String(draft.members.length) })}</span>
          <button
            className={formStyles.quick}
            type="button"
            onClick={() => {
              choose(members.map((member) => member.id));
            }}
          >
            {m.form_check_all()}
          </button>
          <button
            className={formStyles.quick}
            type="button"
            onClick={() => {
              choose([]);
            }}
          >
            {m.form_uncheck_all()}
          </button>
          <span className={formStyles.status} aria-live="polite">
            {each ?? ''}
          </span>
        </div>
        <div className={styles.itemGrid}>
          <MemberGrid
            view={view}
            members={members}
            checked={draft.members}
            shortName={shortName}
            onToggle={(member) => {
              // In the order of the grid, so that a separate amount saved again says its members as the grid shows them.
              choose(
                draft.members.includes(member)
                  ? draft.members.filter((candidate) => candidate !== member)
                  : members.flatMap((candidate) => (candidate.id === member || draft.members.includes(candidate.id) ? [candidate.id] : [])),
              );
            }}
          />
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

/**
 * What a separate amount says of each member's part, a hint rounded to the cent: « 9,33 € chacun », « 2,50 € de moins chacun » for a discount, and
 * « 10,00 € de moins pour Isidore » (« pour moi ») for a discount of a single member. None until its amount reads and someone shares it, nor
 * while each part rounds to 0.
 */
export function eachText(view: GroupView, item: ItemDraft): string | undefined {
  const each = itemEach(item.amount, item.members.length);
  if (each === undefined || each === 0) {
    return undefined;
  }
  const amount = formatCents(each);
  const [alone, ...others] = item.members;
  if (item.discount !== true) {
    return m.form_each({ amount });
  }
  return alone !== undefined && others.length === 0
    ? m.form_discount_for({ amount, name: nameOf(view, alone, 'object') })
    : m.operation_discount_each({ amount });
}
