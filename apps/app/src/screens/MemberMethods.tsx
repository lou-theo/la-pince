import type { MemberId, PaymentMethod } from '@la-pince/core';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { canAdd, formatIban, moveMethod, shownIdentifier } from '../model/paymentMethods.ts';
import balances from './Balances.module.css';
import { Band, BandDetail, BandTitle } from './Band.tsx';
import layout from './Layout.module.css';
import { MethodSheet, type MethodSheetTarget } from './MethodSheet.tsx';
import { methodTitle, PayerMethods } from './PayerMethods.tsx';
import { PaymentLogo } from './PaymentLogo.tsx';
import styles from './PaymentMethods.module.css';
import { PencilIcon } from './RenameField.tsx';
import type { MethodsEdit } from './useMethodsEdit.ts';
import { type GroupView, memberOf } from './view.ts';

interface MemberMethodsProps {
  readonly view: GroupView;
  readonly id: MemberId;
  readonly edit: MethodsEdit;
  /** What I owe the member by my suggested transfer to them, which « Payer avec PayPal » fills in; none when I owe them nothing. */
  readonly amount: number | undefined;
}

/**
 * « Pour me rembourser » on my sheet, « Pour rembourser Gaspard » on another's: my own methods to change, in order of preference, the IBAN shown to
 * read it again; another's as their payer reads them, with « Modifier » as last line, which turns the section into the same list to change, « Terminé »
 * to leave it (docs/decisions/moyens-de-remboursement.md, points 8 and 16). Changes need the network, as the name.
 */
export function MemberMethods({ view, id, edit, amount }: MemberMethodsProps): ReactNode {
  const title = useId();
  const member = memberOf(view, id);
  const mine = id === view.me;
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState<MethodSheetTarget>();
  const methods = member.paymentMethods ?? [];
  const adder = useRef<HTMLButtonElement>(null);
  const toggler = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  const added = useRef(false);
  // « Modifier » and « Terminé » close two different lists: the focus goes from one to the other.
  useEffect(() => {
    if (toggled.current) {
      toggled.current = false;
      toggler.current?.focus();
    }
  }, [editing]);
  // The first method added moves « Ajouter un moyen » into the list, away from the focus the browser gives back to it as the sheet closes.
  const none = methods.length === 0;
  useEffect(() => {
    if (added.current && target === undefined && !none) {
      added.current = false;
      if (document.activeElement === document.body) {
        (adder.current ?? toggler.current)?.focus();
      }
    }
  }, [none, target]);
  const changing = mine || editing || none;
  const full = !canAdd(methods);
  const canOpen = view.edit.online && !full && !edit.busy;
  const add = () => {
    added.current = none;
    setTarget({ kind: 'add' });
  };
  const toggle = mine ? null : (
    <li>
      <button
        ref={toggler}
        className={styles.lastLine}
        type="button"
        aria-label={editing ? undefined : m.methods_edit_label({ name: member.name })}
        onClick={() => {
          toggled.current = true;
          setEditing(!editing);
        }}
      >
        {editing ? <DoneIcon /> : <PencilIcon />}
        {editing ? m.methods_done() : m.methods_edit()}
      </button>
    </li>
  );
  return (
    <section className={balances.sheetSection} aria-labelledby={title}>
      <h3 id={title} className={balances.sheetTitle}>
        {mine ? m.methods_title_me() : m.methods_title({ name: member.name })}
      </h3>
      {methods.length === 0 ? (
        <button ref={adder} className={styles.add} type="button" disabled={!canOpen} onClick={add}>
          <PlusIcon />
          {m.methods_add()}
        </button>
      ) : changing ? (
        <OwnerMethods
          methods={edit.order ?? methods}
          mine={mine}
          online={view.edit.online}
          edit={edit}
          onOpen={(index, method) => {
            setTarget({ kind: 'edit', index, method });
          }}
        >
          <li>
            <button ref={adder} className={styles.lastLine} type="button" disabled={!canOpen} onClick={add}>
              <PlusIcon />
              {m.methods_add()}
            </button>
          </li>
          {toggle}
        </OwnerMethods>
      ) : (
        <PayerMethods methods={methods} amount={amount}>
          {toggle}
        </PayerMethods>
      )}
      {changing && full ? <p className={styles.hint}>{m.methods_full()}</p> : null}
      {target === undefined ? null : (
        <MethodSheet
          target={target}
          methods={methods}
          mine={mine}
          name={member.name}
          online={view.edit.online}
          edit={edit}
          onClosed={() => {
            setTarget(undefined);
          }}
        />
      )}
    </section>
  );
}

interface OwnerMethodsProps {
  readonly methods: readonly PaymentMethod[];
  /** My own methods: a bank transfer shows its IBAN, which another member does not read. */
  readonly mine: boolean;
  readonly online: boolean;
  readonly edit: MethodsEdit;
  readonly onOpen: (index: number, method: PaymentMethod) => void;
  /** The lines under the methods, as `<li>`: « Ajouter un moyen », « Terminé ». */
  readonly children: ReactNode;
}

/** A dragged method: where it was, where it is now, and the list when the drag began. */
interface Drag {
  readonly from: number;
  readonly at: number;
  readonly base: readonly PaymentMethod[];
  /** The middle of each line when the drag began, which the finger crosses to move the method. */
  readonly middles: readonly number[];
}

// Methods may repeat (two « Autre » alike): a key of its own for each, kept as they move.
function keysOf(methods: readonly PaymentMethod[]): string[] {
  const seen = new Map<string, number>();
  return methods.map((method) => {
    const text = JSON.stringify(method);
    const count = seen.get(text) ?? 0;
    seen.set(text, count + 1);
    return `${text}#${String(count)}`;
  });
}

/**
 * Methods to change: touching one opens its form, its handle moves it, by the finger (one change sent when it is let go) or by the arrows of the
 * keyboard (each move sent, the position said), the first being « Préféré ».
 */
function OwnerMethods({ methods, mine, online, edit, onOpen, children }: OwnerMethodsProps): ReactNode {
  const items = useRef<(HTMLLIElement | null)[]>([]);
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const [drag, setDrag] = useState<Drag>();
  const [said, setSaid] = useState('');
  // The handle moved by the keyboard, which keeps the focus as its line moves.
  const [moved, setMoved] = useState<string>();
  const keys = keysOf(methods);
  useLayoutEffect(() => {
    if (moved !== undefined) {
      handles.current.get(moved)?.focus();
    }
  }, [moved, methods]);
  const count = String(methods.length);

  const start = (event: PointerEvent<HTMLButtonElement>, index: number) => {
    // While a change is on its way the lines shown are about to change: a drag then would send them back.
    if (!online || edit.busy || event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const middles = items.current.slice(0, methods.length).map((item) => {
      const box = item?.getBoundingClientRect();
      return box === undefined ? 0 : box.top + box.height / 2;
    });
    setDrag({ from: index, at: index, base: methods, middles });
  };
  const follow = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag === undefined) {
      return;
    }
    const before = drag.middles.filter((middle, index) => index !== drag.from && middle < event.clientY).length;
    if (before !== drag.at) {
      setDrag({ ...drag, at: before });
      edit.preview(moveMethod(drag.base, drag.from, before));
    }
  };
  const end = () => {
    if (drag === undefined) {
      return;
    }
    setDrag(undefined);
    if (drag.at === drag.from) {
      edit.preview(undefined);
    } else {
      edit.reorder(moveMethod(drag.base, drag.from, drag.at));
    }
  };
  const key = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : undefined;
    if (to === undefined || to < 0 || to >= methods.length || !online) {
      return;
    }
    event.preventDefault();
    const method = methods[index];
    if (method === undefined) {
      return;
    }
    if (!edit.reorder(moveMethod(methods, index, to))) {
      return;
    }
    setMoved(keys[index]);
    setSaid(m.methods_position({ method: methodTitle(method), position: String(to + 1), count }));
  };

  return (
    <>
      <ul className={styles.list}>
        {methods.map((method, index) => {
          const title = methodTitle(method);
          const methodKey = keys[index] ?? String(index);
          return (
            <li
              key={methodKey}
              ref={(item) => {
                items.current[index] = item;
              }}
              className={`${styles.item ?? ''} ${drag?.at === index ? (styles.dragging ?? '') : ''}`}
            >
              <div className={styles.row}>
                <button
                  className={styles.open}
                  type="button"
                  // A list sent meanwhile would undo the change on its way.
                  disabled={edit.busy}
                  aria-label={m.methods_open_label({ method: title })}
                  onClick={() => {
                    onOpen(index, method);
                  }}
                >
                  <PaymentLogo type={method.type} />
                  <span className={styles.text}>
                    {index === 0 ? <span className={styles.rank}>{m.methods_preferred()}</span> : null}
                    <span className={styles.name}>{title}</span>
                    <OwnerIdentifier method={method} mine={mine} />
                  </span>
                </button>
                <button
                  ref={(handle) => {
                    if (handle === null) {
                      handles.current.delete(methodKey);
                    } else {
                      handles.current.set(methodKey, handle);
                    }
                  }}
                  className={styles.handle}
                  type="button"
                  disabled={!online}
                  aria-label={m.methods_move_label({ method: title, position: String(index + 1), count })}
                  onPointerDown={(event) => {
                    start(event, index);
                  }}
                  onPointerMove={follow}
                  onPointerUp={end}
                  onPointerCancel={end}
                  onKeyDown={(event) => {
                    key(event, index);
                  }}
                >
                  <HandleIcon />
                </button>
              </div>
            </li>
          );
        })}
        {children}
      </ul>
      <p className={layout.visuallyHidden} role="status">
        {said}
      </p>
    </>
  );
}

/**
 * A method to change shows what was given: a bank transfer its holder, and on its owner's sheet its IBAN in groups of four, to read it again; never
 * to another member (docs/decisions/moyens-de-remboursement.md, point 15), whose form shows it only to change it.
 */
function OwnerIdentifier({ method, mine }: { readonly method: PaymentMethod; readonly mine: boolean }): ReactNode {
  if (method.type === 'bankTransfer' && mine) {
    return (
      <>
        <span className={styles.identifier}>{method.holder}</span>
        <span className={`${styles.identifier ?? ''} ${styles.wrap ?? ''}`}>{formatIban(method.iban)}</span>
      </>
    );
  }
  return <span className={styles.identifier}>{shownIdentifier(method)}</span>;
}

/** The band of the methods: « PayPal retiré » with « Annuler », or why a change failed. */
export function MethodsBand({ edit }: { readonly edit: MethodsEdit }): ReactNode {
  const { band } = edit;
  if (band === undefined) {
    return null;
  }
  if (band.kind === 'failed') {
    return (
      <Band nav={false} alert>
        {band.message}
      </Band>
    );
  }
  return (
    <Band
      nav={false}
      action={{
        text: edit.busy ? m.undo_cancelling() : m.undo_button(),
        label: m.method_removed_undo_label(),
        disabled: edit.busy,
        onClick: edit.undo,
      }}
    >
      <BandTitle>{m.method_removed({ method: band.title })}</BandTitle>
      {band.error === undefined ? null : <BandDetail alert>{band.error}</BandDetail>}
    </Band>
  );
}

function PlusIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function DoneIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function HandleIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="9" cy="6" r="1.6" />
      <circle cx="15" cy="6" r="1.6" />
      <circle cx="9" cy="12" r="1.6" />
      <circle cx="15" cy="12" r="1.6" />
      <circle cx="9" cy="18" r="1.6" />
      <circle cx="15" cy="18" r="1.6" />
    </svg>
  );
}
