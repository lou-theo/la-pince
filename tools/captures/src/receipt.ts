import type { Browser } from 'playwright';

/** A row of an invented capture: a label, its price at the right edge, or an option under its dish, smaller and indented. */
export interface ReceiptLine {
  readonly text: string;
  readonly price?: string;
  readonly option?: boolean;
  readonly small?: boolean;
}

const order = (
  title: string,
  number: string,
  dishes: readonly (readonly [string, string, string?])[],
  fees: readonly (readonly [string, string])[],
  total: string,
) => [
  { text: '20:43', small: true },
  { text: `< Commande n° ${number}` },
  { text: 'Commande livrée' },
  { text: 'Bon appétit !' },
  { text: title },
  { text: 'Livrée le 4 déc. à 20:41' },
  { text: `Votre commande (${String(dishes.length)} produits)` },
  ...dishes.flatMap(([dish, price, option]) => [{ text: `1 x ${dish}`, price }, ...(option === undefined ? [] : [{ text: option, option: true }])]),
  ...fees.map(([fee, price]) => ({ text: fee, price })),
  { text: 'Total', price: total },
];

// Orders of the mock-ups of the import, every name, number and amount invented: the end-to-end tests draw the first one the same way.
export const pauletteOrder: readonly ReceiptLine[] = order(
  'Chez Paulette Burgers',
  '4821',
  [
    ['Burger classique', '13,90 €', 'Cheddar'],
    ['Burger classique', '13,90 €', 'Bacon'],
    ['Menu poulet croustillant', '15,50 €', 'Sauce barbecue'],
    ['Wrap végétarien', '11,90 €'],
    ['Frites patates douces', '4,50 €'],
  ],
  [
    ['Sous-total', '59,70 €'],
    ['Frais de service', '2,49 €'],
    ['Frais de livraison', '2,99 €'],
  ],
  '65,18 €',
);

export const nouillesOrder: readonly ReceiptLine[] = order(
  'Le Comptoir à Nouilles',
  '7315',
  [
    ['Ramen shoyu', '12,50 €'],
    ['Gyozas légumes', '6,90 €'],
    ['Thé glacé', '3,50 €'],
  ],
  [
    ['Sous-total', '22,90 €'],
    ['Frais de livraison', '2,99 €'],
  ],
  '25,89 €',
);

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
 * pixels a point), and returned as a PNG file to choose: never a real capture.
 */
export async function receiptCapture(
  browser: Browser,
  lines: readonly ReceiptLine[],
  name: string,
): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  try {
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
    return { name, mimeType: 'image/png', buffer: await page.screenshot({ fullPage: true, type: 'png' }) };
  } finally {
    await context.close();
  }
}
