import type { MemberId, PaymentMethod, SuggestedTransfer } from '@la-pince/core';
import { type ReactNode, useState } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { reimbursementHref } from '../model/back.ts';
import { transfersByDebtor } from '../model/balances.ts';
import { formatCents } from '../model/money.ts';
import { badgesOf } from '../model/paymentMethods.ts';
import { debtorCards, type TransferRow } from '../model/settle.ts';
import { Avatar } from './Avatar.tsx';
import styles from './Balances.module.css';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import { methodTitle } from './PayerMethods.tsx';
import { PaymentLogo } from './PaymentLogo.tsx';
import methodStyles from './PaymentMethods.module.css';
import { PaySheet } from './PaySheet.tsx';
import { PendingLine } from './PendingLine.tsx';
import { paidText, UndoBanner } from './UndoBanner.tsx';
import { type Settle, useSettle } from './useSettle.ts';
import { type GroupView, isMember, memberOf, shortName } from './view.ts';

/**
 * The transfers that would settle the group, grouped by who pays them, the largest debt first; my lines in bold; a debtor other than me with a single
 * transfer takes one line, « Léandre, doit à Eulalie ». “C'est payé” records one at once; its line stays, “Payé”, and the debtors keep the order the
 * screen opened with while it is open.
 */
export function Transfers({ view }: { readonly view: GroupView }): ReactNode {
  const settle = useSettle(view);
  const [order] = useState(() => transfersByDebtor(view.transfers, view.members).map((debtor) => debtor.debtor));
  const cards = debtorCards(view.transfers, view.members, settle.paid, settle.live, order);
  return (
    <>
      <BackBar href="/soldes" label={m.transfers_back()} title={m.transfers_title()} />
      <Link className={styles.declare} href={reimbursementHref({ back: '/soldes/remboursements' })}>
        <PlusIcon />
        {m.transfers_declare_other()}
      </Link>
      {cards.length === 0 ? (
        <p className={layout.muted}>{m.transfers_none()}</p>
      ) : (
        <ul className={styles.debtors}>
          {cards.map(({ debtor, total, rows, guest, toGroup }) => {
            const [only] = rows;
            if (debtor !== view.me && only !== undefined && rows.length === 1) {
              return <SingleTransfer key={debtor} view={view} row={only} settle={settle} guest={guest} />;
            }
            // My card reads as a sentence, « Je dois 3,40 € », then « à » each member to pay.
            const iOwe = debtor === view.me && total !== 0;
            const name = guest && debtor !== view.me ? m.guest_name({ name: view.nameOf(debtor) }) : view.nameOf(debtor);
            return (
              <li key={debtor} className={styles.card}>
                <h2
                  className={styles.cardHead}
                  aria-label={
                    total === 0
                      ? m.balances_line_settled({ name })
                      : iOwe
                        ? toGroup
                          ? m.transfers_owes_me_group({ amount: formatCents(total) })
                          : m.transfers_owes_me({ amount: formatCents(total) })
                        : m.balances_line({ name, standing: m.balances_owes(), amount: formatCents(total) })
                  }
                >
                  <Avatar member={memberOf(view, debtor)} view={view} />
                  <span className={styles.name} title={view.nameOf(debtor)}>
                    <Tagged text={iOwe ? m.part_owe() : shortName(view, debtor)} tag={guest && debtor !== view.me} />
                  </span>
                  {total === 0 ? (
                    <span className={styles.word}>{m.balances_settled()}</span>
                  ) : (
                    <>
                      {iOwe ? null : <span className={`${styles.word ?? ''} ${styles.owes ?? ''}`}>{m.balances_owes()}</span>}
                      <span className={`${styles.amount ?? ''} ${styles.owes ?? ''}`}>{formatCents(total)}</span>
                    </>
                  )}
                </h2>
                <ul className={styles.transferLines}>
                  {rows.map((row) => (
                    <TransferLine
                      key={rowKey(row)}
                      view={view}
                      row={row}
                      settle={settle}
                      text={m.transfer_to({ name: shortName(view, row.transfer.to, 'object') })}
                      tag={row.transfer.guest === row.transfer.to && row.transfer.to !== view.me}
                      payable
                    />
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
      <PendingLine view={view} />
      <UndoBanner view={view} settle={settle} nav />
    </>
  );
}

/** The card of a debtor with a single transfer: who, to whom, how much and “C'est payé” on one line, the total of a head being that same amount. */
function SingleTransfer({
  view,
  row,
  settle,
  guest,
}: {
  readonly view: GroupView;
  readonly row: TransferRow;
  readonly settle: Settle;
  readonly guest: boolean;
}) {
  const { transfer } = row;
  const paid = row.kind === 'paid';
  const amount = formatCents(transfer.amount);
  const debtor = view.nameOf(transfer.from);
  const name = guest ? m.guest_name({ name: debtor }) : debtor;
  const to = transfer.to === view.me ? m.transfers_owes_you() : m.transfers_owes({ name: shortName(view, transfer.to, 'object') });
  const Struck = paid ? 's' : 'span';
  return (
    <li
      className={`${styles.card ?? ''} ${styles.transferLine ?? ''} ${styles.single ?? ''} ${paid ? (styles.paid ?? '') : ''}`}
      aria-label={paid ? m.transfer_paid_line({ line: paidText(view, row) }) : undefined}
    >
      <Avatar member={memberOf(view, transfer.from)} view={view} />
      <div className={styles.singleText}>
        <h2
          className={styles.singleName}
          aria-label={paid ? m.balances_line_settled({ name }) : m.balances_line({ name, standing: m.balances_owes(), amount })}
          title={debtor}
        >
          <Struck className={styles.taggedName}>{shortName(view, transfer.from)}</Struck>
          {guest ? <GuestTag /> : null}
        </h2>
        <span className={styles.singleTo}>
          <Struck className={styles.taggedName}>{to}</Struck>
          {transfer.guest === transfer.to && transfer.to !== view.me ? <GuestTag /> : null}
        </span>
      </div>
      <Struck className={`${styles.transferAmount ?? ''} ${paid ? '' : (styles.owes ?? '')}`}>{amount}</Struck>
      {paid ? <PaidMark /> : <SettleButton view={view} transfer={transfer} settle={settle} />}
    </li>
  );
}

/** A due transfer is one per pair of members; a paid one is its reimbursement, the same pair possibly paid twice on the screen. */
export function rowKey(row: TransferRow): string {
  return row.kind === 'paid' ? row.operation.id : `${row.transfer.from}>${row.transfer.to}`;
}

/**
 * A suggested transfer, in bold when it is mine, and “C'est payé” to record it; or, struck, one paid on this screen. `avatar`, on a member's sheet,
 * shows who is on the other side, the line then a card of its own stuck to the next. `payable`: my line to pay, when the creditor gave payment
 * methods, shows their badges and opens « Rembourser Gaspard » (docs/decisions/moyens-de-remboursement.md, point 14), at once when `paying` says so.
 * `request`: what I can ask of who owes me, on a second line beside “C'est payé”, both of the same width.
 */
export function TransferLine({
  view,
  row,
  settle,
  text,
  avatar,
  tag = false,
  payable = false,
  paying: payingFirst = false,
  request,
  onPayClosed,
}: {
  readonly view: GroupView;
  readonly row: TransferRow;
  readonly settle: Settle;
  readonly text: string;
  readonly avatar?: MemberId;
  /** The member on the other side is a guest the debtor settles with: « invité » beside their name, which stays whole. */
  readonly tag?: boolean;
  readonly payable?: boolean;
  /** The sheet to pay is open as the line shows, from a touched refund request. */
  readonly paying?: boolean;
  readonly request?: ReactNode;
  /** Called once the sheet to pay has closed. */
  readonly onPayClosed?: () => void;
}): ReactNode {
  const [paying, setPaying] = useState(payingFirst);
  const { transfer } = row;
  const mine = transfer.from === view.me || transfer.to === view.me;
  const asks = row.kind === 'due' && request !== undefined;
  const classes = [
    styles.transferLine,
    avatar === undefined ? undefined : styles.sheetLine,
    mine ? styles.mineText : undefined,
    row.kind === 'paid' ? styles.paid : undefined,
    asks ? styles.asks : undefined,
  ]
    .filter((name) => name !== undefined)
    .join(' ');
  const other = avatar === undefined ? null : <Avatar member={memberOf(view, avatar)} view={view} />;
  if (row.kind === 'paid') {
    return (
      <li className={classes} aria-label={m.transfer_paid_line({ line: paidText(view, row) })}>
        {other}
        <s className={styles.name}>{text}</s>
        <s className={styles.transferAmount}>{formatCents(transfer.amount)}</s>
        <PaidMark />
      </li>
    );
  }
  const amount = formatCents(transfer.amount);
  const to = view.nameOf(transfer.to);
  const line = transferText(view, transfer);
  const methods = payable && isMember(view, transfer.to) && transfer.from === view.me ? (memberOf(view, transfer.to).paymentMethods ?? []) : [];
  // A sheet whose creditor lost every method closes without its `onClosed`: it must not open again by itself if they give one back. One asked by a
  // touched refund request waits for them instead, which the copy of the phone may not know until the group is read again.
  if (paying && methods.length === 0 && !payingFirst) {
    setPaying(false);
  }
  const settleButton = <SettleButton view={view} transfer={transfer} settle={settle} />;
  if (asks) {
    return (
      <li className={classes}>
        <div className={styles.asksLine}>
          {other}
          <span className={styles.name} title={line}>
            {text}
          </span>
          <span className={styles.transferAmount}>{amount}</span>
        </div>
        <div className={styles.asksKeys}>
          {request}
          {settleButton}
        </div>
      </li>
    );
  }
  return (
    <li className={classes}>
      {methods.length === 0 ? (
        <>
          {other}
          <span className={styles.name} title={line}>
            <Tagged text={text} tag={tag} />
          </span>
          <span className={styles.transferAmount}>{amount}</span>
        </>
      ) : (
        <button
          className={styles.open}
          type="button"
          aria-label={m.pay_open_label({ name: to, amount, methods: methods.map(methodTitle).join(', ') })}
          onClick={() => {
            setPaying(true);
          }}
        >
          {other}
          <span className={styles.lineMain}>
            <span className={styles.name} title={line}>
              <Tagged text={text} tag={tag} />
            </span>
            <Badges methods={methods} />
          </span>
          <span className={styles.transferAmount}>{amount}</span>
        </button>
      )}
      {paying && methods.length > 0 ? (
        <PaySheet
          transfer={transfer}
          name={to}
          methods={methods}
          settle={settle}
          onClosed={() => {
            setPaying(false);
            onPayClosed?.();
          }}
        />
      ) : null}
      {settleButton}
    </li>
  );
}

/** « Je dois 91,31 € à Gaspard », « Capucine doit 47,92 € à Gaspard ». */
function transferText(view: GroupView, transfer: SuggestedTransfer): string {
  const amount = formatCents(transfer.amount);
  const to = view.nameOf(transfer.to);
  return transfer.from === view.me ? m.transfer_line_me({ amount, to }) : m.transfer_line({ from: view.nameOf(transfer.from), amount, to });
}

/** “C'est payé”; nothing for a member who left the group, the server refusing a reimbursement naming them. */
function SettleButton({ view, transfer, settle }: { readonly view: GroupView; readonly transfer: SuggestedTransfer; readonly settle: Settle }) {
  if (!isMember(view, transfer.from) || !isMember(view, transfer.to)) {
    return null;
  }
  return (
    <button
      className={styles.settle}
      type="button"
      aria-label={m.transfer_pay_label({ line: transferText(view, transfer) })}
      disabled={settle.busy !== undefined}
      onClick={() => {
        settle.pay(transfer);
      }}
    >
      {m.transfer_pay()}
    </button>
  );
}

function PaidMark() {
  return (
    <span className={styles.paidMark}>
      <CheckIcon />
      {m.transfer_paid()}
    </span>
  );
}

/** « invité » beside the name of a member who settles with another rather than with the group. */
export function GuestTag(): ReactNode {
  return <span className={styles.tag}>{m.guest()}</span>;
}

/** A name, with « invité » after it kept whole when a long name is cut. */
function Tagged({ text, tag }: { readonly text: string; readonly tag: boolean }): ReactNode {
  return tag ? (
    <span className={styles.tagged}>
      <span className={styles.taggedName}>{text}</span>
      <GuestTag />
    </span>
  ) : (
    text
  );
}

/** The badges of the creditor's methods, three at most, then « +2 »; the line's name says them all. */
function Badges({ methods }: { readonly methods: readonly PaymentMethod[] }): ReactNode {
  const { shown, more } = badgesOf(methods);
  return (
    <span className={methodStyles.badges} aria-hidden="true">
      {shown.map((method, index) => (
        <PaymentLogo key={`${String(index)}-${method.type}`} type={method.type} small />
      ))}
      {more === 0 ? null : <span className={methodStyles.more}>{m.pay_more({ count: more })}</span>}
    </span>
  );
}

function CheckIcon() {
  return (
    <svg
      className={styles.check}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export function PlusIcon(): ReactNode {
  return (
    <svg className={styles.plus} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
