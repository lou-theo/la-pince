const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

/** The true minus of an amount below zero, as the history writes a removed separate amount: `Intl` writes a hyphen-minus in French. */
const MINUS = '−';

/**
 * A whole number of cents in euros, French style (`1 234,50 €`, `−17,50 €`). The decimal string is built from integers and handed to `Intl` as is,
 * so that no float ever rounds a cent.
 */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`not a whole number of cents: ${String(cents)}`);
  }
  const magnitude = Math.abs(cents);
  const decimal = `${String(Math.trunc(magnitude / 100))}.${String(magnitude % 100).padStart(2, '0')}`;
  return `${cents < 0 ? MINUS : ''}${euros.format(decimal as `${number}`)}`;
}

const wholeEuros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const wholeNumbers = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });

/**
 * Cents rounded to the nearest euro, half a euro away from zero, for the scale and the peak of a chart (`2 391 €`, or `2 391` without the sign): the
 * figures themselves stay to the cent. A share below zero, which a discount may give, keeps its minus. Rounded in integers, as `formatCents`.
 */
export function formatWholeEuros(cents: number, sign: 'sign' | 'bare' = 'sign'): string {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`not a whole number of cents: ${String(cents)}`);
  }
  const rounded = Math.trunc((Math.abs(cents) + 50) / 100);
  const text = (sign === 'sign' ? wholeEuros : wholeNumbers).format(String(rounded) as `${number}`);
  return cents < 0 && rounded > 0 ? `${MINUS}${text}` : text;
}

/** Cents as a person types them (`1234,50`), to prefill a form field that `enteredAmountSchema` reads back to the same cents. */
export function centsToInput(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new RangeError(`not a whole, non-negative number of cents: ${String(cents)}`);
  }
  return `${String(Math.trunc(cents / 100))},${String(cents % 100).padStart(2, '0')}`;
}

/** Cents as the split's step shows a share beside a line, without the euro sign (`1234,50`, `−10,00` below zero); never read back. */
export function signedCentsText(cents: number): string {
  return `${cents < 0 ? MINUS : ''}${centsToInput(Math.abs(cents))}`;
}
