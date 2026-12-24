import type { PaymentMethod, PaymentMethodType } from '@la-pince/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { copiedIdentifier, openLink, paypalMeLink, shownIdentifier } from '../model/paymentMethods.ts';
import { PaymentLogo } from './PaymentLogo.tsx';
import styles from './PaymentMethods.module.css';
import { useMounted } from './useMounted.ts';

/** How long « Copié » stays on the button. */
const COPIED_DURATION = 2_000;

/** The name of a kind of method, as its tile and its line say it. */
export function methodName(type: PaymentMethodType): string {
  switch (type) {
    case 'wero':
      return m.method_wero();
    case 'paypal':
      return m.method_paypal();
    case 'lydia':
      return m.method_lydia();
    case 'revolut':
      return m.method_revolut();
    case 'bankTransfer':
      return m.method_bank_transfer();
    case 'other':
      return m.method_other();
  }
}

/** The name a method shows: its kind's, or the one given to a method « Autre ». */
export function methodTitle(method: PaymentMethod): string {
  return method.type === 'other' ? method.name : methodName(method.type);
}

/** A copy to the clipboard: which button said « Copié » last, and the text a refused copy leaves to select by hand. */
export interface Copy {
  readonly copied: string | undefined;
  readonly failed: { readonly key: string; readonly text: string } | undefined;
  readonly copy: (key: string, text: string) => void;
}

/** Copies a text, the button named `key` saying « Copié » for two seconds; without a clipboard (refused, or an old browser), the text shows to select. */
export function useCopy(): Copy {
  const [copied, setCopied] = useState<string>();
  const [failed, setFailed] = useState<Copy['failed']>();
  const mounted = useMounted();
  useEffect(() => {
    if (copied === undefined) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setCopied(undefined);
    }, COPIED_DURATION);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);
  return {
    copied,
    failed,
    copy: (key, text) => {
      // Absent outside a secure context and in some webviews, whatever the types say.
      const clipboard = navigator.clipboard as Clipboard | undefined;
      const written = clipboard === undefined ? Promise.reject(new Error('No clipboard')) : clipboard.writeText(text);
      written.then(
        () => {
          if (mounted.current) {
            setFailed(undefined);
            setCopied(key);
          }
        },
        () => {
          if (mounted.current) {
            setCopied(undefined);
            setFailed({ key, text });
          }
        },
      );
    },
  };
}

/**
 * A button that copies, its text becoming « Copié » once done; `text` its words, none for the icon alone, `label` its name when its words alone say
 * too little.
 */
export function CopyButton({ copy, id, value, text, label }: CopyButtonProps): ReactNode {
  const done = copy.copied === id;
  return (
    <button
      className={styles.copy}
      type="button"
      aria-label={label === undefined ? undefined : done ? `${label} : ${m.copied()}` : label}
      onClick={() => {
        copy.copy(id, value);
      }}
    >
      <CopyIcon />
      {done ? m.copied() : text}
    </button>
  );
}

interface CopyButtonProps {
  readonly copy: Copy;
  readonly id: string;
  readonly value: string;
  readonly text?: string;
  readonly label?: string;
}

/** The text a refused copy leaves, selected at once, to copy by hand. */
export function CopyFallback({ copy, id }: { readonly copy: Copy; readonly id: string }): ReactNode {
  const field = useRef<HTMLInputElement>(null);
  const text = copy.failed?.key === id ? copy.failed.text : undefined;
  useEffect(() => {
    field.current?.focus();
  }, [text]);
  if (text === undefined) {
    return null;
  }
  return (
    <label className={styles.fallback}>
      {m.copy_failed()}
      <input
        ref={field}
        type="text"
        readOnly
        value={text}
        onFocus={(event) => {
          // `select()` leaves nothing selected on iOS Safari (ShareLink.tsx, `ManualLink`).
          event.currentTarget.setSelectionRange(0, event.currentTarget.value.length);
        }}
      />
    </label>
  );
}

interface PayerMethodsProps {
  readonly methods: readonly PaymentMethod[];
  /** What I owe the member, which « Payer avec PayPal » fills in; none when no line of mine goes to them. */
  readonly amount: number | undefined;
  /** A last line under the methods, as a `<li>`: « Modifier ». */
  readonly children?: ReactNode;
}

/**
 * A member's payment methods as the payer reads them, in order of preference, the first « Préféré »: PayPal.Me opens a payment of what I owe, a link
 * of Lydia or Revolut opens their page, a bank transfer copies its holder, IBAN and BIC, every other method copies its identifier
 * (docs/decisions/moyens-de-remboursement.md, points 14 and 15).
 */
export function PayerMethods({ methods, amount, children }: PayerMethodsProps): ReactNode {
  const copy = useCopy();
  return (
    <ul className={styles.list}>
      {methods.map((method, index) => {
        const key = `${String(index)}-${method.type}`;
        return (
          <li key={key} className={styles.item}>
            <PayerMethod method={method} preferred={index === 0} amount={amount} copy={copy} id={key} />
          </li>
        );
      })}
      {children}
    </ul>
  );
}

interface PayerMethodProps {
  readonly method: PaymentMethod;
  readonly preferred: boolean;
  readonly amount: number | undefined;
  readonly copy: Copy;
  readonly id: string;
}

function PayerMethod({ method, preferred, amount, copy, id }: PayerMethodProps): ReactNode {
  const name = methodTitle(method);
  const head = (
    <>
      <PaymentLogo type={method.type} />
      <span className={styles.text}>
        {preferred ? <span className={styles.rank}>{m.methods_preferred()}</span> : null}
        <span className={styles.name}>{name}</span>
        <span className={styles.identifier}>{shownIdentifier(method)}</span>
      </span>
    </>
  );
  if (method.type === 'bankTransfer') {
    const copies: { key: string; value: string; text: string; label: string }[] = [
      { key: 'holder', value: method.holder, text: m.copy_holder(), label: m.copy_holder_label() },
      { key: 'iban', value: method.iban, text: m.copy_iban(), label: m.copy_iban_label() },
      ...(method.bic === undefined ? [] : [{ key: 'bic', value: method.bic, text: m.copy_bic(), label: m.copy_bic_label() }]),
    ];
    return (
      <>
        <div className={styles.row}>{head}</div>
        <div className={styles.copies}>
          {copies.map((one) => (
            <CopyButton key={one.key} copy={copy} id={`${id}-${one.key}`} value={one.value} text={one.text} label={one.label} />
          ))}
        </div>
        {copies.map((one) => (
          <CopyFallback key={one.key} copy={copy} id={`${id}-${one.key}`} />
        ))}
      </>
    );
  }
  if (method.type === 'paypal' && method.via === 'paypalMe' && amount !== undefined) {
    const text = m.pay_paypal({ amount: formatCents(amount) });
    return (
      <>
        <div className={styles.row}>{head}</div>
        <a
          className={styles.pay}
          href={paypalMeLink(method.name, amount)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={m.open_label({ text })}
        >
          {text}
          <OutIcon />
        </a>
      </>
    );
  }
  const link = openLink(method);
  if (link !== undefined) {
    const text = method.type === 'lydia' ? m.open_lydia() : m.open_revolut();
    return (
      <div className={styles.row}>
        {head}
        <a className={styles.copy} href={link} target="_blank" rel="noopener noreferrer" aria-label={m.open_label({ text })}>
          {text}
          <OutIcon />
        </a>
      </div>
    );
  }
  return (
    <>
      <div className={styles.row}>
        {head}
        <CopyButton copy={copy} id={id} value={copiedIdentifier(method)} text={m.copy()} label={copyLabel(method)} />
      </div>
      <CopyFallback copy={copy} id={id} />
    </>
  );
}

function copyLabel(method: Exclude<PaymentMethod, { type: 'bankTransfer' }>): string {
  const name = methodName(method.type);
  switch (method.type) {
    case 'wero':
      return m.copy_number({ method: name });
    case 'paypal':
    case 'lydia':
      return method.via === 'paypalMe'
        ? m.copy_paypal_me()
        : method.via === 'email'
          ? m.copy_email({ method: name })
          : method.via === 'phone'
            ? m.copy_number({ method: name })
            : m.copy_link({ method: name });
    case 'revolut':
      return method.via === 'revtag' ? m.copy_revtag() : m.copy_link({ method: name });
    case 'other':
      return m.copy_detail({ method: method.name });
  }
}

export function CopyIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h8" />
    </svg>
  );
}

function OutIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  );
}
