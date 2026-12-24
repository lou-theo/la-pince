import type { MemberId } from '@la-pince/core';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { editErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { guestsOf, referentOf, settlesWithChoices, type SettlesWithConflict, settlesWithConflict } from '../model/guests.ts';
import sheet from '../styles/sheet.module.css';
import { holdUpdate } from '../update/appUpdate.ts';
import { Avatar } from './Avatar.tsx';
import balances from './Balances.module.css';
import { Chevron } from './Chevron.tsx';
import grid from './MemberGrid.module.css';
import { SheetHead } from './MethodSheet.tsx';
import methods from './PaymentMethods.module.css';
import styles from './SettlesWith.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useMounted } from './useMounted.ts';
import { type EditResult, type GroupView, joinNames, meFirst, memberOf, shortName } from './view.ts';

/**
 * « Règle avec » on a member's sheet, fixed on the sheet of a member others settle with (docs/decisions/moyens-de-remboursement.md, points 16 and
 * 17). Changes need the network, as the name.
 */
export function SettlesWith({ view, id }: { readonly view: GroupView; readonly id: MemberId }): ReactNode {
  const title = useId();
  const [open, setOpen] = useState(false);
  // Busy here rather than in the grid: closed and opened again before the answer, the grid waits for it instead of taking the old choice as current.
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();
  const send = async (chosen: MemberId | null): Promise<EditResult> => {
    setBusy(true);
    // Held until the server answers, which goes on once the sheet is left.
    const release = holdUpdate();
    try {
      return await view.edit.updateMember(id, { settlesWith: chosen });
    } finally {
      release();
      if (mounted.current) {
        setBusy(false);
      }
    }
  };
  const guests = guestsOf(view.members, id);
  const referent = referentOf(view.members, id);
  const choice = referent === undefined ? m.settles_group() : shortName(view, referent);
  return (
    <section className={balances.sheetSection} aria-labelledby={title}>
      <h3 id={title} className={balances.sheetTitle}>
        {m.settles_title()}
      </h3>
      {guests.length > 0 ? (
        // One card: « Le groupe », then who settles with this member, their own row so that it does not read as a caption of the group.
        <div className={styles.fixed}>
          <div className={styles.row}>
            <GroupPicto />
            <span className={methods.name}>{m.settles_group()}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.guests}>
              {guests.map((guest) => (
                <Avatar key={guest} member={memberOf(view, guest)} view={view} />
              ))}
            </span>
            <span>{settledWithText(view, id, guests)}</span>
          </div>
        </div>
      ) : (
        <>
          <button
            className={`${styles.row ?? ''} ${styles.open ?? ''}`}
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
          busy={busy}
          send={send}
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
  const { others, withMe } = splitMe(view, guests);
  if (withMe) {
    return others === undefined ? m.settles_me({ name }) : m.settles_many_me({ guests: others, name });
  }
  const names = others ?? '';
  return guests.length === 1 ? m.settles_one({ guests: names, name }) : m.settles_many({ guests: names, name });
}

/** The names of the members other than me, joined, and whether I am among them: then said last, « moi », with a verb of my own. */
function splitMe(view: GroupView, members: readonly MemberId[]): { readonly others: string | undefined; readonly withMe: boolean } {
  const others = members.filter((member) => member !== view.me);
  return {
    others: others.length === 0 ? undefined : joinNames(others.map((member) => view.nameOf(member))),
    withMe: others.length < members.length,
  };
}

/** « Isidore règle avec », a grid with a single choice, sent as it is touched; refused, the group read again says why. */
function SettlesWithSheet({
  view,
  id,
  busy,
  send,
  onClosed,
}: {
  readonly view: GroupView;
  readonly id: MemberId;
  readonly busy: boolean;
  readonly send: (chosen: MemberId | null) => Promise<EditResult>;
  readonly onClosed: () => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const mounted = useMounted();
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
    if (busy) {
      return;
    }
    if (chosen === referent) {
      close();
      return;
    }
    setFailure(undefined);
    const result = await send(chosen);
    if (!mounted.current) {
      return;
    }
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
              aria-disabled={busy}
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
                    if (allowed) {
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
    const referent = shortName(view, conflict.referent, 'object');
    return conflict.chosen === view.me
      ? m.settles_refused_guest_me({ referent })
      : m.settles_refused_guest({ chosen: view.nameOf(conflict.chosen), referent });
  }
  const { others, withMe } = splitMe(view, conflict.guests);
  const guests = others ?? '';
  const one = conflict.guests.length === 1;
  if (id === view.me) {
    return one ? m.settles_refused_one_me({ guests }) : m.settles_refused_many_me({ guests });
  }
  const name = memberOf(view, id).name;
  if (withMe) {
    return others === undefined ? m.settles_refused_one_by_me({ name }) : m.settles_refused_many_by_me({ guests, name });
  }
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
