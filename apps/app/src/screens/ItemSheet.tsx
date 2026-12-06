import type { Member, MemberId } from '@la-pince/core';
import { type ReactNode, type SubmitEvent, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { type ItemDraft, typedCents } from '../model/operationForm.ts';
import { itemEach } from '../model/split.ts';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { Box } from './FormFrame.tsx';
import sheet from './Me.module.css';
import { MemberGrid } from './MemberGrid.tsx';
import formStyles from './OperationForm.module.css';
import styles from './SplitStep.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import type { GroupView } from './view.ts';

interface ItemSheetProps {
  readonly view: GroupView;
  /** The members checked, the only ones a separate amount can be for. */
  readonly members: readonly Member[];
  readonly shortName: (id: MemberId) => string;
  /** What the sheet opens with: empty and for nobody for a new separate amount, as saved for one touched again. */
  readonly initial: ItemDraft;
  readonly onDone: (item: ItemDraft) => void;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
}

/**
 * A separate amount, in a sheet from the bottom, a native modal dialog opened as it mounts: what it is (optional), its amount and who shares it,
 * among the members checked. « OK » keeps it, greyed until an amount above 0 reads and someone is chosen; Escape or the backdrop leave it as it was.
 * Rendered outside the form of the expense, so that Enter in its fields validates the sheet, not the expense.
 */
export function ItemSheet({ view, members, shortName, initial, onDone, onClosed }: ItemSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = { title: useId(), label: useId(), amount: useId() };
  const backdrop = useBackdropClose(dialog);
  const [draft, setDraft] = useState(initial);
  // What the sheet holds reaches the form only at « OK »: a new version must not reload the page meanwhile.
  useHoldUpdate(true);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const cents = typedCents(draft.amount);
  const ready = cents !== undefined && cents > 0 && draft.members.length > 0;
  const amountError = draft.amount.trim() !== '' && cents === undefined ? m.form_error_amount_invalid() : undefined;
  const each = itemEach(draft.amount, draft.members.length);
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
            {(draft.discount === true ? m.form_discount_title : m.form_item_title)()}
          </h2>
          <button className={formStyles.sheetDone} type="submit" aria-disabled={!ready}>
            {m.form_payer_done()}
          </button>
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
          <Box id={ids.amount} label={m.form_amount()} error={amountError} money>
            <input
              id={ids.amount}
              className={`${formStyles.input ?? ''} ${formStyles.money ?? ''}`}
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
        <div className={formStyles.splitHead}>
          <span className={formStyles.forWhom}>{m.form_item_for_whom({ count: String(draft.members.length) })}</span>
          <button
            className={formStyles.quick}
            type="button"
            onClick={() => {
              setDraft({ ...draft, members: members.map((member) => member.id) });
            }}
          >
            {m.form_check_all()}
          </button>
          <button
            className={formStyles.quick}
            type="button"
            onClick={() => {
              setDraft({ ...draft, members: [] });
            }}
          >
            {m.form_uncheck_all()}
          </button>
          <span className={formStyles.status} aria-live="polite">
            {each === undefined || cents === 0 ? '' : m.form_each({ amount: formatCents(each) })}
          </span>
        </div>
        <div className={styles.itemGrid}>
          <MemberGrid
            view={view}
            members={members}
            checked={draft.members}
            shortName={shortName}
            onToggle={(member) => {
              setDraft({
                ...draft,
                // In the order of the grid, so that a separate amount saved again says its members as the grid shows them.
                members: draft.members.includes(member)
                  ? draft.members.filter((candidate) => candidate !== member)
                  : members.flatMap((candidate) => (candidate.id === member || draft.members.includes(candidate.id) ? [candidate.id] : [])),
              });
            }}
          />
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
