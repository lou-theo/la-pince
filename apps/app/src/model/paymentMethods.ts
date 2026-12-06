import {
  LYDIA_LINK_HOSTS,
  MAX_PAYMENT_METHODS,
  type PaymentMethod,
  paymentMethodSchema,
  type PaymentMethodType,
  phoneForCopy,
  REVOLUT_LINK_HOSTS,
} from '@la-pince/core';

/** The kinds of payment method in the order the sheet to add one offers them. */
export const METHOD_TYPES: readonly PaymentMethodType[] = ['wero', 'paypal', 'lydia', 'revolut', 'bankTransfer', 'other'];

/** How a method of several identifiers is given: PayPal by its PayPal.Me name, an e-mail or a phone… One for Wero, a bank transfer and « Autre ». */
export type MethodVia = 'paypalMe' | 'email' | 'phone' | 'link' | 'revtag' | 'only';

/** The identifiers each kind offers, its tabs, the first chosen when the form opens. */
export const METHOD_VIAS: Readonly<Record<PaymentMethodType, readonly MethodVia[]>> = {
  wero: ['only'],
  paypal: ['paypalMe', 'email', 'phone'],
  lydia: ['phone', 'email', 'link'],
  revolut: ['revtag', 'link'],
  bankTransfer: ['only'],
  other: ['only'],
};

/** A field of the form of a method, under the name the core's schema gives it. */
export type MethodField = 'phone' | 'name' | 'email' | 'url' | 'revtag' | 'holder' | 'iban' | 'bic' | 'detail';

/** The fields of a kind and identifier, in the order of the form; the BIC alone is optional. */
export function methodFields(type: PaymentMethodType, via: MethodVia): readonly MethodField[] {
  switch (type) {
    case 'wero':
      return ['phone'];
    case 'bankTransfer':
      return ['holder', 'iban', 'bic'];
    case 'other':
      return ['name', 'detail'];
    case 'paypal':
    case 'lydia':
    case 'revolut':
      return [viaField(via)];
  }
}

function viaField(via: MethodVia): MethodField {
  switch (via) {
    case 'paypalMe':
      return 'name';
    case 'link':
      return 'url';
    case 'revtag':
    case 'email':
    case 'phone':
      return via;
    case 'only':
      throw new Error('A method of several identifiers names one.');
  }
}

/** What the form of a method holds while it is typed: its kind, which identifier, and the text of each field. */
export interface MethodDraft {
  readonly type: PaymentMethodType;
  readonly via: MethodVia;
  readonly fields: Readonly<Partial<Record<MethodField, string>>>;
}

/** The form of a new method of that kind, on its first identifier, its fields empty. */
export function newDraft(type: PaymentMethodType): MethodDraft {
  const [via = 'only'] = METHOD_VIAS[type];
  return { type, via, fields: {} };
}

/** An IBAN in groups of four, as a bank prints it. */
export function formatIban(iban: string): string {
  return iban.replace(/(.{4})(?=.)/g, '$1 ');
}

/** The form of a method given before, to change it: its values as the server keeps them, the IBAN in groups of four. */
export function draftOf(method: PaymentMethod): MethodDraft {
  switch (method.type) {
    case 'wero':
      return { type: 'wero', via: 'only', fields: { phone: method.phone } };
    case 'paypal':
      return paypalDraft(method);
    case 'lydia':
      return lydiaDraft(method);
    case 'revolut':
      return method.via === 'revtag'
        ? { type: 'revolut', via: 'revtag', fields: { revtag: method.revtag } }
        : { type: 'revolut', via: 'link', fields: { url: method.url } };
    case 'bankTransfer':
      return { type: 'bankTransfer', via: 'only', fields: { holder: method.holder, iban: formatIban(method.iban), bic: method.bic ?? '' } };
    case 'other':
      return { type: 'other', via: 'only', fields: { name: method.name, detail: method.detail } };
  }
}

function paypalDraft(method: Extract<PaymentMethod, { type: 'paypal' }>): MethodDraft {
  switch (method.via) {
    case 'paypalMe':
      return { type: 'paypal', via: 'paypalMe', fields: { name: method.name } };
    case 'email':
      return { type: 'paypal', via: 'email', fields: { email: method.email } };
    case 'phone':
      return { type: 'paypal', via: 'phone', fields: { phone: method.phone } };
  }
}

function lydiaDraft(method: Extract<PaymentMethod, { type: 'lydia' }>): MethodDraft {
  switch (method.via) {
    case 'phone':
      return { type: 'lydia', via: 'phone', fields: { phone: method.phone } };
    case 'email':
      return { type: 'lydia', via: 'email', fields: { email: method.email } };
    case 'link':
      return { type: 'lydia', via: 'link', fields: { url: method.url } };
  }
}

/** Whether every field the method needs is typed, the BIC being optional: before that, « Ajouter » stays greyed and no error shows. */
export function isFilled(draft: MethodDraft): boolean {
  return methodFields(draft.type, draft.via).every((field) => field === 'bic' || (draft.fields[field] ?? '').trim() !== '');
}

/** The method a form gives, as the server would store it, or the cause of each field it refuses (`invalid_iban`, `phone_too_short`…). */
export type ReadMethod =
  { readonly ok: true; readonly value: PaymentMethod } | { readonly ok: false; readonly errors: Readonly<Partial<Record<MethodField, string>>> };

/** Reads a form by the core's schema of a method, which the server applies too, so that a refusal shows under its field before anything is sent. */
export function readDraft(draft: MethodDraft): ReadMethod {
  const fields = methodFields(draft.type, draft.via);
  const sent: Record<string, string> = {};
  for (const field of fields) {
    const text = draft.fields[field] ?? '';
    // An empty BIC is no BIC.
    if (field !== 'bic' || text.trim() !== '') {
      sent[field] = text;
    }
  }
  const parsed = paymentMethodSchema.safeParse({ type: draft.type, ...(draft.via === 'only' ? {} : { via: draft.via }), ...sent });
  if (parsed.success) {
    return { ok: true, value: parsed.data };
  }
  // The first cause of each field, as the schema checks them in order.
  const errors = fields.flatMap((field) => {
    const issue = parsed.error.issues.find((candidate) => candidate.path[0] === field);
    return issue === undefined ? [] : [[field, issue.message] as const];
  });
  return { ok: false, errors: Object.fromEntries(errors) };
}

/** Kinds a member already gave, which the sheet to add one greys: each once, except « Autre ». */
export function takenTypes(methods: readonly PaymentMethod[]): ReadonlySet<PaymentMethodType> {
  return new Set(methods.map((method) => method.type).filter((type) => type !== 'other'));
}

/** Whether the member may add a method: they hold fewer than the most. */
export function canAdd(methods: readonly PaymentMethod[]): boolean {
  return methods.length < MAX_PAYMENT_METHODS;
}

/** The list with the method at `from` moved to `to`, the others keeping their order. */
export function moveMethod<T>(methods: readonly T[], from: number, to: number): T[] {
  const moved = [...methods];
  const [method] = moved.splice(from, 1);
  if (method === undefined) {
    return moved;
  }
  moved.splice(Math.max(0, Math.min(to, moved.length)), 0, method);
  return moved;
}

/**
 * Where a method opened at `at` now is in the list, which a change on another phone may have moved or emptied since: the same method, at `at` when
 * it is still there (two alike), else the first one; -1 when it is gone.
 */
export function findMethod(methods: readonly PaymentMethod[], method: PaymentMethod, at: number): number {
  const text = JSON.stringify(method);
  const same = (one: PaymentMethod | undefined) => one !== undefined && JSON.stringify(one) === text;
  return same(methods[at]) ? at : methods.findIndex(same);
}

/** The PayPal.Me link that opens a payment of that amount: `https://paypal.me/<nom>/91.31EUR`, a decimal point, two decimals. */
export function paypalMeLink(name: string, cents: number): string {
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new RangeError(`not a whole, positive number of cents: ${String(cents)}`);
  }
  return `https://paypal.me/${encodeURIComponent(name)}/${String(Math.trunc(cents / 100))}.${String(cents % 100).padStart(2, '0')}EUR`;
}

/** The link a method opens without an amount: a link of Lydia or Revolut on a host of the core's lists only, any other being copied. */
export function openLink(method: PaymentMethod): string | undefined {
  if ((method.type !== 'lydia' && method.type !== 'revolut') || method.via !== 'link') {
    return undefined;
  }
  const hosts: readonly string[] = method.type === 'lydia' ? LYDIA_LINK_HOSTS : REVOLUT_LINK_HOSTS;
  try {
    const url = new URL(method.url);
    return url.protocol === 'https:' && hosts.includes(url.hostname) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** What the payer reads of a method under its name: the PayPal.Me link, the number, the e-mail, the Revtag, the link without its scheme, the detail. */
export function shownIdentifier(method: PaymentMethod): string {
  switch (method.type) {
    case 'wero':
      return method.phone;
    case 'paypal':
      return method.via === 'paypalMe' ? `paypal.me/${method.name}` : method.via === 'email' ? method.email : method.phone;
    case 'lydia':
      return method.via === 'link' ? withoutScheme(method.url) : method.via === 'email' ? method.email : method.phone;
    case 'revolut':
      return method.via === 'revtag' ? `@${method.revtag}` : withoutScheme(method.url);
    case 'bankTransfer':
      return method.holder;
    case 'other':
      return method.detail;
  }
}

function withoutScheme(url: string): string {
  return url.replace(/^https:\/\//, '');
}

/** What « Copier » puts in the clipboard: a number in its digits and its `+`, the PayPal.Me or Revolut link whole, the Revtag with its `@`. */
export function copiedIdentifier(method: Exclude<PaymentMethod, { type: 'bankTransfer' }>): string {
  switch (method.type) {
    case 'wero':
      return phoneForCopy(method.phone);
    case 'paypal':
      return method.via === 'paypalMe' ? `https://paypal.me/${method.name}` : method.via === 'email' ? method.email : phoneForCopy(method.phone);
    case 'lydia':
      return method.via === 'link' ? method.url : method.via === 'email' ? method.email : phoneForCopy(method.phone);
    case 'revolut':
      return method.via === 'revtag' ? `@${method.revtag}` : method.url;
    case 'other':
      return method.detail;
  }
}

/** The badges under a line to pay: the first `most` methods in order of preference, and how many more (« +2 »). */
export function badgesOf(methods: readonly PaymentMethod[], most = 3): { readonly shown: readonly PaymentMethod[]; readonly more: number } {
  return { shown: methods.slice(0, most), more: Math.max(0, methods.length - most) };
}
