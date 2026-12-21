import { MAX_MEMBER_NAME_LENGTH, type MemberId, memberIdSchema, memberNameKey, type SuggestedTransfer } from '@la-pince/core';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';

import { editErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { backOf, payingOf, reimbursementHref, sheetHref } from '../model/back.ts';
import { memberSheet, type Standing } from '../model/balances.ts';
import { referentOf } from '../model/guests.ts';
import { formatCents } from '../model/money.ts';
import type { RequestLink } from '../model/refundRequests.ts';
import { transferRows } from '../model/settle.ts';
import { Avatar } from './Avatar.tsx';
import styles from './Balances.module.css';
import { EditOffline } from './EditOffline.tsx';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import { MemberMethods, MethodsBand } from './MemberMethods.tsx';
import { PhotoBadge, PhotoBand, type PhotoEdit, usePhotoEdit } from './MemberPhoto.tsx';
import { PendingLine } from './PendingLine.tsx';
import { RenameField } from './RenameField.tsx';
import { SettlesWith } from './SettlesWith.tsx';
import { GuestTag, PlusIcon, rowKey, TransferLine } from './Transfers.tsx';
import { UndoBanner } from './UndoBanner.tsx';
import { type MethodsEdit, useMethodsEdit } from './useMethodsEdit.ts';
import { type RefundRequests, useRefundRequests } from './useRefundRequests.ts';
import { type Settle, useSettle } from './useSettle.ts';
import { type GroupView, isMember, memberOf, shortName } from './view.ts';

/** Label of a sheet's arrow, after the screen it leads back to. */
function backLabel(back: string): string {
  switch (back) {
    case '/soldes/remboursements':
      return m.sheet_back_transfers();
    case '/moi':
      return m.sheet_back_me();
    case '/moi/groupe':
      return m.sheet_back_group();
    default:
      return m.transfers_back();
  }
}

/** A member's sheet at its own address, opened from the balances, the transfers or the group's tab, whose arrow leads back there (`?retour=`). */
export function MemberBalance({ view, id: path }: { readonly view: GroupView; readonly id: string }): ReactNode {
  const back = backOf('sheet', new URLSearchParams(useSearch()).get('retour'));
  const parsed = memberIdSchema.safeParse(path);
  const known = parsed.success && memberSheet(parsed.data, view.balances, view.transfers, view.members) !== undefined;
  return (
    <>
      <BackBar href={back} label={backLabel(back)} title={view.title} />
      {parsed.success && known ? (
        <MemberSheet view={view} id={parsed.data} here={sheetHref(parsed.data, back)} you={false} />
      ) : (
        <p className={layout.muted}>{m.member_not_found()}</p>
      )}
    </>
  );
}

interface MemberSheetProps {
  readonly view: GroupView;
  readonly id: MemberId;
  /** The address of this screen, where the reimbursement page comes back. */
  readonly here: string;
  /** The tab “Moi” of my page: my name as I typed it, without “(moi)”. */
  readonly you: boolean;
}

/**
 * A member's sheet: their avatar with a camera badge to change their photo, their name with a pencil to rename them (« invité » beside it for a
 * guest), their balance, then the transfers they should make, or those they should receive, each with “C'est payé”, then their payment methods and
 * who they settle with. Anyone with the link edits any member (docs/decisions/edition-du-groupe.md, point d). On my sheet, « Demander » under each
 * name of « Me doivent » (docs/decisions/demande-de-remboursement.md); on the tab « Moi », `?rembourser=` opens my sheet to pay that creditor.
 */
export function MemberSheet({ view, id, here, you }: MemberSheetProps): ReactNode {
  const pays = useId();
  const receives = useId();
  const paying = useSettle(view);
  const photo = usePhotoEdit(view, id);
  const methods = useMethodsEdit(view, id);
  const [, navigate] = useLocation();
  const payTo = payingOf(new URLSearchParams(useSearch()).get('rembourser'));
  // The read of the group when the sheet opened: a copy older than the notification may not hold my line to the creditor yet.
  const [openedAt] = useState(view.readAt);
  const sheetOf = memberSheet(id, view.balances, view.transfers, view.members);
  // Those who owe me by the suggestions, on my sheet only: on another's, nobody is asked.
  const requests = useRefundRequests(view, id === view.me && sheetOf !== undefined ? sheetOf.receives.map((transfer) => transfer.from) : []);
  // The band of the last action, a payment, a change of photo or of the methods: the band set last is shown, so that the result of a photo sent
  // before a payment, and coming after it, is still said; a new payment brings its band back at once.
  const [last, setLast] = useState<{
    settle: Settle['band'];
    photo: PhotoEdit['band'];
    methods: MethodsEdit['band'];
    front: 'settle' | 'photo' | 'methods';
  }>({ settle: paying.band, photo: photo.band, methods: methods.band, front: 'settle' });
  if (last.settle !== paying.band || last.photo !== photo.band || last.methods !== methods.band) {
    let front = last.front;
    if (paying.band !== last.settle && paying.band !== undefined) {
      front = 'settle';
    }
    if (photo.band !== last.photo && photo.band !== undefined) {
      front = 'photo';
    }
    if (methods.band !== last.methods && methods.band !== undefined) {
      front = 'methods';
    }
    setLast({ settle: paying.band, photo: photo.band, methods: methods.band, front });
  }
  const { front } = last;
  const settle = {
    ...paying,
    pay: (transfer: Parameters<typeof paying.pay>[0]) => {
      setLast((before) => ({ ...before, front: 'settle' }));
      paying.pay(transfer);
    },
  };
  const sheet = sheetOf;
  const payable =
    payTo !== undefined &&
    isMember(view, payTo) &&
    (memberOf(view, payTo).paymentMethods ?? []).length > 0 &&
    sheet?.pays.some((transfer) => transfer.to === payTo) === true;
  useEffect(() => {
    // Once the group is read again, a creditor I no longer owe, or without methods, leaves the address, which would open the sheet later by itself.
    if (you && payTo !== undefined && !payable && view.readAt !== openedAt) {
      navigate('/moi', { replace: true });
    }
  }, [you, payTo, payable, view.readAt, openedAt, navigate]);
  if (sheet === undefined) {
    return <p className={layout.muted}>{m.member_not_found()}</p>;
  }
  const mine = id === view.me;
  const member = memberOf(view, id);
  const inGroup = isMember(view, id);
  const payRows = transferRows(
    sheet.pays,
    settle.paid.filter((line) => line.transfer.from === id),
    settle.live,
  );
  const receiveRows = transferRows(
    sheet.receives,
    settle.paid.filter((line) => line.transfer.to === id),
    settle.live,
  );
  const name = (
    <>
      <h2 className={styles.sheetName}>{you ? member.name : view.nameOf(id)}</h2>
      {referentOf(view.members, id) === undefined ? null : <GuestTag />}
    </>
  );
  return (
    <>
      {inGroup && !view.edit.online ? <EditOffline /> : null}
      <div className={styles.sheetHead}>
        <div className={styles.bigAvatar}>
          <Avatar member={member} view={view} />
          {/* A member who left the group is not in its list: the server would not find them. */}
          {inGroup && view.edit.photos ? <PhotoBadge view={view} id={id} edit={photo} /> : null}
        </div>
        {/* A member who left the group is not in its list: the server would not find them to rename. */}
        {inGroup ? (
          <RenameField
            value={member.name}
            maxLength={MAX_MEMBER_NAME_LENGTH}
            label={mine ? m.rename_me() : m.rename_member({ name: member.name })}
            field={m.rename_name()}
            taken={(text) =>
              view.members.some((other) => other.id !== id && memberNameKey(other.name) === memberNameKey(text))
                ? m.error_member_name_taken()
                : undefined
            }
            online={view.edit.online}
            onSave={(text) => view.edit.updateMember(id, { name: text })}
            errorMessage={editErrorMessage}
            centered
          >
            {name}
          </RenameField>
        ) : (
          name
        )}
        <StandingLine standing={sheet.standing} balance={sheet.balance} mine={mine} />
      </div>
      {/* A member who left the group is not offered by the reimbursement page: the server would refuse a reimbursement naming them. */}
      {inGroup ? (
        <Link className={styles.declare} href={declareHref(id, sheet.standing, here)}>
          <PlusIcon />
          {m.member_declare()}
        </Link>
      ) : null}
      {payRows.length === 0 && receiveRows.length === 0 ? <p className={layout.muted}>{mine ? m.member_nothing_me() : m.member_nothing()}</p> : null}
      {payRows.length === 0 ? null : (
        <section className={styles.sheetSection} aria-labelledby={pays}>
          <h3 id={pays} className={styles.sheetTitle}>
            {mine ? m.member_pays_me() : m.member_pays()}
          </h3>
          <ul className={`${styles.card ?? ''} ${styles.transferLines ?? ''}`}>
            {payRows.map((row) => (
              <TransferLine
                key={rowKey(row)}
                view={view}
                row={row}
                settle={settle}
                avatar={row.transfer.to}
                text={m.transfer_to({ name: shortName(view, row.transfer.to, 'object') })}
                payable
                paying={you && row.kind === 'due' && row.transfer.to === payTo}
                onPayClosed={() => {
                  if (you && payTo !== undefined) {
                    navigate('/moi', { replace: true });
                  }
                }}
              />
            ))}
          </ul>
        </section>
      )}
      {receiveRows.length === 0 ? null : (
        <section className={styles.sheetSection} aria-labelledby={receives}>
          <h3 id={receives} className={styles.sheetTitle}>
            {mine ? m.member_receives_me() : m.member_receives()}
          </h3>
          <ul className={`${styles.card ?? ''} ${styles.transferLines ?? ''}`}>
            {receiveRows.map((row) => (
              <TransferLine
                key={rowKey(row)}
                view={view}
                row={row}
                settle={settle}
                avatar={row.transfer.from}
                text={shortName(view, row.transfer.from)}
                {...(mine && row.kind === 'due' ? { below: <AskLink view={view} debtor={row.transfer.from} requests={requests} /> } : {})}
              />
            ))}
          </ul>
        </section>
      )}
      {payRows.length === 0 && receiveRows.length === 0 ? null : <p className={layout.muted}>{m.member_suggested()}</p>}
      {/* A member who left the group is not in its list: the server would not find them to change. */}
      {inGroup ? (
        <>
          <MemberMethods view={view} id={id} edit={methods} amount={myTransferTo(view, id)?.amount} />
          <SettlesWith view={view} id={id} />
        </>
      ) : null}
      <PendingLine view={view} />
      {front === 'photo' ? <PhotoBand edit={photo} mine={mine} /> : null}
      {front === 'methods' ? <MethodsBand edit={methods} /> : null}
      {front === 'settle' ? <UndoBanner view={view} settle={settle} nav={false} /> : null}
    </>
  );
}

const askTexts: Record<RequestLink, () => string> = {
  ask: m.refund_request_ask,
  asked: m.refund_request_asked,
  unreachable: m.refund_request_unreachable,
  retry: m.refund_request_retry,
};

/**
 * Under a debtor's name in « Me doivent »: « Demander », greyed offline or while sent, and « Réessayer » after a request not confirmed; or, as plain
 * text, « Demandé aujourd'hui » and « Pas de notifications »; nothing until the server named the debtor.
 */
function AskLink({ view, debtor, requests }: { readonly view: GroupView; readonly debtor: MemberId; readonly requests: RefundRequests }): ReactNode {
  const link = requests.linkOf(debtor);
  if (link === undefined) {
    return null;
  }
  if (link === 'asked' || link === 'unreachable') {
    return <span className={styles.askNote}>{askTexts[link]()}</span>;
  }
  const busy = requests.busy(debtor);
  return (
    <button
      className={styles.ask}
      type="button"
      aria-label={
        link === 'ask' ? m.refund_request_ask_label({ name: view.nameOf(debtor) }) : m.refund_request_retry_label({ name: view.nameOf(debtor) })
      }
      // Not disabled while sent: the focus would fall to the page.
      aria-disabled={busy || !view.edit.online}
      onClick={() => {
        if (!busy && view.edit.online) {
          requests.ask(debtor);
        }
      }}
    >
      {askTexts[link]()}
    </button>
  );
}

/** My suggested transfer to the member, whose amount « Payer avec PayPal » fills in; none when I owe them nothing. */
function myTransferTo(view: GroupView, id: MemberId): SuggestedTransfer | undefined {
  return view.transfers.find((transfer) => transfer.from === view.me && transfer.to === id);
}

function StandingLine({ standing, balance, mine }: { readonly standing: Standing; readonly balance: number; readonly mine: boolean }) {
  const amount = <strong className={styles.sheetAmount}>{formatCents(Math.abs(balance))}</strong>;
  switch (standing) {
    case 'settled':
      return <p className={styles.word}>{m.member_settled()}</p>;
    case 'owes':
      return (
        <p className={styles.owes}>
          {mine ? m.member_owes_me() : m.member_owes()} {amount}
        </p>
      );
    case 'ahead':
      return (
        <p className={styles.ahead}>
          {mine ? m.member_ahead_me() : m.member_ahead()} {amount}
        </p>
      );
  }
}

/**
 * The reimbursement page, with the member on the side their balance asks for: giving for one who owes or is settled, receiving for one the group
 * owes, me included, the page then asking who gives it. Closing it comes back to this sheet, `here`.
 */
function declareHref(id: MemberId, standing: Standing, here: string): string {
  return standing === 'ahead' ? reimbursementHref({ to: id, back: here }) : reimbursementHref({ from: id, back: here });
}
