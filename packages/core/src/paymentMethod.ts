import { electronicFormatIBAN, isValidBIC, isValidIBAN } from 'ibantools';
import { z } from 'zod';

import { enteredTextSchema, textSchema } from './text.ts';

// Bounds of what a member types, exported for the app's fields. A phone number of the E.164 plan has 15 digits at most, written here with spaces,
// dots or dashes; an e-mail address has 254 characters at most (RFC 5321). The name of PayPal.Me and the Revtag are bounded once a pasted link is
// reduced to them, their fields taking up to `MAX_LINK_LENGTH`.
export const MAX_PHONE_LENGTH = 20;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_PAYPAL_ME_NAME_LENGTH = 20;
export const MAX_REVTAG_LENGTH = 30;
export const MAX_LINK_LENGTH = 200;
export const MAX_HOLDER_LENGTH = 70;
export const MAX_OTHER_NAME_LENGTH = 30;
export const MAX_OTHER_DETAIL_LENGTH = 200;

/** Most payment methods a member may give. */
export const MAX_PAYMENT_METHODS = 10;

const MIN_PHONE_DIGITS = 8;
const MAX_PHONE_DIGITS = 15;

/** What the fields of the IBAN and the BIC take: an IBAN has 34 characters at most (ISO 13616), here with room for groups of four. */
export const MAX_IBAN_INPUT_LENGTH = 50;

// The countries whose accounts have an IBAN of France but a BIC of their own territory: overseas departments and collectivities.
const FRENCH_IBAN_TERRITORIES = new Set(['GF', 'GP', 'MQ', 'RE', 'YT', 'NC', 'PF', 'PM', 'MF', 'WF', 'TF', 'BL']);

// Lydia's site is on lydia.me, the form of a member's page link under it not being documented publicly; lydia-app.com leads to the home page of
// Sumeria, its bank, not to a member's page.
export const REVOLUT_LINK_HOSTS = ['revolut.me', 'www.revolut.me'] as const;
export const LYDIA_LINK_HOSTS = ['lydia.me', 'www.lydia.me'] as const;
const PAYPAL_ME_HOSTS = ['paypal.me', 'www.paypal.me'] as const;

// Read back as stored: the forms only, without the checksums, which need ibantools. The app parses its saved copy of the group with these, and a
// copy it refuses is erased: a payment method it cannot read is left out on its own, never the member nor the group.
const IBAN_FORM = /^[A-Z]{2}[0-9]{2}[A-Z0-9]{1,30}$/;
const BIC_FORM = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
// A link is opened by the app: only `https:`, whatever its host, so that a host added by a newer version still reads.
const isHttpsLink = (text: string) => /^https:\/\/[^\s]+$/.test(text);

const readLink = textSchema(MAX_LINK_LENGTH).refine(isHttpsLink);

const readPaymentMethodSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('wero'), phone: textSchema(MAX_PHONE_LENGTH) }),
  z.discriminatedUnion('via', [
    z.object({ type: z.literal('paypal'), via: z.literal('paypalMe'), name: textSchema(MAX_PAYPAL_ME_NAME_LENGTH) }),
    z.object({ type: z.literal('paypal'), via: z.literal('email'), email: textSchema(MAX_EMAIL_LENGTH) }),
    z.object({ type: z.literal('paypal'), via: z.literal('phone'), phone: textSchema(MAX_PHONE_LENGTH) }),
  ]),
  z.discriminatedUnion('via', [
    z.object({ type: z.literal('lydia'), via: z.literal('phone'), phone: textSchema(MAX_PHONE_LENGTH) }),
    z.object({ type: z.literal('lydia'), via: z.literal('email'), email: textSchema(MAX_EMAIL_LENGTH) }),
    z.object({ type: z.literal('lydia'), via: z.literal('link'), url: readLink }),
  ]),
  z.discriminatedUnion('via', [
    z.object({ type: z.literal('revolut'), via: z.literal('revtag'), revtag: textSchema(MAX_REVTAG_LENGTH) }),
    z.object({ type: z.literal('revolut'), via: z.literal('link'), url: readLink }),
  ]),
  z.object({
    type: z.literal('bankTransfer'),
    holder: textSchema(MAX_HOLDER_LENGTH),
    iban: z.string().regex(IBAN_FORM),
    bic: z.string().regex(BIC_FORM).optional(),
  }),
  z.object({ type: z.literal('other'), name: textSchema(MAX_OTHER_NAME_LENGTH), detail: textSchema(MAX_OTHER_DETAIL_LENGTH) }),
]);

/**
 * The payment methods of a member as the app reads them, in order of preference: one it cannot read (of a kind added by a newer version, or
 * malformed) is left out alone, and a value that is not a list reads as none.
 */
export const readPaymentMethodsSchema = z
  .array(z.unknown())
  .transform((methods): PaymentMethod[] => methods.flatMap((method) => readPaymentMethodSchema.safeParse(method).data ?? []))
  .optional()
  .catch(undefined);

/** The phone number to copy or dial: its digits and a leading `+`, without the spaces, dots, dashes and brackets it was typed with. */
export function phoneForCopy(phone: string): string {
  // `+33 (0)6…`: the trunk 0 in brackets is not dialled after a country code.
  const dialled = /^(\+|00)/.test(phone) ? phone.replace(/\(\s*0\s*\)/g, '') : phone;
  return dialled.replace(/[^0-9+]/g, '');
}

// Stored as typed, without the spaces at its ends: a number of any country, which a leading `+` may open, in 8 to 15 digits.
const digitsOf = (phone: string) => phone.replace(/[^0-9]/g, '').length;
const phoneSchema = enteredTextSchema(MAX_PHONE_LENGTH)
  .refine((phone) => /^\+?[0-9 .()-]+$/.test(phone), 'invalid_phone')
  .refine((phone) => digitsOf(phone) >= MIN_PHONE_DIGITS, 'phone_too_short')
  .refine((phone) => digitsOf(phone) <= MAX_PHONE_DIGITS, 'phone_too_long');

const emailSchema = enteredTextSchema(MAX_EMAIL_LENGTH).pipe(z.email('invalid_email'));

// What follows the host of a link pasted in a field that takes a name: `https://paypal.me/agathe/25EUR` gives `agathe`. A text that is not such a
// link is kept as it is.
function nameInLink(text: string, hosts: readonly string[]): string {
  return text.replace(/^(?:https?:\/\/)?([^/?#]+)\/([^/?#]+).*$/is, (link, host: string, name: string) =>
    hosts.includes(host.toLowerCase()) ? name : link,
  );
}

// Lenient on the characters of a name, which PayPal and Revolut document only in pages closed to robots: a name refused here could not be given at all.
const paypalMeNameSchema = enteredTextSchema(MAX_LINK_LENGTH)
  .transform((text) => nameInLink(text, PAYPAL_ME_HOSTS))
  .pipe(
    z
      .string()
      .max(MAX_PAYPAL_ME_NAME_LENGTH, 'invalid_paypal_me')
      .regex(/^[A-Za-z0-9._-]+$/, 'invalid_paypal_me'),
  );

const revtagSchema = enteredTextSchema(MAX_LINK_LENGTH)
  .transform((text) => nameInLink(text, REVOLUT_LINK_HOSTS).replace(/^@/, ''))
  .pipe(
    z
      .string()
      .max(MAX_REVTAG_LENGTH, 'invalid_revtag')
      .regex(/^[A-Za-z0-9._-]+$/, 'invalid_revtag'),
  );

// A link to a page of the service, on one of its hosts and its default port, stored in its standard form, which the read must take back: typed
// without its scheme, it is taken as `https:`, and its standard form, longer by the characters it encodes, is the one bounded.
function linkSchema(hosts: readonly string[]) {
  return enteredTextSchema(MAX_LINK_LENGTH).transform((text, context) => {
    let url: URL;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    } catch {
      context.addIssue({ code: 'custom', message: 'invalid_link' });
      return z.NEVER;
    }
    if (
      url.protocol !== 'https:' ||
      !hosts.includes(url.hostname) ||
      url.username !== '' ||
      url.password !== '' ||
      url.port !== '' ||
      url.pathname === '/'
    ) {
      context.addIssue({ code: 'custom', message: 'invalid_link' });
      return z.NEVER;
    }
    if (url.href.length > MAX_LINK_LENGTH) {
      context.addIssue({ code: 'custom', message: 'invalid_link' });
      return z.NEVER;
    }
    return url.href;
  });
}

const ibanSchema = z
  .string()
  .max(MAX_IBAN_INPUT_LENGTH, 'invalid_iban')
  // Null only for a value that is not a string.
  .transform((iban) => String(electronicFormatIBAN(iban.trim())))
  .refine((iban) => isValidIBAN(iban), 'invalid_iban');

const bicSchema = z
  .string()
  .max(MAX_IBAN_INPUT_LENGTH, 'invalid_bic')
  .transform((bic) => bic.replace(/\s/g, '').toUpperCase())
  .refine((bic) => isValidBIC(bic), 'invalid_bic');

/** A BIC fits an IBAN of the same country; an IBAN of France also has the BIC of an overseas territory, whose banks use the French IBAN. */
function bicFitsIban(bic: string, iban: string): boolean {
  const bicCountry = bic.slice(4, 6);
  const ibanCountry = iban.slice(0, 2);
  return bicCountry === ibanCountry || (ibanCountry === 'FR' && FRENCH_IBAN_TERRITORIES.has(bicCountry));
}

/** Wero: a phone number, the only way to reach a Wero account from outside the bank's app. */
export const weroSchema = z.strictObject({ type: z.literal('wero'), phone: phoneSchema });

/** PayPal: a PayPal.Me name, which alone opens a payment with the amount filled in, an e-mail address or a phone number. */
export const paypalSchema = z.discriminatedUnion('via', [
  z.strictObject({ type: z.literal('paypal'), via: z.literal('paypalMe'), name: paypalMeNameSchema }),
  z.strictObject({ type: z.literal('paypal'), via: z.literal('email'), email: emailSchema }),
  z.strictObject({ type: z.literal('paypal'), via: z.literal('phone'), phone: phoneSchema }),
]);

/** Lydia: a phone number, an e-mail address or the link of the member's Lydia page. */
export const lydiaSchema = z.discriminatedUnion('via', [
  z.strictObject({ type: z.literal('lydia'), via: z.literal('phone'), phone: phoneSchema }),
  z.strictObject({ type: z.literal('lydia'), via: z.literal('email'), email: emailSchema }),
  z.strictObject({ type: z.literal('lydia'), via: z.literal('link'), url: linkSchema(LYDIA_LINK_HOSTS) }),
]);

/** Revolut: a Revtag, without its `@`, or a revolut.me link. */
export const revolutSchema = z.discriminatedUnion('via', [
  z.strictObject({ type: z.literal('revolut'), via: z.literal('revtag'), revtag: revtagSchema }),
  z.strictObject({ type: z.literal('revolut'), via: z.literal('link'), url: linkSchema(REVOLUT_LINK_HOSTS) }),
]);

/** Bank transfer: the account holder, whose name the payer's bank checks, and the IBAN, in electronic form; the BIC, optional, of its country. */
export const bankTransferSchema = z
  .strictObject({ type: z.literal('bankTransfer'), holder: enteredTextSchema(MAX_HOLDER_LENGTH), iban: ibanSchema, bic: bicSchema.optional() })
  .refine((transfer) => transfer.bic === undefined || bicFitsIban(transfer.bic, transfer.iban), {
    message: 'bic_country_mismatch',
    path: ['bic'],
    // Only between an IBAN and a BIC each valid, so that a field refused on its own shows a single cause.
    when: (payload) => payload.issues.length === 0,
  });

/** Any other way to be paid: its name and what the payer needs, on one line. */
export const otherPaymentMethodSchema = z.strictObject({
  type: z.literal('other'),
  name: enteredTextSchema(MAX_OTHER_NAME_LENGTH),
  detail: enteredTextSchema(MAX_OTHER_DETAIL_LENGTH),
});

/**
 * A payment method as the app sends it, each field checked and brought to the form stored. Each refusal names its cause (`invalid_iban`,
 * `bic_country_mismatch`, `phone_too_short`…) at the path of its field, for the app to show it under that field.
 */
export const paymentMethodSchema = z.discriminatedUnion('type', [
  weroSchema,
  paypalSchema,
  lydiaSchema,
  revolutSchema,
  bankTransferSchema,
  otherPaymentMethodSchema,
]);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;
export type PaymentMethodType = PaymentMethod['type'];

/** The payment methods of a member as the app sends them, in order of preference: each type once, except `other`. */
export const paymentMethodsSchema = z
  .array(paymentMethodSchema)
  .max(MAX_PAYMENT_METHODS, 'too_many_payment_methods')
  .superRefine((methods, context) => {
    const seen = new Set<PaymentMethodType>();
    methods.forEach(({ type }, index) => {
      if (type !== 'other' && seen.has(type)) {
        context.addIssue({ code: 'custom', message: 'duplicate_payment_method', path: [index, 'type'] });
      }
      seen.add(type);
    });
  });
