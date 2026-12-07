import type { Browser } from '@playwright/test';

/** A row of an invented capture: a label, its price at the right edge, or an option under its dish, smaller and indented. */
export interface ReceiptLine {
  readonly text: string;
  readonly price?: string;
  readonly option?: boolean;
  readonly small?: boolean;
}

// The order of the mock-ups of the import, every name, number and amount invented: five dishes, two fees, 65,18 € in all.
export const pauletteOrder: readonly ReceiptLine[] = [
  { text: '20:43', small: true },
  { text: '< Commande n° 4821' },
  { text: 'Commande livrée' },
  { text: 'Bon appétit !' },
  { text: 'Chez Paulette Burgers' },
  { text: 'Livrée le 4 déc. à 20:41' },
  { text: 'Votre commande (5 produits)' },
  { text: '1 x Burger classique', price: '13,90 €' },
  { text: 'Cheddar', option: true },
  { text: '1 x Burger classique', price: '13,90 €' },
  { text: 'Bacon', option: true },
  { text: '1 x Menu poulet croustillant', price: '15,50 €' },
  { text: 'Sauce barbecue', option: true },
  { text: '1 x Wrap végétarien', price: '11,90 €' },
  { text: '1 x Frites patates douces', price: '4,50 €' },
  { text: 'Sous-total', price: '59,70 €' },
  { text: 'Frais de service', price: '2,49 €' },
  { text: 'Frais de livraison', price: '2,99 €' },
  { text: 'Total', price: '65,18 €' },
];

// The same order in two captures, as a phone scrolled down shows it: the first ends on the wrap, the second shows it again at its top under the
// header the app keeps fixed.
const wrapRow = pauletteOrder.findIndex((line) => line.text === '1 x Wrap végétarien');
export const pauletteTop: readonly ReceiptLine[] = pauletteOrder.slice(0, wrapRow + 1);
export const pauletteBottom: readonly ReceiptLine[] = [
  { text: '20:44', small: true },
  { text: '< Commande n° 4821' },
  ...pauletteOrder.slice(wrapRow),
];

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

/**
 * A capture of an order as a delivery app shows it, drawn by the browser from these lines at the size of a phone's screenshot (390 px wide, three
 * pixels a point), and returned as a PNG: never a real capture.
 */
export async function receiptCapture(browser: Browser, lines: readonly ReceiptLine[]): Promise<Buffer> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  const page = await context.newPage();
  const rows = lines
    .map((line) => {
      const style = line.option === true ? 'padding-left:28px;font-size:13px;color:#555' : line.small === true ? 'font-size:12px' : '';
      const price = line.price === undefined ? '' : `<span>${escape(line.price)}</span>`;
      return `<div class="row" style="${style}"><span>${escape(line.text)}</span>${price}</div>`;
    })
    .join('');
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:#fff;color:#111;font:16px/1.25 Arial,Helvetica,sans-serif">
      <style>.row{display:flex;justify-content:space-between;gap:12px;padding:7px 18px}</style>${rows}</body></html>`,
  );
  const png = await page.screenshot({ fullPage: true, type: 'png' });
  await context.close();
  return png;
}
