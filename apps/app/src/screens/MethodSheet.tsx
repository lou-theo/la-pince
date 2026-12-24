import {
  MAX_EMAIL_LENGTH,
  MAX_HOLDER_LENGTH,
  MAX_IBAN_INPUT_LENGTH,
  MAX_LINK_LENGTH,
  MAX_OTHER_DETAIL_LENGTH,
  MAX_OTHER_NAME_LENGTH,
  MAX_PHONE_LENGTH,
  type PaymentMethod,
  type PaymentMethodType,
} from '@la-pince/core';
import { type InputHTMLAttributes, type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import {
  draftOf,
  findMethod,
  isFilled,
  METHOD_TYPES,
  METHOD_VIAS,
  type MethodDraft,
  type MethodField,
  methodFields,
  type MethodVia,
  newDraft,
  readDraft,
  takenTypes,
} from '../model/paymentMethods.ts';
import sheet from '../styles/sheet.module.css';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { CloseIcon } from './FormFrame.tsx';
import me from './Me.module.css';
import { methodName, methodTitle } from './PayerMethods.tsx';
import { PaymentLogo } from './PaymentLogo.tsx';
import styles from './PaymentMethods.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { type MethodsEdit, methodsErrorMessage } from './useMethodsEdit.ts';
import { useMounted } from './useMounted.ts';

/** What the sheet opens on: the tiles to add a method, or the form of the method at `index` to change it. */
export type MethodSheetTarget = { readonly kind: 'add' } | { readonly kind: 'edit'; readonly index: number; readonly method: PaymentMethod };

interface MethodSheetProps {
  readonly target: MethodSheetTarget;
  /** The member's methods as the group holds them, which a change replaces whole. */
  readonly methods: readonly PaymentMethod[];
  /** My own methods: labels in the first person (« Mon numéro Wero »). */
  readonly mine: boolean;
  /** The member's name, in the hints of another member's form. */
  readonly name: string;
  readonly online: boolean;
  readonly edit: MethodsEdit;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
}

/**
 * The sheet of a payment method, a native modal dialog opened as it mounts: the six kinds to add one, a kind already given greyed (except « Autre »),
 * then its form; or the form of a method given, « Enregistrer » and « Retirer ce moyen ». Each field is checked by the core's schema, which the server
 * applies too: its errors show once « Ajouter » is touched, then as the person types.
 */
export function MethodSheet({ target, methods, mine, name, online, edit, onClosed }: MethodSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const mounted = useMounted();
  const [draft, setDraft] = useState<MethodDraft | undefined>(() => (target.kind === 'edit' ? draftOf(target.method) : undefined));
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // What is typed reaches the group only at « Ajouter »: a new version must not reload the page meanwhile.
  useHoldUpdate(true);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => {
    dialog.current?.close();
  };

  if (draft === undefined) {
    const taken = takenTypes(methods);
    return (
      <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
        <div className={sheet.sheetContent}>
          <span className={sheet.handle} aria-hidden="true" />
          <SheetHead id={titleId} onClose={close}>
            {m.methods_add()}
          </SheetHead>
          <div className={styles.tiles}>
            {METHOD_TYPES.map((type) => (
              <button
                key={type}
                className={styles.tile}
                type="button"
                disabled={taken.has(type)}
                onClick={() => {
                  setDraft(newDraft(type));
                }}
              >
                <PaymentLogo type={type} />
                {methodName(type)}
              </button>
            ))}
          </div>
        </div>
      </dialog>
    );
  }

  const read = readDraft(draft);
  const errors = checked && !read.ok ? read.errors : {};
  const filled = isFilled(draft);
  const blocked = busy || !online || !filled || (checked && !read.ok);
  const submit = async () => {
    if (busy || !online || !filled) {
      return;
    }
    setChecked(true);
    if (!read.ok) {
      return;
    }
    // The method changed is found again by its value: another phone may have moved or removed it since the sheet opened.
    const at = target.kind === 'edit' ? findMethod(methods, target.method, target.index) : methods.length;
    if (at === -1) {
      setError(m.method_error_refused());
      return;
    }
    const list = target.kind === 'edit' ? methods.map((method, index) => (index === at ? read.value : method)) : [...methods, read.value];
    setBusy(true);
    setError(undefined);
    const result = await edit.save(list);
    if (!mounted.current) {
      return;
    }
    setBusy(false);
    if (result.ok) {
      close();
    } else {
      setError(methodsErrorMessage(result.error));
    }
  };
  const update = (change: Partial<MethodDraft>) => {
    setDraft({ ...draft, ...change });
    setError(undefined);
  };
  const vias = METHOD_VIAS[draft.type];
  return (
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
      <form
        className={sheet.sheetContent}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <span className={sheet.handle} aria-hidden="true" />
        <SheetHead id={titleId} onClose={close}>
          <span className={styles.formTitle}>
            <PaymentLogo type={draft.type} />
            {target.kind === 'edit' ? methodTitle(target.method) : methodName(draft.type)}
          </span>
        </SheetHead>
        {vias.length > 1 ? (
          <div className={styles.tabs} role="group" aria-label={methodName(draft.type)}>
            {vias.map((via) => (
              <button
                key={via}
                className={styles.tab}
                type="button"
                aria-pressed={via === draft.via}
                onClick={() => {
                  update({ via });
                  setChecked(false);
                }}
              >
                {viaName(via)}
              </button>
            ))}
          </div>
        ) : null}
        {methodFields(draft.type, draft.via).map((field) => (
          <Field
            key={`${draft.via}-${field}`}
            field={field}
            draft={draft}
            mine={mine}
            error={errors[field]}
            onChange={(text) => {
              update({ fields: { ...draft.fields, [field]: text } });
            }}
          />
        ))}
        <Hint draft={draft} mine={mine} name={name} />
        {error === undefined ? null : (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {online ? null : (
          <p className={styles.error} role="status">
            {m.edit_offline()}
          </p>
        )}
        <button className={styles.submit} type="submit" aria-disabled={blocked}>
          {busy ? m.method_sending() : target.kind === 'edit' ? m.method_save() : m.method_add()}
        </button>
        {target.kind === 'edit' ? (
          <button
            className={styles.remove}
            type="button"
            disabled={busy || !online}
            onClick={() => {
              close();
              edit.remove(target.method, target.index, methodTitle(target.method));
            }}
          >
            {m.method_remove()}
          </button>
        ) : null}
      </form>
    </dialog>
  );
}

export function SheetHead({ id, onClose, children }: { readonly id: string; readonly onClose: () => void; readonly children: ReactNode }): ReactNode {
  return (
    <div className={sheet.sheetHead}>
      <h2 id={id} className={sheet.sheetTitle}>
        {children}
      </h2>
      <button className={sheet.close} type="button" aria-label={m.form_close()} onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
}

function viaName(via: MethodVia): string {
  switch (via) {
    case 'paypalMe':
      return m.method_via_paypal_me();
    case 'email':
      return m.method_via_email();
    case 'phone':
      return m.method_via_phone();
    case 'link':
      return m.method_via_link();
    case 'revtag':
      return m.method_via_revtag();
    case 'only':
      return '';
  }
}

/** The label of a field, in the first person for my own methods. */
function fieldLabel(type: PaymentMethodType, field: MethodField, mine: boolean): string {
  switch (field) {
    case 'holder':
      return m.method_field_holder();
    case 'iban':
      return m.method_field_iban();
    case 'bic':
      return m.method_field_bic();
    case 'detail':
      return m.method_field_other_detail();
    case 'revtag':
      return mine ? m.method_field_revtag_me() : m.method_field_revtag();
    case 'name':
      if (type === 'other') {
        return m.method_field_other_name();
      }
      return mine ? m.method_field_paypal_me_me() : m.method_field_paypal_me();
    case 'url':
      if (type === 'lydia') {
        return mine ? m.method_field_lydia_link_me() : m.method_field_lydia_link();
      }
      return mine ? m.method_field_revolut_link_me() : m.method_field_revolut_link();
    case 'email':
      if (type === 'lydia') {
        return mine ? m.method_field_lydia_email_me() : m.method_field_lydia_email();
      }
      return mine ? m.method_field_paypal_email_me() : m.method_field_paypal_email();
    case 'phone':
      if (type === 'wero') {
        return mine ? m.method_field_wero_me() : m.method_field_wero();
      }
      if (type === 'lydia') {
        return mine ? m.method_field_lydia_phone_me() : m.method_field_lydia_phone();
      }
      return mine ? m.method_field_paypal_phone_me() : m.method_field_paypal_phone();
  }
}

/** The message under a field for the cause the core's schema gives. */
function fieldError(type: PaymentMethodType, code: string): string {
  switch (code) {
    case 'invalid_phone':
      return m.method_error_phone();
    case 'phone_too_short':
      return m.method_error_phone_short();
    case 'phone_too_long':
      return m.method_error_phone_long();
    case 'invalid_email':
      return m.method_error_email();
    case 'invalid_paypal_me':
      return m.method_error_paypal_me();
    case 'invalid_revtag':
      return m.method_error_revtag();
    case 'invalid_link':
      return type === 'lydia' ? m.method_error_lydia_link() : m.method_error_revolut_link();
    case 'invalid_iban':
      return m.method_error_iban();
    case 'invalid_bic':
      return m.method_error_bic();
    case 'bic_country_mismatch':
      return m.method_error_bic_country();
    default:
      return m.method_error_text();
  }
}

/** What each field takes and how the phone's keyboard helps: a pasted link is taken by the fields of a name, which the schema reduces. */
const INPUTS: Readonly<Record<MethodField, InputHTMLAttributes<HTMLInputElement> & { readonly maxLength: number }>> = {
  phone: { maxLength: MAX_PHONE_LENGTH, type: 'tel', inputMode: 'tel', autoComplete: 'tel' },
  email: { maxLength: MAX_EMAIL_LENGTH, type: 'email', inputMode: 'email', autoComplete: 'email' },
  name: { maxLength: MAX_LINK_LENGTH, autoComplete: 'off', autoCapitalize: 'none' },
  revtag: { maxLength: MAX_LINK_LENGTH, autoComplete: 'off', autoCapitalize: 'none' },
  url: { maxLength: MAX_LINK_LENGTH, type: 'url', inputMode: 'url', autoComplete: 'url', autoCapitalize: 'none' },
  holder: { maxLength: MAX_HOLDER_LENGTH, autoComplete: 'name' },
  iban: { maxLength: MAX_IBAN_INPUT_LENGTH, autoComplete: 'off', autoCapitalize: 'characters', spellCheck: false },
  bic: { maxLength: MAX_IBAN_INPUT_LENGTH, autoComplete: 'off', autoCapitalize: 'characters', spellCheck: false },
  detail: { maxLength: MAX_OTHER_DETAIL_LENGTH, autoComplete: 'off' },
};

interface FieldProps {
  readonly field: MethodField;
  readonly draft: MethodDraft;
  readonly mine: boolean;
  readonly error: string | undefined;
  readonly onChange: (text: string) => void;
}

function Field({ field, draft, mine, error, onChange }: FieldProps): ReactNode {
  const id = useId();
  const errorId = `${id}-error`;
  const prefix = field === 'name' && draft.type === 'paypal' ? 'paypal.me/' : field === 'revtag' ? '@' : undefined;
  const maxLength = field === 'name' && draft.type === 'other' ? MAX_OTHER_NAME_LENGTH : INPUTS[field].maxLength;
  return (
    <div className={styles.field}>
      <label htmlFor={id}>
        {fieldLabel(draft.type, field, mine)}
        {field === 'bic' ? <span className={styles.optional}> {m.method_field_optional()}</span> : null}
      </label>
      <span className={`${styles.inputBox ?? ''} ${error === undefined ? '' : (styles.invalid ?? '')}`}>
        {prefix === undefined ? null : (
          <span className={styles.prefix} aria-hidden="true">
            {prefix}
          </span>
        )}
        <input
          id={id}
          className={styles.input}
          {...INPUTS[field]}
          maxLength={maxLength}
          value={draft.fields[field] ?? ''}
          placeholder={field === 'bic' ? m.method_bic_placeholder() : undefined}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={error === undefined ? undefined : errorId}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      </span>
      {error === undefined ? null : (
        <span id={errorId} className={styles.error}>
          {fieldError(draft.type, error)}
        </span>
      )}
    </div>
  );
}

function Hint({ draft, mine, name }: { readonly draft: MethodDraft; readonly mine: boolean; readonly name: string }): ReactNode {
  if (draft.type === 'paypal') {
    return <p className={me.hint}>{mine ? m.method_paypal_hint_me() : m.method_paypal_hint({ name })}</p>;
  }
  if (draft.type === 'bankTransfer') {
    return <p className={me.hint}>{mine ? m.method_holder_hint_me() : m.method_holder_hint({ name })}</p>;
  }
  return null;
}
