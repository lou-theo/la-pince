import type { MemberId } from '@la-pince/core';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { editErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { guestsOf, referentOf, settlesWithChoices, type SettlesWithConflict, settlesWithConflict } from '../model/guests.ts';
import { Avatar } from './Avatar.tsx';
import balances from './Balances.module.css';
import { Chevron } from './Chevron.tsx';
import sheet from './Me.module.css';
import grid from './MemberGrid.module.css';
import { SheetHead } from './MethodSheet.tsx';
import methods from './PaymentMethods.module.css';
import styles from './SettlesWith.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useMounted } from './useMounted.ts';
import { type GroupView, joinNames, meFirst, memberOf, shortName } from './view.ts';

/**
 * « Règle avec » on a member's sheet: « Le groupe », or the member they settle with, which opens the grid to change it. On the sheet of a member
 * others settle with, the section stays, fixed, and says who (docs/decisions/moyens-de-remboursement.md, points 16 and 17). Changes need the
 * network, as the name.
 */
export function SettlesWith({ view, id }: { readonly view: GroupView; readonly id: MemberId }): ReactNode {
  const title = useId();
  const [open, setOpen] = useState(false);
  const guests = guestsOf(view.members, id);
  const referent = referentOf(view.members, id);
  const choice = referent === undefined ? m.settles_group() : shortName(view, referent);
  return (
    <section className={balances.sheetSection} aria-labelledby={title}>
      <h3 id={title} className={balances.sheetTitle}>
        {m.settles_title()}
      </h3>
      {guests.length > 0 ? (
        <>
          <div className={`${methods.list ?? ''} ${methods.row ?? ''}`}>
            <GroupPicto />
            <span className={methods.name}>{m.settles_group()}</span>
          </div>
          <p className={methods.hint}>{settledWithText(view, id, guests)}</p>
        </>
      ) : (
        <>
          <button
            className={`${methods.list ?? ''} ${methods.row ?? ''} ${styles.open ?? ''}`}
            type="button"
            disabled={!view.edit.online}
            aria-label={m.settles_open_label({ choice })}
            onClick={() => {
              setOpen(true);
            }}
          >
            {referent === undefined ? <GroupPicto /> : <Avatar member={memberOf(view, referent)} view={view} />}
            <span className={`${methods.name ?? ''} ${balances.name ?? ''}`}>{choice}</span>
            <Chevron />
          </button>
          <p className={methods.hint}>{m.settles_hint()}</p>
        </>
      )}
      {open ? (
        <SettlesWithSheet
          view={view}
          id={id}
          onClosed={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </section>
  );
}

/** « Isidore règle avec moi », « Isidore et Joséphine règlent avec Agathe »: who settles with the member of the sheet. */
function settledWithText(view: GroupView, id: MemberId, guests: readonly MemberId[]): string {
  const name = shortName(view, id, 'object');
  const [alone] = guests;
  if (guests.length === 1 && alone === view.me) {
    return m.settles_me({ name });
  }
  // Me among several is said by my name, « Agathe (moi) », a verb in the first person plural not fitting the others.
  const names = joinNames(guests.map((guest) => view.nameOf(guest)));
  return guests.length === 1 ? m.settles_one({ guests: names, name }) : m.settles_many({ guests: names, name });
}

/**
 * « Isidore règle avec », a native modal dialog opened as it mounts: « Le groupe », then the other members, who I am first, in a grid with a single
 * choice; a guest greyed, « invité » under their avatar, does nothing. The choice is sent as it is touched, without « Valider », and closes the
 * sheet; refused after an edit on another phone, the group read again says why and the grid shows it.
 */
function SettlesWithSheet({ view, id, onClosed }: { readonly view: GroupView; readonly id: MemberId; readonly onClosed: () => void }): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<
    { readonly kind: 'refused'; readonly chosen: MemberId } | { readonly kind: 'error'; readonly message: string }
  >();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => {
    dialog.current?.close();
  };
  const mine = id === view.me;
  const referent = referentOf(view.members, id) ?? null;
  const choices = meFirst(view, settlesWithChoices(view.members, id), (choice) => choice.member.id);

  const choose = async (chosen: MemberId | null) => {
    if (chosen === referent) {
      close();
      return;
    }
    setBusy(true);
    setFailure(undefined);
    const result = await view.edit.updateMember(id, { settlesWith: chosen });
    if (!mounted.current) {
      return;
    }
    setBusy(false);
    if (result.ok) {
      close();
    } else if (result.error === 'settles_with_refused' && chosen !== null) {
      setFailure({ kind: 'refused', chosen });
    } else {
      setFailure({ kind: 'error', message: editErrorMessage(result.error) });
    }
  };
  // Read on each render, from the group read again after the refusal: the reason said is the one the grid shows.
  const message =
    failure === undefined
      ? undefined
      : failure.kind === 'error'
        ? failure.message
        : conflictText(view, id, settlesWithConflict(view.members, id, failure.chosen));

  // The arrows move the focus from cell to cell, without choosing: a choice is sent at once, Space or Enter sends it.
  const move = (event: KeyboardEvent<HTMLUListElement>) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) {
      return;
    }
    event.preventDefault();
    const cells = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const index = cells.findIndex((cell) => cell === document.activeElement);
    cells[(index + step + cells.length) % cells.length]?.focus();
  };

  return (
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <SheetHead id={titleId} onClose={close}>
          {mine ? m.settles_sheet_title_me() : m.settles_sheet_title({ name: memberOf(view, id).name })}
        </SheetHead>
        <ul className={grid.grid} role="radiogroup" aria-labelledby={titleId} aria-busy={busy} onKeyDown={move}>
          <li>
            <button
              className={`${grid.cell ?? ''} ${styles.cell ?? ''}`}
              type="button"
              role="radio"
              aria-checked={referent === null}
              tabIndex={referent === null ? 0 : -1}
              disabled={busy}
              onClick={() => void choose(null)}
            >
              <span className={styles.avatar}>
                <GroupPicto />
                {referent === null ? <CheckIcon /> : null}
              </span>
              <span className={grid.cellName}>{m.settles_group()}</span>
            </button>
          </li>
          {choices.map(({ member, guest, allowed }) => {
            const checked = member.id === referent;
            return (
              <li key={member.id}>
                <button
                  className={`${grid.cell ?? ''} ${styles.cell ?? ''} ${allowed ? '' : (styles.unavailable ?? '')}`}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  // Greyed rather than hidden, so that the grid says why a member cannot be chosen; still reached by the arrows.
                  aria-disabled={!allowed || busy}
                  aria-label={guest ? m.guest_name({ name: view.nameOf(member.id) }) : view.nameOf(member.id)}
                  title={view.nameOf(member.id)}
                  tabIndex={checked ? 0 : -1}
                  onClick={() => {
                    if (allowed && !busy) {
                      void choose(member.id);
                    }
                  }}
                >
                  <span className={styles.avatar}>
                    <Avatar member={member} view={view} />
                    {checked ? <CheckIcon /> : null}
                  </span>
                  <span className={grid.cellName}>{shortName(view, member.id)}</span>
                  {guest ? <span className={styles.guest}>{m.guest()}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        {message === undefined ? null : (
          <p className={methods.error} role="alert">
            {message}
          </p>
        )}
        <p className={methods.hint}>{mine ? m.settles_sheet_hint_me() : m.settles_sheet_hint({ name: memberOf(view, id).name })}</p>
      </div>
    </dialog>
  );
}

/**
 * Why a choice was refused, from the group read again: « Basile règle déjà avec Capucine : choisis quelqu'un d'autre », or « Joséphine règle déjà
 * avec Isidore : Isidore reste avec le groupe »; the server's message when the group no longer says why.
 */
function conflictText(view: GroupView, id: MemberId, conflict: SettlesWithConflict | undefined): string {
  if (conflict === undefined) {
    return editErrorMessage('settles_with_refused');
  }
  if (conflict.kind === 'guest') {
    return m.settles_refused_guest({ chosen: view.nameOf(conflict.chosen), referent: shortName(view, conflict.referent, 'object') });
  }
  const guests = joinNames(conflict.guests.map((guest) => view.nameOf(guest)));
  const one = conflict.guests.length === 1;
  if (id === view.me) {
    return one ? m.settles_refused_one_me({ guests }) : m.settles_refused_many_me({ guests });
  }
  const name = memberOf(view, id).name;
  return one ? m.settles_refused_one({ guests, name }) : m.settles_refused_many({ guests, name });
}

/** « Le groupe », a dashed circle around two people, where a member has an avatar. */
function GroupPicto(): ReactNode {
  return (
    <span className={styles.group} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20c.5-4 3-6 6.5-6s6 2 6.5 6" />
        <circle cx="17" cy="9" r="2.5" />
        <path d="M17 14c2.5 0 4.2 1.7 4.5 5" />
      </svg>
    </span>
  );
}

function CheckIcon(): ReactNode {
  return (
    <svg className={grid.check} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" />
      <path d="M7 12.5l3.2 3.2L17 9" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
