import { MAX_ENTRY_ITEMS, type Member, type MemberId } from '@la-pince/core';
import { type ReactNode, useId, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { shortDay } from '../model/dates.ts';
import { owedTo } from '../model/group.ts';
import { centsToInput, formatCents, signedCentsText } from '../model/money.ts';
import {
  completionIn,
  type FormAction,
  type FormErrors,
  type FormState,
  itemChanged,
  type ItemDraft,
  type ItemError,
  type LineError,
  paidDiscounts,
  payersOf,
  payersTotal,
  previewEffect,
  previewShares,
  provisionalEffect,
  shareOf,
  typedCents,
  typedOf,
  typedSum,
  typedTotal,
  weightHundredthsOf,
  weightOf,
} from '../model/operationForm.ts';
import { type SplitHeading, splitHeading, type SplitSummary, splitSummary, takesItems } from '../model/split.ts';
import type { TicketCaptures } from '../model/ticketCaptures.ts';
import { type DishesHeading, dishesHeading, type TicketAction, totalBanner } from '../model/ticketImport.ts';
import { Avatar } from './Avatar.tsx';
import { AvatarStack, UnknownMember } from './AvatarStack.tsx';
import { CaptureViewing } from './CaptureViewer.tsx';
import { CloseIcon, invalid } from './FormFrame.tsx';
import { eachText } from './ItemSheet.tsx';
import layout from './Layout.module.css';
import { LineSheet, type OpenItem } from './LineSheet.tsx';
import styles from './SplitStep.module.css';
import { SplitBand } from './TicketBand.tsx';
import type { MissingCapture } from './useKeptCaptures.ts';
import { type GroupView, payerNames, shortName as nameOf } from './view.ts';
import { discountsText, missingText, waitingText } from './WaitingLine.tsx';

interface SplitStepProps {
  readonly view: GroupView;
  /** Members of the group in the order of « Pour qui »; the step shows those checked. */
  readonly members: readonly Member[];
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly dispatch: (action: TicketAction) => void;
  readonly shortName: (id: MemberId) => string;
  /** The day against which the reminder says « aujourd’hui ». */
  readonly today: string;
  /** Back to the expense's step, as the arrow of the band. */
  readonly onBack: () => void;
  /** The captures of an expense with a receipt, whose split has neither tabs nor lines typed by hand (decision of the import, point 6). */
  readonly receipt?: SplitReceipt;
  /** An expense to complete as it opened: the separate amounts changed since stand out. */
  readonly opened?: FormState;
}

interface SplitReceipt {
  readonly captures: TicketCaptures;
  readonly picture: (key: string) => string | undefined;
  /** Opens the gallery for one more capture; none, no capture can be added. */
  readonly onAdd?: () => void;
  /** Takes a capture out from the viewer, the order then read again on those left; none, no capture can be taken out. */
  readonly onRemove?: (key: string) => void;
  /** Captures kept with a saved expense: why one is not shown whole. */
  readonly missing?: (key: string) => MissingCapture | undefined;
  /** Whether a capture can be taken out, when some can and others cannot; none, every one when `onRemove` is there. */
  readonly removable?: (key: string) => boolean;
  /** « Prendre Y » in the band: captures added to a saved expense are read on this step, the amount read with them. */
  readonly onTakeAmount?: () => void;
  /**
   * The band of the expense's step while a capture added here is read, or the reading stopped or paused: the lines wait for the order read on
   * every capture, untouchable meanwhile, a reading changing the places of the sheet's line.
   */
  readonly reading?: ReactNode;
}

/**
 * The split's step: a reminder of the expense that leads back to it, then a tab of amounts (typed amounts fixed, the others' share computed as a
 * placeholder) and a tab of shares (a number of shares for each member, their amount beside), only the active one being saved. Separate amounts,
 * common to both tabs, come first; beside them each line shows the member's whole share, the cents saved, a line's own part of it not being a
 * whole number of cents. An expense to complete has no tabs: its members take its separate amounts, their parts folded under them, or type an amount.
 */
export function SplitStep({ view, members, state, errors, dispatch, shortName, today, onBack, receipt, opened = state }: SplitStepProps): ReactNode {
  const ids = { panel: useId(), heading: useId(), gap: useId(), tooMany: useId() };
  const [openItem, setOpenItem] = useState<OpenItem>();
  // The viewer of the captures, on capture `capture` of the band: from the band, or from the sheet of a read line, over it and untouchable.
  const [viewing, setViewing] = useState<{ readonly capture: number; readonly overSheet: boolean }>();
  // Back to a plain split, the viewer has nothing left to show: a new import opens without it.
  if (receipt === undefined && viewing !== undefined) {
    setViewing(undefined);
  }
  const addButton = useRef<HTMLButtonElement>(null);
  const chosen = members.filter((member) => state.checked.includes(member.id));
  const weights = state.mode === 'weights';
  const income = state.kind === 'income';
  const withItems = state.items.length > 0;
  const effect = provisionalEffect(state);
  // What a member is owed counts what they paid, which the provisional effect leaves to the payer alone: co-payers count once the form reads.
  const paid = previewEffect(state) ?? effect;
  const heading = splitHeading(state);
  const toComplete = state.toComplete === true;
  const missing = completionIn(state)?.missing ?? [];
  // « Part de chacun » in place of the members' lines: on an import, or when the separate amounts are what each one takes.
  const folded = toComplete ? takesItems(opened, state) : receipt !== undefined;
  const lineErrors = errors.lines ?? {};
  const itemErrors = errors.items ?? {};
  // A whole-split error, or a separate amount in error, is told above the lines or on its own line, which the focus reaches through the panel.
  const itemErrorIds = state.items.flatMap((_, index) => (itemErrors[index] === undefined ? [] : [`${ids.panel}-item-${String(index)}-error`]));
  const gapError = receipt !== undefined && errors.split === 'over';
  const describedBy = [
    ...((errors.split === 'over' && receipt === undefined) || errors.split === 'unassigned' || errors.split === 'discounts_reach_total'
      ? [ids.heading]
      : []),
    ...(gapError ? [ids.gap] : []),
    ...(errors.split === 'too_many_items' ? [ids.tooMany] : []),
    ...itemErrorIds,
    // Folded, the members' lines are in « Part de chacun », which says their errors.
    ...(!folded ? [] : chosen.flatMap((member) => (lineErrors[member.id] === undefined ? [] : [`${ids.panel}-line-${member.id}-error`]))),
  ];
  // Without a total typed, the amounts typed make it; a total in error is told on the expense's step, and not replaced here by their sum.
  const total = state.amount.trim() === '' && !toComplete ? typedSum(state) : typedTotal(state);
  const payers = payersOf(state);
  const payer = payers.length === 0 ? undefined : payerNames(view, payers, 'object');
  // Beside discounts, the reminder says what was paid, the amount entered of its title less the discounts.
  const paidAmount = paidDiscounts(state) > 0 ? payersTotal(state) : undefined;
  const over = heading?.kind === 'over';
  const discountsOver = heading?.kind === 'discounts';
  // On an import the band says the state of the total and « Part de chacun » the rest: the heading stays only to tell what forbids to save.
  const headingShown = receipt === undefined || heading?.kind === 'discounts' || heading?.kind === 'unassigned' || (toComplete && !over);

  const tabs = receipt === undefined && !toComplete;
  // On an expense to complete whose members take the separate amounts, above these: under a long list, what is missing would be out of sight.
  const headingAbove = toComplete && folded;
  const headingRow = headingShown ? (
    <div className={styles.headingRow}>
      <Heading id={ids.heading} view={view} heading={heading} state={state} dispatch={dispatch} />
      {withItems && !folded && (toComplete ? heading === undefined : heading?.kind !== 'unassigned') ? (
        <span className={styles.totalColumn} aria-hidden="true">
          {m.form_total_column()}
        </span>
      ) : null}
    </div>
  ) : null;

  return (
    <div className={styles.step}>
      <button className={styles.reminder} type="button" onClick={onBack}>
        <span className={styles.reminderText}>
          <span className={styles.reminderTitle}>
            {state.title.trim() === '' ? m.form_untitled() : state.title.trim()}
            {total === undefined ? null : ` · ${formatCents(total)}`}
          </span>
          {payer === undefined ? null : (
            <span className={styles.reminderMeta}>
              {paidAmount === undefined || paidAmount <= 0
                ? (income ? m.form_reminder_received : m.form_reminder_paid)({ name: payer, day: shortDay(state.date, today) })
                : (income ? m.form_reminder_received_amount : m.form_reminder_paid_amount)({
                    amount: formatCents(paidAmount),
                    name: payer,
                    day: shortDay(state.date, today),
                  })}
            </span>
          )}
        </span>
        <AvatarStack members={chosen} view={view} />
      </button>
      {receipt === undefined
        ? null
        : (receipt.reading ?? (
            <SplitBand
              captures={receipt.captures}
              picture={receipt.picture}
              photos={view.edit.photos}
              state={state}
              {...(receipt.onAdd === undefined ? {} : { onAdd: receipt.onAdd })}
              {...(receipt.onTakeAmount === undefined ? {} : { onTakeAmount: receipt.onTakeAmount })}
              onView={(capture) => {
                setViewing({ capture, overSheet: false });
              }}
              gapError={gapError}
              errorId={ids.gap}
            />
          ))}
      {tabs ? (
        <div className={styles.tabs} role="tablist">
          {(['amounts', 'weights'] as const).map((mode) => (
            <button
              key={mode}
              className={styles.tab}
              type="button"
              role="tab"
              aria-selected={state.mode === mode}
              aria-controls={ids.panel}
              onClick={() => {
                dispatch({ type: 'tab', mode });
              }}
            >
              {mode === 'amounts' ? m.form_tab_amounts() : m.form_tab_weights()}
            </button>
          ))}
        </div>
      ) : null}
      <fieldset
        id={ids.panel}
        className={styles.panel}
        disabled={receipt?.reading !== undefined}
        {...(tabs ? { role: 'tabpanel' } : {})}
        {...(describedBy.length > 0 ? { 'aria-describedby': describedBy.join(' '), tabIndex: -1 } : {})}
      >
        <legend className={layout.visuallyHidden}>{m.form_split_title()}</legend>
        <button
          ref={addButton}
          className={styles.addItem}
          type="button"
          onClick={() => {
            setOpenItem({ index: undefined, draft: { label: '', amount: '', members: [] }, opener: addButton.current });
          }}
        >
          <span aria-hidden="true">+ </span>
          {m.form_add_item()}
        </button>
        {errors.split === 'too_many_items' ? (
          <p id={ids.tooMany} className={layout.error}>
            {m.form_error_too_many_items({ max: String(MAX_ENTRY_ITEMS), count: String(state.items.length - MAX_ENTRY_ITEMS) })}
          </p>
        ) : null}
        <Dishes heading={dishesHeading(state)} dispatch={dispatch} />
        {headingAbove && heading !== undefined ? headingRow : null}
        {withItems ? (
          <ul className={styles.items} aria-label={m.operation_items()}>
            {state.items.map((item, index) => (
              <ItemLine
                // eslint-disable-next-line react-x/no-array-index-key -- the rank is a separate amount's identity: saved as the order, and nothing else tells two apart.
                key={index}
                view={view}
                members={members}
                item={item}
                // On an import no line is marked over the total, none being told the wrong one (decision of the import, point 11).
                over={item.discount === true ? discountsOver && item.members.length > 0 : over && receipt === undefined}
                errorId={`${ids.panel}-item-${String(index)}-error`}
                error={itemErrors[index]}
                leaves={state.kind === 'expense'}
                changed={toComplete && itemChanged(opened, item)}
                onOpen={(opener) => {
                  // A read line opened is retouched: a later reading keeps it as it is.
                  if (item.read !== undefined) {
                    dispatch({ type: 'openItem', index });
                  }
                  setOpenItem({ index, draft: item, opener });
                }}
                onRemove={() => {
                  dispatch({ type: 'removeItem', index });
                  addButton.current?.focus();
                }}
              />
            ))}
          </ul>
        ) : null}
        {headingAbove ? null : headingRow}
        {!folded ? null : (
          <Shares
            view={view}
            chosen={chosen}
            state={state}
            effect={effect}
            missing={missing}
            paid={paid}
            shortName={shortName}
            errorId={(member) => `${ids.panel}-line-${member}-error`}
            lineErrors={lineErrors}
            dispatch={dispatch}
          />
        )}
        {!folded ? (
          <ul className={styles.lines}>
            {chosen.map((member) => {
              const share = shareOf(effect, member.id);
              const owed = paid === undefined || missing.includes(member.id) ? 0 : owedTo(paid, member.id);
              const name = view.nameOf(member.id);
              const error = lineMessage(lineErrors[member.id], weights);
              return weights ? (
                <WeightLine
                  key={member.id}
                  view={view}
                  member={member}
                  state={state}
                  shortName={shortName}
                  share={share}
                  owed={owed}
                  error={error}
                  dispatch={dispatch}
                />
              ) : (
                <AmountLine
                  key={member.id}
                  view={view}
                  member={member}
                  state={state}
                  shortName={shortName}
                  share={share}
                  missing={missing.includes(member.id)}
                  owed={owed}
                  over={over}
                  error={error}
                  dispatch={dispatch}
                  name={name}
                />
              );
            })}
          </ul>
        ) : null}
      </fieldset>
      {openItem === undefined ? null : (
        <LineSheet
          view={view}
          members={chosen}
          shortName={shortName}
          state={state}
          dispatch={dispatch}
          open={openItem}
          {...(receipt === undefined
            ? {}
            : {
                receipt,
                onView: (capture: number) => {
                  setViewing({ capture, overSheet: true });
                },
              })}
          onClosed={() => {
            setOpenItem(undefined);
          }}
        />
      )}
      {receipt === undefined || viewing === undefined ? null : (
        <CaptureViewing
          view={view}
          members={chosen}
          shortName={shortName}
          state={state}
          dispatch={dispatch}
          receipt={receipt}
          today={today}
          start={viewing.capture}
          readOnly={viewing.overSheet}
          onClosed={() => {
            setViewing(undefined);
          }}
        />
      )}
    </div>
  );
}

/**
 * A separate amount: who shares it, what it is and its description, each one's part and its amount, in the accent colour for a discount; a touch opens it again, the
 * cross takes it away. `over` marks it: an amount to pay beyond the total, or a discount once the discounts reach the amount entered.
 */
function ItemLine({
  view,
  members,
  item,
  over,
  errorId,
  error,
  leaves,
  changed,
  onOpen,
  onRemove,
}: {
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly item: ItemDraft;
  readonly over: boolean;
  readonly errorId: string;
  readonly error: ItemError | undefined;
  /** On an expense, one for nobody is left for someone to take, read or typed, a discount included. */
  readonly leaves: boolean;
  readonly changed: boolean;
  readonly onOpen: (opener: HTMLElement) => void;
  readonly onRemove: () => void;
}) {
  const name = item.label.trim() === '' ? m.operation_item_unnamed() : item.label.trim();
  const description = (item.description ?? '').trim();
  const cents = typedCents(item.amount);
  const each = eachText(view, item);
  const sharing = members.filter((member) => item.members.includes(member.id));
  const toAssign = item.members.length === 0 && leaves;
  return (
    <li className={styles.item} data-changed={changed}>
      <button
        className={styles.itemOpen}
        type="button"
        {...(error === undefined ? {} : { 'aria-describedby': errorId })}
        onClick={(event) => {
          onOpen(event.currentTarget);
        }}
      >
        <span className={styles.itemLabel}>
          <span className={item.label.trim() === '' ? styles.itemUnnamed : styles.itemName}>{name}</span>
          {description === '' ? null : <span className={styles.itemDescription}>{description}</span>}
        </span>
        <span className={styles.itemWho}>
          {toAssign ? (
            <>
              <UnknownMember />
              <span className={styles.toAssign}>{m.ticket_to_assign()}</span>
            </>
          ) : (
            <AvatarStack members={sharing} view={view} />
          )}
          {each === undefined ? null : <span className={styles.itemEach}>{each}</span>}
          {item.discount === true ? (
            <>
              {' '}
              <span className={styles.discountTag}>{m.operation_discount()}</span>
            </>
          ) : null}
        </span>
        <span className={styles.itemAmount} data-discount={item.discount === true} data-over={over} data-invalid={error !== undefined}>
          {cents === undefined ? item.amount : centsToInput(cents)}
        </span>
      </button>
      <button
        className={layout.iconButton}
        type="button"
        aria-label={(item.discount === true ? m.form_discount_remove : m.form_item_remove)({ name })}
        onClick={onRemove}
      >
        <CloseIcon />
      </button>
      {error === undefined ? null : (
        <p id={errorId} className={`${layout.error ?? ''} ${styles.lineError ?? ''}`}>
          {toAssign && error === 'empty' ? m.form_error_item_to_assign() : itemMessage(error)}
        </p>
      )}
    </li>
  );
}

function AmountLine({
  view,
  member,
  state,
  shortName,
  share,
  missing,
  owed,
  over,
  error,
  dispatch,
  name,
}: {
  readonly view: GroupView;
  readonly member: Member;
  readonly state: FormState;
  readonly shortName: (id: MemberId) => string;
  /** The member's share in the split as it stands: a placeholder until an amount is typed, or beside the line once there are separate amounts. */
  readonly share: number | undefined;
  /** On an expense to complete, the member has nothing of their own yet. */
  readonly missing: boolean;
  readonly owed: number;
  /** Whether the typed amounts go over the total, which marks them. */
  readonly over: boolean;
  readonly error: string | undefined;
  readonly dispatch: (action: FormAction) => void;
  readonly name: string;
}) {
  const inputId = useId();
  const typed = typedOf(state, member.id) !== '';
  const withItems = state.items.length > 0;
  // The share of a line left empty, grey: what is saved unless an amount is typed; 0 when the typed amounts leave nothing. Beside separate amounts
  // a line's part is a fraction of a cent, never saved: the whole share is beside the line, and the empty field shows nothing.
  // On an expense to complete, it is saved as nothing yet.
  const toComplete = state.toComplete === true;
  const placeholder =
    withItems || toComplete ? '' : share === undefined ? (typedTotal(state) === undefined ? '' : centsToInput(0)) : centsToInput(share);
  return (
    <li className={styles.line}>
      <Avatar member={member} view={view} />
      <MemberName income={state.kind === 'income'} id={member.id} shortName={shortName} owed={owed} mine={member.id === view.me} missing={missing} />
      {typed ? (
        <button
          className={layout.iconButton}
          type="button"
          aria-label={(toComplete ? m.form_amount_remove : m.form_release)({ name })}
          onClick={() => {
            dispatch({ type: 'release', member: member.id });
          }}
        >
          <CloseIcon />
        </button>
      ) : null}
      <input
        id={inputId}
        className={styles.amount}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        aria-label={m.form_amount_of({ name })}
        value={state.amounts[member.id] ?? ''}
        data-fixed={typed}
        data-over={typed && over}
        {...invalid(inputId, error)}
        onChange={(event) => {
          dispatch({ type: 'memberAmount', member: member.id, value: event.target.value });
        }}
      />
      {withItems ? (
        <span className={styles.share} aria-label={m.form_share_of({ name })}>
          {share === undefined ? '' : signedCentsText(share)}
        </span>
      ) : null}
      {error === undefined ? null : (
        <p id={`${inputId}-error`} className={`${layout.error ?? ''} ${styles.lineError ?? ''}`}>
          {error}
        </p>
      )}
    </li>
  );
}

/** A line of the tab of shares: the number of shares between a minus and a plus, typed when it has decimals, and the member's share beside. */
function WeightLine({
  view,
  member,
  state,
  shortName,
  share,
  owed,
  error,
  dispatch,
}: {
  readonly view: GroupView;
  readonly member: Member;
  readonly state: FormState;
  readonly shortName: (id: MemberId) => string;
  readonly share: number | undefined;
  readonly owed: number;
  readonly error: string | undefined;
  readonly dispatch: (action: FormAction) => void;
}) {
  const inputId = useId();
  const name = view.nameOf(member.id);
  const hundredths = weightHundredthsOf(state, member.id);
  return (
    <li className={styles.line}>
      <Avatar member={member} view={view} />
      <MemberName income={state.kind === 'income'} id={member.id} shortName={shortName} owed={owed} mine={member.id === view.me} />
      <button
        className={styles.stepper}
        type="button"
        aria-label={m.form_weight_less({ name })}
        disabled={(hundredths ?? 100) <= 100}
        onClick={() => {
          dispatch({ type: 'weight', member: member.id, step: -1 });
        }}
      >
        −
      </button>
      <input
        id={inputId}
        className={styles.weight}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-label={m.form_weight_of({ name })}
        value={weightOf(state, member.id)}
        data-fixed={hundredths !== undefined && hundredths % 100 !== 0}
        {...invalid(inputId, error)}
        onChange={(event) => {
          dispatch({ type: 'memberWeight', member: member.id, value: event.target.value });
        }}
      />
      <button
        className={styles.stepper}
        type="button"
        aria-label={m.form_weight_more({ name })}
        onClick={() => {
          dispatch({ type: 'weight', member: member.id, step: 1 });
        }}
      >
        +
      </button>
      <span className={styles.share} aria-label={m.form_share_of({ name })}>
        {share === undefined ? '' : signedCentsText(share)}
      </span>
      {error === undefined ? null : (
        <p id={`${inputId}-error`} className={`${layout.error ?? ''} ${styles.lineError ?? ''}`}>
          {error}
        </p>
      )}
    </li>
  );
}

/** Above the lines: what the split says, in bold its main part; what is left to nobody comes with the button that shares it between everyone. */
function Heading({
  id,
  view,
  heading,
  state,
  dispatch,
}: {
  readonly id: string;
  readonly view: GroupView;
  readonly heading: SplitHeading | undefined;
  readonly state: FormState;
  readonly dispatch: (action: FormAction) => void;
}) {
  let strong = '';
  let rest = '';
  let tone: string | undefined;
  let spread = false;
  switch (heading?.kind) {
    case 'typeEach':
      strong = m.form_type_each();
      break;
    case 'equalForNow':
      strong = m.form_equal_for_now();
      rest = m.form_type_to_fix();
      break;
    case 'left':
      strong = m.form_rest({ amount: formatCents(heading.amount), count: String(heading.count) });
      rest = heading.each === undefined ? '' : m.form_rest_each({ amount: formatCents(heading.each) });
      break;
    case 'over':
      strong = m.form_over_total({ amount: formatCents(heading.amount) });
      tone = styles.over;
      break;
    case 'discounts':
      strong = (state.kind === 'income' ? m.form_error_discounts_income : m.form_error_discounts)({ amount: formatCents(heading.amount) });
      tone = styles.over;
      break;
    case 'matches':
      strong = m.form_amounts_make_total();
      break;
    case 'eachOwn':
      strong = m.form_each_own();
      break;
    case 'weights':
      if (heading.rest === undefined) {
        spread = true;
        strong = m.form_weights_count({ count: heading.weights });
        rest = heading.perShare === undefined ? '' : m.form_per_share({ amount: formatCents(heading.perShare) });
      } else {
        strong = m.form_rest_weights({ amount: formatCents(heading.rest), count: heading.weights });
        rest = heading.perShare === undefined ? '' : m.form_rest_per_share({ amount: formatCents(heading.perShare) });
      }
      break;
    case 'unassigned': {
      const amount = formatCents(heading.amount);
      const [before = '', after = ''] = m.form_unassigned({ amount }).split(amount);
      return (
        <div className={styles.unassigned}>
          <p id={id} className={styles.unassignedText} aria-live="polite">
            {before}
            <strong>{amount}</strong>
            {after}
          </p>
          <button
            className={styles.shareRest}
            type="button"
            onClick={() => {
              dispatch({ type: 'shareRest' });
            }}
          >
            {m.form_share_rest({ count: String(state.checked.length) })}
          </button>
        </div>
      );
    }
    case 'toComplete': {
      const { taker } = heading;
      return (
        <div className={styles.dishesRow}>
          <p id={id} className={`${styles.dishes ?? ''} ${styles.toAssign ?? ''}`} aria-live="polite">
            {m.form_rest_to_complete({ amount: formatCents(heading.amount) })}
          </p>
          <button
            className={styles.shareAll}
            type="button"
            onClick={() => {
              dispatch({ type: taker === undefined ? 'shareRest' : 'giveRest' });
            }}
          >
            {taker === undefined
              ? m.form_share_rest({ count: String(state.checked.length) })
              : taker === view.me
                ? m.form_take_rest()
                : m.form_give_rest({ name: nameOf(view, taker) })}
          </button>
        </div>
      );
    }
    case 'withoutAnything':
      strong = missingText(view, heading.members);
      rest = m.operation_to_complete_uncheck();
      break;
    case 'discountsToGive':
      strong = discountsText(heading.count);
      break;
    case undefined:
      break;
  }
  return (
    <p id={id} className={`${styles.heading ?? ''} ${spread ? (styles.spread ?? '') : ''} ${tone ?? ''}`} aria-live="polite">
      <strong>{strong}</strong> {rest === '' ? null : <span className={styles.headingRest}>{rest}</span>}
    </p>
  );
}

const dishesText = (count: number) => (count === 1 ? m.ticket_dishes_one() : m.ticket_dishes({ count: String(count) }));

/**
 * Above the lines of an import: « N plats à attribuer », with « Partager les N à M » once a dish has someone, or « Tout est attribué » (decision of
 * the import, point 16); nothing without a dish read.
 */
function Dishes({ heading, dispatch }: { readonly heading: DishesHeading | undefined; readonly dispatch: (action: TicketAction) => void }) {
  if (heading === undefined) {
    return null;
  }
  if (heading.kind === 'allAssigned') {
    return <p className={styles.dishes}>{m.ticket_all_assigned()}</p>;
  }
  return (
    <div className={styles.dishesRow}>
      <p className={`${styles.dishes ?? ''} ${styles.toAssign ?? ''}`} aria-live="polite">
        {dishesText(heading.count)}
      </p>
      {heading.shareWith === undefined ? null : (
        <button
          className={styles.shareAll}
          type="button"
          onClick={() => {
            dispatch({ type: 'assignAll' });
          }}
        >
          {heading.count === 1
            ? m.ticket_share_one({ members: String(heading.shareWith) })
            : m.ticket_share({ count: String(heading.count), members: String(heading.shareWith) })}
        </button>
      )}
    </div>
  );
}

/**
 * Under the lines of an import, or of an expense to complete whose members take them, « Part de chacun » folded, with what is left to share or what goes over the total (decision of the import, point 16);
 * unfolded, each member checked and their share, an amount typed for one before the import kept with its cross.
 */
function Shares({
  view,
  chosen,
  state,
  effect,
  missing,
  paid,
  shortName,
  errorId,
  lineErrors,
  dispatch,
}: {
  readonly view: GroupView;
  readonly chosen: readonly Member[];
  readonly state: FormState;
  readonly effect: ReturnType<typeof provisionalEffect>;
  /** The members of an expense to complete who have nothing of their own yet. */
  readonly missing: readonly MemberId[];
  readonly paid: ReturnType<typeof provisionalEffect>;
  readonly shortName: (id: MemberId) => string;
  readonly errorId: (member: MemberId) => string;
  readonly lineErrors: Readonly<Partial<Record<MemberId, LineError>>>;
  readonly dispatch: (action: FormAction) => void;
}) {
  const [open, setOpen] = useState(false);
  // A member's line in error unfolds it, its message being the only place that says what forbids to save; it stays unfolded once corrected.
  if (!open && chosen.some((member) => lineErrors[member.id] !== undefined)) {
    setOpen(true);
  }
  const listId = useId();
  const check = totalBanner(state)?.check;
  return (
    <div className={styles.shares}>
      <button
        className={styles.sharesToggle}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <span>{m.ticket_shares()}</span>
        <span className={styles.sharesRest} data-over={check?.state === 'excess'}>
          {check === undefined || check.state === 'unchecked'
            ? ''
            : check.state === 'excess'
              ? m.ticket_shares_over({ amount: formatCents(check.cents) })
              : m.ticket_shares_rest({ amount: formatCents(check.state === 'missing' ? check.cents : 0) })}
          <svg
            className={styles.sharesIcon}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
          </svg>
        </span>
      </button>
      <ul id={listId} className={styles.sharesList} hidden={!open}>
        {chosen.map((member) => {
          const name = view.nameOf(member.id);
          const share = shareOf(effect, member.id);
          const error = lineMessage(lineErrors[member.id], false);
          return (
            <li key={member.id} className={styles.sharesLine}>
              <Avatar member={member} view={view} />
              <MemberName
                income={state.kind === 'income'}
                id={member.id}
                shortName={shortName}
                // With a discount alone yet, nobody owes them: they have not taken anything.
                owed={paid === undefined || missing.includes(member.id) ? 0 : owedTo(paid, member.id)}
                mine={member.id === view.me}
                missing={missing.includes(member.id)}
              />
              {typedOf(state, member.id) === '' ? null : (
                <button
                  className={layout.iconButton}
                  type="button"
                  aria-label={(state.toComplete === true ? m.form_amount_remove : m.form_release)({ name })}
                  onClick={() => {
                    dispatch({ type: 'release', member: member.id });
                  }}
                >
                  <CloseIcon />
                </button>
              )}
              <span className={styles.share} aria-label={m.form_share_of({ name })}>
                {share === undefined ? '' : signedCentsText(share)}
              </span>
              {error === undefined ? null : (
                <p id={errorId(member.id)} className={`${layout.error ?? ''} ${styles.lineError ?? ''}`}>
                  {error}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function lineMessage(error: LineError | undefined, weights: boolean): string | undefined {
  const messages: Record<LineError, () => string> = {
    missing: m.form_error_member_missing,
    invalid: weights ? m.form_error_weight_invalid : m.form_error_member_amount,
    zero: m.form_error_line_zero,
    too_large: m.form_error_weight_too_large,
  };
  return error === undefined ? undefined : messages[error]();
}

function itemMessage(error: ItemError): string {
  const messages: Record<ItemError, () => string> = {
    empty: m.form_error_item_empty,
    invalid: m.form_error_member_amount,
  };
  return messages[error]();
}

interface SplitCardProps {
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly state: FormState;
  readonly dispatch: (action: FormAction) => void;
  readonly shortName: (id: MemberId) => string;
}

/** What the card says of a customized split: its separate amounts, then how its lines share what they leave. */
function summaryText(summary: SplitSummary): string {
  const { items, lines } = summary;
  if (items === undefined) {
    return lines.kind === 'weights'
      ? m.form_summary_weights({ count: lines.weights })
      : !lines.rest
        ? m.form_summary_amounts()
        : lines.typed === 1
          ? m.form_summary_one_amount()
          : m.form_summary_some_amounts({ count: String(lines.typed) });
  }
  const count = String(items.count);
  const said =
    items.kind === 'several'
      ? items.discounts === 0
        ? m.form_summary_items({ count })
        : items.discounts === items.count
          ? m.form_summary_discounts({ count })
          : m.form_summary_items_and_discounts({ count })
      : items.label === undefined
        ? (items.discount ? m.form_summary_discount_unnamed : m.form_summary_item_unnamed)({ amount: items.amount, count })
        : (items.discount ? m.form_summary_discount : m.form_summary_item)({ label: items.label, amount: items.amount, count });
  const rest =
    lines.kind === 'weights'
      ? m.form_summary_rest_weights({ count: lines.weights })
      : !lines.rest
        ? m.form_summary_rest_amounts()
        : lines.typed === 0
          ? m.form_summary_rest_equal()
          : lines.typed === 1
            ? m.form_summary_one_amount()
            : m.form_summary_some_amounts({ count: String(lines.typed) });
  return m.form_summary_with_items({ items: said, rest });
}

/** On the expense's step, a customized split: what it says and each share, with the way back to equal shares; or what an expense to complete misses. */
export function SplitCard({ view, members, state, dispatch, shortName }: SplitCardProps): ReactNode {
  if (state.toComplete === true) {
    const completion = completionIn(state);
    return (
      <SharesCard
        title={m.form_split_title()}
        {...(completion === undefined || completion.complete ? {} : { text: waitingText(view, completion, true) })}
        members={members}
        state={state}
        shortName={shortName}
      />
    );
  }
  const summary = splitSummary(state);
  const dishes = dishesHeading(state);
  const [discount, ...others] = state.items.filter((item) => item.discount === true && item.members.length === 0);
  const discountsLeft =
    discount === undefined
      ? undefined
      : others.length === 0
        ? m.rest_discount({ amount: formatCents(typedCents(discount.amount) ?? 0) })
        : m.rest_discounts({ count: String(others.length + 1) });
  const toAssign = dishes?.kind === 'toAssign' ? dishesText(dishes.count) : discountsLeft;
  return summary === undefined ? null : (
    <SharesCard
      title={m.form_split_precised()}
      text={toAssign ?? summaryText(summary)}
      members={members}
      state={state}
      dispatch={dispatch}
      shortName={shortName}
    />
  );
}

/**
 * A split whose shares are not all the same, in its card: its title, what it says when there is something to say, each share and « Remettre à parts
 * égales », which takes a `dispatch`.
 */
export function SharesCard({
  title,
  text,
  members,
  state,
  dispatch,
  shortName,
}: Omit<SplitCardProps, 'view' | 'dispatch'> & {
  readonly title: string;
  readonly text?: string;
  readonly dispatch?: SplitCardProps['dispatch'];
}): ReactNode {
  const titleId = useId();
  const shares = previewShares(state);
  return (
    <section className={styles.card} aria-labelledby={titleId}>
      <div className={styles.cardHead}>
        <h2 id={titleId} className={styles.cardTitle}>
          {title}
        </h2>
        {dispatch === undefined ? null : (
          <button
            className={styles.equalize}
            type="button"
            onClick={() => {
              dispatch({ type: 'equalize' });
            }}
          >
            {m.form_equalize()}
          </button>
        )}
      </div>
      {text === undefined ? null : <p className={styles.cardText}>{text}</p>}
      {shares === undefined ? null : (
        <ul className={styles.cardShares}>
          {members.flatMap((member) => {
            const share = shares.find((candidate) => candidate.member === member.id);
            return share === undefined
              ? []
              : [
                  <li key={member.id}>
                    <span>{shortName(member.id)}</span> <strong>{signedCentsText(share.amount)}</strong>
                  </li>,
                ];
          })}
        </ul>
      )}
    </section>
  );
}

/** A member's name on a line, with « à compléter » when they are `missing` from an expense to complete, or what the expense owes them, or what they owe of an income, when discounts bring their share below zero (`owedTo`). */
function MemberName({
  income,
  id,
  shortName,
  owed,
  mine,
  missing = false,
}: {
  readonly income: boolean;
  readonly id: MemberId;
  readonly shortName: (id: MemberId) => string;
  readonly owed: number;
  readonly mine: boolean;
  readonly missing?: boolean;
}) {
  const words = income ? (mine ? m.operation_owes_me : m.operation_owes) : mine ? m.operation_owed_me : m.operation_owed;
  return (
    <span className={styles.name}>
      {shortName(id)}
      {missing ? <span className={`${styles.owed ?? ''} ${styles.toAssign ?? ''}`}>{m.operation_line_to_complete()}</span> : null}
      {owed > 0 ? <span className={styles.owed}>{words({ amount: formatCents(owed) })}</span> : null}
    </span>
  );
}
